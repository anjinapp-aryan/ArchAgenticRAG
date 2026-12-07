# Experiment 12: 256-token chunks with hybrid retrieval

Registered 2026-12-07, before any run under these settings.

## What was already seen

A screening sweep (`docs/RETRIEVAL-SWEEP.md`) on the **same 31 questions** picked this candidate as the best of
17 variants within the baseline's context budget: evidence recall 0.723 against 0.675, MRR 0.704 against 0.737,
context 2784 against 4395 characters, with the store's own tie order. This experiment fixes the tie order and
the decision rule in advance. It is **not** an independent confirmation: that needs questions that played no part
in the choice. A positive result here justifies that next step, nothing more.

## Design

| Item | Value |
|---|---|
| Hypothesis | With hybrid retrieval and `top_k: 4`, 256-token chunks retrieve more gold evidence than 480-token chunks, with less context |
| Control | `eval/configs/exp12-control-hybrid480.yaml` (Experiment 02 with `fusion: client_rrf`) |
| Treatment | `eval/configs/exp12-hybrid256.yaml` |
| One variable | `chunking.max_tokens`: 480 to 256 (a new chunk set needs a new collection) |
| Held fixed | Docling HybridChunker, `merge_peers`, BAAI/bge-small-en-v1.5, Qdrant/bm25, `top_k: 4`, no reranker |
| Dataset | peps-v1 golden set, the 31 answerable items with evidence |
| New collection | `peps_v1_bge_small_docling_256_hybrid_bm25`; no existing collection is rebuilt |
| New qrels | `eval/datasets/peps-v1/qrels/peps_v1_bge_small_docling_256_hybrid_bm25.json`, built by `build_qrels.py`; existing qrels untouched |
| Tie order | `client_rrf` in both arms (`docs/REPRODUCIBILITY-EXP02.md`) |

## Metrics and statistics

- Primary: evidence recall (share of gold quotes in the context; comparable across chunk sizes). A quote split by
  a chunk boundary counts as missed.
- Secondary: MRR, nDCG@4, document recall, context characters, retrieval latency. Chunk-level MRR and nDCG count
  different units in the two arms; read them with that in mind.
- Test: two-sided paired permutation test on per-question differences (20,000 resamples, seed 0).
- Expected trade-off: about a third less context, and possibly a lower MRR.

## Decision rule (retrieval tier only)

- **ACCEPT** as a candidate for answer evaluation if all hold: evidence recall rises by at least 0.05; p < 0.05;
  MRR falls by no more than 0.03; mean context characters do not exceed the control's.
- **REJECT** if evidence recall does not rise, or MRR falls by more than 0.05.
- Otherwise **INCONCLUSIVE**.

No answer metric is run here, and none may be inferred from this tier.

## Run

```bash
.venv/Scripts/python eval/runners/sweep.py eval/sweeps/exp12-chunk256.yaml
```

## Result, 2026-12-07 (added after the run; the sections above are unchanged)

**INCONCLUSIVE.** In-memory Qdrant, sweep fingerprint `3159b044b62e80d2`, uncommitted code on top of `585bd2e`.

| Arm | Evidence recall | MRR | nDCG@4 | Doc recall | Context chars | p50 / p95 ms | Chunks |
|---|---:|---:|---:|---:|---:|---|---:|
| Control (480) | 0.675 | 0.737 | 0.643 | 0.968 | 4395 | 12 / 21 | 455 |
| Treatment (256) | 0.723 | 0.704 | 0.637 | 0.952 | 2784 | 12 / 21 | 650 |

| Criterion for ACCEPT | Observed | Met |
|---|---|---|
| Evidence recall rises by at least 0.05 | +0.048 (3 wins, 1 loss) | No |
| p < 0.05 | 0.499 | No |
| MRR falls by no more than 0.03 | -0.032 (3 wins, 8 losses) | No |
| Context does not exceed the control | 37% less | Yes |

Neither rejection condition holds, so the verdict is INCONCLUSIVE. The smaller context is real; a retrieval
gain is not shown. No quote was split by the chunking in either arm.

Not done: a run on a Qdrant server (the new collection has not been created there), the registry entry in
`eval/experiments.yaml` (a test fixes the list at 01 to 11, so adding 12 is left for approval), and any answer
evaluation.

SHA-256 of the registered files, taken before the run (2026-12-07T16:59:26Z); the document hash is of the
version without this section:

```
3259b89a42885df9ad1ebce4c9a8d48953fa3fe31467a693c4eb6e8a25a0a8fd  docs/EXPERIMENT-12-CHUNK-256.md
91ea2e513178d5c553409cedbd6b861a436f26b44f3afa95380105f93fe7e9e6  eval/configs/exp12-control-hybrid480.yaml
88bcc96ace296af79e54442f053935f0b9c1024b9b7b164f7894ebca8e883a59  eval/configs/exp12-hybrid256.yaml
e0a507f8a484d8379bfab1fdde9f238bc22c471bb14c495bf6af4c11971ca433  eval/sweeps/exp12-chunk256.yaml
```

These hashes are a local record, not an external timestamp: nothing was committed between registration and run.
