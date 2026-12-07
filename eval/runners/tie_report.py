"""Reproducibility report for a recorded hybrid run, from an in-memory rebuild of its index.

Usage: python eval/runners/tie_report.py eval/configs/exp02-hybrid-bm25.yaml eval/results/<run_id> [--out report.md]

No server, no LLM; the recorded run is only read. See archagenticrag.evaluation.ties.
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
from pathlib import Path

from qdrant_client import QdrantClient, models

from archagenticrag.evaluation.config import load_config
from archagenticrag.evaluation.dataset import load_dataset
from archagenticrag.evaluation.relevance import build_qrels
from archagenticrag.evaluation.sweep import score
from archagenticrag.evaluation.ties import classify, rrf_scores, tie_groups, valid_top_k
from archagenticrag.evaluation.tracking import git_state
from archagenticrag.graphs.basic_rag import make_retriever
from archagenticrag.rag.ingestion import chunk_corpus
from archagenticrag.rag.settings import parse_settings
from archagenticrag.rag.vector_store import (
    index_documents,
    make_embeddings,
    make_sparse_embeddings,
    open_store,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path)
    parser.add_argument("run_dir", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    config = load_config(args.config)
    system = config.system.model_dump(mode="json")
    settings = parse_settings(system)
    if settings.retrieval.fusion != "rrf" or settings.reranker or settings.retrieval.prefetch_k:
        parser.error("this report covers plain server-side RRF hybrid runs")
    explicit = parse_settings({**system, "retrieval": {**system["retrieval"], "fusion": "client_rrf"}})
    k, name = settings.retrieval.top_k, settings.retrieval.qdrant.collection
    chunks, _, _ = chunk_corpus(REPO_ROOT / config.dataset.corpus_dir, settings.chunking)
    dataset = load_dataset(REPO_ROOT / config.dataset.path)
    qrels = build_qrels(dataset, chunks, {})
    items = [i for i in dataset.items if i.evidence and i.expected_behavior.value == "answer"]
    run = {}
    for line in (args.run_dir / "items.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            record = json.loads(line)
            run[record["id"]] = [h["chunk_id"] for h in record.get("retrieval_results") or []]
    missing = [i.id for i in items if not run.get(i.id)]
    if missing:
        parser.error(f"the run has no recorded retrieval for: {', '.join(missing)}")

    embeddings, sparse = make_embeddings(settings.embedding), make_sparse_embeddings(settings.retrieval.sparse)

    def build(documents):
        client = QdrantClient(":memory:")
        index_documents(client, settings, embeddings, documents, {}, sparse_embeddings=sparse)
        store, _ = open_store(client, settings, embeddings, sparse)
        return client, make_retriever(store, settings), make_retriever(store, explicit)

    client, native, ordered = build(chunks)
    _, native_reversed, ordered_reversed = build(list(reversed(chunks)))

    def ids(retriever, question):
        return [d.metadata["chunk_id"] for d in retriever.invoke(question)]

    lists = {"recorded server run": {}, "in-memory, store's tie order": {}, "in-memory, client_rrf": {},
             "policy: sparse hit first": {}, "policy: smaller chunk_id first": {}}
    rows, bounds, order_dependent = [], [], {"store": [], "client_rrf": []}
    branch_ties = []
    for item in items:
        vector = sparse.embed_query(item.question)
        branches = []
        for using, query in (
            ("", embeddings.embed_query(item.question)),
            ("langchain-sparse", models.SparseVector(indices=vector.indices, values=vector.values)),
        ):
            points = client.query_points(name, query=query, using=using, limit=k + 1, with_payload=True).points
            if len(points) > k and abs(points[k - 1].score - points[k].score) < 1e-9:
                branch_ties.append(item.id)
            branches.append([p.payload["metadata"]["chunk_id"] for p in points[:k]])
        scores = rrf_scores(branches)
        local, mine = ids(native, item.question), ids(ordered, item.question)
        if ids(native_reversed, item.question) != local:
            order_dependent["store"].append(item.id)
        if ids(ordered_reversed, item.question) != mine:
            order_dependent["client_rrf"].append(item.id)
        sparse_first = list(dict.fromkeys(branches[1] + branches[0]))
        alternatives = [
            sorted(sparse_first, key=lambda c: -round(scores[c], 9))[:k],  # stable: sparse appearance breaks ties
            sorted(scores, key=lambda c: (-round(scores[c], 9), c))[:k],
        ]
        for label, value in zip(lists, (run[item.id], local, mine, *alternatives), strict=True):
            lists[label][item.id] = value

        verdict = classify(run[item.id], local, scores, k)
        tied = [
            f"{value:.3f}: " + ", ".join(group)
            for group in tie_groups(scores)
            if len(group) > 1 and (set(group) & (set(run[item.id]) | set(local)))
            for value in [scores[group[0]]]
        ]
        rows.append((item.id, verdict, run[item.id], local, mine, tied))
        possible = [
            score([{"id": item.id, "retrieval_results": [{"chunk_id": c, "doc_id": c.split("#")[0]} for c in option]}], {
                **qrels, "queries": {item.id: qrels["queries"][item.id]}
            })[item.id]
            for option in valid_top_k(scores, k)
        ]
        bounds.append({m: (min(p[m] for p in possible), max(p[m] for p in possible)) for m in ("evidence_recall", "mrr")})

    def means(per_item):
        records = [
            {"id": q, "retrieval_results": [{"chunk_id": c, "doc_id": c.split("#")[0]} for c in found]}
            for q, found in per_item.items()
        ]
        scored = score(records, qrels)
        return {m: statistics.fmean(v[m] for v in scored.values()) for m in ("evidence_recall", "mrr")}

    counts = {v: sum(1 for r in rows if r[1] == v) for v in ("identical", "tie", "unexplained")}
    git = git_state(REPO_ROOT)
    out = [
        f"## Generated by `eval/runners/tie_report.py` (commit {str(git['commit'])[:7]}, dirty={git['dirty']})",
        "",
        f"Run `{args.run_dir.name}`, n = {len(items)}, top_k = {k}.",
        "",
        f"- Recorded vs rebuilt (store's tie order): {counts['identical']} identical, {counts['tie']} differ only by "
        f"tie order, {counts['unexplained']} unexplained.",
        f"- Lists that change when the same chunks are inserted in reverse order: store's order "
        f"{len(order_dependent['store'])} ({', '.join(order_dependent['store']) or 'none'}); client_rrf "
        f"{len(order_dependent['client_rrf'])} ({', '.join(order_dependent['client_rrf']) or 'none'}).",
        f"- Questions with an exact score tie at a branch cut: {', '.join(sorted(set(branch_ties))) or 'none'}.",
        "",
        "| Ranking | Evidence recall | MRR |",
        "|---|---:|---:|",
        *(f"| {label} | {m['evidence_recall']:.3f} | {m['mrr']:.3f} |" for label, m in ((x, means(v)) for x, v in lists.items())),
        "| lowest over all valid tie orders | "
        + " | ".join(f"{statistics.fmean(b[m][0] for b in bounds):.3f}" for m in ("evidence_recall", "mrr")) + " |",
        "| highest over all valid tie orders | "
        + " | ".join(f"{statistics.fmean(b[m][1] for b in bounds):.3f}" for m in ("evidence_recall", "mrr")) + " |",
        "",
        "Questions that differ, with the tied fused scores (chunk ids without the `pep-` prefix):",
        "",
        "| Item | Verdict | Recorded | Rebuilt | client_rrf | Ties |",
        "|---|---|---|---|---|---|",
    ]

    def short(found):
        return " ".join(c.removeprefix("pep-") for c in found)

    out += [
        f"| {qid} | {verdict} | {short(a)} | {short(b)} | {short(c)} | {'; '.join(tied).replace('pep-', '')} |"
        for qid, verdict, a, b, c, tied in rows
        if verdict != "identical"
    ]
    text = "\n".join(out) + "\n"
    if args.out:
        args.out.write_text(text, encoding="utf-8", newline="\n")
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
