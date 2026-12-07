"""Retrieval-only pipeline sweep: expand a search space, index in memory, score, compare.

The idea (grid over retrieval settings, score each on a labelled set, recommend one) follows
AutoRAG's legacy node optimizer (docs/architecture/OSS_REUSE_DECISIONS.md); no code is taken
from it. Every moving part is reused: ``rag.settings`` validates each variant, ``rag`` ingests
and retrieves exactly as the graphs do, ``relevance`` builds the labels, ``ranking``
(ir-measures) scores them, SciPy does the statistics, and qdrant-client's in-memory mode
replaces the server. No LLM is called, so results say nothing about answer quality.

Two limits a reader must keep in mind. The best of many variants on one small labelled set is
optimistically biased, so a recommendation is a hypothesis for a pre-registered experiment, not a
result. Latency is measured on the in-memory store and only ranks variants within one sweep.
"""

from __future__ import annotations

import copy
import hashlib
import itertools
import json
import statistics
import time
from collections.abc import Callable
from importlib import metadata
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_serializer

from archagenticrag.evaluation.config import load_config
from archagenticrag.evaluation.dataset import GoldenDataset, file_sha256, load_dataset
from archagenticrag.evaluation.ranking import run_ranking
from archagenticrag.evaluation.relevance import build_qrels
from archagenticrag.evaluation.retrieval_trace import describe_documents
from archagenticrag.evaluation.tracking import git_state, package_versions
from archagenticrag.graphs.basic_rag import make_retriever
from archagenticrag.rag.settings import RAGSettings, SettingsError, parse_settings
from archagenticrag.rag.vector_store import index_documents, open_store

METRICS = ("evidence_recall", "mrr", "ndcg@4", "doc_recall")
COMPARED = ("evidence_recall", "mrr")  # tested against the control
PERMUTATIONS = 20_000
ALPHA = 0.05
BUDGET_SLACK = 1.10  # "same context budget" = at most 10% more characters than the control
MAX_VARIANTS = 200
WHOLE_LIST = 1000  # above any list: top_k <= 50, and a neighbour window adds at most 6 chunks per hit


class SweepSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sweep_version: Literal[1]
    name: str = Field(pattern=r"^[a-z0-9][a-z0-9-]*$")
    base: Path  # an evaluation config; its system section is the control
    # Each block is a grid: {"retrieval.top_k": [4, 8], ...}. A value of null removes the key.
    grid: list[dict[str, list[Any]]] = Field(min_length=1)
    # variant label -> recorded run directory, to check the sweep reproduces real runs
    reference_runs: dict[str, Path] = Field(default_factory=dict)

    # Forward slashes in the recorded spec, so the fingerprint is the same on every system.
    @field_serializer("base")
    def _posix_base(self, value: Path) -> str:
        return value.as_posix()

    @field_serializer("reference_runs")
    def _posix_runs(self, value: dict[str, Path]) -> dict[str, str]:
        return {label: path.as_posix() for label, path in value.items()}


def load_spec(path: Path) -> SweepSpec:
    return SweepSpec.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))


def apply_overrides(system: dict[str, Any], overrides: dict[str, Any]) -> dict[str, Any]:
    result = copy.deepcopy(system)
    for dotted, value in overrides.items():
        *parents, leaf = dotted.split(".")
        node = result
        for key in parents:
            if not isinstance(node.get(key), dict):
                node[key] = {}
            node = node[key]
        if value is None:
            node.pop(leaf, None)
        else:
            node[leaf] = copy.deepcopy(value)
    return result


def variant_label(settings: RAGSettings) -> str:
    r = settings.retrieval
    parts = [r.mode if r.search_type == "similarity" else r.search_type, f"k{r.top_k}", f"t{settings.chunking.max_tokens}"]
    if r.fetch_k:
        parts.append(f"fetch{r.fetch_k}")
    if r.prefetch_k:
        parts.append(f"prefetch{r.prefetch_k}")
    if r.fusion == "client_rrf":
        parts.append("clientrrf")
    if r.dense_weight is not None:
        parts.append(f"w{r.dense_weight:g}")
    if r.neighbor_window:
        parts.append(f"window{r.neighbor_window}")
    if settings.reranker:
        parts.append(f"cand{r.candidate_k}-{settings.reranker.model.split('/')[-1]}")
    return "-".join(parts)


