# Retrieval consolidation: `simulator-api/` and `src/`

Analysis date 2026-12-07. Static review plus a small tie-order probe. Nothing was refactored, no live Qdrant was
checked, and the defects below were not reproduced in a running application.

**Verdict: GO WITH CONDITIONS**, one step at a time. Paths: `SA` = `simulator-api/app`, `SRC` = `src/archagenticrag`.

## Duplication

Mostly parallel implementations rather than copies.

- Provider URLs and key names: `SA/providers.py`, `SRC/providers.py`
- Qdrant URL and client: `SA/retrieval.py`, `SRC/rag/settings.py`, `SRC/rag/vector_store.py`
- Embedding model id: `SA/retrieval.py`, `eval/configs/`
- Pipeline list: `SA/pipelines.py`, `simulator-ui/src/app/experiment/components/pipeline-simulator-tab.tsx`

## Behaviour differences

| Area | Simulator | Core |
|---|---|---|
| Chunking | 500/50 characters, recursive | Docling, 480 tokens |
| Embeddings | Same model, FastEmbed 0.9.1 | LangChain wrapper, FastEmbed 0.8.1; vector parity unverified |
| BM25 | `bm25s`, k1 = 1.5, no stemmer, IDF over candidates | `Qdrant/bm25`, k = 1.2, stemmed, collection IDF |
| RRF | k = 60 over full lists | Equivalent of k = 2 over `top_k`-deep branches |
| Ties | Unstable `argsort` | `rrf`: store's order. `client_rrf`: explicit order |
| Reranking | None (an LLM yes/no filter) | Optional cross-encoder |

## Defects found, to fix separately

- Default collection `peps_v1_baseline` (`SA/retrieval.py`) is in no eval config; the baseline is
  `peps_v1_bge_small_docling_480`. Qdrant mode falls back unless `QDRANT_COLLECTION` is set. Confirmed by search.
- Shown and prompted chunks can differ on ties: `SA/retrieval.py` and `SA/pipelines.py` sort with `argsort` in two
  different ways. Code confirmed.
- `/api/chat` forwards its payload unchanged to `/api/simulate`, which requires `query`. If the generation tab sends
  chat messages, expect HTTP 422. Route and schema confirmed; the tab's payload was not run.
- Reported by the review and not re-checked: the adaptive multi-step path puts the rewritten query in the answer
  prompt; Self-RAG marks rejected chunks as retrieved; pipeline descriptions name FlashRAG classes that are not used.

## Dependencies

- Core pins `fastembed==0.8.1` and `qdrant-client==1.19.1`; the simulator environment resolved 0.9.1 and 1.20.0.
- FlashRAG requires `bm25s==0.2.1` and torch; the installed environment differs and does not appear reproducible from
  its `pyproject.toml`. Keep FlashRAG out of the core environment.
- Neither environment has a lockfile, and CI does not run the simulator tests.

## Data contract the UI relies on

It sends `query, strategy, chunk_size, chunk_overlap, top_k, document_text, use_qdrant, provider`. It reads every
response field: `chunks[umap.chunks[i].index]` must stay aligned, chunk ids unique, `dense_score` and `bm25_score` a
number or explicit `null`, trace status one of `completed | skipped | retried`.

## Proposed architecture

`simulator-api` imports `archagenticrag`, never the reverse. No file moves.

1. Share the provider URL and key table; keep the simulator's model choice local.
2. Share fusion: `SRC/rag/fusion.py` (explicit tie order) instead of the local RRF.
3. Qdrant mode: `open_store` and `make_retriever`, read-only, with settings that match the collection.
4. Custom text: keep the simulator's chunker; index into in-memory Qdrant through `index_documents`.
5. Move the neighbour window into the simulator only when it needs it.

## Order of work and tests first

1. Tests: response schema snapshot; prompted chunks equal shown chunks under ties; all four strategies.
2. Fix the defects and the collection default.
3. Trial a path dependency on the core with its pins, with a lockfile. If FlashRAG cannot resolve, stop and
   consider an HTTP boundary.
4. Before each design step: provider-table equality, embedding parity, fusion parity, payload keys.

## Conditions and risks

- Simulator rankings and scores will change (BM25 and RRF constant). That needs the owner's approval.
- The simulator must never call `index_documents` against a server: it deletes and recreates collections.
- The UMAP view needs scores for all chunks, which means extra queries through the core.
