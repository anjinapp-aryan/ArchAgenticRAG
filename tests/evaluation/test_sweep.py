"""Retrieval-only sweep: pure functions, plus an end-to-end run with fake models."""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml
from langchain_core.documents import Document
from langchain_core.embeddings import DeterministicFakeEmbedding

from archagenticrag.evaluation import sweep
from archagenticrag.evaluation.dataset import load_dataset
from tests.rag.test_prefetch_k import WordSparse

REPO_ROOT = Path(__file__).resolve().parents[2]
SPEC = REPO_ROOT / "eval" / "sweeps" / "peps-v1-retrieval.yaml"
BASE_SYSTEM = yaml.safe_load((REPO_ROOT / "eval" / "configs" / "baseline-basic-rag.yaml").read_text(encoding="utf-8"))["system"]


def test_committed_spec_expands_with_the_baseline_first():
    spec = sweep.load_spec(SPEC)
    variants, rejected = sweep.expand(BASE_SYSTEM, spec.grid)
    assert next(iter(variants)) == "dense-k4-t480"
    assert rejected == []
    assert set(spec.reference_runs) <= set(variants)


def test_invalid_combinations_are_reported_not_dropped():
    variants, rejected = sweep.expand(BASE_SYSTEM, [{"retrieval.prefetch_k": [20]}])
    assert list(variants) == ["dense-k4-t480"]
    assert "prefetch_k" in rejected[0]["reason"]


def test_two_settings_behind_one_label_fail_loudly():
    with pytest.raises(ValueError, match="share the label"):
        sweep.expand(BASE_SYSTEM, [{"chunking.merge_peers": [False]}])


def test_overrides_do_not_mutate_the_base():
    changed = sweep.apply_overrides(BASE_SYSTEM, {"retrieval.top_k": 8})
    assert changed["retrieval"]["top_k"] == 8
    assert BASE_SYSTEM["retrieval"]["top_k"] == 4


def test_evidence_recall_counts_quotes_not_chunks():
    evidence = [{"chunks": ["a", "b"]}, {"chunks": ["c"]}, {"chunks": []}]
    assert sweep.evidence_recall(["a", "b"], evidence) == pytest.approx(1 / 3)


def test_paired_p():
    assert sweep.paired_p([0.5, 1.0], [0.5, 1.0]) == 1.0
    assert sweep.paired_p([1.0] * 12, [0.0] * 12) < 0.01


def test_pareto_front_keeps_trade_offs_and_ties():
    points = {
        "cheap": {"q": 0.5, "cost": 1},
        "good": {"q": 0.9, "cost": 3},
        "twin": {"q": 0.9, "cost": 3},
        "worse": {"q": 0.4, "cost": 2},
    }
    assert sweep.pareto_front(points, ("q",), ("cost",)) == ["cheap", "good", "twin"]


def test_recommendation_respects_the_context_budget():
    def entry(recall, chars, p=None):
        vs = {} if p is None else {"evidence_recall": {"delta": recall - 0.5, "p_adjusted": p}}
        return {"mean": {"evidence_recall": recall, "mrr": 0.5}, "context_chars": chars, "vs_control": vs}

    results = {"control": entry(0.5, 1000), "big": entry(0.9, 2000, 0.001), "same": entry(0.6, 1050, 0.4)}
    assert sweep.recommend(results, "control") == {"variant": "same", "context_budget_chars": pytest.approx(1100), "significant": False}


def test_compare_adjusts_p_values_across_variants():
    def entry(value):
        return {"per_query": {f"q{i}": {"evidence_recall": value, "mrr": value} for i in range(8)}}

    results = {"control": entry(0.0), "better": entry(1.0), "same": entry(0.0)}
    sweep.compare(results, "control")
    better, same = (results[k]["vs_control"]["evidence_recall"] for k in ("better", "same"))
    assert (better["wins"], better["losses"], same["wins"]) == (8, 0, 0)
    assert better["p_adjusted"] == pytest.approx(min(1.0, better["p"] * 2))  # Benjamini-Hochberg over 2 tests
    assert results["control"]["vs_control"] == {}


def test_reference_agreement_lists_differing_items(tmp_path):
    lines = ['{"id": "A", "retrieval_results": [{"chunk_id": "x"}]}', '{"id": "B", "retrieval_results": [{"chunk_id": "y"}]}']
    (tmp_path / "items.jsonl").write_text("\n".join(lines), encoding="utf-8")
    records = [{"id": "A", "retrieval_results": [{"chunk_id": "x"}]}, {"id": "B", "retrieval_results": [{"chunk_id": "z"}]}]
    found = sweep.reference_agreement(records, tmp_path, {"chunk_catalog": {}})
    assert (found["compared"], found["identical"], found["differing"]) == (2, 1, ["B"])


