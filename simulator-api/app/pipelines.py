"""FlashRAG-backed simulation pipelines: Naive, Hybrid, Adaptive-RAG, and Self-RAG."""

from __future__ import annotations

import time
from typing import Any

from flashrag.dataset import Dataset
from flashrag.pipeline import SequentialPipeline
from flashrag.prompt import PromptTemplate

from app.providers import ChatTextGenerator, build_flashrag_config, resolve_provider
from app.retrieval import (
    _DEFAULT_COLLECTION,
    _try_qdrant_chunks,
    build_chunk_items,
    chunk_document,
    compute_umap_2d,
    get_dense_embedder,
    InMemoryFlashRetriever,
    load_default_corpus_text,
)
from app.schemas import PipelineInfo, SimulateRequest, SimulateResponse, TraceStep

PIPELINES: list[PipelineInfo] = [
    PipelineInfo(
        id="naive",
        name="Naive (Dense)",
        description="FlashRAG SequentialPipeline with FastEmbed dense cosine retrieval.",
        flashrag_class="flashrag.pipeline.SequentialPipeline",
        retrieval_mode="dense",
    ),
    PipelineInfo(
        id="hybrid",
        name="BM25 + Dense Hybrid",
        description="FlashRAG SequentialPipeline fusing bm25s sparse + FastEmbed dense scores via RRF.",
        flashrag_class="flashrag.pipeline.SequentialPipeline",
        retrieval_mode="hybrid(dense+bm25s,rrf)",
    ),
    PipelineInfo(
        id="adaptive",
        name="Adaptive-RAG (Conditional)",
        description="FlashRAG ConditionalPipeline pattern: routes query to direct LLM, single-step dense, or multi-query hybrid.",
        flashrag_class="flashrag.pipeline.ConditionalPipeline",
        retrieval_mode="adaptive(router+hybrid)",
    ),
    PipelineInfo(
        id="self_rag",
        name="Self-RAG (Reflective Loop)",
        description="FlashRAG SelfRAGPipeline pattern: grades chunk relevance, generates, and checks factual grounding with bounded retry.",
        flashrag_class="flashrag.pipeline.SelfRAGPipeline",
        retrieval_mode="reflective(hybrid+grader)",
    ),
]


def _make_dataset(query: str) -> Dataset:
    return Dataset(
        config={"dataset_name": "simulator"},
        data=[{"id": "sim-0", "question": query, "golden_answers": []}],
    )


def _format_prompt_preview(prompt_value: Any) -> str:
    if isinstance(prompt_value, list):
        return "\n\n".join(f"[{m.get('role', 'user').upper()}]\n{m.get('content', '')}" for m in prompt_value)
    return str(prompt_value)


