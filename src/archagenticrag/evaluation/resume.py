"""Resume a run whose generation or judging stopped part-way (e.g. a free-tier daily quota).

A resume never touches what already succeeded: recorded answers, contexts and metric values
are kept. It only re-does
  * items whose system call failed (target re-run, then all applicable metrics), and
  * metrics that have no value because their judge call errored.
Items are saved after each one, so an interrupted resume loses nothing. When a provider
reports a *daily* quota error the resume stops early and leaves the rest for the next session.
With ``judge=False`` only failed system calls are re-run (no judge call, nothing scored), which
completes a ``--defer-judge`` run's answers and retrieval without spending judge quota.
Every session is appended to ``manifest["resumes"]`` (time, git state, what was redone) when it
starts and updated after each item, so even a killed session leaves a record.
"""

from __future__ import annotations

import asyncio
import json
import math
import os
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from archagenticrag.evaluation import analysis
from archagenticrag.evaluation.config import load_config
from archagenticrag.evaluation.dataset import file_sha256, load_dataset
from archagenticrag.evaluation.metrics import applicable_metrics
from archagenticrag.evaluation.persistence import read_run
from archagenticrag.evaluation.quota import PacingConfig, RequestBudget, stop_reason_for_error
from archagenticrag.evaluation.target import build_target, run_target
from archagenticrag.evaluation.tracking import git_state
from archagenticrag.provider_fallback import DAILY_QUOTA_MARKERS, EXHAUSTED, collect_provider_calls

# Waiting minutes will not help with these: a provider's daily quota, or every fallback provider failing.
STOP_MARKERS = (*DAILY_QUOTA_MARKERS, EXHAUSTED)


class ResumeError(RuntimeError):
    pass


def is_daily_quota_error(message: str | None) -> bool:
    """A daily quota, or PROVIDER_EXHAUSTED from the fallback transport: stop this session."""
    if not message:
        return False
    lower = message.lower()
    return any(marker.lower() in lower for marker in STOP_MARKERS)


def _has_valid_value(entry: Any) -> bool:
    if not isinstance(entry, dict):
        return False
    value = entry.get("value")
    if value is None:
        return False
    if isinstance(value, float) and math.isnan(value):
        return False
    return True


def failed_metrics(record: dict[str, Any], expected: Sequence[str] | None = None) -> list[str] | None:
    """Metric names to re-score; None means score everything (no or wholly broken scoring).

    When ``expected`` (the item's applicable metrics) is supplied, returns every applicable
    metric that is absent, has ``value is None``, or has NaN — preserving valid existing scores
    and ignoring inapplicable stale keys.
    """
    raw = record.get("metrics")
    metrics = raw if isinstance(raw, dict) else {}
    if expected is not None:
        return [name for name in expected if not _has_valid_value(metrics.get(name))]
    if not metrics:
        return None
    failed = [
        name
        for name, m in metrics.items()
        if name != "_scorer" and isinstance(m, dict) and m.get("value") is None and m.get("error")
    ]
    if "_scorer" in metrics:
        return failed or None
    return failed


def pending(record: dict[str, Any], expected: Sequence[str] | None = None) -> bool:
    if record.get("error"):
        return True
    raw = record.get("metrics")
    if isinstance(raw, dict) and "_scorer" in raw:
        return True
    names = failed_metrics(record, expected=expected)
    return names is None or bool(names)


def _normalize_items(items: Sequence[str] | None, known_ids: set[str]) -> list[str] | None:
    if items is None:
        return None
    selected: list[str] = []
    seen: set[str] = set()
    for raw in items:
        item_id = raw.strip() if isinstance(raw, str) else ""
        if not item_id:
            raise ResumeError("item selection contains an empty item id")
        if item_id not in seen:
            seen.add(item_id)
            selected.append(item_id)
    if not selected:
        raise ResumeError("item selection must contain at least one item id")
    unknown = sorted(seen - known_ids)
    if unknown:
        raise ResumeError(f"unknown item id(s): {unknown}")
    return selected


def _write_items(
    run_dir: Path,
    records: list[dict[str, Any]],
    *,
    raw_lines: list[str] | None = None,
    touched_ids: set[str] | None = None,
) -> None:
    tmp = run_dir / "items.jsonl.tmp"
    preserve_raw = raw_lines is not None and len(raw_lines) == len(records) and touched_ids is not None
    with tmp.open("w", encoding="utf-8") as fh:
        for i, record in enumerate(records):
            if preserve_raw and record["id"] not in touched_ids:
                fh.write(raw_lines[i] + "\n")
            else:
                fh.write(json.dumps(record, ensure_ascii=False, default=str) + "\n")
    os.replace(tmp, run_dir / "items.jsonl")


def _write_json(path: Path, data: dict[str, Any]) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, default=str) + "\n", encoding="utf-8")
    os.replace(tmp, path)