def test_reference_run_for_an_unknown_variant_is_rejected():
    spec = sweep.SweepSpec(
        sweep_version=1, name="t", base=Path("eval/configs/baseline-basic-rag.yaml"), grid=[{"retrieval.top_k": [8]}],
        reference_runs={"typo": Path("x")},
    )
    with pytest.raises(ValueError, match="typo"):
        sweep.run_sweep(spec, REPO_ROOT)


def test_end_to_end_with_fake_models():
    dataset = load_dataset(REPO_ROOT / "eval" / "datasets" / "peps-v1" / "golden.json")
    answerable = [i for i in dataset.items if i.evidence and i.expected_behavior.value == "answer"]

    def chunker(corpus_dir, settings):
        quotes = [(ev.doc_id, ev.quote) for item in answerable for ev in item.evidence]
        docs = [
            Document(page_content=quote, metadata={"doc_id": doc_id, "chunk_id": f"{doc_id}#{n:03d}"})
            for n, (doc_id, quote) in enumerate(quotes)
        ]
        return docs, {}, None

    spec = sweep.SweepSpec(
        sweep_version=1, name="t", base=Path("eval/configs/baseline-basic-rag.yaml"), grid=[{"retrieval.top_k": [8]}],
        reference_runs={"dense-k8-t480": Path("eval/results/not-here")},
    )
    result = sweep.run_sweep(
        spec, REPO_ROOT, chunker=chunker, embeddings_factory=lambda s: DeterministicFakeEmbedding(size=384), log=lambda m: None
    )

    assert result["queries"] == len(answerable)
    assert list(result["variants"]) == ["dense-k4-t480", "dense-k8-t480"]
    wider = result["variants"]["dense-k8-t480"]
    assert wider["mean"]["evidence_recall"] >= result["variants"]["dense-k4-t480"]["mean"]["evidence_recall"]
    assert 0 <= wider["vs_control"]["evidence_recall"]["p_adjusted"] <= 1
    report = sweep.to_markdown(result)
    assert "Answer quality is NOT measured" in report and "NOT RUN, `not-here`" in report


def test_hybrid_and_multi_chunking_variants_reuse_caches_without_mixing_them(monkeypatch):
    """One chunk set per chunking, one index per (chunking, mode), one model of each kind."""
    chunkings, sparse_built, embeddings_built, indexed = [], [], [], []
    real_index = sweep.index_documents

    def chunker(corpus_dir, settings):
        chunkings.append(settings.max_tokens)
        docs = [
            Document(page_content=f"chunk {i} size {settings.max_tokens}", metadata={"doc_id": "pep-0008", "chunk_id": f"t{settings.max_tokens}#{i}"})
            for i in range(12)
        ]
        return docs, {}, None

    def counting_index(client, settings, embeddings, chunks, meta, **kwargs):
        indexed.append((settings.chunking.max_tokens, settings.retrieval.mode, {c.metadata["chunk_id"].split("#")[0] for c in chunks}))
        return real_index(client, settings, embeddings, chunks, meta, **kwargs)

    monkeypatch.setattr(sweep, "index_documents", counting_index)
    retrieved: dict[str, set[str]] = {}
    real_score = sweep.score

    def spying_score(records, qrels):
        chunk_ids = {hit["chunk_id"] for r in records for hit in r["retrieval_results"]}
        retrieved[str(len(retrieved))] = {c.split("#")[0] for c in chunk_ids} | {c.split("#")[0] for c in qrels["chunk_catalog"]}
        return real_score(records, qrels)

    monkeypatch.setattr(sweep, "score", spying_score)
    spec = sweep.SweepSpec(
        sweep_version=1,
        name="t",
        base=Path("eval/configs/baseline-basic-rag.yaml"),
        grid=[
            {"chunking.max_tokens": [256, 480], "retrieval.top_k": [4, 8]},
            {
                "chunking.max_tokens": [256, 480],
                "retrieval.top_k": [4, 8],
                "retrieval.mode": ["hybrid"],
                "retrieval.fusion": ["rrf"],
                "retrieval.sparse": [{"provider": "local", "model": "Qdrant/bm25", "modifier": "idf"}],
            },
        ],
    )

    result = sweep.run_sweep(
        spec,
        REPO_ROOT,
        chunker=chunker,
        embeddings_factory=lambda s: embeddings_built.append(s.model) or DeterministicFakeEmbedding(size=384),
        sparse_factory=lambda s: sparse_built.append(s.model) or WordSparse(),
        log=lambda m: None,
    )

    assert len(result["variants"]) == 8
    assert sorted(chunkings) == [256, 480]
    assert (len(embeddings_built), len(sparse_built)) == (1, 1)
    assert sorted((t, mode) for t, mode, _ in indexed) == [(256, "dense"), (256, "hybrid"), (480, "dense"), (480, "hybrid")]
    assert all(prefixes == {f"t{t}"} for t, _, prefixes in indexed)
    # every variant's results and qrels come from its own chunking only
    for label, prefixes in zip(result["variants"], retrieved.values(), strict=True):
        assert prefixes == {label.split("-")[2]}, label
