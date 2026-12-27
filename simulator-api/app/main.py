"""Minimal FastAPI server wrapping RUC-NLPIR/FlashRAG for the RAG Simulator UI."""

from __future__ import annotations

import logging
import os
import re

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.pipelines import PIPELINES, run_simulation
from app.schemas import PipelineInfo, SimulateRequest, SimulateResponse

_LOGGER = logging.getLogger("archagenticrag.simulator_api")

_FULL_SECRET_PATTERNS = (
    re.compile(r"\b(gsk_[A-Za-z0-9_-]{8,})"),
    re.compile(r"\b(AIza[0-9A-Za-z_-]{12,})"),
    re.compile(r"\b(sk-or-v1-[A-Za-z0-9_-]{12,})"),
    re.compile(r"\b(sk-ant-[A-Za-z0-9_-]{12,})"),
    re.compile(r"\b(sk-[A-Za-z0-9_-]{12,})"),
    re.compile(r"\b(nvapi-[A-Za-z0-9_-]{12,})"),
    re.compile(r"\b(xai-[A-Za-z0-9_-]{12,})"),
    re.compile(r"\b(csk-[A-Za-z0-9_-]{12,})"),
)
_PREFIX_SECRET_PATTERNS = (
    re.compile(r"(Bearer\s+)[A-Za-z0-9._-]+", re.IGNORECASE),
    re.compile(r"([?&](?:api[_-]?key|key|token)=)[^&\s'\"]+", re.IGNORECASE),
)
_SECRET_ENV_RE = re.compile(r"(?:KEY|TOKEN|SECRET|PASSWORD)$", re.IGNORECASE)


def _redact_error(exc: BaseException, max_len: int = 320) -> str:
    """Scrub provider credentials and excessive tracebacks from simulator error responses."""
    s = str(exc or "")
    if "Traceback (most recent call last):" in s:
        lines = [line.strip() for line in s.splitlines() if line.strip()]
        s = lines[-1] if lines else "Simulation request failed."
    s = re.sub(r"\s+", " ", s).strip()
    for pat in _FULL_SECRET_PATTERNS:
        s = pat.sub("[REDACTED]", s)
    for pat in _PREFIX_SECRET_PATTERNS:
        s = pat.sub(r"\1[REDACTED]", s)
    for env_name, env_val in os.environ.items():
        if _SECRET_ENV_RE.search(env_name) and env_val and len(env_val) >= 8 and env_val in s:
            s = s.replace(env_val, "[REDACTED]")
    if len(s) > max_len:
        s = s[: max_len - 3] + "..."
    return s or "Simulation request failed."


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
        detail = _redact_error(exc)
        _LOGGER.warning("Simulator validation error: %s", detail)
        raise HTTPException(status_code=400, detail=detail) from exc
    except RuntimeError as exc:
        detail = _redact_error(exc)
        _LOGGER.warning("Simulator runtime error: %s", detail)
        raise HTTPException(status_code=503, detail=detail) from exc
    except Exception as exc:
        _LOGGER.error("Simulator internal error (%s): %s", type(exc).__name__, _redact_error(exc))
        raise HTTPException(status_code=500, detail="Simulation failed due to an internal error.") from exc


def get_app() -> FastAPI:
    return app
