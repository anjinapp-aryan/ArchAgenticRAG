# Retrieval sweep

Compares many retrieval pipelines on the golden set with no Qdrant server, no LLM and no judge quota.
It reuses the project's settings, ingestion, retrievers, qrels builder and ir-measures ranking; SciPy supplies the
statistics. It is a screening tool. It is not an experiment: nothing here is a result about answer quality, and it
writes nothing to `eval/results/` or to the qrels files.

```bash
.venv/Scripts/python eval/runners/sweep.py eval/sweeps/peps-v1-retrieval.yaml
```

Output goes to `eval/sweeps/out/<time>-<name>-<fingerprint>/` (`results.json`, `report.md`; gitignored). The search space is
`eval/sweeps/peps-v1-retrieval.yaml`. The first run downloads the BM25 and reranker models.

## What is measured

| Measure | Meaning |
|---|---|
| Evidence recall | Share of gold evidence quotes present in the retrieved context. Comparable across chunk sizes |
| MRR, nDCG@4 | Rank of evidence-bearing chunks |
| Doc recall | Share of cited documents present |
| Context chars | Size of the context a generator would receive (a cost proxy, not a token count) |
| p50 / p95 | Retrieval latency on the in-memory store; compare only within one sweep |

Each variant is tested against the control with a paired permutation test, Benjamini-Hochberg adjusted per metric.
The Pareto front uses evidence recall, MRR and context size. Latency is left out so that the front is reproducible.

## Does it reproduce recorded runs?

| Recorded run | Identical ranked lists | Note |
|---|---:|---|
| 01 dense baseline | 31/31 | Exact |
| 02 hybrid | 11/31 | The other 20 differ only in which of several equal-RRF-score chunks are kept or in their order (a one-off manual check on 2026-12-07 that recomputed branch ranks found 0 unexplained; its script was not kept, so `results.json` shows only which items differ) |
| 03 hybrid + reranker | 29/31 | B06 and G02 differ; not investigated |

**Consequence for Experiment 02.** With `top_k: 4` and four candidates per branch, ties are common. Scored the same way,
the recorded server run has evidence recall 0.707 and MRR 0.761; the in-memory lists have 0.675 and 0.737. About 0.03
of the hybrid figures therefore depends on tie order, which neither store lets this project choose. The recorded
Experiment 02 numbers are unchanged and still describe that run.

## First sweep, 2026-12-07 (17 variants, n = 31, fingerprint `abbdc6311644c244`; metric values were the same in three runs)

A selection of the 17 variants; the full table is in the run's `report.md`.

| Variant | Evidence recall | MRR | Context chars | Δ recall vs control (adjusted p) |
|---|---:|---:|---:|---|
| `dense-k4-t480` (control, Experiment 01) | 0.608 | 0.640 | 3966 | |
| `dense-k8-t256` | 0.763 | 0.624 | 5442 | +0.156 (0.028) |
| `hybrid-k8-t480` | 0.761 | 0.747 | 8326 | +0.153 (0.028) |
| `hybrid-k8-t256` | 0.745 | 0.728 | 5546 | +0.137 (0.042) |
| `hybrid-k4-t256` | 0.723 | 0.704 | 2784 | +0.116 (0.069) |
| `hybrid-k4-t480-prefetch10` | 0.691 | 0.737 | 4275 | +0.083 (0.083) |
| `hybrid-k4-t480` (Experiment 02) | 0.675 | 0.737 | 4395 | +0.067 (0.152) |
| `hybrid-k4-t480-cand20-jina` (Experiment 03) | 0.664 | 0.691 | 4258 | +0.056 (0.354), p50 about 870 ms against 9 ms |
| `mmr-k4-t480-fetch20` | 0.462 | 0.567 | 3907 | -0.145 (0.083) |

What this supports:

- A larger `top_k` raises evidence recall, at roughly 1.4 to 2.1 times the control's context.
- Deeper branches (`prefetch_k`) moved recall by at most about 0.03, which is the size of the tie noise. No evidence it helps.
- Neither cross-encoder beat plain hybrid, and both cost about 100 times the latency.
- No variant within 10% of the control's context size passed the significance test.

What it suggests but does not show: `hybrid-k4-t256` gave higher recall than the baseline with less context. It was picked as the best of 17 variants on 31 questions, so it needs a pre-registered experiment
(new collection, new qrels, answer evaluation) before anyone relies on it.

Limits: one small corpus; no held-out split; chunk-size variants change what MRR and nDCG count as a hit, so compare
those across chunk sizes with care; context size is in characters.
