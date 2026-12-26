"""FastAPI HTTP server for the ArchAgenticRAG Five-Architecture RAG Playground.

Runs in the root ``.venv`` so it reuses ``src/archagenticrag/`` directly with zero
duplication of ingestion, retrieval, providers, or ir-measures evaluation.

Run:
    .venv/Scripts/uvicorn archagenticrag.playground.server:app --reload --port 8000
"""

from __future__ import annotations

from contextlib import asynccontextmanager
import logging
import os
import time
from typing import Any

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from archagenticrag.playground.corpus import (
    SUPPORTED_EMBEDDING_MODELS,
    SUPPORTED_RERANKER_MODELS,
    get_qdrant_api_key,
    get_qdrant_collection,
    get_qdrant_url,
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
from archagenticrag.playground.security import (
    BodySizeLimitMiddleware,
    get_cors_origins,
    get_environment_name,
    is_auth_required,
    rate_limit_dependency,
    require_playground_auth,
    sanitize_error_detail,
    validate_security_startup,
)
from archagenticrag.playground.strategies import (
    STRATEGY_CATALOG,
    compare_strategies,
    get_modular_options,
    run_strategy,
)
from archagenticrag.providers import ProviderError

_LOGGER = logging.getLogger("archagenticrag.playground.server")


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    validate_security_startup()
    yield


app = FastAPI(
    title="ArchAgenticRAG Playground API",
    version="0.1.0",
    description="Educational Five-Architecture RAG Playground reusing src/archagenticrag directly.",
    lifespan=_lifespan,
)

app.add_middleware(BodySizeLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_cors_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Playground-Token", "Authorization"],
)


@app.get("/health")
def health() -> dict[str, Any]:
    qdrant_configured = bool(
        os.environ.get("QDRANT_URL", "").strip()
        or get_qdrant_api_key()
    )
    return {
        "status": "ok",
        "service": "archagenticrag-playground",
        "environment": get_environment_name(),
        "auth_required": is_auth_required(),
        "qdrant_configured": qdrant_configured,
    }


@app.get("/health/ready")
def health_ready(check_qdrant: bool = False) -> JSONResponse:
    try:
        validate_security_startup()
        security_ok = True
    except RuntimeError as exc:
        _LOGGER.error("Readiness check failed security validation: %s", redact_secrets(exc))
        return JSONResponse(
            status_code=503,
            content={
                "status": "not_ready",
                "service": "archagenticrag-playground",
                "environment": get_environment_name(),
                "security_ok": False,
                "qdrant_checked": False,
                "qdrant_ok": None,
            },
        )

    qdrant_url_env = os.environ.get("QDRANT_URL", "").strip()
    qdrant_configured = bool(qdrant_url_env or get_qdrant_api_key())
    should_check_qdrant = (
        check_qdrant
        or qdrant_configured
        or get_qdrant_url() != "http://localhost:6333"
    )
    qdrant_ok: bool | None = None
    if should_check_qdrant:
        qdrant_ok, _ = probe_qdrant_server()

    ready = security_ok and (qdrant_ok is not False)
    return JSONResponse(
        status_code=200 if ready else 503,
        content={
            "status": "ready" if ready else "not_ready",
            "service": "archagenticrag-playground",
            "environment": get_environment_name(),
            "security_ok": security_ok,
            "qdrant_checked": should_check_qdrant,
            "qdrant_ok": qdrant_ok,
        },
    )


@app.get(
    "/api/playground/meta",
    response_model=PlaygroundMetaResponse,
    dependencies=[Depends(require_playground_auth)],
)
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
        default_qdrant_collection=get_qdrant_collection(),
        cached_graphs=list_cached_graphs(),
        pricing_models_loaded=loaded_pricing_count(),
    )


@app.post(
    "/api/playground/run",
    response_model=PlaygroundResponse,
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("run", 30)),
    ],
)
def playground_run(req: PlaygroundRequest) -> PlaygroundResponse:
    try:
        return run_strategy(req)
    except (ProviderError, ValueError) as exc:
        _LOGGER.warning("Playground run rejected (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=400, detail=sanitize_error_detail(exc)) from exc
    except Exception as exc:
        _LOGGER.error("Playground run failed (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=500, detail="Playground run failed due to an internal error.") from exc


@app.post(
    "/api/playground/compare",
    response_model=CompareResponse,
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("compare", 10)),
    ],
)
def playground_compare(req: CompareRequest) -> CompareResponse:
    try:
        return compare_strategies(req)
    except (ProviderError, ValueError) as exc:
        _LOGGER.warning("Playground compare rejected (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=400, detail=sanitize_error_detail(exc)) from exc
    except Exception as exc:
        _LOGGER.error("Playground compare failed (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=500, detail="Comparison failed due to an internal error.") from exc


@app.get(
    "/api/playground/graph/status",
    dependencies=[Depends(require_playground_auth)],
)
def graph_status() -> dict[str, object]:
    return {"cached_graphs": list_cached_graphs()}


@app.post(
    "/api/playground/graph/index",
    response_model=GraphIndexResponse,
    dependencies=[
        Depends(require_playground_auth),
        Depends(rate_limit_dependency("graph_index", 10)),
    ],
)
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
    except (ProviderError, ValueError) as exc:
        _LOGGER.warning("Graph index rejected (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=400, detail=sanitize_error_detail(exc)) from exc
    except Exception as exc:
        _LOGGER.error("Graph index failed (%s): %s", type(exc).__name__, redact_secrets(exc))
        raise HTTPException(status_code=500, detail="Graph indexing failed due to an internal error.") from exc


@app.get(
    "/api/pipelines",
    dependencies=[Depends(require_playground_auth)],
)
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
