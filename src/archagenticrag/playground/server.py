"""FastAPI HTTP server for the ArchAgenticRAG Five-Architecture RAG Playground.

Runs in the root ``.venv`` so it reuses ``src/archagenticrag/`` directly with zero
duplication of ingestion, retrieval, providers, or ir-measures evaluation.

Run:
    .venv/Scripts/uvicorn archagenticrag.playground.server:app --reload --port 8000
"""

from __future__ import annotations

import os
import time

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from archagenticrag.playground.corpus import (
    SUPPORTED_EMBEDDING_MODELS,
    SUPPORTED_RERANKER_MODELS,
    _DEFAULT_COLLECTION,
    list_corpus_docs,
    load_corpus_documents,
    load_demo_questions,
    probe_qdrant_server,
)
from archagenticrag.playground.graph_rag import build_or_load_graph, list_cached_graphs
from archagenticrag.playground.providers import (
    BudgetAndUsageCallback,
    build_playground_llm,
    list_configured_providers,
    loaded_pricing_count,
    redact_secrets,
    resolve_selected_provider,
)
from archagenticrag.playground.schemas import (
    CompareRequest,
    CompareResponse,
    GraphIndexRequest,
    GraphIndexResponse,
    GraphPayload,
    PlaygroundMetaResponse,
    PlaygroundRequest,
    PlaygroundResponse,
)
from archagenticrag.playground.strategies import (
    STRATEGY_CATALOG,
    compare_strategies,
    get_modular_options,
    run_strategy,
)
from archagenticrag.providers import ProviderError

app = FastAPI(
    title="ArchAgenticRAG Playground API",
    version="0.1.0",
    description="Educational Five-Architecture RAG Playground reusing src/archagenticrag directly.",
)

_CORS_ORIGINS = [
    o.strip()
    for o in os.environ.get("SIMULATOR_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "archagenticrag-playground"}


@app.get("/api/playground/meta", response_model=PlaygroundMetaResponse)
def playground_meta() -> PlaygroundMetaResponse:
    qdrant_ok, collections = probe_qdrant_server()
    return PlaygroundMetaResponse(
        strategies=STRATEGY_CATALOG,
        providers=list_configured_providers(),
        embedding_models=SUPPORTED_EMBEDDING_MODELS,
        reranker_models=SUPPORTED_RERANKER_MODELS,
        modular_options=get_modular_options(),
        demo_questions=load_demo_questions(limit=12),
        corpus_docs=list_corpus_docs(),
        qdrant_available=qdrant_ok,
        qdrant_collections=collections,
        default_qdrant_collection=_DEFAULT_COLLECTION,
        cached_graphs=list_cached_graphs(),
        pricing_models_loaded=loaded_pricing_count(),
    )


@app.post("/api/playground/run", response_model=PlaygroundResponse)
def playground_run(req: PlaygroundRequest) -> PlaygroundResponse:
    try:
        return run_strategy(req)
    except ProviderError as exc:
        raise HTTPException(status_code=400, detail=redact_secrets(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=redact_secrets(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Playground run failed due to an internal error.") from exc


@app.post("/api/playground/compare", response_model=CompareResponse)
def playground_compare(req: CompareRequest) -> CompareResponse:
    try:
        return compare_strategies(req)
    except ProviderError as exc:
        raise HTTPException(status_code=400, detail=redact_secrets(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=redact_secrets(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Comparison failed due to an internal error.") from exc


@app.get("/api/playground/graph/status")
def graph_status() -> dict[str, object]:
    return {"cached_graphs": list_cached_graphs()}


@app.post("/api/playground/graph/index", response_model=GraphIndexResponse)
def graph_index(req: GraphIndexRequest) -> GraphIndexResponse:
    started = time.perf_counter()
    try:
        documents, corpus_label, corpus_key = load_corpus_documents(
            corpus_mode=req.corpus_mode,
            corpus_doc_ids=req.corpus_doc_ids,
            document_text=req.document_text,
            chunk_max_tokens=req.chunk_max_tokens,
        )
        llm = None
        model_used = "heuristic"
        callback = BudgetAndUsageCallback(max_calls=req.max_chunks + 2)
        if req.extractor == "llm":
            provider_id, model_id = resolve_selected_provider(req.provider, req.model)
            model_used = model_id
            llm, _ = build_playground_llm(
                provider=provider_id,
                model=model_id,
                temperature=0.0,
                max_tokens=req.max_tokens,
                timeout_s=req.timeout_s,
            )
        nx_graph, meta, cache_hit = build_or_load_graph(
            documents=documents,
            corpus_key=corpus_key,
            max_chunks=req.max_chunks,
            extractor=req.extractor,
            llm=llm,
            model_used=model_used,
            force_rebuild=req.force_rebuild,
            config={"callbacks": [callback]},
        )
        payload = GraphPayload(
            cache_key=str(meta.get("cache_key", "")),
            cache_hit=cache_hit,
            extractor=meta.get("extractor", req.extractor),
            model_used=meta.get("model_used"),
            chunks_indexed=int(meta.get("chunks_indexed", 0)),
            total_nodes=nx_graph.number_of_nodes(),
            total_edges=nx_graph.number_of_edges(),
        )
        return GraphIndexResponse(
            graph=payload,
            corpus_label=corpus_label,
            extraction_latency_ms=round((time.perf_counter() - started) * 1000, 2),
            llm_calls=callback.calls,
            warnings=list(meta.get("warnings", [])),
        )
    except ProviderError as exc:
        raise HTTPException(status_code=400, detail=redact_secrets(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=redact_secrets(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Graph indexing failed due to an internal error.") from exc


@app.get("/api/pipelines")
def legacy_pipelines():
    """Compatibility list for existing Simulator tab pointing at the same server."""
    return [
        {
            "id": s.id,
            "name": s.name,
            "description": s.description,
            "flashrag_class": ", ".join(s.uses_existing_modules),
            "retrieval_mode": s.tagline,
        }
        for s in STRATEGY_CATALOG
    ]


def get_app() -> FastAPI:
    return app
