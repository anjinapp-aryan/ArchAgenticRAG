"""Chunking, FastEmbed dense + BM25s sparse retrieval, Qdrant lookup, and UMAP projection."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Any

import bm25s
import numpy as np
from langchain_text_splitters import RecursiveCharacterTextSplitter

from app.schemas import ChunkItem, UmapData, UmapPoint

_WORKSPACE_ROOT = Path(__file__).resolve().parents[2]
_CORPUS_DIR = _WORKSPACE_ROOT / "data" / "corpus" / "peps"
_DEFAULT_EMBED_MODEL = "BAAI/bge-small-en-v1.5"
_DEFAULT_QDRANT_URL = os.environ.get("QDRANT_URL", "http://localhost:6333")
_DEFAULT_COLLECTION = os.environ.get("QDRANT_COLLECTION", "peps_v1_bge_small_docling_480")


@lru_cache(maxsize=1)
def get_dense_embedder(model_name: str = _DEFAULT_EMBED_MODEL):
    from fastembed import TextEmbedding

    return TextEmbedding(model_name=model_name)


def load_default_corpus_text() -> tuple[str, str]:
    """Load a concise fallback sample from data/corpus/peps if no custom document is provided."""
    if _CORPUS_DIR.exists():
        rst_files = sorted(_CORPUS_DIR.glob("*.rst"))[:2]
        if rst_files:
            combined = "\n\n".join(
                f"# {p.name}\n" + p.read_text(encoding="utf-8", errors="ignore")[:6000]
                for p in rst_files
            )
            return combined, ", ".join(p.name for p in rst_files)
    return (
        "Retrieval-Augmented Generation (RAG) combines information retrieval with large language model generation. "
        "Dense retrieval maps queries and chunks into continuous vector spaces using embedding models such as BGE-small. "
        "Sparse retrieval such as BM25 scores exact lexical term overlap with inverse document frequency weighting. "
        "Hybrid retrieval fuses dense and sparse rankings via Reciprocal Rank Fusion (RRF) for stronger recall. "
        "Adaptive-RAG routes simple queries directly to the LLM and complex queries through multi-step retrieval. "
        "Self-RAG critiques retrieved passages for relevance and verifies generated answers for factual grounding.",
        "built-in-rag-primer",
    )


def chunk_document(
    text: str,
    *,
    chunk_size: int,
    chunk_overlap: int,
    source: str = "document",
) -> list[dict[str, str]]:
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        separators=["\n\n", "\n", ". ", " ", ""],
    )
    parts = [p.strip() for p in splitter.split_text(text) if p.strip()]
    if not parts:
        parts = [text.strip() or "(empty document)"]
    return [
        {"id": f"chunk-{i}", "contents": part, "source": source}
        for i, part in enumerate(parts)
    ]


def _try_qdrant_chunks(
    query_vec: np.ndarray,
    *,
    collection: str,
    limit: int = 32,
) -> list[dict[str, Any]] | None:
    """Optionally fetch top candidate chunks from a running local Qdrant server."""
    client = None
    try:
        from qdrant_client import QdrantClient

        client = QdrantClient(url=_DEFAULT_QDRANT_URL, timeout=2.0)
        if not client.collection_exists(collection):
            return None
        res = client.query_points(
            collection_name=collection,
            query=query_vec.tolist(),
            limit=limit,
            with_payload=True,
        )
        items: list[dict[str, Any]] = []
        for idx, pt in enumerate(res.points):
            payload = pt.payload or {}
            text = payload.get("page_content") or payload.get("text") or ""
            meta = payload.get("metadata") or {}
            src = meta.get("doc_id") or payload.get("doc_id") or collection
            if text:
                items.append(
                    {
                        "id": f"qdrant-{pt.id}",
                        "contents": text,
                        "source": str(src),
                        "qdrant_score": float(pt.score),
                        "index": idx,
                    }
                )
        return items or None
    except Exception:
        return None
    finally:
        if client is not None:
            try:
                client.close()
            except Exception:
                pass


def compute_dense_and_bm25_scores(
    query: str,
    docs: list[dict[str, Any]],
    embedder: Any,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Compute (query_vec, chunk_vecs, dense_scores, bm25_scores)."""
    texts = [d["contents"] for d in docs]
    chunk_vecs = np.asarray(list(embedder.embed(texts)), dtype=np.float32)
    query_vec = np.asarray(list(embedder.embed([query])), dtype=np.float32)[0]

    # Normalize for cosine similarity
    chunk_norms = np.linalg.norm(chunk_vecs, axis=1, keepdims=True) + 1e-12
    q_norm = np.linalg.norm(query_vec) + 1e-12
    dense_scores = (chunk_vecs / chunk_norms) @ (query_vec / q_norm)

    # BM25s sparse scoring (FlashRAG's native sparse backend)
    corpus_tokens = bm25s.tokenize(texts, stopwords="en", show_progress=False)
    retriever = bm25s.BM25()
    retriever.index(corpus_tokens, show_progress=False)
    query_tokens = bm25s.tokenize([query], stopwords="en", show_progress=False)
    k = len(texts)
    indices, scores = retriever.retrieve(query_tokens, k=k, show_progress=False)
    bm25_scores = np.zeros(len(texts), dtype=np.float32)
    for pos, doc_idx in enumerate(indices[0]):
        bm25_scores[int(doc_idx)] = float(scores[0][pos])

    return query_vec, chunk_vecs, dense_scores, bm25_scores