def expand(base_system: dict[str, Any], grid: list[dict[str, list[Any]]]) -> tuple[dict[str, RAGSettings], list[dict[str, Any]]]:
    """Distinct valid variants (control first) and the rejected combinations with their reason."""
    control = parse_settings(base_system)
    variants = {variant_label(control): control}
    rejected: list[dict[str, Any]] = []
    for block in grid:
        for values in itertools.product(*block.values()):
            overrides = dict(zip(block, values, strict=True))
            try:
                settings = parse_settings(apply_overrides(base_system, overrides))
                if settings.decomposition is not None:
                    raise SettingsError("decomposition needs an LLM; a retrieval-only sweep cannot run it")
            except SettingsError as exc:
                rejected.append({"overrides": overrides, "reason": str(exc)})
                continue
            label = variant_label(settings)
            if label in variants and variants[label] != settings:
                raise ValueError(f"two different variants share the label {label!r}; vary one of the labelled settings only")
            variants[label] = settings
    if len(variants) > MAX_VARIANTS:
        raise ValueError(f"{len(variants)} variants exceed the limit of {MAX_VARIANTS}")
    return variants, rejected


def _index_key(settings: RAGSettings) -> str:
    r = settings.retrieval
    return json.dumps(
        [settings.embedding.model, settings.chunking.model_dump(), r.mode, r.sparse and r.sparse.model_dump()], sort_keys=True
    )


def evidence_recall(retrieved: list[str], evidence: list[dict[str, Any]]) -> float:
    """Share of an item's gold evidence quotes found in the context, comparable across chunkings.

    A quote that no chunk contains (split by the chunking) counts as missed.
    """
    got = set(retrieved)
    return sum(1 for ev in evidence if got.intersection(ev["chunks"])) / len(evidence)


def score(records: list[dict[str, Any]], qrels: dict[str, Any]) -> dict[str, dict[str, float]]:
    """Per-query METRICS for the items whose expected behaviour is to answer."""
    ranking = run_ranking(records, qrels, cutoffs=(4, WHOLE_LIST))
    by_id = {r["id"]: r for r in records}
    per_query = {}
    for qid, values in ranking["chunk"]["per_query"].items():
        retrieved = [hit["chunk_id"] for hit in by_id[qid]["retrieval_results"]]
        per_query[qid] = {
            "evidence_recall": evidence_recall(retrieved, qrels["queries"][qid]["evidence"]),
            "mrr": values["mrr"],
            "ndcg@4": values["ndcg@4"],
            "doc_recall": ranking["doc"]["per_query"][qid][f"recall@{WHOLE_LIST}"],
        }
    return per_query


def paired_p(variant: list[float], control: list[float]) -> float:
    """Two-sided paired permutation (sign-flip) test on the per-query differences."""
    import numpy as np
    from scipy.stats import permutation_test

    diff = np.asarray(variant) - np.asarray(control)
    if not diff.any():
        return 1.0
    result = permutation_test(
        (diff,), np.mean, permutation_type="samples", n_resamples=PERMUTATIONS, vectorized=False,
        rng=np.random.default_rng(0),
    )
    return float(result.pvalue)


def compare(results: dict[str, dict[str, Any]], control: str) -> None:
    """Add deltas, wins/losses and Benjamini-Hochberg adjusted p-values against the control."""
    from scipy.stats import false_discovery_control

    others = [label for label in results if label != control]
    base = results[control]["per_query"]
    for label in results:
        results[label]["vs_control"] = {}
    for metric in COMPARED:
        raw = []
        for label in others:
            mine = results[label]["per_query"]
            qids = sorted(base)
            a, b = [mine[q][metric] for q in qids], [base[q][metric] for q in qids]
            raw.append(paired_p(a, b))
            results[label]["vs_control"][metric] = {
                "delta": statistics.fmean(a) - statistics.fmean(b),
                "wins": sum(x > y for x, y in zip(a, b)),
                "losses": sum(x < y for x, y in zip(a, b)),
                "p": raw[-1],
            }
        if raw:
            for label, adjusted in zip(others, false_discovery_control(raw)):
                results[label]["vs_control"][metric]["p_adjusted"] = float(adjusted)


def pareto_front(points: dict[str, dict[str, float]], maximize: tuple[str, ...], minimize: tuple[str, ...]) -> list[str]:
    """Labels no other point matches or beats on every objective while beating it on one."""
    def vector(p: dict[str, float]) -> list[float]:
        return [p[m] for m in maximize] + [-p[m] for m in minimize]

    vectors = {label: vector(p) for label, p in points.items()}
    return [
        label
        for label, mine in vectors.items()
        if not any(other != mine and all(o >= m for o, m in zip(other, mine)) for other in vectors.values())
    ]


def recommend(results: dict[str, dict[str, Any]], control: str) -> dict[str, Any]:
    """Best evidence recall (then MRR, then less context) within the control's context budget."""
    budget = results[control]["context_chars"] * BUDGET_SLACK
    eligible = [label for label, r in results.items() if r["context_chars"] <= budget]
    best = max(eligible, key=lambda x: (results[x]["mean"]["evidence_recall"], results[x]["mean"]["mrr"], -results[x]["context_chars"]))
    test = results[best]["vs_control"].get("evidence_recall")
    significant = bool(test and test["delta"] > 0 and test["p_adjusted"] < ALPHA)
    return {"variant": best, "context_budget_chars": budget, "significant": significant}


