"""Offline deterministic regression tests for partial-metric resume, zero-retry enforcement,
hard pre-HTTP request accounting, rate-limit header capture, pacing, and item selection.

All HTTP traffic is mocked via httpx.MockTransport: zero network calls, zero live quota used.
"""

from __future__ import annotations

import asyncio
import json
import math
from pathlib import Path
from typing import Any

import httpx
import openai
import pytest
import yaml
from ragas.llms import llm_factory

from archagenticrag.evaluation.config import JudgeConfig, load_config
from archagenticrag.evaluation.dataset import load_dataset
from archagenticrag.evaluation.metrics import MetricOutcome, RagasScorer, applicable_metrics
from archagenticrag.evaluation.persistence import read_run
from archagenticrag.evaluation.quota import (
    ACCOUNTING_INCONSISTENCY,
    PACING_NOTE,
    REQUEST_CAP_REACHED,
    SESSION_STOPPED,
    MeteredTransport,
    PacingConfig,
    RequestBudget,
    classify_quota_bucket,
    extract_error_fields,
    extract_rate_limit_headers,
    extract_usage,
    stop_reason_for_error,
)
from archagenticrag.evaluation.resume import ResumeError, failed_metrics, pending, resume_evaluation
from archagenticrag.provider_fallback import (
    FailureType,
    classify_status,
    collect_provider_calls,
    is_daily_quota,
    retry_after_seconds,
)
from archagenticrag.providers import async_client

from .conftest import BASELINE_CONFIG, GOLDEN_PATH
from .test_resume import QuotaScorer, _items
from .test_runner import FakeScorer, _run, fake_target

REPO_ROOT = Path(__file__).resolve().parents[2]
EXP02_RUN = REPO_ROOT / "eval" / "results" / "20261027T180058Z-exp02-hybrid-bm25-690aff0c-85de18"
BASELINE_RUN = REPO_ROOT / "eval" / "results" / "20261001T173531Z-baseline-basic-rag-63bf3b5f-6227d9"

GROQ_KEY = "gq-test-fake-0001"
GEMINI_KEY = "gm-test-fake-0002"

OTPM_BODY = {
    "error": {
        "message": (
            "Request too large for model `qwen/qwen3.8-27b` in organization `org_test` service tier `on_demand` "
            "on output tokens per minute (OTPM): Limit 1000, Requested 1024. "
            "The request's expected output tokens exceed the enforced limit; reduce max_tokens and try again. "
            "Need more tokens? Upgrade at https://console.groq.com/settings/billing"
        ),
        "type": "tokens",
        "code": "rate_limit_exceeded",
    }
}
ITPM_BODY = {
    "error": {
        "message": "Rate limit reached for model `qwen/qwen3.8-27b` on input tokens per minute (ITPM): Limit 7000, Used 6415, Requested 2733.",
        "type": "tokens",
        "code": "rate_limit_exceeded",
    }
}
TPM_BODY = {
    "error": {
        "message": "Rate limit reached for model `qwen/qwen3.8-27b` on tokens per minute (TPM): Limit 8000, Used 7900, Requested 500.",
        "type": "tokens",
        "code": "rate_limit_exceeded",
    }
}
RPM_BODY = {
    "error": {
        "message": "Rate limit reached for model `qwen/qwen3.8-27b` on requests per minute (RPM): Limit 30, Used 30, Requested 1.",
        "type": "requests",
        "code": "rate_limit_exceeded",
    }
}
TPD_BODY = {
    "error": {
        "message": "Rate limit reached on tokens per day (TPD): Limit 200000, Used 199500, Requested 1000.",
        "type": "tokens",
        "code": "rate_limit_exceeded",
    }
}
RPD_BODY = {
    "error": {
        "message": "Rate limit reached on requests per day (RPD): Limit 100, Used 100, Requested 1.",
        "type": "requests",
        "code": "rate_limit_exceeded",
    }
}

ANSWER_METRICS = ["faithfulness", "answer_relevancy", "context_precision", "context_recall", "answer_correctness"]


def _chat_ok(content: str = '{"statements": []}', usage: dict[str, int] | None = None, headers: dict[str, str] | None = None) -> httpx.Response:
    payload: dict[str, Any] = {
        "id": "chatcmpl-1",
        "object": "chat.completion",
        "created": 0,
        "model": "qwen/qwen3.8-27b",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
    }
    if usage is not None:
        payload["usage"] = usage
    base_headers = {"content-type": "application/json"}
    if headers:
        base_headers.update(headers)
    return httpx.Response(200, headers=base_headers, content=json.dumps(payload).encode("utf-8"))


