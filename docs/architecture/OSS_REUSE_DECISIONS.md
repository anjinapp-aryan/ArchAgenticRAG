# OSS reuse decisions

Audit date: 2026-12-07. Licence files were read at the commit shown. Nothing was installed, cloned or copied.
Transitive dependency licences were not verified. `RAG_ADOPTION_AUDIT_REPORT.md` (2026-12-05) holds the wider
simulator audit; its RAGFlow and AutoRAG versions are now one release behind.

## Repositories

| Repository @ commit | Licence | Footprint and fit | Decision |
|---|---|---|---|
| infiniflow/ragflow `43ee1ef65c11b15f6979c7a487fed7cc47a3da98` | Apache-2.0 | Python 3.13 and Go, multi-service Docker, about 16 GB RAM recommended | REFERENCE |
| microsoft/graphrag `ad2c4f33cbb2c4b981bab7c0be23613c339b7d13` | MIT | 68 new packages, downgrades `openai`, adds LiteLLM; LLM indexing cost; largely maintenance mode | REJECT for now |
| Marker-Inc-Korea/AutoRAG `72b75fac8398d543337cb760e86c9fa785ecbca8` | Apache-2.0 | Root is a TypeScript personal librarian. The Python optimizer in `legacy/` conflicts with our pins and needs its own data schema | REFERENCE |
| NirDiamant/RAG_Techniques `2fd7bd0ffe5b8520cfd1a6ee75fcb86fc41bf8c6` | Custom, non-commercial | Clause 1.3 forbids commercial use without written permission | REJECT; do not copy or adapt |
| HKUDS/LightRAG `d56b6ef95c7e8fad6f1a0c8bdf64b5aa0063ed5d` | MIT | One LLM call per chunk at indexing; can install packages at run time | REFERENCE; defer |
| deepset-ai/haystack `e808a04be30dda6625851ab1c7b0093f6130f3d0` | Apache-2.0 | A second orchestration framework | REFERENCE |

## Capabilities

| Capability | Decision | Source | State |
|---|---|---|---|
| Retrieval pipeline optimization | COMPOSE | Existing settings, retrievers, qrels, ir-measures, SciPy; AutoRAG `legacy/autorag/evaluator.py` as design reference only | Implemented: `docs/RETRIEVAL-SWEEP.md` |
| Deeper hybrid branches before fusion | ADAPT | langchain-qdrant sets both prefetch limits to `k`, so fetch deeper and truncate | Implemented: `retrieval.prefetch_k` |
| Contextual chunk headers | REUSE | docling-core `contextualize()` plus the PEP title line | Already present before this audit |
| Weighted RRF with an explicit tie order | REUSE | `langchain_classic` `EnsembleRetriever` (weighted RRF). Chosen over Qdrant `Rrf(k, weights)`, which leaves tie order to the store | Implemented: `fusion: client_rrf`, `dense_weight`; no benefit measured from weights |
| Neighbour window | ADAPT | Qdrant `retrieve` by the deterministic point id; idea from Haystack `SentenceWindowRetriever` and AutoRAG `prev_next_augmenter.py`, no code taken | Implemented: `retrieval.neighbor_window` |
| Parent / auto-merging retrieval | REFERENCE | Haystack `auto_merging_retriever.py`; needs a hierarchy and a new index | Not started |
| Multi-query, HyDE | REUSE / COMPOSE | `langchain_classic` `MultiQueryRetriever`, `HypotheticalDocumentEmbedder`; add rank fusion before scoring | Not started: needs query-time LLM calls |
| CRAG-style grading | COMPOSE | LangGraph nodes with a bounded retry budget | Not started: needs LLM calls |
| GraphRAG | REFERENCE | LightRAG | Not started: indexing cost needs a user decision |

## Rules for later adoption

One variable per experiment. Credit any adapted code with its commit in `THIRD_PARTY_NOTICES.md`.
Do not report a setting tuned on the golden set as an unbiased result on that set.
