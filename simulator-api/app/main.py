"""Minimal FastAPI server wrapping RUC-NLPIR/FlashRAG for the RAG Simulator UI."""

from __future__ import annotations

import os
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.pipelines import PIPELINES, run_simulation
from app.schemas import PipelineInfo, SimulateRequest, SimulateResponse

app = FastAPI(
    title="ArchAgenticRAG Simulator API",
    version="0.1.0",
    description="Thin FastAPI bridge wrapping RUC-NLPIR/FlashRAG pipelines and ArchAgenticRAG providers.",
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
    return {"status": "ok"}


@app.get("/api/pipelines", response_model=list[PipelineInfo])
def list_pipelines() -> list[PipelineInfo]:
    return PIPELINES


@app.post("/api/simulate", response_model=SimulateResponse)
def simulate(req: SimulateRequest) -> SimulateResponse:
    try:
        return run_simulation(req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Simulation failed due to an internal error.") from exc


def get_app() -> FastAPI:
    return app
