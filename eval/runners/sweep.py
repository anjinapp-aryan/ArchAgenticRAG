"""Compare many retrieval pipelines without a server, an LLM or judge quota.

Usage: python eval/runners/sweep.py eval/sweeps/peps-v1-retrieval.yaml

Writes eval/sweeps/out/<time>-<name>-<fingerprint>/{results.json,report.md}. Never touches
eval/results, qrels files or a Qdrant server. See archagenticrag.evaluation.sweep.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

from archagenticrag.evaluation.sweep import load_spec, run_sweep, to_markdown

REPO_ROOT = Path(__file__).resolve().parents[2]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("spec", type=Path)
    parser.add_argument("--out", type=Path, default=REPO_ROOT / "eval" / "sweeps" / "out")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    result = run_sweep(load_spec(args.spec), REPO_ROOT)
    # Timestamped: a rerun after a code or package change never overwrites an earlier result.
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    out = args.out / f"{stamp}-{result['name']}-{result['fingerprint']}"
    out.mkdir(parents=True)
    (out / "results.json").write_text(json.dumps(result, indent=1, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    report = to_markdown(result)
    (out / "report.md").write_text(report, encoding="utf-8", newline="\n")
    print(report)
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