def stable_top_k_indices(scores: np.ndarray, k: int) -> list[int]:
    """Return top-k indices sorted by descending score with ascending index tie-break."""
    if k <= 0 or len(scores) == 0:
        return []
    return [int(i) for i in np.argsort(-np.asarray(scores), kind="mergesort")[:k]]


def rrf_fusion(
    dense_scores: np.ndarray,
    bm25_scores: np.ndarray,
    *,
    k_rrf: int = 60,
) -> np.ndarray:
    """Reciprocal Rank Fusion over dense and BM25 rankings."""
    n = len(dense_scores)
    dense_order = np.argsort(-dense_scores, kind="mergesort")
    bm25_order = np.argsort(-bm25_scores, kind="mergesort")

    fused = np.zeros(n, dtype=np.float32)
    for rank, idx in enumerate(dense_order):
        fused[idx] += 1.0 / (k_rrf + rank + 1)
    for rank, idx in enumerate(bm25_order):
        if bm25_scores[idx] > 0:
            fused[idx] += 1.0 / (k_rrf + rank + 1)
    return fused


def compute_umap_2d(
    query_vec: np.ndarray,
    chunk_vecs: np.ndarray,
    *,
    retrieved_indices: set[int],
    scores: np.ndarray,
) -> UmapData:
    """Project [query_vec, *chunk_vecs] to 2D via UMAP (with SVD fallback for <4 chunks)."""
    all_vecs = np.vstack([query_vec[None, :], chunk_vecs])
    n_samples = all_vecs.shape[0]

    if n_samples >= 5:
        import umap

        n_neighbors = min(15, max(2, n_samples - 2))
        reducer = umap.UMAP(
            n_components=2,
            n_neighbors=n_neighbors,
            min_dist=0.15,
            metric="cosine",
            random_state=42,
        )
        coords = reducer.fit_transform(all_vecs)
    else:
        centered = all_vecs - all_vecs.mean(axis=0, keepdims=True)
        _, _, vt = np.linalg.svd(centered, full_matrices=False)
        coords = centered @ vt[:2].T
        if coords.shape[1] < 2:
            coords = np.pad(coords, ((0, 0), (0, 2 - coords.shape[1])))

    query_pt = UmapPoint(
        index=-1,
        x=float(coords[0, 0]),
        y=float(coords[0, 1]),
        title="Query",
        is_retrieved=False,
        score=1.0,
    )
    chunk_pts = [
        UmapPoint(
            index=i,
            x=float(coords[i + 1, 0]),
            y=float(coords[i + 1, 1]),
            title=f"Chunk {i + 1}",
            is_retrieved=(i in retrieved_indices),
            score=float(scores[i]),
        )
        for i in range(len(chunk_vecs))
    ]
    return UmapData(query=query_pt, chunks=chunk_pts)


class InMemoryFlashRetriever:
    """Adapter exposing FlashRAG's `.batch_search(query_list, num, return_score)` API."""

    def __init__(
        self,
        *,
        docs: list[dict[str, Any]],
        embedder: Any,
        mode: str = "dense",
        top_k: int = 3,
    ):
        self.docs = docs
        self.embedder = embedder
        self.mode = mode
        self.topk = top_k
        self.last_query_vec: np.ndarray | None = None
        self.last_chunk_vecs: np.ndarray | None = None
        self.last_dense_scores: np.ndarray | None = None
        self.last_bm25_scores: np.ndarray | None = None
        self.last_final_scores: np.ndarray | None = None

    def batch_search(
        self,
        query: list[str],
        num: int | None = None,
        return_score: bool = False,
    ):
        k = min(num or self.topk, len(self.docs))
        all_results: list[list[dict[str, Any]]] = []
        all_scores: list[list[float]] = []

        for q in query:
            q_vec, c_vecs, dense_s, bm25_s = compute_dense_and_bm25_scores(
                q, self.docs, self.embedder
            )
            if self.mode == "hybrid":
                final_s = rrf_fusion(dense_s, bm25_s)
            else:
                final_s = dense_s

            self.last_query_vec = q_vec
            self.last_chunk_vecs = c_vecs
            self.last_dense_scores = dense_s
            self.last_bm25_scores = bm25_s
            self.last_final_scores = final_s

            order = stable_top_k_indices(final_s, k)
            res_docs = []
            res_scores = []
            for i in order:
                item = dict(self.docs[i])
                item["index"] = i
                item["score"] = float(final_s[i])
                item["dense_score"] = float(dense_s[i])
                item["bm25_score"] = float(bm25_s[i])
                res_docs.append(item)
                res_scores.append(float(final_s[i]))
            all_results.append(res_docs)
            all_scores.append(res_scores)

        return (all_results, all_scores) if return_score else all_results


def build_chunk_items(
    docs: list[dict[str, Any]],
    *,
    final_scores: np.ndarray,
    dense_scores: np.ndarray,
    bm25_scores: np.ndarray,
    retrieved_indices: set[int],
) -> list[ChunkItem]:
    return [
        ChunkItem(
            index=i,
            id=str(doc["id"]),
            text=doc["contents"],
            source=str(doc.get("source", "document")),
            score=float(final_scores[i]),
            dense_score=float(dense_scores[i]),
            bm25_score=float(bm25_scores[i]),
            is_retrieved=(i in retrieved_indices),
        )
        for i, doc in enumerate(docs)
    ]