def _embed_ok(count: int = 1, usage: dict[str, int] | None = None) -> httpx.Response:
    payload: dict[str, Any] = {
        "object": "list",
        "data": [{"object": "embedding", "index": i, "embedding": [0.1, 0.2, 0.3]} for i in range(count)],
        "model": "gemini-embedding-001",
    }
    if usage is not None:
        payload["usage"] = usage
    return httpx.Response(200, headers={"content-type": "application/json"}, content=json.dumps(payload).encode("utf-8"))


def _err_resp(status: int, body: dict[str, Any], headers: dict[str, str] | None = None) -> httpx.Response:
    base_headers = {"content-type": "application/json"}
    if headers:
        base_headers.update(headers)
    return httpx.Response(status, headers=base_headers, content=json.dumps(body).encode("utf-8"))


# ---- 1. Partial-metric resume & applicability ----


def test_a01_partial_metrics_are_pending_and_only_missing_are_scheduled():
    record = {
        "id": "A01",
        "error": None,
        "metrics": {"faithfulness": {"name": "faithfulness", "value": 1.0, "reason": None, "error": None}},
    }
    assert pending(record, expected=ANSWER_METRICS) is True
    assert failed_metrics(record, expected=ANSWER_METRICS) == [
        "answer_relevancy",
        "context_precision",
        "context_recall",
        "answer_correctness",
    ]


def test_completed_failed_none_nan_and_inapplicable_metric_semantics():
    complete = {
        "id": "A01",
        "error": None,
        "metrics": {m: {"name": m, "value": 1.0, "reason": None, "error": None} for m in ANSWER_METRICS},
    }
    assert pending(complete, expected=ANSWER_METRICS) is False
    assert failed_metrics(complete, expected=ANSWER_METRICS) == []

    # value=None without error must still be pending when expected is supplied
    null_no_err = {"id": "A01", "error": None, "metrics": {**complete["metrics"], "context_recall": {"value": None, "error": None}}}
    assert pending(null_no_err, expected=ANSWER_METRICS) is True
    assert failed_metrics(null_no_err, expected=ANSWER_METRICS) == ["context_recall"]

    # NaN value must be treated as missing
    nan_val = {"id": "A01", "error": None, "metrics": {**complete["metrics"], "answer_correctness": {"value": math.nan, "error": None}}}
    assert pending(nan_val, expected=ANSWER_METRICS) is True
    assert failed_metrics(nan_val, expected=ANSWER_METRICS) == ["answer_correctness"]

    # Stale inapplicable error (e.g. faithfulness error on ABSTAIN item E01) must not block completion
    abstain_done = {
        "id": "E01",
        "error": None,
        "metrics": {
            "abstention": {"name": "abstention", "value": 1.0, "reason": "ok", "error": None},
            "faithfulness": {"name": "faithfulness", "value": None, "reason": None, "error": "stale"},
        },
    }
    assert pending(abstain_done, expected=["abstention"]) is False
    assert failed_metrics(abstain_done, expected=["abstention"]) == []

    # _scorer + valid faithfulness + missing 4 -> only missing 4 scheduled, faithfulness preserved
    scorer_partial = {
        "id": "A01",
        "error": None,
        "metrics": {
            "faithfulness": {"name": "faithfulness", "value": 1.0, "reason": None, "error": None},
            "_scorer": {"value": None, "reason": None, "error": "RuntimeError: boom"},
        },
    }
    assert pending(scorer_partial, expected=ANSWER_METRICS) is True
    assert failed_metrics(scorer_partial, expected=ANSWER_METRICS) == [
        "answer_relevancy",
        "context_precision",
        "context_recall",
        "answer_correctness",
    ]


async def test_resume_recovers_partial_item_preserves_existing_score_and_clears_scorer(mini_repo):
    root, config_path = mini_repo()
    run_dir = _run(root, config_path, scorer=QuotaScorer())
    # Simulate exp02 A01 state on Q1: faithfulness=1.0, other 4 applicable metrics absent + stale _scorer
    path = run_dir / "items.jsonl"
    recs = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    for r in recs:
        if r["id"] == "Q1":
            r["metrics"] = {
                "faithfulness": {"name": "faithfulness", "value": 1.0, "reason": "kept", "error": None},
                "_scorer": {"value": None, "reason": None, "error": "prior crash"},
            }
    path.write_text("\n".join(json.dumps(r) for r in recs) + "\n", encoding="utf-8")

    scorer = QuotaScorer()
    session = await resume_evaluation(run_dir, repo_root=root, target=fake_target(), scorer=scorer, items=["Q1"])
    assert scorer.calls == [("Q1", ["answer_relevancy", "context_precision", "context_recall", "answer_correctness"])]
    q1 = _items(run_dir)["Q1"]
    assert q1["metrics"]["faithfulness"] == {"name": "faithfulness", "value": 1.0, "reason": "kept", "error": None}
    assert "_scorer" not in q1["metrics"]
    assert all(q1["metrics"][m]["value"] == 1.0 for m in ANSWER_METRICS)
    assert session["still_pending_items"] == 0
    assert session["selected_items"] == ["Q1"]


