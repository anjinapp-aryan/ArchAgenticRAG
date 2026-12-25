"""Experiment 12 changes one variable: the chunk size (and the collection that holds it)."""

from __future__ import annotations

from pathlib import Path

import yaml

CONFIGS = Path(__file__).resolve().parents[2] / "eval" / "configs"


def load(name: str) -> dict:
    return yaml.safe_load((CONFIGS / name).read_text(encoding="utf-8"))


def test_control_is_experiment_02_with_an_explicit_tie_order():
    exp02, control = load("exp02-hybrid-bm25.yaml"), load("exp12-control-hybrid480.yaml")
    exp02["run_name"] = control["run_name"]
    exp02["system"]["retrieval"]["fusion"] = "client_rrf"
    assert exp02 == control


def test_treatment_changes_only_the_chunk_size():
    control, treatment = load("exp12-control-hybrid480.yaml"), load("exp12-hybrid256.yaml")
    assert treatment["system"]["chunking"]["max_tokens"] == 256
    control["run_name"] = treatment["run_name"]
    control["system"]["chunking"]["max_tokens"] = 256
    control["system"]["retrieval"]["qdrant"]["collection"] = "peps_v1_bge_small_docling_256_hybrid_bm25"
    assert control == treatment