async def resume_evaluation(
    run_dir: str | Path,
    *,
    repo_root: str | Path = ".",
    target: Any = None,
    scorer: Any = None,
    judge: bool = True,
    items: Sequence[str] | None = None,
    max_requests: int | None = None,
    max_embedding_requests: int | None = None,
    pacing: PacingConfig | None = None,
    budget: RequestBudget | None = None,
    strict_stop: bool = True,
) -> dict[str, Any]:
    """Re-do the failed or missing applicable parts of ``run_dir`` in place and return this session's log entry."""
    os.environ.setdefault("RAGAS_DO_NOT_TRACK", "true")
    run_dir = Path(run_dir)
    repo_root = Path(repo_root).resolve()
    run = read_run(run_dir)
    manifest = run["manifest"]
    config = load_config(run_dir / "config.yaml")  # the run's own copy, not the current file

    if config.fingerprint() != manifest["config_fingerprint"]:
        raise ResumeError("config.yaml in the run directory no longer matches the manifest fingerprint")
    dataset_path = repo_root / config.dataset.path
    if file_sha256(dataset_path) != manifest["dataset"]["sha256"]:
        raise ResumeError("golden dataset changed since the run started; start a new run instead")
    golden = {item.id: item for item in load_dataset(dataset_path).items}

    items_path = run_dir / "items.jsonl"
    raw_lines = [line for line in items_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    records: list[dict[str, Any]] = run["items"]
    record_ids = {r["id"] for r in records}
    selected = _normalize_items(items, record_ids & set(golden))
    selected_set = set(selected) if selected is not None else None

    expected_by_id = {g.id: applicable_metrics(g, config.metrics) for g in golden.values()}
    todo = [
        r
        for r in records
        if (selected_set is None or r["id"] in selected_set)
        and (pending(r, expected_by_id[r["id"]]) if judge else r.get("error"))
    ]

    if max_requests is not None and max_requests < 0:
        raise ResumeError("max_requests must be >= 0")
    if max_embedding_requests is not None and max_embedding_requests < 0:
        raise ResumeError("max_embedding_requests must be >= 0")
    if budget is not None and (max_requests is not None or max_embedding_requests is not None):
        raise ResumeError("pass either budget or max_requests/max_embedding_requests, not both")

    active_budget = budget
    if active_budget is None and judge and scorer is None:
        active_budget = RequestBudget(strict_stop=strict_stop, pacing=pacing)
        active_budget.bucket("judge", config.judge.llm.provider, max_requests=max_requests)
        active_budget.bucket("judge_embedding", config.judge.embedding.provider, max_requests=max_embedding_requests)

    session: dict[str, Any] = {
        "started_at": datetime.now(UTC).isoformat(),
        "judge": judge,
        "git": git_state(repo_root),
        "pending_items": len(todo),
        "rerun_items": [],
        "rescored_metrics": {},
        "stopped_on_daily_quota": None,
        "stop_reason": None,
        "stop_detail": None,
        "finished_at": None,
    }
    if selected is not None:
        session["selected_items"] = selected
    if active_budget is not None:
        session["provider_accounting"] = active_budget.snapshot()

    manifest.setdefault("resumes", []).append(session)
    _write_json(run_dir / "manifest.json", manifest)

    if todo and scorer is None and judge:
        from archagenticrag.evaluation.metrics import RagasScorer

        scorer = RagasScorer.from_judge_config(
            config.metrics,
            config.judge,
            instructor_max_retries=0,
            client_max_retries=0,
            budget=active_budget,
            pacing=pacing,
        )

    touched_ids: set[str] = set()
    aborted = False
    try:
        for record in todo:
            g = golden[record["id"]]
            if record.get("error"):
                if target is None:
                    target = build_target(config)
                res = await run_target(target, config.target, g.question)
                if res.error:
                    if is_daily_quota_error(res.error):
                        session["stopped_on_daily_quota"] = f"{g.id}: {res.error[:300]}"
                        session["stop_reason"] = stop_reason_for_error(res.error, strict=strict_stop) or "DAILY_QUOTA"
                        session["stop_detail"] = res.error[:500]
                        break
                    record["error"] = res.error
                    touched_ids.add(g.id)
                    record["triage"] = analysis.triage(g, record, config.triage)
                    _write_items(run_dir, records, raw_lines=raw_lines, touched_ids=touched_ids)
                    _write_json(run_dir / "manifest.json", manifest)
                    continue
                record.update(
                    answer=res.answer,
                    contexts=res.contexts,
                    context_doc_ids=res.context_doc_ids,
                    latency_s=res.latency_s,
                    retrieval_latency_s=res.retrieval_latency_s,
                    generation_latency_s=res.generation_latency_s,
                    llm_calls=res.llm_calls,
                    usage=res.usage,
                    error=None,
                    metrics={},
                    retrieval=analysis.retrieval_checks(g, res.contexts, res.context_doc_ids),
                    retrieval_results=res.retrieval_results,
                    retrieval_calls=res.retrieval_calls,
                )
                if config.target.record_keys:
                    record["recorded"] = res.recorded
                if res.provider_calls:
                    record["provider_calls"] = res.provider_calls
                touched_ids.add(g.id)
                session["rerun_items"].append(g.id)

            if not judge:
                record["triage"] = analysis.triage(g, record, config.triage)
                _write_items(run_dir, records, raw_lines=raw_lines, touched_ids=touched_ids)
                _write_json(run_dir / "manifest.json", manifest)
                continue

            only = failed_metrics(record, expected=expected_by_id[g.id])
            if only == []:
                # All applicable metrics already have valid values; only a stale "_scorer" marker remained.
                metrics = record.get("metrics")
                if isinstance(metrics, dict) and "_scorer" in metrics:
                    metrics.pop("_scorer", None)
                    touched_ids.add(g.id)
                    record["triage"] = analysis.triage(g, record, config.triage)
                    _write_items(run_dir, records, raw_lines=raw_lines, touched_ids=touched_ids)
                    _write_json(run_dir / "manifest.json", manifest)
                continue

            def _should_stop(outcome: Any) -> bool:
                if active_budget is not None and active_budget.stop_reason is not None:
                    return True
                return stop_reason_for_error(outcome.error, strict=False) is not None or is_daily_quota_error(outcome.error)

            judge_calls: list[dict[str, Any]] = []
            try:
                # Stop at the first quota/cap/provider stop inside the item so remaining metrics are left pending.
                with collect_provider_calls() as judge_calls:
                    outcomes = await scorer.score(
                        g, record["answer"], record["contexts"], only=only, stop=_should_stop
                    )
            except Exception as exc:  # scorer-level failure: record, preserve existing valid metrics
                metrics = record.get("metrics")
                if not isinstance(metrics, dict):
                    metrics = {}
                    record["metrics"] = metrics
                metrics["_scorer"] = {
                    "value": None,
                    "reason": None,
                    "error": f"{type(exc).__name__}: {exc}",
                }
                outcomes = []
                if active_budget is not None:
                    active_budget.record_stop("SCORER_ERROR", f"{type(exc).__name__}: {exc}")
            else:
                metrics = record.get("metrics")
                if not isinstance(metrics, dict):
                    metrics = {}
                    record["metrics"] = metrics
                if only is None and "_scorer" not in metrics:
                    metrics = {}
                    record["metrics"] = metrics
                metrics.pop("_scorer", None)
                for o in outcomes:
                    metrics[o.name] = o.to_dict()
                session["rescored_metrics"][g.id] = [o.name for o in outcomes if o.value is not None]
            finally:
                if judge_calls:
                    record.setdefault("judge_provider_calls", []).extend(judge_calls)
                touched_ids.add(g.id)
                record["triage"] = analysis.triage(g, record, config.triage)
                if active_budget is not None:
                    session["provider_accounting"] = active_budget.snapshot()
                _write_items(run_dir, records, raw_lines=raw_lines, touched_ids=touched_ids)
                _write_json(run_dir / "manifest.json", manifest)

            if active_budget is not None:
                issues = active_budget.verify_consistency()
                session["provider_accounting"] = active_budget.snapshot()
                if issues:
                    session["stop_reason"] = active_budget.stop_reason
                    session["stop_detail"] = active_budget.stop_detail
                    _write_json(run_dir / "manifest.json", manifest)
                    break

            quota_error = next((o.error for o in outcomes if is_daily_quota_error(o.error)), None)
            any_stop_reason = None
            any_stop_detail = None
            if active_budget is not None and active_budget.stop_reason is not None:
                any_stop_reason = active_budget.stop_reason
                any_stop_detail = active_budget.stop_detail
            elif quota_error:
                any_stop_reason = stop_reason_for_error(quota_error, strict=strict_stop) or "DAILY_QUOTA"
                any_stop_detail = quota_error[:500]
            else:
                for o in outcomes:
                    if o.error and not o.error.startswith("not scored:"):
                        reason = stop_reason_for_error(o.error, strict=False)
                        if reason is not None:
                            any_stop_reason = reason
                            any_stop_detail = o.error[:500]
                            break

            if quota_error:
                session["stopped_on_daily_quota"] = f"{g.id}: {quota_error[:300]}"
            if any_stop_reason is not None:
                session["stop_reason"] = any_stop_reason
                session["stop_detail"] = any_stop_detail
                break
    except BaseException:
        aborted = True
        raise
    finally:
        if active_budget is not None:
            session["provider_accounting"] = active_budget.snapshot()
            if session["stop_reason"] is None and active_budget.stop_reason is not None:
                session["stop_reason"] = active_budget.stop_reason
                session["stop_detail"] = active_budget.stop_detail
        if aborted:
            _write_json(run_dir / "manifest.json", manifest)

    if touched_ids:
        _write_items(run_dir, records, raw_lines=raw_lines, touched_ids=touched_ids)
    _write_json(run_dir / "summary.json", analysis.summarize(records, config.pricing))

    session["finished_at"] = datetime.now(UTC).isoformat()
    session["still_pending_items"] = sum(1 for r in records if pending(r, expected_by_id[r["id"]]))
    _write_json(run_dir / "manifest.json", manifest)
    return session


def resume(run_dir: str | Path, **kwargs: Any) -> dict[str, Any]:
    return asyncio.run(resume_evaluation(run_dir, **kwargs))
