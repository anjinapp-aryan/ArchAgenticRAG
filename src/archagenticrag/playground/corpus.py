"""Corpus loading, cached in-memory / read-only Qdrant store access, and ir-measures scoring.

Strictly reuses ``archagenticrag.rag.ingestion``, ``vector_store``, ``evaluation.dataset``,
``evaluation.relevance``, and ``evaluation.ranking``. Never calls ``index_documents`` on a
remote/server Qdrant URL — only on ``location=":memory:"``.
"""

from __future__ import annotations

from collections import OrderedDict
import hashlib
import os
import re
import threading
from pathlib import Path
from typing import Any

from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings

from archagenticrag.evaluation.dataset import load_dataset
from archagenticrag.evaluation.ranking import evaluate as ir_evaluate
from archagenticrag.evaluation.relevance import load_qrels
from archagenticrag.playground.schemas import CorpusDocInfo, DemoQuestion, RetrievalMetrics
from archagenticrag.rag.ingestion import PepChunker, load_corpus_manifest, parse_pep
from archagenticrag.rag.settings import (
    ChunkingSettings,
    EmbeddingSettings,
    LLMSettings,
    QdrantSettings,
    RAGSettings,
    RetrievalSettings,
    SparseSettings,
)
from archagenticrag.rag.vector_store import (
    embedding_dimension,
    index_documents,
    make_embeddings,
    make_sparse_embeddings,
    open_store,
)

_REPO_ROOT = Path(__file__).resolve().parents[3]
_CORPUS_DIR = _REPO_ROOT / "data" / "corpus" / "peps"
_GOLDEN_PATH = _REPO_ROOT / "eval" / "datasets" / "peps-v1" / "golden.json"
_QRELS_DIR = _REPO_ROOT / "eval" / "datasets" / "peps-v1" / "qrels"
_DEFAULT_QDRANT_URL = os.environ.get("QDRANT_URL", "http://localhost:6333")
_DEFAULT_COLLECTION = "peps_v1_bge_small_docling_480"

# Small cost-conscious default subset (5 core PEPs covering typing, style, pyproject, zen)
DEFAULT_DEMO_DOC_IDS = ["pep-0020", "pep-0484", "pep-0518", "pep-0563", "pep-0604"]

SUPPORTED_EMBEDDING_MODELS: list[dict[str, Any]] = [
    {
        "id": "BAAI/bge-small-en-v1.5",
        "label": "BGE-small-en-v1.5 (384d, local ONNX, project default)",
        "dimension": 384,
        "local": True,
        "default": True,
    },
    {
        "id": "sentence-transformers/all-MiniLM-L6-v2",
        "label": "all-MiniLM-L6-v2 (384d, local ONNX, may download)",
        "dimension": 384,
        "local": True,
        "default": False,
    },
]

SUPPORTED_RERANKER_MODELS: list[dict[str, Any]] = [
    {
        "id": "jinaai/jina-reranker-v1-tiny-en",
        "label": "Jina Reranker v1 Tiny EN (Experimental — Exp 03 regressed vs Exp 02 hybrid: R@4 0.648 vs 0.680)",
        "default": True,
    },
    {
        "id": "BAAI/bge-reranker-base",
        "label": "BGE Reranker Base (local ONNX, larger/slower)",
        "default": False,
    },
]

_CACHE_LOCK = threading.Lock()
_MAX_CACHE_ENTRIES = 8
_CHUNK_CACHE: OrderedDict[tuple[Any, ...], tuple[list[Document], str]] = OrderedDict()
_EMBEDDER_CACHE: dict[str, Embeddings] = {}
_SPARSE_CACHE: dict[str, Any] = {}
_ENCODER_CACHE: dict[str, Any] = {}
_INDEX_CACHE: OrderedDict[tuple[Any, ...], tuple[Any, Any, int, dict[str, Any]]] = OrderedDict()  # (client, store, dim, meta)


def list_corpus_docs() -> list[CorpusDocInfo]:
    """Read metadata for the existing PEP corpus (read-only)."""
    if not (_CORPUS_DIR / "MANIFEST.json").exists():
        return []
    manifest = load_corpus_manifest(_CORPUS_DIR)
    docs: list[CorpusDocInfo] = []
    for entry in manifest.get("documents", []):
        doc_id = entry["doc_id"]
        filename = entry["file"]
        path = _CORPUS_DIR / filename
        title = entry.get("title") or doc_id
        size = path.stat().st_size if path.exists() else 0
        docs.append(
            CorpusDocInfo(
                doc_id=doc_id,
                filename=filename,
                title=title,
                size_bytes=size,
                in_default_demo=(doc_id in DEFAULT_DEMO_DOC_IDS),
            )
        )
    return docs