# ---- 2. Item selection & byte-identical unselected items ----


async def test_items_selection_leaves_unselected_lines_byte_identical_and_rejects_invalid_ids(mini_repo):
    root, config_path = mini_repo()
    run_dir = _run(root, config_path, judge=False)
    items_path = run_dir / "items.jsonl"
    before_lines = {json.loads(line)["id"]: line for line in items_path.read_text(encoding="utf-8").splitlines() if line.strip()}
    manifest_before = (run_dir / "manifest.json").read_text(encoding="utf-8")

    # Invalid ID fails BEFORE appending to manifest or invoking scorer
    scorer = QuotaScorer()
    with pytest.raises(ResumeError, match="unknown item id"):
        await resume_evaluation(run_dir, repo_root=root, target=fake_target(), scorer=scorer, items=["Q1", "NOPE"])
    assert scorer.calls == []
    assert (run_dir / "manifest.json").read_text(encoding="utf-8") == manifest_before

    # Empty selection fails safely
    with pytest.raises(ResumeError, match="empty item id"):
        await resume_evaluation(run_dir, repo_root=root, target=fake_target(), scorer=scorer, items=["  "])
    assert scorer.calls == []

    # Valid selection touches only Q1; Q2/Q3 raw JSONL lines stay byte-identical
    session = await resume_evaluation(run_dir, repo_root=root, target=fake_target(), scorer=scorer, items=["Q1"])
    assert [c[0] for c in scorer.calls] == ["Q1"]
    after_lines = {json.loads(line)["id"]: line for line in items_path.read_text(encoding="utf-8").splitlines() if line.strip()}
    for uid in ("Q2", "Q3"):
        assert after_lines[uid] == before_lines[uid]
    assert session["selected_items"] == ["Q1"]
    assert session["still_pending_items"] == 2  # run-wide count


