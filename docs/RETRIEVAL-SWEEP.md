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
| 02 hybrid | 11/31 | The other 20 differ only by the order of equal RRF scores: `docs/REPRODUCIBILITY-EXP02.md` |
| 03 hybrid + reranker | 29/31 | B06 and G02 differ; not investigated |

**Consequence for Experiment 02.** Ties are common with `top_k: 4`, and the metrics depend on how they are ordered.
`fusion: client_rrf` fixes the order for new experiments. The recorded Experiment 02 numbers are unchanged and
still describe that run.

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
| `hybrid-k4-t480-cand20-jina` (Experiment 03) | 0.664 | 0.691 | 4258 | +0.056 (0.354), p50 about 0.9 to 1.3 s across runs, against about 10 ms |
| `mmr-k4-t480-fetch20` | 0.462 | 0.567 | 3907 | -0.145 (0.083) |

What this supports:

- A larger `top_k` raises evidence recall, at roughly 1.4 to 2.1 times the control's context.
- Deeper branches (`prefetch_k`) moved recall by at most about 0.03, which is the size of the tie noise. No evidence it helps.
- Neither cross-encoder beat plain hybrid, and both cost about 100 times the latency or more.
- No variant within 10% of the control's context size passed the significance test.

What it suggests but does not show: `hybrid-k4-t256` gave higher recall than the baseline with less context. It was picked as the best of 17 variants on 31 questions, so it needs a pre-registered experiment
(new collection, new qrels, answer evaluation) before anyone relies on it.

Limits: one small corpus; no held-out split; chunk-size variants change what MRR and nDCG count as a hit, so compare
those across chunk sizes with care; context size is in characters.

## Weighted fusion and neighbour window, 2026-12-07

`eval/sweeps/peps-v1-fusion-window.yaml`, 14 variants, fingerprint `e7cace054a414a03`. Control: hybrid top 4,
480-token chunks, `fusion: client_rrf` (explicit tie order, `docs/REPRODUCIBILITY-EXP02.md`). Retrieval only.

- `retrieval.dense_weight` (with `client_rrf`): weight of the dense list; the sparse list gets the rest.
- `retrieval.neighbor_window`: adds the chunks before and after each hit, appended after the hits, so MRR and
  nDCG@4 barely move and the generator gets more than `top_k` chunks.

| Variant | Evidence recall | MRR | Context chars | Δ recall vs control (adjusted p) |
|---|---:|---:|---:|---|
| top 4 (control) | 0.675 | 0.737 | 4395 | |
| dense weight 0.2 / 0.35 | 0.626 / 0.685 | 0.667 / 0.710 | about 4500 | -0.048 (0.65) / +0.011 (1.00) |
| dense weight 0.65 / 0.8 | 0.675 / 0.608 | 0.707 / 0.640 | about 4000 | 0.000 (1.00) / -0.067 (0.23) |
| top 4, window 1 | 0.798 | 0.755 | 10407 | +0.124 (0.045) |
| top 4, window 2 | 0.831 | 0.752 | 15072 | +0.156 (0.025) |
| top 2, window 1 | 0.661 | 0.695 | 5542 | -0.013 (1.00) |
| top 8 | 0.761 | 0.747 | 8326 | +0.086 (0.129) |
| top 12 | 0.860 | 0.750 | 12532 | +0.185 (0.025) |
| 256 tokens, top 4, window 1 | 0.806 | 0.713 | 7072 | +0.132 (0.045) |
| 256 tokens, top 12 | 0.796 | 0.731 | 8550 | +0.121 (0.080) |

- **Weighted fusion: no evidence of benefit.** Equal weights are as good as any tried.
- **Neighbour window: no clear advantage over asking for more chunks.** It raises recall by adding context.
  At 480 tokens, top 12 has higher recall than window 2 with less context.
- 256 tokens with window 1 is the one case to watch (more recall than 256-token top 12 with less context). The
  margin is small and it is one of 14 variants, so treat it as noise until tested on its own.