def run_simulation(
    req: SimulateRequest,
    *,
    embedder: Any = None,
    generator: Any = None,
) -> SimulateResponse:
    started = time.perf_counter()
    trace: list[TraceStep] = []

    embedder = embedder if embedder is not None else get_dense_embedder()

    if generator is None:
        provider_name, base_url, api_key, model_name = resolve_provider(req.provider, req.model)
        generator = ChatTextGenerator(
            provider=provider_name,
            base_url=base_url,
            api_key=api_key,
            model_name=model_name,
            temperature=req.temperature,
            max_tokens=req.max_tokens,
        )
    else:
        provider_name = getattr(generator, "provider", req.provider or "custom")
        model_name = getattr(generator, "model_name", req.model or "custom")

    flash_config = build_flashrag_config(
        provider=provider_name,
        base_url=None,
        api_key="not-needed",
        model_name=model_name,
        top_k=req.top_k,
        temperature=req.temperature,
        max_tokens=req.max_tokens,
    )
    prompt_template = PromptTemplate(
        flash_config,
        system_prompt=(
            "Answer the question concisely using only the provided context passages. "
            "If the context lacks the answer, state that clearly.\n\n"
            "Context:\n{reference}"
        ),
        user_prompt="Question: {question}",
    )

    # 1. Prepare candidate chunks (custom text -> Qdrant if requested -> fallback sample corpus)
    docs: list[dict[str, Any]] | None = None
    if req.document_text and req.document_text.strip():
        docs = chunk_document(
            req.document_text,
            chunk_size=req.chunk_size,
            chunk_overlap=req.chunk_overlap,
            source="custom-input",
        )
        trace.append(
            TraceStep(
                step="chunk",
                detail=f"Split input document into {len(docs)} chunks (size={req.chunk_size}, overlap={req.chunk_overlap}).",
            )
        )
    elif req.use_qdrant:
        import numpy as np

        q_vec = np.asarray(list(embedder.embed([req.query])), dtype=np.float32)[0]
        collection = req.qdrant_collection or _DEFAULT_COLLECTION
        qdrant_docs = _try_qdrant_chunks(q_vec, collection=collection)
        if qdrant_docs:
            docs = qdrant_docs
            trace.append(
                TraceStep(
                    step="qdrant",
                    detail=f"Loaded {len(docs)} candidate chunks from Qdrant collection '{collection}'.",
                )
            )
        else:
            trace.append(
                TraceStep(
                    step="qdrant",
                    status="skipped",
                    detail=f"Qdrant collection '{collection}' unavailable; falling back to local PEP corpus.",
                )
            )

    if docs is None:
        raw_text, source_name = load_default_corpus_text()
        docs = chunk_document(
            raw_text,
            chunk_size=req.chunk_size,
            chunk_overlap=req.chunk_overlap,
            source=source_name,
        )
        trace.append(
            TraceStep(
                step="chunk",
                detail=f"Split default corpus ({source_name}) into {len(docs)} chunks (size={req.chunk_size}, overlap={req.chunk_overlap}).",
            )
        )

    # 2. Execute selected FlashRAG-backed strategy
    mode = "hybrid" if req.strategy in ("hybrid", "self_rag") else "dense"
    retriever = InMemoryFlashRetriever(docs=docs, embedder=embedder, mode=mode, top_k=req.top_k)

    dataset = _make_dataset(req.query)
    prompt_preview = ""
    answer = ""

    if req.strategy in ("naive", "hybrid"):
        pipeline = SequentialPipeline(
            flash_config,
            prompt_template=prompt_template,
            retriever=retriever,
            generator=generator,
        )
        out_dataset = pipeline.run(dataset, do_eval=False)
        item = out_dataset[0]
        answer = item.pred
        prompt_preview = _format_prompt_preview(item.prompt)
        trace.append(
            TraceStep(
                step="retrieve",
                detail=f"FlashRAG SequentialPipeline ({mode}) selected top {min(req.top_k, len(docs))} chunks.",
            )
        )
        trace.append(
            TraceStep(
                step="generate",
                detail=f"Generated answer via {provider_name}/{model_name}.",
            )
        )

    elif req.strategy == "adaptive":
        route_prompt = (
            "Classify whether this question needs document retrieval. "
            "Reply with exactly one word: DIRECT (general knowledge/greeting), SINGLE (single lookup), or MULTI (complex/comparative).\n"
            f"Question: {req.query}"
        )
        route_raw = generator.generate([route_prompt])[0].strip().upper()
        route = "DIRECT" if "DIRECT" in route_raw else ("MULTI" if "MULTI" in route_raw else "SINGLE")
        trace.append(TraceStep(step="route", detail=f"Adaptive-RAG router classified query as {route}."))

        if route == "DIRECT":
            retriever.batch_search([req.query], num=req.top_k, return_score=True)
            direct_prompt = prompt_template.get_string(question=req.query, retrieval_result=[])
            prompt_preview = _format_prompt_preview(direct_prompt)
            answer = generator.generate([direct_prompt])[0]
            trace.append(
                TraceStep(
                    step="retrieve",
                    status="skipped",
                    detail="Bypassed retrieval for DIRECT query (still computed chunk map for inspection).",
                )
            )
        else:
            if route == "MULTI":
                retriever.mode = "hybrid"
                rewrite_prompt = (
                    "Rewrite this question into a concise keyword-rich search query (max 15 words). "
                    f"Question: {req.query}"
                )
                search_query = generator.generate([rewrite_prompt])[0].strip() or req.query
                trace.append(TraceStep(step="rewrite", detail=f"Rewrote query for multi-step hybrid search: {search_query!r}"))
            else:
                search_query = req.query

            pipeline = SequentialPipeline(
                flash_config,
                prompt_template=prompt_template,
                retriever=retriever,
                generator=generator,
            )
            out_dataset = pipeline.run(_make_dataset(search_query), do_eval=False)
            item = out_dataset[0]
            answer = item.pred
            prompt_preview = _format_prompt_preview(item.prompt)
            trace.append(
                TraceStep(
                    step="retrieve",
                    detail=f"Adaptive-RAG ({retriever.mode}) retrieved top {min(req.top_k, len(docs))} chunks.",
                )
            )
        trace.append(TraceStep(step="generate", detail=f"Generated answer via {provider_name}/{model_name}."))

    else:  # self_rag
        results, _ = retriever.batch_search([req.query], num=req.top_k, return_score=True)
        candidates = results[0]

        kept: list[dict[str, Any]] = []
        for c in candidates:
            grade_prompt = (
                "Is the following passage relevant to answering the question? Reply YES or NO.\n"
                f"Question: {req.query}\nPassage: {c['contents']}"
            )
            verdict = generator.generate([grade_prompt])[0].strip().upper()
            if "NO" not in verdict:
                kept.append(c)

        trace.append(
            TraceStep(
                step="grade_relevance",
                detail=f"Self-RAG kept {len(kept)}/{len(candidates)} retrieved passages as relevant.",
            )
        )

        used_docs = kept or candidates
        prompt_obj = prompt_template.get_string(question=req.query, retrieval_result=used_docs)
        prompt_preview = _format_prompt_preview(prompt_obj)
        answer = generator.generate([prompt_obj])[0]

        support_prompt = (
            "Is the answer fully supported by the context? Reply SUPPORTED or UNSUPPORTED.\n"
            f"Context: {' '.join(d['contents'] for d in used_docs)}\nAnswer: {answer}"
        )
        support_verdict = generator.generate([support_prompt])[0].strip().upper()
        if "UNSUPPORTED" in support_verdict:
            retry_q = f"{req.query} key details"
            retry_results, _ = retriever.batch_search([retry_q], num=req.top_k, return_score=True)
            retry_prompt = prompt_template.get_string(question=req.query, retrieval_result=retry_results[0])
            prompt_preview = _format_prompt_preview(retry_prompt)
            answer = generator.generate([retry_prompt])[0]
            trace.append(
                TraceStep(
                    step="self_critique",
                    status="retried",
                    detail="Initial draft flagged UNSUPPORTED; re-retrieved and regenerated.",
                )
            )
        else:
            trace.append(
                TraceStep(
                    step="self_critique",
                    detail="Self-RAG grounding check: SUPPORTED.",
                )
            )

    # 3. Build unified chunk scores + UMAP 2D projection
    assert retriever.last_query_vec is not None
    assert retriever.last_chunk_vecs is not None
    assert retriever.last_final_scores is not None
    assert retriever.last_dense_scores is not None
    assert retriever.last_bm25_scores is not None

    top_order = retriever.last_final_scores.argsort()[::-1][: min(req.top_k, len(docs))]
    retrieved_indices = {int(i) for i in top_order}

    chunk_items = build_chunk_items(
        docs,
        final_scores=retriever.last_final_scores,
        dense_scores=retriever.last_dense_scores,
        bm25_scores=retriever.last_bm25_scores,
        retrieved_indices=retrieved_indices,
    )
    retrieved_chunks = [chunk_items[int(i)] for i in top_order]
    umap_data = compute_umap_2d(
        retriever.last_query_vec,
        retriever.last_chunk_vecs,
        retrieved_indices=retrieved_indices,
        scores=retriever.last_final_scores,
    )

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    return SimulateResponse(
        strategy=req.strategy,
        query=req.query,
        answer=answer,
        prompt=prompt_preview,
        chunks=chunk_items,
        retrieved_chunks=retrieved_chunks,
        umap=umap_data,
        trace=trace,
        provider_used=provider_name,
        model_used=model_name,
        latency_ms=elapsed_ms,
    )