def load_demo_questions(limit: int = 12) -> list[DemoQuestion]:
    """Return answerable example questions from ``eval/datasets/peps-v1/golden.json``."""
    if not _GOLDEN_PATH.exists():
        return []
    dataset = load_dataset(_GOLDEN_PATH)
    out: list[DemoQuestion] = []
    for item in dataset.items:
        behavior = item.expected_behavior.value if hasattr(item.expected_behavior, "value") else str(item.expected_behavior)
        if behavior != "answer":
            continue
        doc_ids = sorted({ev.doc_id for ev in item.evidence if ev.doc_id})
        out.append(
            DemoQuestion(
                id=item.id,
                question=item.question,
                category=item.category.value if hasattr(item.category, "value") else str(item.category),
                expected_behavior=behavior,
                evidence_doc_ids=doc_ids,
            )
        )
        if len(out) >= limit:
            break
    return out


def get_cached_embeddings(model_name: str) -> Embeddings:
    with _CACHE_LOCK:
        if model_name not in _EMBEDDER_CACHE:
            _EMBEDDER_CACHE[model_name] = make_embeddings(
                EmbeddingSettings(provider="local", model=model_name)
            )
        return _EMBEDDER_CACHE[model_name]


def get_cached_sparse(model_name: str = "Qdrant/bm25") -> Any:
    with _CACHE_LOCK:
        if model_name not in _SPARSE_CACHE:
            _SPARSE_CACHE[model_name] = make_sparse_embeddings(
                SparseSettings(provider="local", model=model_name, modifier="idf")
            )
        return _SPARSE_CACHE[model_name]


def get_cached_reranker(model_name: str) -> Any:
    with _CACHE_LOCK:
        if model_name not in _ENCODER_CACHE:
            from archagenticrag.rag.rerank import make_encoder

            _ENCODER_CACHE[model_name] = make_encoder(model_name)
        return _ENCODER_CACHE[model_name]


def _chunk_custom_text(text: str, max_tokens: int) -> list[Document]:
    """Chunk free-form user text into Documents with compatible metadata keys."""
    from langchain_text_splitters import RecursiveCharacterTextSplitter

    char_size = max(180, max_tokens * 4)
    overlap = max(32, char_size // 8)
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=char_size,
        chunk_overlap=overlap,
        separators=["\n\n", "\n", ". ", " ", ""],
    )
    parts = [p.strip() for p in splitter.split_text(text) if p.strip()]
    if not parts:
        parts = [text.strip()]
    return [
        Document(
            page_content=part,
            metadata={
                "doc_id": "custom",
                "source": "custom-input",
                "title": "Custom Document",
                "section": f"Passage {i + 1}",
                "chunk_id": f"custom#{i:03d}",
                "chunk_index": i,
            },
        )
        for i, part in enumerate(parts)
    ]


def load_corpus_documents(
    *,
    corpus_mode: str = "demo_peps",
    corpus_doc_ids: list[str] | None = None,
    document_text: str | None = None,
    chunk_max_tokens: int = 480,
) -> tuple[list[Document], str, str]:
    """Return ``(documents, corpus_label, cache_key)`` reusing Docling ``PepChunker``."""
    if corpus_mode == "custom":
        text = (document_text or "").strip()
        digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]
        key = f"custom-{digest}-{chunk_max_tokens}"
        docs = _chunk_custom_text(text, chunk_max_tokens)
        return docs, f"Custom text ({len(docs)} chunks)", key

    manifest = load_corpus_manifest(_CORPUS_DIR)
    all_entries = manifest.get("documents", [])
    if corpus_mode == "all_peps":
        selected_entries = all_entries
        label = f"All PEPs ({len(selected_entries)} docs)"
    else:
        wanted = set(corpus_doc_ids or DEFAULT_DEMO_DOC_IDS)
        selected_entries = [e for e in all_entries if e["doc_id"] in wanted]
        if not selected_entries:
            if corpus_doc_ids:
                valid = sorted(e["doc_id"] for e in all_entries)
                raise ValueError(f"Unknown corpus_doc_ids {sorted(wanted)}; available: {valid}")
            selected_entries = [e for e in all_entries if e["doc_id"] in DEFAULT_DEMO_DOC_IDS]
        label = f"Demo PEPs ({len(selected_entries)} docs: {', '.join(e['doc_id'] for e in selected_entries[:5])})"

    doc_tuple = tuple(sorted(e["doc_id"] for e in selected_entries))
    cache_tuple = ("peps", doc_tuple, chunk_max_tokens)
    with _CACHE_LOCK:
        cached = _CHUNK_CACHE.get(cache_tuple)
        if cached is not None:
            _CHUNK_CACHE.move_to_end(cache_tuple)
            docs, key = cached
            return docs, label, key

    chunking = ChunkingSettings(
        strategy="docling_hybrid",
        tokenizer="BAAI/bge-small-en-v1.5",
        max_tokens=chunk_max_tokens,
        merge_peers=True,
    )
    chunker = PepChunker(chunking)
    documents: list[Document] = []
    for entry in selected_entries:
        parsed = parse_pep(_CORPUS_DIR / entry["file"], entry["doc_id"], entry["file"])
        documents.extend(chunker.chunk(parsed))

    digest = hashlib.sha256(",".join(doc_tuple).encode("utf-8")).hexdigest()[:10]
    key = f"peps-{digest}-{chunk_max_tokens}"
    with _CACHE_LOCK:
        _CHUNK_CACHE[cache_tuple] = (documents, key)
        _CHUNK_CACHE.move_to_end(cache_tuple)
        while len(_CHUNK_CACHE) > _MAX_CACHE_ENTRIES:
            _CHUNK_CACHE.popitem(last=False)
    return documents, label, key


