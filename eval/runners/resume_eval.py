"""Finish a run that stopped part-way (for example on a free-tier daily quota).

Usage: python eval/runners/resume_eval.py eval/results/<run_id> [--no-judge] [--items A01] [--max-requests N]

Keeps every recorded answer and metric value. Re-runs only failed system calls and re-scores
only missing or failed applicable metrics. Stops immediately on HTTP 429, quota errors, or
hard request-cap exhaustion.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from dotenv import load_dotenv

from archagenticrag.evaluation.quota import PacingConfig
from archagenticrag.evaluation.resume import resume
from archagenticrag.provider_fallback import render_health

REPO_ROOT = Path(__file__).resolve().parents[2]


def _parse_items(raw_items: list[str] | None) -> list[str] | None:
    if raw_items is None:
        return None
    parsed: list[str] = []
    for token in raw_items:
        for part in token.split(","):
            parsed.append(part.strip())
    return parsed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run_dir", type=Path)
    parser.add_argument("--no-judge", action="store_true", help="only re-run failed system calls; score nothing")
    parser.add_argument("--items", nargs="+", help="restrict resume to specific golden item id(s), space or comma separated")
    parser.add_argument("--max-requests", type=int, default=None, help="hard pre-HTTP cap on judge LLM requests")
    parser.add_argument(
        "--max-embedding-requests", type=int, default=None, help="hard pre-HTTP cap on judge embedding requests"
    )
    parser.add_argument("--min-interval-s", type=float, default=0.0, help="minimum seconds between judge HTTP sends")
    parser.add_argument(
        "--itpm-soft-limit",
        type=int,
        default=None,
        help="local rolling-60s input-token pacing target (NOT a quota compliance guarantee)",
    )
    args = parser.parse_args()
    load_dotenv(REPO_ROOT / ".env")  # gitignored; never overrides variables already set

    pacing = None
    # Use != 0.0 (not > 0) so negative or NaN values fail loudly in PacingConfig validation.
    if args.min_interval_s != 0.0 or args.itpm_soft_limit is not None:
        pacing = PacingConfig(min_interval_s=args.min_interval_s, itpm_soft_limit=args.itpm_soft_limit)

    session = resume(
        args.run_dir,
        repo_root=REPO_ROOT,
        judge=not args.no_judge,
        items=_parse_items(args.items),
        max_requests=args.max_requests,
        max_embedding_requests=args.max_embedding_requests,
        pacing=pacing,
    )
    summary = json.loads((args.run_dir / "summary.json").read_text(encoding="utf-8"))
    keys = ("pending_items", "rerun_items", "stopped_on_daily_quota", "stop_reason", "still_pending_items")
    out = {k: session[k] for k in keys if k in session}
    if "selected_items" in session:
        out["selected_items"] = session["selected_items"]
    print(json.dumps(out, indent=2))
    if session.get("provider_accounting"):
        print(json.dumps({"provider_accounting": session["provider_accounting"]}, indent=2))
    print(json.dumps({k: summary[k] for k in ("system_errors", "metric_value_missing", "failure_matrix")}, indent=2))
    if summary.get("provider_health"):
        print(render_health(summary["provider_health"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
