"""Neighbour-window expansion (``retrieval.neighbor_window``).

Adds the chunks just before and after each retrieved chunk, from the same document. The idea
is that of Haystack's ``SentenceWindowRetriever`` and AutoRAG's ``prev_next_augmenter``
(Apache-2.0, referenced, no code taken). Point ids are derived from ``chunk_id``
(``vector_store.point_id``), so this is one ``retrieve`` call by id, with no index change.

The retrieved chunks keep their ranks; neighbours are appended after them, in the rank order
of the chunk that brought them in. The generator therefore receives more than ``top_k`` chunks.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from langchain_core.callbacks import Callbacks
from langchain_core.documents import BaseDocumentCompressor, Document
from pydantic import ConfigDict

from archagenticrag.rag.vector_store import point_id


def neighbor_ids(chunk_id: str, window: int) -> list[str]:
    """``pep-0008#004`` with window 1 -> ``pep-0008#003``, ``pep-0008#005``."""
    doc_id, separator, number = chunk_id.rpartition("#")
    if not separator or not number.isdigit():
        raise ValueError(f"chunk_id {chunk_id!r} has no '#<index>' suffix")
    index = int(number)
    wanted = [index + offset for offset in range(-window, window + 1) if offset]
    return [f"{doc_id}#{i:0{len(number)}d}" for i in wanted if i >= 0]


class NeighborWindow(BaseDocumentCompressor):
    model_config = ConfigDict(arbitrary_types_allowed=True)

    client: Any
    collection: str
    window: int

    def compress_documents(
        self, documents: Sequence[Document], query: str, callbacks: Callbacks | None = None
    ) -> Sequence[Document]:
        seen = {d.metadata["chunk_id"] for d in documents}
        wanted: dict[str, str] = {}  # neighbour chunk_id -> the retrieved chunk that brought it in
        for document in documents:
            for chunk_id in neighbor_ids(document.metadata["chunk_id"], self.window):
                if chunk_id not in seen:
                    wanted.setdefault(chunk_id, document.metadata["chunk_id"])
        if not wanted:
            return list(documents)
        points = self.client.retrieve(self.collection, ids=[point_id(c) for c in wanted], with_payload=True)
        found = {p.payload["metadata"]["chunk_id"]: p.payload for p in points}  # past a document's end: absent
        neighbours = [
            Document(page_content=found[c]["page_content"], metadata={**found[c]["metadata"], "neighbor_of": source})
            for c, source in wanted.items()
            if c in found
        ]
        return [*documents, *neighbours]