def build_rag_settings(
    *,
    collection: str,
    embedding_model: str,
    embedding_dimension_val: int,
    chunk_max_tokens: int,
    provider: str,
    model: str,
    top_k: int,
    mode: str = "dense",
    search_type: str = "similarity",
    fetch_k: int | None = None,
    candidate_k: int | None = None,
    dense_weight: float | None = None,
    reranker_model: str | None = None,
    neighbor_window: int | None = None,
    qdrant_url: str = _DEFAULT_QDRANT_URL,
) -> RAGSettings:
    """Construct validated ``RAGSettings`` for playground retrieval."""
    retrieval_kwargs: dict[str, Any] = {
        "mode": mode,
        "top_k": top_k,
        "search_type": search_type,
        "embedding_dimension": embedding_dimension_val,
        "qdrant": QdrantSettings(url=qdrant_url, collection=collection),
    }
    if mode == "hybrid":
        retrieval_kwargs["sparse"] = SparseSettings(provider="local", model="Qdrant/bm25", modifier="idf")
        retrieval_kwargs["fusion"] = "client_rrf"
        retrieval_kwargs["dense_weight"] = dense_weight if dense_weight is not None else 0.5
    if search_type == "mmr":
        retrieval_kwargs["fetch_k"] = max(top_k, fetch_k or (top_k * 4))
    if reranker_model:
        retrieval_kwargs["candidate_k"] = max(top_k + 1, candidate_k or max(top_k * 3, 12))
    if neighbor_window:
        retrieval_kwargs["neighbor_window"] = neighbor_window

    return RAGSettings(
        generator=LLMSettings(provider=provider, model=model, temperature=0.0),
        embedding=EmbeddingSettings(provider="local", model=embedding_model),
        reranker={"provider": "local", "model": reranker_model} if reranker_model else None,
        retrieval=RetrievalSettings(**retrieval_kwargs),
        chunking=ChunkingSettings(
            strategy="docling_hybrid",
            tokenizer="BAAI/bge-small-en-v1.5",
            max_tokens=chunk_max_tokens,
            merge_peers=True,
        ),
    )