def test_cli_parse_items_helper():
    import importlib.util

    spec = importlib.util.spec_from_file_location("resume_eval", REPO_ROOT / "eval" / "runners" / "resume_eval.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod._parse_items(["A01"]) == ["A01"]
    assert mod._parse_items(["A01,A02", "B01"]) == ["A01", "A02", "B01"]
    assert mod._parse_items(None) is None


# ---- 3. Hard pre-HTTP request caps & zero retries ----


async def test_request_cap_zero_sends_zero_http_requests(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    sent = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal sent
        sent += 1
        return _chat_ok()

    budget = RequestBudget(strict_stop=True)
    transport = MeteredTransport(
        bucket=budget.bucket("judge", "groq", max_requests=0),
        budget=budget,
        role="judge",
        provider="groq",
        model="qwen/qwen3.8-27b",
        api_key=GROQ_KEY,
        inner=httpx.MockTransport(handler),
    )
    client = async_client("groq", model="qwen/qwen3.8-27b", max_retries=0, transport=transport)
    with pytest.raises(openai.RateLimitError, match=REQUEST_CAP_REACHED):
        await client.chat.completions.create(model="qwen/qwen3.8-27b", messages=[{"role": "user", "content": "hi"}])

    assert sent == 0
    snap = budget.snapshot()["buckets"]["judge"]
    assert snap["attempted_http_requests"] == 0
    assert snap["blocked_by_cap"] == 1
    assert budget.stop_reason == REQUEST_CAP_REACHED
    assert budget.snapshot()["consistency_errors"] == []


async def test_request_cap_one_counts_failed_http_and_blocks_next_request(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    sent = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal sent
        sent += 1
        return _err_resp(500, {"error": {"message": "server boom", "type": "server_error", "code": "internal"}})

    budget = RequestBudget(strict_stop=True)
    transport = MeteredTransport(
        bucket=budget.bucket("judge", "groq", max_requests=1),
        budget=budget,
        role="judge",
        provider="groq",
        model="qwen/qwen3.8-27b",
        api_key=GROQ_KEY,
        inner=httpx.MockTransport(handler),
    )
    client = async_client("groq", model="qwen/qwen3.8-27b", max_retries=0, transport=transport)
    with collect_provider_calls() as calls:
        with pytest.raises(openai.InternalServerError):
            await client.chat.completions.create(model="qwen/qwen3.8-27b", messages=[{"role": "user", "content": "hi"}])
        # Second call blocked pre-HTTP by session stop / cap
        with pytest.raises(openai.RateLimitError, match=SESSION_STOPPED):
            await client.chat.completions.create(model="qwen/qwen3.8-27b", messages=[{"role": "user", "content": "hi2"}])

    assert sent == 1
    assert len(calls) == 1  # only sent HTTP attempt is recorded in provider calls
    snap = budget.snapshot()["buckets"]["judge"]
    assert snap["attempted_http_requests"] == 1
    assert snap["failed_http"] == 1
    assert snap["blocked_by_stop"] == 1
    assert budget.snapshot()["consistency_errors"] == []


async def test_request_cap_one_non_strict_blocks_second_with_cap_counter(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    sent = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal sent
        sent += 1
        return _chat_ok(usage={"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15})

    budget = RequestBudget(strict_stop=False)
    transport = MeteredTransport(
        bucket=budget.bucket("judge", "groq", max_requests=1),
        budget=budget,
        role="judge",
        provider="groq",
        model="qwen/qwen3.8-27b",
        api_key=GROQ_KEY,
        inner=httpx.MockTransport(handler),
    )
    client = async_client("groq", model="qwen/qwen3.8-27b", max_retries=0, transport=transport)
    await client.chat.completions.create(model="qwen/qwen3.8-27b", messages=[{"role": "user", "content": "1"}])
    with pytest.raises(openai.RateLimitError, match=REQUEST_CAP_REACHED):
        await client.chat.completions.create(model="qwen/qwen3.8-27b", messages=[{"role": "user", "content": "2"}])

    assert sent == 1
    snap = budget.snapshot()["buckets"]["judge"]
    assert snap["attempted_http_requests"] == 1
    assert snap["succeeded"] == 1
    assert snap["blocked_by_cap"] == 1
    assert snap["input_tokens"] == 10
    assert snap["output_tokens"] == 5
    assert snap["total_tokens"] == 15
    assert snap["tokens_reported_calls"] == 1
    assert snap["tokens_missing_calls"] == 0


async def test_no_sdk_or_instructor_retry_multiplication_and_immutable_body_preserved(monkeypatch):
    from pydantic import BaseModel

    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    requests_seen: list[dict[str, Any]] = []

    def bad_json_handler(request: httpx.Request) -> httpx.Response:
        requests_seen.append(json.loads(request.content))
        return _chat_ok(content="NOT VALID JSON {{{")

    class Schema(BaseModel):
        score: int

    # Case A: invalid JSON -> Instructor max_retries=0 gives exactly 1 HTTP request (not 4)
    budget_a = RequestBudget(strict_stop=True)
    t_a = MeteredTransport(
        bucket=budget_a.bucket("judge", "groq", max_requests=10),
        budget=budget_a,
        role="judge",
        provider="groq",
        model="qwen/qwen3.8-27b",
        api_key=GROQ_KEY,
        inner=httpx.MockTransport(bad_json_handler),
    )
    client_a = async_client("groq", model="qwen/qwen3.8-27b", max_retries=0, transport=t_a)
    llm = llm_factory("qwen/qwen3.8-27b", provider="openai", client=client_a, temperature=0.0, max_retries=0)
    with pytest.raises(Exception):
        await llm.agenerate("judge prompt", response_model=Schema)

    assert len(requests_seen) == 1
    body = requests_seen[0]
    assert body["model"] == "qwen/qwen3.8-27b"
    assert body["temperature"] == 0.0
    assert body["top_p"] == 0.1
    assert body["max_tokens"] == 1024
    assert "max_retries" not in body

    # Case B: HTTP 429 -> SDK max_retries=0 + Instructor max_retries=0 gives exactly 1 HTTP request (not 28)
    attempts_429 = 0

    def rate_limit_handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts_429
        attempts_429 += 1
        return _err_resp(429, OTPM_BODY, headers={"retry-after": "12", "x-ratelimit-remaining-tokens": "0"})

    budget_b = RequestBudget(strict_stop=True)
    t_b = MeteredTransport(
        bucket=budget_b.bucket("judge", "groq", max_requests=10),
        budget=budget_b,
        role="judge",
        provider="groq",
        model="qwen/qwen3.8-27b",
        api_key=GROQ_KEY,
        inner=httpx.MockTransport(rate_limit_handler),
    )
    client_b = async_client("groq", model="qwen/qwen3.8-27b", max_retries=0, transport=t_b)
    llm_b = llm_factory("qwen/qwen3.8-27b", provider="openai", client=client_b, temperature=0.0, max_retries=0)
    with collect_provider_calls() as calls, pytest.raises(Exception):
        await llm_b.agenerate("judge prompt", response_model=Schema)

    assert attempts_429 == 1
    assert budget_b.stop_reason == "OTPM"
    assert len(calls) == 1
    att = calls[0]["attempts"][0]
    assert att["error_code"] == "rate_limit_exceeded"
    assert att["error_type_raw"] == "tokens"
    assert att["quota_bucket"] == "OTPM"
    assert att["retry_after_s"] == 12.0
    assert att["rate_limit_headers"]["x-ratelimit-remaining-tokens"] == "0"
    assert att["sent"] is True
    assert att["stop_trigger"] is True


# ---- 4. Stop conditions: 429, OTPM, ITPM, TPM, RPM, TPD, RPD ----


@pytest.mark.parametrize(
    ("status", "body", "expected_reason", "expected_bucket"),
    [
        (429, {"error": {"message": "Too many requests", "code": "rate_limit_exceeded"}}, "HTTP_429", None),
        (429, OTPM_BODY, "OTPM", "OTPM"),
        (429, ITPM_BODY, "ITPM", "ITPM"),
        (429, TPM_BODY, "TPM", "TPM"),
        (429, RPM_BODY, "RPM", "RPM"),
        (429, TPD_BODY, "TPD", "TPD"),
        (429, RPD_BODY, "RPD", "RPD"),
    ],
)
async def test_all_quota_stop_conditions_halt_immediately(monkeypatch, status, body, expected_reason, expected_bucket):
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    sent = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal sent
        sent += 1
        return _err_resp(status, body, headers={"x-ratelimit-limit-requests": "100", "x-request-id": "req_123"})

    budget = RequestBudget(strict_stop=True)
    transport = MeteredTransport(
        bucket=budget.bucket("judge", "groq", max_requests=5),
        budget=budget,
        role="judge",
        provider="groq",
        model="qwen/qwen3.8-27b",
        api_key=GROQ_KEY,
        inner=httpx.MockTransport(handler),
    )
    client = async_client("groq", model="qwen/qwen3.8-27b", max_retries=0, transport=transport)
    with collect_provider_calls() as calls, pytest.raises(openai.RateLimitError):
        await client.chat.completions.create(model="qwen/qwen3.8-27b", messages=[{"role": "user", "content": "hi"}])

    assert sent == 1
    assert budget.stop_reason == expected_reason
    att = calls[0]["attempts"][0]
    assert att["quota_bucket"] == expected_bucket
    assert att["rate_limit_headers"] == {"x-ratelimit-limit-requests": "100", "x-request-id": "req_123"}
    assert "authorization" not in att["rate_limit_headers"]
    assert GROQ_KEY not in json.dumps(calls)


def test_provider_fallback_hardening_helpers():
    assert classify_status(413, "exceeded ITPM limit") is FailureType.RATE_LIMIT
    assert classify_status(413, "exceeded OTPM limit") is FailureType.RATE_LIMIT
    assert is_daily_quota("tokens per day (tpd)") is True
    assert is_daily_quota("PERDAY limit") is True
    assert retry_after_seconds(httpx.Headers({"retry-after": "nan"})) is None
    assert retry_after_seconds(httpx.Headers({"retry-after": "inf"})) is None
    assert retry_after_seconds(httpx.Headers({"retry-after": "-3"})) is None
    assert retry_after_seconds(httpx.Headers({"retry-after-ms": "2500"})) == 2.5
    assert classify_quota_bucket(OTPM_BODY["error"]["message"]) == "OTPM"
    assert classify_quota_bucket(ITPM_BODY["error"]["message"]) == "ITPM"
    assert stop_reason_for_error(OTPM_BODY["error"]["message"], strict=False) == "OTPM"
    assert stop_reason_for_error("not scored: stopped after x", strict=False) is None
    assert extract_usage(b'{"choices": []}') is None  # never fabricates zeros
    assert extract_rate_limit_headers(httpx.Headers({"Authorization": "Bearer secret", "x-ratelimit-remaining-requests": "99"})) == {
        "x-ratelimit-remaining-requests": "99"
    }
    fields = extract_error_fields(json.dumps(OTPM_BODY))
    assert fields["error_code"] == "rate_limit_exceeded"
    assert fields["error_type_raw"] == "tokens"


# ---- 5. Separate Groq judge & Gemini embedding accounting ----


async def test_separate_groq_judge_and_gemini_embedding_accounting(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    monkeypatch.setenv("GEMINI_API_KEY", GEMINI_KEY)
    groq_sent = 0
    gemini_sent = 0

    def groq_handler(request: httpx.Request) -> httpx.Response:
        nonlocal groq_sent
        groq_sent += 1
        return _chat_ok(
            content=json.dumps({"question": "What is the max line length?", "noncommittal": 0}),
            usage={"prompt_tokens": 50, "completion_tokens": 20, "total_tokens": 70},
            headers={"x-ratelimit-remaining-requests": str(100 - groq_sent)},
        )

    def gemini_handler(request: httpx.Request) -> httpx.Response:
        nonlocal gemini_sent
        gemini_sent += 1
        payload = json.loads(request.content)
        count = len(payload["input"]) if isinstance(payload["input"], list) else 1
        return _embed_ok(count=count)  # no usage field -> must NOT fabricate 0

    judge = JudgeConfig.model_validate(
        {
            "llm": {"provider": "groq", "model": "qwen/qwen3.8-27b", "temperature": 0.0},
            "embedding": {"provider": "gemini", "model": "gemini-embedding-001"},
        }
    )
    budget = RequestBudget(strict_stop=True)
    budget.bucket("judge", "groq", max_requests=10)
    budget.bucket("judge_embedding", "gemini", max_requests=5)
    scorer = RagasScorer.from_judge_config(
        ["answer_relevancy"],
        judge,
        instructor_max_retries=0,
        client_max_retries=0,
        budget=budget,
        judge_inner_transport=httpx.MockTransport(groq_handler),
        embedding_inner_transport=httpx.MockTransport(gemini_handler),
    )
    item = next(i for i in load_dataset(GOLDEN_PATH).items if i.id == "A01")
    with collect_provider_calls() as calls:
        outcomes = await scorer.score(item, "79 characters.", ["Limit all lines to a maximum of 79 characters."])

    assert len(outcomes) == 1 and outcomes[0].value is not None
    assert groq_sent == 3  # AnswerRelevancy strictness=3
    assert gemini_sent == 2  # aembed_text + aembed_texts
    assert [c["role"] for c in calls] == ["judge", "judge", "judge", "judge_embedding", "judge_embedding"]
    snap = budget.snapshot()
    j = snap["buckets"]["judge"]
    e = snap["buckets"]["judge_embedding"]
    assert j["attempted_http_requests"] == 3 and j["input_tokens"] == 150 and j["output_tokens"] == 60
    assert e["attempted_http_requests"] == 2 and e["input_tokens"] is None and e["tokens_missing_calls"] == 2
    assert snap["consistency_errors"] == []


# ---- 6. Pacing (non-guaranteeing) ----


async def test_pacing_min_interval_and_itpm_rolling_window_update(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    now = 100.0
    sleeps: list[float] = []

    def clock() -> float:
        return now

    async def fake_sleep(seconds: float) -> None:
        nonlocal now
        sleeps.append(seconds)
        now += seconds

    def handler(request: httpx.Request) -> httpx.Response:
        return _chat_ok(usage={"prompt_tokens": 500, "completion_tokens": 10, "total_tokens": 510})

    pacing = PacingConfig(min_interval_s=2.0, itpm_soft_limit=600, window_s=60.0)
    budget = RequestBudget(strict_stop=True, pacing=pacing)
    transport = MeteredTransport(
        bucket=budget.bucket("judge", "groq", max_requests=5),
        budget=budget,
        role="judge",
        provider="groq",
        model="qwen/qwen3.8-27b",
        api_key=GROQ_KEY,
        inner=httpx.MockTransport(handler),
        pacing=pacing,
        clock=clock,
        async_sleep=fake_sleep,
    )
    client = async_client("groq", model="qwen/qwen3.8-27b", max_retries=0, transport=transport)
    await client.chat.completions.create(model="qwen/qwen3.8-27b", messages=[{"role": "user", "content": "a"}])
    # Second request needs ~60s wait because observed actual input_tokens=500 + est > 600
    await client.chat.completions.create(model="qwen/qwen3.8-27b", messages=[{"role": "user", "content": "b" * 500}])

    assert len(sleeps) == 1 and sleeps[0] == pytest.approx(60.0)
    assert PACING_NOTE in budget.snapshot()["pacing_note"]


# ---- 7. Interruption, atomic persistence, accounting consistency & resume after stop ----


async def test_interrupted_resume_preserves_accounting_and_calls_atomically(mini_repo, monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    root, config_path = mini_repo()
    run_dir = _run(root, config_path, judge=False)

    budget = RequestBudget(strict_stop=True)
    budget.bucket("judge", "groq", max_requests=5)
    t = MeteredTransport(
        bucket=budget.bucket("judge", "groq"),
        budget=budget,
        role="judge",
        provider="groq",
        model="qwen/qwen3.8-27b",
        api_key=GROQ_KEY,
        inner=httpx.MockTransport(lambda req: _chat_ok(usage={"prompt_tokens": 12, "completion_tokens": 4, "total_tokens": 16})),
    )
    client = async_client("groq", model="qwen/qwen3.8-27b", max_retries=0, transport=t)

    class InterruptOnSecond(FakeScorer):
        def __init__(self):
            super().__init__()
            self.n = 0

        async def score(self, item, answer, contexts, only=None, stop=None):
            self.n += 1
            await client.chat.completions.create(model="qwen/qwen3.8-27b", messages=[{"role": "user", "content": item.id}])
            if self.n == 2:
                raise KeyboardInterrupt("simulated ctrl-c")
            return await super().score(item, answer, contexts)

    with pytest.raises(KeyboardInterrupt):
        await resume_evaluation(run_dir, repo_root=root, target=fake_target(), scorer=InterruptOnSecond(), budget=budget)

    assert not list(run_dir.glob("*.tmp"))
    manifest = read_run(run_dir)["manifest"]
    session = manifest["resumes"][0]
    assert session["finished_at"] is None
    assert session["provider_accounting"]["buckets"]["judge"]["attempted_http_requests"] == 2
    assert session["provider_accounting"]["buckets"]["judge"]["input_tokens"] == 24
    items = _items(run_dir)
    assert len(items["Q1"]["judge_provider_calls"]) == 1
    assert len(items["Q2"]["judge_provider_calls"]) == 1
    assert items["Q1"]["metrics"]["faithfulness"]["value"] == 1.0

    # Resume again picks up remaining items without re-scoring Q1
    followup = QuotaScorer()
    session2 = await resume_evaluation(run_dir, repo_root=root, target=fake_target(), scorer=followup)
    assert "Q1" not in [c[0] for c in followup.calls]
    assert session2["still_pending_items"] == 0


async def test_accounting_inconsistency_stops_session():
    budget = RequestBudget(strict_stop=True)
    b = budget.bucket("judge", "groq", max_requests=2)
    b.attempted_http_requests = 3  # deliberately corrupted counter
    issues = budget.verify_consistency()
    assert issues
    assert budget.stop_reason == ACCOUNTING_INCONSISTENCY


# ---- 8. Historical compatibility & immutable fingerprints ----


def test_historical_exp02_and_baseline_compatibility_and_fingerprints():
    assert load_config(BASELINE_CONFIG).fingerprint() == "63bf3b5f990cc9e5"
    assert load_config(REPO_ROOT / "eval" / "configs" / "exp02-hybrid-bm25.yaml").fingerprint() == "690aff0c9e3997bd"

    golden = {i.id: i for i in load_dataset(GOLDEN_PATH).items}

    # Run directories under eval/results/ are gitignored and absent on clean CI clones.
    if (EXP02_RUN / "config.yaml").exists():
        exp02_cfg = load_config(EXP02_RUN / "config.yaml")
        assert exp02_cfg.fingerprint() == "690aff0c9e3997bd"
        exp02_items = {r["id"]: r for r in read_run(EXP02_RUN)["items"]}
        exp02_pending = [
            r["id"] for r in exp02_items.values() if pending(r, applicable_metrics(golden[r["id"]], exp02_cfg.metrics))
        ]
        assert len(exp02_items) == 42
        assert 0 <= len(exp02_pending) <= 42
        assert exp02_items["A01"]["metrics"]["faithfulness"]["value"] == 1.0
        assert isinstance(
            failed_metrics(exp02_items["A01"], applicable_metrics(golden["A01"], exp02_cfg.metrics)),
            list,
        )

    if (BASELINE_RUN / "config.yaml").exists():
        base_cfg = load_config(BASELINE_RUN / "config.yaml")
        base_items = {r["id"]: r for r in read_run(BASELINE_RUN)["items"]}
        base_pending = sorted(
            r["id"] for r in base_items.values() if pending(r, applicable_metrics(golden[r["id"]], base_cfg.metrics))
        )
        assert base_pending == ["C04", "G02", "G03"]


async def test_resume_end_to_end_otpm_stop_preserves_faithfulness_and_unselected(mini_repo, monkeypatch):
    """End-to-end resume_evaluation -> RagasScorer.from_judge_config -> MeteredTransport on OTPM 429."""
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    monkeypatch.setenv("GEMINI_API_KEY", GEMINI_KEY)
    root, config_path = mini_repo(
        config_overrides={
            "judge": {
                "llm": {"provider": "groq", "model": "qwen/qwen3.8-27b", "temperature": 0.0},
                "embedding": {"provider": "gemini", "model": "gemini-embedding-001"},
            }
        }
    )
    run_dir = _run(root, config_path, judge=False)
    items_path = run_dir / "items.jsonl"
    recs = [json.loads(line) for line in items_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    for r in recs:
        if r["id"] == "Q1":
            r["metrics"] = {"faithfulness": {"name": "faithfulness", "value": 1.0, "reason": "kept", "error": None}}
    items_path.write_text("\n".join(json.dumps(r) for r in recs) + "\n", encoding="utf-8")
    before_lines = {json.loads(line)["id"]: line for line in items_path.read_text(encoding="utf-8").splitlines() if line.strip()}

    sent_bodies: list[dict[str, Any]] = []
    gemini_sent = 0

    def groq_handler(request: httpx.Request) -> httpx.Response:
        sent_bodies.append(json.loads(request.content))
        return _err_resp(429, OTPM_BODY, headers={"x-ratelimit-remaining-tokens": "0", "retry-after": "5"})

    def gemini_handler(request: httpx.Request) -> httpx.Response:
        nonlocal gemini_sent
        gemini_sent += 1
        return _embed_ok(count=1)

    cfg = load_config(run_dir / "config.yaml")
    budget = RequestBudget(strict_stop=True)
    budget.bucket("judge", "groq", max_requests=12)
    budget.bucket("judge_embedding", "gemini", max_requests=4)
    scorer = RagasScorer.from_judge_config(
        cfg.metrics,
        cfg.judge,
        instructor_max_retries=0,
        client_max_retries=0,
        budget=budget,
        judge_inner_transport=httpx.MockTransport(groq_handler),
        embedding_inner_transport=httpx.MockTransport(gemini_handler),
    )

    session = await resume_evaluation(
        run_dir, repo_root=root, target=fake_target(), scorer=scorer, items=["Q1"], budget=budget
    )
    assert len(sent_bodies) == 1  # zero SDK retries, zero Instructor retries, stopped immediately
    assert gemini_sent == 0  # embedding calls blocked pre-HTTP after OTPM stop
    assert sent_bodies[0]["model"] == "qwen/qwen3.8-27b"
    assert sent_bodies[0]["max_tokens"] == 1024
    assert sent_bodies[0]["temperature"] == 0.0
    assert sent_bodies[0]["top_p"] == 0.1
    assert session["stop_reason"] == "OTPM"
    assert session["provider_accounting"]["buckets"]["judge"]["attempted_http_requests"] == 1
    assert session["provider_accounting"]["buckets"]["judge"]["failed_http"] == 1
    assert session["provider_accounting"]["buckets"]["judge_embedding"]["attempted_http_requests"] == 0
    assert session["still_pending_items"] == 3  # Q1 still pending + Q2 + Q3

    after_lines = {json.loads(line)["id"]: line for line in items_path.read_text(encoding="utf-8").splitlines() if line.strip()}
    assert after_lines["Q2"] == before_lines["Q2"]
    assert after_lines["Q3"] == before_lines["Q3"]

    q1 = _items(run_dir)["Q1"]
    assert q1["metrics"]["faithfulness"] == {"name": "faithfulness", "value": 1.0, "reason": "kept", "error": None}
    assert q1["metrics"]["answer_relevancy"]["value"] is None
    assert "OTPM" in q1["metrics"]["answer_relevancy"]["error"]
    assert q1["metrics"]["context_precision"]["error"].startswith("not scored:")
    assert len(q1["judge_provider_calls"]) == 1
    assert q1["judge_provider_calls"][0]["attempts"][0]["quota_bucket"] == "OTPM"
    assert q1["judge_provider_calls"][0]["attempts"][0]["error_code"] == "rate_limit_exceeded"
    summary = read_run(run_dir)["summary"]
    assert summary["provider_health"]["judge"]["groq"]["requests"] == 1
    assert summary["provider_health"]["judge"]["groq"]["rate_limits"] == 1


def test_qa_regressions_fallback_rejected_bool_usage_and_invalid_pacing(monkeypatch):
    # HIGH #1 fix: fallback + budget is explicitly rejected (no key leak / double-counting / OTPM masking)
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    monkeypatch.setenv("GEMINI_API_KEY", GEMINI_KEY)
    fallback_judge = JudgeConfig.model_validate(
        {
            "llm": {"provider": "groq", "model": "qwen/qwen3.8-27b", "temperature": 0.0},
            "embedding": {"provider": "gemini", "model": "gemini-embedding-001"},
            "provider_strategy": {"mode": "fallback", "fallbacks": [{"provider": "gemini", "model": "gemini-2.5-flash"}]},
        }
    )
    budget = RequestBudget(strict_stop=True)
    with pytest.raises(ValueError, match="single-provider mode only"):
        RagasScorer.from_judge_config(["faithfulness"], fallback_judge, budget=budget)

    # LOW #2 fix: negative or NaN min_interval_s rejected loudly by PacingConfig
    with pytest.raises(ValueError, match="min_interval_s"):
        PacingConfig(min_interval_s=-1.0)
    with pytest.raises(ValueError, match="min_interval_s"):
        PacingConfig(min_interval_s=math.nan)

    # LOW #3 fix: booleans in JSON usage are never treated as integer token counts
    assert extract_usage(b'{"usage": {"prompt_tokens": true, "completion_tokens": false}}') is None
    assert extract_usage(b'{"usage": {"prompt_tokens": true, "completion_tokens": false, "total_tokens": 5}}') == {
        "input_tokens": None,
        "output_tokens": None,
        "total_tokens": 5,
    }


async def test_resume_rejects_budget_combined_with_max_requests(mini_repo):
    root, config_path = mini_repo()
    run_dir = _run(root, config_path, judge=False)
    with pytest.raises(ResumeError, match="not both"):
        await resume_evaluation(
            run_dir,
            repo_root=root,
            target=fake_target(),
            scorer=QuotaScorer(),
            budget=RequestBudget(strict_stop=True),
            max_requests=5,
        )