def _percentile(values: list[float], q: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(q * (len(ordered) - 1)))]


def reference_agreement(records: list[dict[str, Any]], run_dir: Path, qrels: dict[str, Any]) -> dict[str, Any]:
    """How many items retrieve the same chunks, in the same order, as a recorded run."""
    from archagenticrag.evaluation.ranking import ranked_chunk_ids

    catalog = {entry["sha256"]: cid for cid, entry in qrels["chunk_catalog"].items()}
    recorded = {}
    for line in (run_dir / "items.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            item = json.loads(line)
            if not item.get("error"):
                recorded[item["id"]] = ranked_chunk_ids(item, catalog)[0]
    shared = [r for r in records if r["id"] in recorded]
    differing = sorted(r["id"] for r in shared if ranked_chunk_ids(r, catalog)[0] != recorded[r["id"]])
    return {"run": run_dir.name, "compared": len(shared), "identical": len(shared) - len(differing), "differing": differing}


def run_sweep(
    spec: SweepSpec,
    repo_root: Path,
    *,
    chunker: Callable[..., Any] | None = None,
    embeddings_factory: Callable[..., Any] | None = None,
    sparse_factory: Callable[..., Any] | None = None,
    encoder_factory: Callable[..., Any] | None = None,
    log: Callable[[str], None] = print,
) -> dict[str, Any]:
    """Run every variant. The factories can be injected (tests); defaults are the real ones."""
    from qdrant_client import QdrantClient

    from archagenticrag.rag import ingestion, rerank, vector_store

    chunker = chunker or ingestion.chunk_corpus
    embeddings_factory = embeddings_factory or vector_store.make_embeddings
    sparse_factory = sparse_factory or vector_store.make_sparse_embeddings
    encoder_factory = encoder_factory or rerank.make_encoder

    config = load_config(repo_root / spec.base)
    base_system = config.system.model_dump(mode="json")
    variants, rejected = expand(base_system, spec.grid)
    unknown = sorted(set(spec.reference_runs) - set(variants))
    if unknown:
        raise ValueError(f"reference_runs name no variant: {', '.join(unknown)}")
    control = next(iter(variants))
    dataset_path = repo_root / config.dataset.path
    dataset: GoldenDataset = load_dataset(dataset_path)
    corpus_dir = repo_root / config.dataset.corpus_dir
    items = [i for i in dataset.items if i.evidence and i.expected_behavior.value == "answer"]
    if not items:
        raise ValueError("the dataset has no answerable item with evidence")

    cache: dict[str, Any] = {}

    def cached(key: str, build: Callable[[], Any]) -> Any:
        if key not in cache:
            cache[key] = build()
        return cache[key]

    results: dict[str, dict[str, Any]] = {}
    references: dict[str, Any] = {}
    for number, (label, settings) in enumerate(variants.items(), start=1):
        log(f"[{number}/{len(variants)}] {label}")
        chunking = json.dumps(settings.chunking.model_dump(), sort_keys=True)
        chunks, _, _ = cached(f"chunks:{chunking}", lambda: chunker(corpus_dir, settings.chunking))
        qrels = cached(f"qrels:{chunking}", lambda: build_qrels(dataset, chunks, {"chunking": settings.chunking.model_dump()}))
        embeddings = cached(f"embed:{settings.embedding.model}", lambda: embeddings_factory(settings.embedding))
        sparse = None
        if settings.retrieval.mode == "hybrid":
            sparse = cached(f"sparse:{settings.retrieval.sparse.model}", lambda: sparse_factory(settings.retrieval.sparse))

        def build_index() -> tuple[Any, float]:
            client = QdrantClient(":memory:")  # a private store per index: no server, nothing persisted
            started = time.perf_counter()
            index_documents(client, settings, embeddings, chunks, {}, sparse_embeddings=sparse)
            return client, time.perf_counter() - started

        client, index_seconds = cached(f"index:{_index_key(settings)}", build_index)
        store, _ = open_store(client, settings, embeddings, sparse)
        encoder = None
        if settings.reranker is not None:
            encoder = cached(f"encoder:{settings.reranker.model}", lambda: encoder_factory(settings.reranker.model))
        retriever = make_retriever(store, settings, encoder)

        retriever.invoke(items[0].question)  # warm-up, not timed
        records, latencies, chars = [], [], []
        for item in items:
            started = time.perf_counter()
            documents = retriever.invoke(item.question)
            latencies.append(time.perf_counter() - started)
            chars.append(sum(len(d.page_content) for d in documents))
            records.append({"id": item.id, "retrieval_results": describe_documents(documents)})

        per_query = score(records, qrels)
        results[label] = {
            "settings": settings.model_dump(mode="json", include={"embedding", "retrieval", "chunking", "reranker"}, exclude_none=True),
            "mean": {m: statistics.fmean(q[m] for q in per_query.values()) for m in METRICS},
            "per_query": per_query,
            "context_chars": statistics.fmean(chars),
            "latency_p50_ms": 1000 * _percentile(latencies, 0.5),
            "latency_p95_ms": 1000 * _percentile(latencies, 0.95),
            "chunks_indexed": len(chunks),
            "index_seconds": index_seconds,
            "unmatched_evidence": len(qrels["unmatched_evidence"]),
        }
        if label in spec.reference_runs:
            run_dir = repo_root / spec.reference_runs[label]
            if (run_dir / "items.jsonl").is_file():
                references[label] = reference_agreement(records, run_dir, qrels)
            else:  # eval/results is not in git, so a fresh clone has no recorded runs
                references[label] = {"run": run_dir.name, "missing": True}

    compare(results, control)
    flat = {label: {**r["mean"], "context_chars": r["context_chars"]} for label, r in results.items()}
    corpus_manifest = corpus_dir / "MANIFEST.json"
    spec_dump = spec.model_dump(mode="json")
    inputs = [spec_dump, base_system, file_sha256(dataset_path), file_sha256(corpus_manifest)]
    return {
        "name": spec.name,
        # Identifies the inputs. Code and package versions are recorded below, not hashed.
        "fingerprint": hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()[:16],
        "spec": spec_dump,
        "git": git_state(repo_root),
        "packages": {**package_versions(), **{p: metadata.version(p) for p in ("fastembed", "ir-measures", "scipy")}},
        "dataset": {"dataset_id": dataset.dataset_id, "version": dataset.version, "sha256": file_sha256(dataset_path)},
        "corpus_manifest_sha256": file_sha256(corpus_manifest),
        "queries": len(items),
        "control": control,
        "variants": results,
        "rejected": rejected,
        "pareto_front": pareto_front(flat, ("evidence_recall", "mrr"), ("context_chars",)),
        "recommendation": recommend(results, control),
        "reference_agreement": references,
    }


def to_markdown(result: dict[str, Any]) -> str:
    control, front = result["control"], set(result["pareto_front"])
    rec = result["recommendation"]
    lines = [
        f"# Retrieval sweep: {result['name']} ({result['fingerprint']})",
        "",
        f"Retrieval only, n = {result['queries']} answerable questions, no LLM. Control: `{control}`.",
        "Answer quality is NOT measured. Latency is from the in-memory store: compare within this sweep only.",
        "",
        "| Variant | Evidence recall | MRR | nDCG@4 | Doc recall | Context chars | p50 ms | p95 ms | Δ evidence recall (win/loss, adj. p) | Pareto |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---|---|",
    ]
    order = sorted(result["variants"], key=lambda x: (-result["variants"][x]["mean"]["evidence_recall"], x))
    for label in order:
        r = result["variants"][label]
        test = r["vs_control"].get("evidence_recall")
        delta = "control" if test is None else f"{test['delta']:+.3f} ({test['wins']}/{test['losses']}, p={test['p_adjusted']:.3f})"
        m = r["mean"]
        lines.append(
            f"| `{label}` | {m['evidence_recall']:.3f} | {m['mrr']:.3f} | {m['ndcg@4']:.3f} | {m['doc_recall']:.3f} "
            f"| {r['context_chars']:.0f} | {r['latency_p50_ms']:.0f} | {r['latency_p95_ms']:.0f} | {delta} "
            f"| {'yes' if label in front else ''} |"
        )
    lines += [
        "",
        f"Best within the control's context budget (≤ {rec['context_budget_chars']:.0f} chars): `{rec['variant']}`. "
        + ("Evidence recall gain passes the adjusted 0.05 test." if rec["significant"]
           else "No significant evidence-recall gain over the control."),
        "The best of many variants on one small set is optimistically biased: confirm it in a pre-registered experiment.",
    ]
    for label, ref in result["reference_agreement"].items():
        if ref.get("missing"):
            lines.append(f"Reproduction check `{label}`: NOT RUN, `{ref['run']}` is not on this machine.")
            continue
        lines.append(
            f"Reproduction check `{label}` vs `{ref['run']}`: {ref['identical']}/{ref['compared']} identical ranked lists"
            + (f" (differing: {', '.join(ref['differing'])})." if ref["differing"] else ".")
        )
    if any(r["settings"]["retrieval"]["mode"] == "hybrid" for r in result["variants"].values()):
        lines.append(
            "Hybrid lists can differ from a Qdrant server run: equal RRF scores are ordered differently by the two stores."
        )
    if result["rejected"]:
        lines.append(f"{len(result['rejected'])} grid combinations were rejected as invalid settings (see results.json).")
    return "\n".join(lines) + "\n"