def get_or_build_memory_store(
    *,
    documents: list[Document],
    corpus_key: str,
    embedding_model: str,
    chunk_max_tokens: int,
    mode: str,
    provider: str,
    model: str,
    embeddings: Embeddings | None = None,
    sparse_embeddings: Any = None,
    client: Any = None,
) -> tuple[Any, Any, int, dict[str, Any]]:
    """Index chunks into an in-memory Qdrant client via ``index_documents`` and cache it.

    NEVER touches any external/server Qdrant URL.
    """
    from qdrant_client import QdrantClient

    # If tests inject a client directly, bypass the global cache.
    if client is not None or embeddings is not None:
        emb = embeddings if embeddings is not None else get_cached_embeddings(embedding_model)
        dim = embedding_dimension(emb)
        mem_client = client if client is not None else QdrantClient(location=":memory:")
        collection = f"pg_{corpus_key}_{mode}".replace("-", "_")[:56]
        settings = build_rag_settings(
            collection=collection,
            embedding_model=embedding_model,
            embedding_dimension_val=dim,
            chunk_max_tokens=chunk_max_tokens,
            provider=provider,
            model=model,
            top_k=4,
            mode=mode,
        )
        sparse = sparse_embeddings
        if mode == "hybrid" and sparse is None:
            sparse = get_cached_sparse()
        meta = index_documents(
            mem_client,
            settings,
            emb,
            documents,
            {"source": "playground-memory", "corpus_key": corpus_key},
            recreate=True,
            sparse_embeddings=sparse,
        )
        store, _ = open_store(mem_client, settings, emb, sparse)
        return mem_client, store, dim, meta

    cache_key = (corpus_key, embedding_model, mode, chunk_max_tokens, len(documents))
    with _CACHE_LOCK:
        if cache_key in _INDEX_CACHE:
            _INDEX_CACHE.move_to_end(cache_key)
            return _INDEX_CACHE[cache_key]

    emb = get_cached_embeddings(embedding_model)
    dim = embedding_dimension(emb)
    sparse = get_cached_sparse() if mode == "hybrid" else None
    mem_client = QdrantClient(location=":memory:")
    collection = f"pg_{corpus_key}_{mode}".replace("-", "_")[:56]
    settings = build_rag_settings(
        collection=collection,
        embedding_model=embedding_model,
        embedding_dimension_val=dim,
        chunk_max_tokens=chunk_max_tokens,
        provider=provider,
        model=model,
        top_k=4,
        mode=mode,
    )
    meta = index_documents(
        mem_client,
        settings,
        emb,
        documents,
        {"source": "playground-memory", "corpus_key": corpus_key},
        recreate=True,
        sparse_embeddings=sparse,
    )
    store, _ = open_store(mem_client, settings, emb, sparse)
    with _CACHE_LOCK:
        _INDEX_CACHE[cache_key] = (mem_client, store, dim, meta)
        _INDEX_CACHE.move_to_end(cache_key)
        while len(_INDEX_CACHE) > _MAX_CACHE_ENTRIES:
            # Drop cache reference without closing synchronously so concurrent readers finish safely.
            _INDEX_CACHE.popitem(last=False)
    return mem_client, store, dim, meta


def probe_qdrant_server() -> tuple[bool, list[str]]:
    """Read-only check whether the local Qdrant server is reachable and list collections."""
    client = None
    try:
        from qdrant_client import QdrantClient

        client = QdrantClient(url=_DEFAULT_QDRANT_URL, timeout=1.5)
        cols = client.get_collections()
        names = sorted(c.name for c in cols.collections)
        return True, names
    except Exception:
        return False, []
    finally:
        if client is not None:
            try:
                client.close()
            except Exception:
                pass


def open_qdrant_readonly(
    *,
    collection: str,
    embedding_model: str,
    chunk_max_tokens: int,
    mode: str,
    provider: str,
    model: str,
    top_k: int,
):
    """Open an existing Qdrant server collection read-only using ``open_store``."""
    from qdrant_client import QdrantClient

    client = QdrantClient(url=_DEFAULT_QDRANT_URL, timeout=5.0)
    emb = get_cached_embeddings(embedding_model)
    dim = embedding_dimension(emb)
    sparse = get_cached_sparse() if mode == "hybrid" else None
    settings = build_rag_settings(
        collection=collection,
        embedding_model=embedding_model,
        embedding_dimension_val=dim,
        chunk_max_tokens=chunk_max_tokens,
        provider=provider,
        model=model,
        top_k=top_k,
        mode=mode,
    )
    store, meta = open_store(client, settings, emb, sparse)
    return client, store, dim, meta


def _normalize_q(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower()).rstrip("?.!")


