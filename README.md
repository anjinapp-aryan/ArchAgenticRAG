# ArchAgenticRAG

A learning and portfolio project for Agentic RAG. The rule is to never reinvent the wheel: every capability is reused, adapted or composed from existing open-source projects, and only glue code is written here.

## Status

| Phase | Scope | State |
|---|---|---|
| 0 | Ecosystem research and architecture | Done: [docs/phase-0-research.md](docs/phase-0-research.md) |
| 1 | Foundation and Basic RAG | Done, pending review: Docling → FastEmbed → Qdrant → LangGraph `retrieve → generate`. [docs/PHASE-1-IMPLEMENTATION.md](docs/PHASE-1-IMPLEMENTATION.md), [docs/PHASE-1-REPORT.md](docs/PHASE-1-REPORT.md) |
| 2 | Evaluation harness and baseline | Done: baseline measured on 42/42 (pass 27/42; abstention 6/6; clarification 0/5; multi-document recall 0.64). [docs/PHASE-2-BASELINE-RESULTS.md](docs/PHASE-2-BASELINE-RESULTS.md) |
| 3.1 | Query decomposition (multi-query retrieval) | Recovery & statistical retrieval audit complete (2026-12-20; `01`/`05-B1`/`05-B2` exact in-mem repro, `05` replay exact): `05` no gain (`R@8 p=0.9997`), `05-B1` borderline (`R@8 p=0.0593`, 2× context), `05-B2` MMR regression (`nDCG@4 p_BH=0.0226` `n=31`, `m=2` BH); live retries & judging pending approval: [docs/PHASE-3.1-DESIGN.md](docs/PHASE-3.1-DESIGN.md), [docs/EXPERIMENT-05-DECOMPOSITION-INTERIM.md](docs/EXPERIMENT-05-DECOMPOSITION-INTERIM.md) |
| 3.0 | Experiment lab infrastructure | Done, pending review: relevance labels, Recall@K / MRR / nDCG, `benchmark.py --all`, retrieval instrumentation, deferred judging, Langfuse tracing hook. [docs/PHASE-3.0-EXPERIMENT-LAB.md](docs/PHASE-3.0-EXPERIMENT-LAB.md) |
| 02 | Hybrid retrieval | Retrieval-level WIN; answers not judged: [docs/EXPERIMENT-02-HYBRID-RETRIEVAL.md](docs/EXPERIMENT-02-HYBRID-RETRIEVAL.md) |
| 03 | Hybrid + cross-encoder reranking | Retrieval-level REGRESSION against 02; answers not judged: [docs/EXPERIMENT-03-RERANKING.md](docs/EXPERIMENT-03-RERANKING.md) |
| — | Retrieval sweep: many retrieval pipelines compared with no server or LLM | Done, pending review; screening only: [docs/RETRIEVAL-SWEEP.md](docs/RETRIEVAL-SWEEP.md), [docs/architecture/OSS_REUSE_DECISIONS.md](docs/architecture/OSS_REUSE_DECISIONS.md) |
| — | Multi-provider free-tier fallback (opt-in) | Done, pending review: generator and judge provider pools, bounded retry, audited per-request provider identity. [docs/MULTI-PROVIDER-FALLBACK.md](docs/MULTI-PROVIDER-FALLBACK.md) |
| — | **RAG Playground** (Five RAG Architectures interactive lab) | Completed on `feat/rag-simulator` (2026-12-19): Naive, Advanced, Modular, Graph (NetworkX cached), and Agentic (bounded LangGraph) RAG with educational comparisons, side-by-side comparison, independent review fixes (0 BLOCKER, 0 HIGH, 0 open MEDIUM defects on core playground). Previously verified: `504` offline passed (`2bb0d19`), `13` simulator-api passed, `12` UI unit tests passed, lint/tsc/build clean, `18/18` Qdrant integration passed (`2026-12-19`, `qdrant/qdrant:v1.19.1`; live-Qdrant probes covered `naive`, `advanced`, `graph` isolated backfill, and `simulator-api`, not all five architectures independently). Current turn (`2026-12-20`): `14/14` frozen artifacts OK; Docker daemon stopped. Live (`4` tests) `NOT RUN`. [docs/RAG-PLAYGROUND.md](docs/RAG-PLAYGROUND.md) |

## Layout

```
data/corpus/peps/      13 public-domain / CC0 Python PEPs (evaluation corpus) + MANIFEST.json
eval/datasets/         golden QA sets (versioned)
eval/configs/          versioned evaluation run configs
eval/runners/          CLI entry points (validate, sync to Langfuse, run, resume, build qrels, benchmark)
eval/experiments.yaml  experiment registry (01-11 + controls)
eval/results/          one folder per run (manifest, per-item records, summary)
src/archagenticrag/    package code: rag/ (ingestion, Qdrant), graphs/ (LangGraph), evaluation/ (glue)
tests/                 offline unit tests; integration/ needs Qdrant, live needs API keys
docker-compose.yml     Qdrant server
docs/                  research, ADRs, learning log, experiment reports
AGENTS.md, CLAUDE.md   rules for AI coding agents; skills in .claude/skills/, guide in docs/ai-development/
```

## Quick start

```bash
uv venv --python 3.12 .venv
uv pip install -e ".[eval]" pytest pytest-asyncio
cp .env.example .env                                 # add the key for your provider; never commit .env
git config core.hooksPath .githooks                  # secret scan on every commit (see .githooks/README.md)
.venv/Scripts/python -m pytest                       # offline tests
docker compose up -d qdrant
.venv/Scripts/python -m archagenticrag.rag.ingest eval/configs/baseline-basic-rag.yaml
.venv/Scripts/python eval/runners/validate_dataset.py eval/datasets/peps-v1/golden.json
.venv/Scripts/python eval/runners/run_eval.py eval/configs/baseline-basic-rag.yaml
```

For a fully local LLM, set `generator.provider: ollama` in the config. See [docs/PHASE-1-IMPLEMENTATION.md](docs/PHASE-1-IMPLEMENTATION.md) and [eval/README.md](eval/README.md).
