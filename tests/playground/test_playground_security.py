"""Security, Qdrant Cloud wiring, rate-limit, and cache hardening tests for Playground."""

from __future__ import annotations

import asyncio
import importlib.util
from pathlib import Path
import sys
import types
from types import SimpleNamespace
from typing import Any

import httpx
from langchain_core.documents import Document
from pydantic import BaseModel
import pytest

from archagenticrag.playground import corpus as corpus_mod
from archagenticrag.playground import graph_rag as graph_rag_mod
from archagenticrag.playground.providers import redact_secrets
from archagenticrag.playground import security as security_mod
from archagenticrag.playground import server as server_mod
from archagenticrag.playground.schemas import (
    CompareRequest,
    PlaygroundRequest,
    PlaygroundResponse,
)
from archagenticrag.providers import ProviderError


def _asgi_request(method: str, path: str, **kwargs: Any) -> httpx.Response:
    async def _call() -> httpx.Response:
        transport = httpx.ASGITransport(app=server_mod.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(method, path, **kwargs)

    return asyncio.run(_call())


@pytest.fixture(autouse=True)
def _clean_security_state(monkeypatch):
    for var in (
        "PLAYGROUND_ENV",
        "APP_ENV",
        "ENVIRONMENT",
        "PLAYGROUND_API_TOKEN",
        "PLAYGROUND_RATE_LIMIT_RPM",
        "PLAYGROUND_TRUST_PROXY",
        "PLAYGROUND_MAX_BODY_BYTES",
        "PLAYGROUND_CACHE_DIR",
        "PLAYGROUND_MAX_CACHE_ENTRIES",
        "RENDER",
        "QDRANT_URL",
        "QDRANT_API_KEY",
        "QDRANT_COLLECTION",
        "SIMULATOR_CORS_ORIGINS",
    ):
        monkeypatch.delenv(var, raising=False)
    security_mod.reset_rate_limiter()
    yield
    security_mod.reset_rate_limiter()


# ── 1. Secret Redaction Tests ─────────────────────────────────────────────────

def test_redact_secrets_scrubs_nvapi_and_all_provider_prefixes(monkeypatch):
    tokens = [
        "nvapi-" + "AbCdEf1234567890_xyz",
        "gsk_" + "AbCdEf1234567890",
        "AIza" + "SyAbCdEf1234567890",
        "sk-or-v1-" + "0123456789abcdef",
        "sk-ant-" + "0123456789abcdef",
        "sk-" + "proj1234567890abcdef",
        "xai-" + "0123456789abcdef",
        "csk-" + "0123456789abcdef",
    ]
    for tok in tokens:
        scrubbed = redact_secrets(f"Provider rejected key {tok} during request.")
        assert tok not in scrubbed
        assert scrubbed == "Provider rejected key [REDACTED] during request."

    # Prefix-preserving patterns still keep safe prefix and scrub secret payload (incl. base64 chars)
    bearer_msg = redact_secrets("Header Authorization: Bearer super.secret+jwt/token==123")
    assert "super.secret+jwt/token==123" not in bearer_msg
    assert "Bearer [REDACTED]" in bearer_msg

    qs_msg = redact_secrets("GET https://example.com/v1?api_key=mysecretkey123&token=tok987654")
    assert "mysecretkey123" not in qs_msg
    assert "tok987654" not in qs_msg
    assert "?api_key=[REDACTED]" in qs_msg
    assert "&token=[REDACTED]" in qs_msg

    # Env var redaction + unrelated text preservation + max_len truncation
    env_secret = "custom_secret_value_998877"
    monkeypatch.setenv("CUSTOM_SERVICE_SECRET", env_secret)
    msg = redact_secrets(f"Upstream timeout after 45s using {env_secret} on model llama-3.3.")
    assert env_secret not in msg
    assert "Upstream timeout after 45s using [REDACTED] on model llama-3.3." == msg

    long_msg = redact_secrets("safe-text-" * 60, max_len=50)
    assert len(long_msg) == 50
    assert long_msg.endswith("...")


# ── 2. Qdrant Cloud Wiring & Cache Sizing Tests ───────────────────────────────

def test_qdrant_probe_and_open_pass_api_key_only_when_configured(monkeypatch):
    calls: list[dict[str, Any]] = []

    class _FakeQdrantClient:
        def __init__(self, **kwargs: Any) -> None:
            calls.append(kwargs)

        def get_collections(self):
            return SimpleNamespace(collections=[SimpleNamespace(name="cloud_col")])

        def close(self) -> None:
            pass

    monkeypatch.setitem(sys.modules, "qdrant_client", SimpleNamespace(QdrantClient=_FakeQdrantClient))
    monkeypatch.setattr(corpus_mod, "get_cached_embeddings", lambda _m: object())
    monkeypatch.setattr(corpus_mod, "embedding_dimension", lambda _e: 384)
    monkeypatch.setattr(corpus_mod, "open_store", lambda c, s, e, sp: ("store", {"ok": True}))

    # Unset QDRANT_API_KEY -> api_key kwarg omitted; defaults used
    ok, cols = corpus_mod.probe_qdrant_server()
    assert ok is True
    assert cols == ["cloud_col"]
    assert calls[-1] == {"url": "http://localhost:6333", "timeout": 1.5}
    assert "api_key" not in calls[-1]

    corpus_mod.open_qdrant_readonly(
        collection=corpus_mod.get_qdrant_collection(),
        embedding_model="BAAI/bge-small-en-v1.5",
        chunk_max_tokens=480,
        mode="dense",
        provider="groq",
        model="openai/gpt-oss-120b",
        top_k=4,
    )
    assert calls[-1] == {"url": "http://localhost:6333", "timeout": 5.0}
    assert "api_key" not in calls[-1]

    # Empty whitespace QDRANT_API_KEY -> still omitted
    monkeypatch.setenv("QDRANT_API_KEY", "   ")
    corpus_mod.probe_qdrant_server()
    assert "api_key" not in calls[-1]

    # Dynamic QDRANT_URL / QDRANT_COLLECTION / QDRANT_API_KEY
    monkeypatch.setenv("QDRANT_URL", "https://cluster.qdrant.io:6333")
    monkeypatch.setenv("QDRANT_COLLECTION", "peps_cloud_v2")
    monkeypatch.setenv("QDRANT_API_KEY", "qdrant-cloud-secret-12345")

    assert corpus_mod.get_qdrant_url() == "https://cluster.qdrant.io:6333"
    assert corpus_mod.get_qdrant_collection() == "peps_cloud_v2"
    assert corpus_mod.get_qdrant_api_key() == "qdrant-cloud-secret-12345"

    ok2, _ = corpus_mod.probe_qdrant_server()
    assert ok2 is True
    assert calls[-1] == {
        "url": "https://cluster.qdrant.io:6333",
        "timeout": 1.5,
        "api_key": "qdrant-cloud-secret-12345",
    }

    corpus_mod.open_qdrant_readonly(
        collection=corpus_mod.get_qdrant_collection(),
        embedding_model="BAAI/bge-small-en-v1.5",
        chunk_max_tokens=480,
        mode="dense",
        provider="groq",
        model="openai/gpt-oss-120b",
        top_k=4,
    )
    assert calls[-1] == {
        "url": "https://cluster.qdrant.io:6333",
        "timeout": 5.0,
        "api_key": "qdrant-cloud-secret-12345",
    }


def test_qdrant_error_sanitization_hides_api_key(monkeypatch):
    secret_key = "qdrant_super_secret_token_9876"
    monkeypatch.setenv("QDRANT_URL", "https://cluster.qdrant.io:6333")
    monkeypatch.setenv("QDRANT_API_KEY", secret_key)

    class _FailingQdrantClient:
        def __init__(self, **kwargs: Any) -> None:
            pass

        def get_collections(self):
            raise RuntimeError(f"HTTP 429 Too Many Requests with key {secret_key}")

        def close(self) -> None:
            pass

    monkeypatch.setitem(sys.modules, "qdrant_client", SimpleNamespace(QdrantClient=_FailingQdrantClient))
    ok, cols = corpus_mod.probe_qdrant_server()
    assert ok is False
    assert cols == []

    class _OpeningFailsClient:
        def __init__(self, **kwargs: Any) -> None:
            raise RuntimeError(f"Connection refused for https://user:{secret_key}@cluster.qdrant.io:6333")

    monkeypatch.setitem(sys.modules, "qdrant_client", SimpleNamespace(QdrantClient=_OpeningFailsClient))
    with pytest.raises(RuntimeError) as exc_info:
        corpus_mod.open_qdrant_readonly(
            collection="peps_v1_bge_small_docling_480",
            embedding_model="BAAI/bge-small-en-v1.5",
            chunk_max_tokens=480,
            mode="dense",
            provider="groq",
            model="openai/gpt-oss-120b",
            top_k=4,
        )
    assert secret_key not in str(exc_info.value)


def test_max_cache_entries_env_and_render_defaults(monkeypatch):
    assert corpus_mod.get_max_cache_entries() == 8

    monkeypatch.setenv("RENDER", "true")
    assert corpus_mod.get_max_cache_entries() == 2

    monkeypatch.delenv("RENDER")
    monkeypatch.setenv("PLAYGROUND_ENV", "production")
    assert corpus_mod.get_max_cache_entries() == 2

    monkeypatch.setenv("PLAYGROUND_MAX_CACHE_ENTRIES", "4")
    assert corpus_mod.get_max_cache_entries() == 4


# ── 3. Auth, Lifespan Fail-Closed, /health & /health/ready, CORS ──────────────

def test_production_lifespan_requires_16_char_token(monkeypatch):
    monkeypatch.setenv("PLAYGROUND_ENV", "production")

    async def _enter_lifespan():
        async with server_mod.app.router.lifespan_context(server_mod.app):
            pass

    # Missing token -> RuntimeError
    with pytest.raises(RuntimeError, match="PLAYGROUND_API_TOKEN"):
        asyncio.run(_enter_lifespan())

    # Too short token -> RuntimeError
    monkeypatch.setenv("PLAYGROUND_API_TOKEN", "short-token")
    with pytest.raises(RuntimeError, match="16"):
        asyncio.run(_enter_lifespan())

    # Valid >= 16 char token -> succeeds
    monkeypatch.setenv("PLAYGROUND_API_TOKEN", "valid-prod-token-123456")
    asyncio.run(_enter_lifespan())


def test_auth_optional_in_dev_enforced_when_set_or_in_prod(monkeypatch):
    monkeypatch.setattr(server_mod, "probe_qdrant_server", lambda: (False, []))
    monkeypatch.setattr(server_mod, "list_cached_graphs", lambda: [])

    # Dev without token: endpoints accessible
    assert _asgi_request("GET", "/api/playground/meta").status_code == 200
    assert _asgi_request("GET", "/api/pipelines").status_code == 200

    # Production without token: /health stays public, protected routes fail closed (503)
    monkeypatch.setenv("PLAYGROUND_ENV", "production")
    health = _asgi_request("GET", "/health")
    assert health.status_code == 200
    assert health.json()["auth_required"] is True
    assert health.json()["environment"] == "production"

    assert _asgi_request("GET", "/api/playground/meta").status_code == 503
    assert _asgi_request("GET", "/health/ready").status_code == 503

    # Token set -> 401 missing, 403 wrong, 200 valid (X-Playground-Token & Bearer)
    token = "prod-secret-token-abcdef1234"
    monkeypatch.setenv("PLAYGROUND_API_TOKEN", token)

    r_missing = _asgi_request("GET", "/api/playground/meta")
    assert r_missing.status_code == 401
    assert token not in r_missing.text

    wrong_tok = "wrong-token-000000000000"
    r_wrong = _asgi_request("GET", "/api/playground/meta", headers={"X-Playground-Token": wrong_tok})
    assert r_wrong.status_code == 403
    assert wrong_tok not in r_wrong.text
    assert token not in r_wrong.text

    r_x = _asgi_request("GET", "/api/playground/meta", headers={"X-Playground-Token": token})
    assert r_x.status_code == 200

    r_bearer = _asgi_request("GET", "/api/pipelines", headers={"Authorization": f"Bearer {token}"})
    assert r_bearer.status_code == 200

    r_graph_status = _asgi_request("GET", "/api/playground/graph/status")
    assert r_graph_status.status_code == 401


def test_health_ready_and_cors_wildcard_rejection(monkeypatch):
    # Default dev without Qdrant configured skips Qdrant probe
    r_ready = _asgi_request("GET", "/health/ready")
    assert r_ready.status_code == 200
    body = r_ready.json()
    assert body["qdrant_checked"] is False
    assert body["qdrant_ok"] is None

    # ?check_qdrant=true runs non-destructive probe without exposing URLs or keys
    monkeypatch.setenv("QDRANT_URL", "https://secret-host.qdrant.io:6333")
    monkeypatch.setenv("QDRANT_API_KEY", "qdrant-secret-key-999")
    monkeypatch.setattr(server_mod, "probe_qdrant_server", lambda: (True, ["secret_col"]))
    r_checked = _asgi_request("GET", "/health/ready?check_qdrant=true")
    assert r_checked.status_code == 200
    assert r_checked.json()["qdrant_checked"] is True
    assert r_checked.json()["qdrant_ok"] is True
    assert "secret-host" not in r_checked.text
    assert "qdrant-secret-key-999" not in r_checked.text

    # Unreachable configured Qdrant -> 503 not_ready
    monkeypatch.setattr(server_mod, "probe_qdrant_server", lambda: (False, []))
    r_down = _asgi_request("GET", "/health/ready")
    assert r_down.status_code == 503
    assert r_down.json()["status"] == "not_ready"

    # CORS origins: preserves dev default, strips '*' when auth enabled or in production
    assert security_mod.get_cors_origins() == ["http://localhost:3000", "http://127.0.0.1:3000"]
    monkeypatch.setenv("SIMULATOR_CORS_ORIGINS", "*, https://app.example.com")
    monkeypatch.setenv("PLAYGROUND_API_TOKEN", "dev-auth-token-123456")
    assert security_mod.get_cors_origins() == ["https://app.example.com"]


# ── 4. Sliding-Window Rate Limiting Tests ─────────────────────────────────────

def test_rate_limiter_returns_429_and_retry_after_on_run_compare_and_graph_index(monkeypatch, tmp_path):
    monkeypatch.setenv("PLAYGROUND_RATE_LIMIT_RPM", "2")
    monkeypatch.setenv("PLAYGROUND_CACHE_DIR", str(tmp_path))

    def _ok_run(req: PlaygroundRequest) -> PlaygroundResponse:
        return PlaygroundResponse(strategy=req.strategy, strategy_name="Naive RAG", query=req.query, answer="ok")

    monkeypatch.setattr(server_mod, "run_strategy", _ok_run)
    monkeypatch.setattr(
        server_mod,
        "compare_strategies",
        lambda req: {
            "query": req.query,
            "corpus_label": "Demo",
            "embedding_model": req.embedding_model,
            "provider_used": "groq",
            "model_used": "m",
            "top_k": req.top_k,
            "shared_settings_note": "same",
            "rows": [],
            "results": [],
        },
    )

    run_payload = {"query": "What is PEP 20?", "strategy": "naive", "corpus_mode": "custom", "document_text": "PEP 20 Zen."}
    assert _asgi_request("POST", "/api/playground/run", json=run_payload).status_code == 200
    assert _asgi_request("POST", "/api/playground/run", json=run_payload).status_code == 200
    r_429 = _asgi_request("POST", "/api/playground/run", json=run_payload)
    assert r_429.status_code == 429
    assert int(r_429.headers["Retry-After"]) >= 1

    cmp_payload = {"query": "What is PEP 20?", "strategies": ["naive"], "corpus_mode": "custom", "document_text": "PEP 20 Zen."}
    assert _asgi_request("POST", "/api/playground/compare", json=cmp_payload).status_code == 200
    assert _asgi_request("POST", "/api/playground/compare", json=cmp_payload).status_code == 200
    cmp_429 = _asgi_request("POST", "/api/playground/compare", json=cmp_payload)
    assert cmp_429.status_code == 429
    assert int(cmp_429.headers["Retry-After"]) >= 1

    gi_payload = {"corpus_mode": "custom", "document_text": "PEP 518 specifies pyproject.toml.", "extractor": "heuristic"}
    assert _asgi_request("POST", "/api/playground/graph/index", json=gi_payload).status_code == 200
    assert _asgi_request("POST", "/api/playground/graph/index", json=gi_payload).status_code == 200
    gi_429 = _asgi_request("POST", "/api/playground/graph/index", json=gi_payload)
    assert gi_429.status_code == 429
    assert int(gi_429.headers["Retry-After"]) >= 1


def test_rate_limiter_trust_proxy_handling(monkeypatch):
    monkeypatch.setenv("PLAYGROUND_RATE_LIMIT_RPM", "1")
    monkeypatch.setattr(
        server_mod,
        "run_strategy",
        lambda req: PlaygroundResponse(strategy=req.strategy, strategy_name="Naive", query=req.query, answer="ok"),
    )
    payload = {"query": "What is PEP 20?", "strategy": "naive", "corpus_mode": "custom", "document_text": "PEP 20 Zen."}

    # Without PLAYGROUND_TRUST_PROXY, spoofed X-Forwarded-For does NOT bypass limit
    assert _asgi_request("POST", "/api/playground/run", json=payload, headers={"X-Forwarded-For": "1.1.1.1"}).status_code == 200
    assert _asgi_request("POST", "/api/playground/run", json=payload, headers={"X-Forwarded-For": "2.2.2.2"}).status_code == 429

    # With PLAYGROUND_TRUST_PROXY=1, distinct client IPs have separate buckets
    security_mod.reset_rate_limiter()
    monkeypatch.setenv("PLAYGROUND_TRUST_PROXY", "1")
    assert _asgi_request("POST", "/api/playground/run", json=payload, headers={"X-Forwarded-For": "1.1.1.1"}).status_code == 200
    assert _asgi_request("POST", "/api/playground/run", json=payload, headers={"X-Forwarded-For": "2.2.2.2"}).status_code == 200


# ── 5. Body-Size Limit & Request Schema Validation ────────────────────────────

def test_body_size_limit_returns_413_and_schema_bounds(monkeypatch):
    monkeypatch.setenv("PLAYGROUND_MAX_BODY_BYTES", "256")
    oversized = {
        "query": "What is PEP 518?",
        "strategy": "naive",
        "corpus_mode": "custom",
        "document_text": "A" * 500,
    }
    resp = _asgi_request("POST", "/api/playground/run", json=oversized)
    assert resp.status_code == 413

    # Also verify schema validation bounds (extra="forbid", compare <= 5, document_text <= 100k)
    monkeypatch.delenv("PLAYGROUND_MAX_BODY_BYTES")
    r_extra = _asgi_request("POST", "/api/playground/run", json={"query": "hi", "unexpected_field": 1})
    assert r_extra.status_code == 422

    r_too_many = _asgi_request(
        "POST",
        "/api/playground/compare",
        json={"query": "hi", "strategies": ["naive", "advanced", "modular", "graph", "agentic", "naive"]},
    )
    assert r_too_many.status_code == 422

    with pytest.raises(ValueError):
        CompareRequest(query="hi", strategies=["naive"] * 6)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        PlaygroundRequest(query="hi", corpus_mode="custom", document_text="x" * 100_001)


# ── 6. Graph Cache Dir Override & Read-Only Fallback ──────────────────────────

def test_graph_cache_dir_env_and_readonly_fallback(monkeypatch, tmp_path):
    assert graph_rag_mod.get_graph_cache_dir() == graph_rag_mod.GRAPH_CACHE_DIR

    custom_cache = tmp_path / "pg_cache"
    monkeypatch.setenv("PLAYGROUND_CACHE_DIR", str(custom_cache))
    assert graph_rag_mod.get_graph_cache_dir() == custom_cache / "graphs"

    docs = [Document(page_content="PEP 518 specifies pyproject.toml.", metadata={"chunk_id": "p#0", "doc_id": "pep-0518"})]
    g1, meta1, hit1 = graph_rag_mod.build_or_load_graph(
        documents=docs, corpus_key="ro_test", max_chunks=1, extractor="heuristic"
    )
    assert hit1 is False
    assert g1.number_of_nodes() > 0
    assert (custom_cache / "graphs" / f"{meta1['cache_key']}.json").exists()

    # Simulate read-only container layer by failing _write_json_atomic on primary dir
    ro_dir = tmp_path / "ro_cache" / "graphs"
    fb_dir = tmp_path / "fallback_tmp" / "graphs"
    monkeypatch.setattr(graph_rag_mod, "_fallback_graph_cache_dir", lambda: fb_dir)

    orig_write = graph_rag_mod._write_json_atomic

    def _fail_ro(target_dir: Path, cache_key: str, payload: dict[str, Any]) -> None:
        if target_dir == ro_dir:
            raise PermissionError("Read-only file system")
        orig_write(target_dir, cache_key, payload)

    monkeypatch.setattr(graph_rag_mod, "_write_json_atomic", _fail_ro)
    g2, meta2, hit2 = graph_rag_mod.build_or_load_graph(
        documents=docs, corpus_key="ro_test_2", max_chunks=1, extractor="heuristic", cache_dir=ro_dir
    )
    assert hit2 is False
    assert g2.number_of_nodes() > 0
    assert (fb_dir / f"{meta2['cache_key']}.json").exists()
    assert any("temporary cache" in w.lower() for w in meta2["warnings"])

    # Both primary and temp fallback failing -> skips persistence without crashing
    def _fail_all(target_dir: Path, cache_key: str, payload: dict[str, Any]) -> None:
        raise OSError("Read-only everywhere")

    monkeypatch.setattr(graph_rag_mod, "_write_json_atomic", _fail_all)
    g3, meta3, hit3 = graph_rag_mod.build_or_load_graph(
        documents=docs, corpus_key="ro_test_3", max_chunks=1, extractor="heuristic", cache_dir=ro_dir
    )
    assert hit3 is False
    assert g3.number_of_nodes() > 0
    assert any("skipped" in w.lower() for w in meta3["warnings"])


# ── 7. Error Sanitization (Playground & Simulator API) ────────────────────────

def test_server_error_responses_hide_secrets_paths_and_tracebacks(monkeypatch):
    nv_key = "nvapi-" + "1234567890abcdef1234"
    secret_path = r"D:\WORK_SPACE\ArchAgenticRAG\src\secret_module.py"

    def _raise_provider(_req):
        raise ProviderError(
            f"Traceback (most recent call last):\n  File \"{secret_path}\", line 10\nAuth failed with {nv_key}"
        )

    monkeypatch.setattr(server_mod, "run_strategy", _raise_provider)
    payload = {"query": "What is PEP 20?", "strategy": "naive", "corpus_mode": "custom", "document_text": "PEP 20 Zen."}
    r400 = _asgi_request("POST", "/api/playground/run", json=payload)
    assert r400.status_code == 400
    detail = r400.json()["detail"]
    assert nv_key not in detail
    assert "D:\\WORK_SPACE" not in detail
    assert "Traceback" not in detail

    def _raise_internal(_req):
        raise RuntimeError(f"Crash at /app/src/internal.py with key {nv_key}")

    monkeypatch.setattr(server_mod, "run_strategy", _raise_internal)
    r500 = _asgi_request("POST", "/api/playground/run", json=payload)
    assert r500.status_code == 500
    assert nv_key not in r500.text
    assert "/app/src/internal.py" not in r500.text


def test_simulator_api_redact_error_scrubs_keys_and_traces(monkeypatch):
    fake_pipelines = types.ModuleType("app.pipelines")
    fake_pipelines.PIPELINES = []
    fake_pipelines.run_simulation = lambda _req: None

    class _DummyModel(BaseModel):
        pass

    fake_schemas = types.ModuleType("app.schemas")
    fake_schemas.PipelineInfo = _DummyModel
    fake_schemas.SimulateRequest = _DummyModel
    fake_schemas.SimulateResponse = _DummyModel

    monkeypatch.setitem(sys.modules, "app", types.ModuleType("app"))
    monkeypatch.setitem(sys.modules, "app.pipelines", fake_pipelines)
    monkeypatch.setitem(sys.modules, "app.schemas", fake_schemas)

    sim_main_path = Path(__file__).resolve().parents[2] / "simulator-api" / "app" / "main.py"
    spec = importlib.util.spec_from_file_location("sim_api_main_test", sim_main_path)
    assert spec is not None and spec.loader is not None
    sim_mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sim_mod)

    nv_key = "nvapi-" + "1234567890abcdef"
    gsk_key = "gsk_" + "1234567890abcdef"
    err = RuntimeError(
        f"Traceback (most recent call last):\n  File 'x.py'\nFailed {nv_key} and {gsk_key} and Bearer tok.val?api_key=abc"
    )
    redacted = sim_mod._redact_error(err)
    assert nv_key not in redacted
    assert gsk_key not in redacted
    assert "tok.val" not in redacted
    assert "abc" not in redacted
    assert "Traceback" not in redacted