def score_retrieval_if_available(
    *,
    query: str,
    documents: list[Document],
    top_k: int,
    corpus_mode: str,
    retrieval_mode: str | None,
    chunk_max_tokens: int,
    embedding_model: str = "BAAI/bge-small-en-v1.5",
    corpus_doc_ids: list[str] | None = None,
    qdrant_collection: str | None = None,
) -> RetrievalMetrics:
    """Compute ir-measures Recall@K, MRR, nDCG@K only when qrels match the active index.

    Never falls back to incompatible chunk sizes, embedding models, or partial corpora,
    and strictly evaluates retrieval ranking only (never answer quality).
    """
    if corpus_mode == "custom":
        return RetrievalMetrics(available=False, k=top_k, reason="Custom text has no qrels ground truth.")
    if corpus_mode == "demo_peps":
        return RetrievalMetrics(
            available=False,
            k=top_k,
            reason="Demo PEP subset (5 docs) cannot be scored fairly against full-corpus qrels; switch to All PEPs.",
        )
    if corpus_doc_ids:
        return RetrievalMetrics(
            available=False,
            k=top_k,
            reason="Filtered document subset cannot be scored fairly against full-corpus qrels.",
        )
    if retrieval_mode is None:
        return RetrievalMetrics(available=False, k=top_k, reason="No retrieval was performed (direct answer path).")
    if embedding_model != "BAAI/bge-small-en-v1.5":
        return RetrievalMetrics(
            available=False,
            k=top_k,
            reason=f"No qrels generated for embedding model {embedding_model!r} (qrels exist only for BAAI/bge-small-en-v1.5).",
        )
    expected_qrels_stem = f"peps_v1_bge_small_docling_{chunk_max_tokens}{'_hybrid_bm25' if retrieval_mode == 'hybrid' else ''}"
    if corpus_mode == "qdrant":
        active_col = qdrant_collection or _DEFAULT_COLLECTION
        if active_col != expected_qrels_stem:
            return RetrievalMetrics(
                available=False,
                k=top_k,
                reason=f"Qdrant collection {active_col!r} does not match exact qrels index {expected_qrels_stem!r}.",
            )
    if not _GOLDEN_PATH.exists():
        return RetrievalMetrics(available=False, k=top_k, reason="golden.json not found.")

    dataset = load_dataset(_GOLDEN_PATH)
    q_norm = _normalize_q(query)
    matched_item = None
    for item in dataset.items:
        if _normalize_q(item.question) == q_norm:
            matched_item = item
            break
    if matched_item is None:
        return RetrievalMetrics(
            available=False,
            k=top_k,
            reason="Question is not in golden.json; ranking metrics require ground-truth qrels.",
        )

    # Exact qrels file matching only — never substitute an incompatible chunking or mode
    qrels_name = f"peps_v1_bge_small_docling_{chunk_max_tokens}{'_hybrid_bm25' if retrieval_mode == 'hybrid' else ''}.json"
    qrels_file = _QRELS_DIR / qrels_name
    if not qrels_file.exists():
        return RetrievalMetrics(
            available=False,
            k=top_k,
            golden_item_id=matched_item.id,
            reason=f"No exact qrels file ({qrels_name}) for chunk_max_tokens={chunk_max_tokens} and mode={retrieval_mode}.",
        )

    qrels_data = load_qrels(qrels_file)
    query_entry = qrels_data.get("queries", {}).get(matched_item.id, {})
    item_chunk_qrels = query_entry.get("chunk_relevance", {}) or {}
    item_doc_qrels = query_entry.get("doc_relevance", {}) or {}
    pos_chunks = sum(1 for v in item_chunk_qrels.values() if v > 0)
    pos_docs = sum(1 for v in item_doc_qrels.values() if v > 0)
    if pos_chunks == 0 and pos_docs == 0:
        return RetrievalMetrics(
            available=False,
            k=top_k,
            golden_item_id=matched_item.id,
            qrels_source=qrels_file.name,
            reason=f"Golden item {matched_item.id} has no positive relevance labels in {qrels_file.name}.",
        )

    # Preserve rank order with unique first occurrences
    chunk_ids: list[str] = []
    doc_ids: list[str] = []
    for doc in documents:
        cid = doc.metadata.get("chunk_id")
        did = doc.metadata.get("doc_id")
        if cid and cid not in chunk_ids:
            chunk_ids.append(str(cid))
        if did and did not in doc_ids:
            doc_ids.append(str(did))

    cutoffs = (top_k,)
    c_mean = (
        ir_evaluate({matched_item.id: item_chunk_qrels}, {matched_item.id: chunk_ids}, cutoffs)["mean"]
        if pos_chunks > 0
        else {}
    )
    d_mean = (
        ir_evaluate({matched_item.id: item_doc_qrels}, {matched_item.id: doc_ids}, cutoffs)["mean"]
        if pos_docs > 0
        else {}
    )

    def _pick(scores: dict[str, float | None], key: str) -> float | None:
        val = scores.get(key)
        return round(float(val), 4) if val is not None else None

    return RetrievalMetrics(
        available=True,
        golden_item_id=matched_item.id,
        qrels_source=qrels_file.name,
        k=top_k,
        recall_at_k=_pick(c_mean, f"recall@{top_k}"),
        mrr=_pick(c_mean, "mrr"),
        ndcg_at_k=_pick(c_mean, f"ndcg@{top_k}"),
        doc_recall_at_k=_pick(d_mean, f"recall@{top_k}"),
        doc_mrr=_pick(d_mean, "mrr"),
        doc_ndcg_at_k=_pick(d_mean, f"ndcg@{top_k}"),
        relevant_docs_total=pos_docs,
        relevant_chunks_total=pos_chunks,
    )
