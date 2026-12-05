# Experiment 04: Query Rewrite — Prerequisite, Reuse & Architecture Audit

> **Status: Audit & Design only (`DEFER / NO-GO now`).**
> Nothing in `src/` or `eval/configs/` was implemented for Experiment 04.
> **Reason to defer:** Prerequisite evaluations for `02` (Tier 2 judging decision) and `05`/`05-B1` (3 system errors each pending Qdrant-backed `--no-judge` retry) are unresolved, and the empirical target for single-query rewrite in `peps-v1` is narrow (`F03`, `F04`).

---

## 1. Prerequisite Decision Matrix (Resolve First)

| Item | Current State | Blocking Dependency | Decision Needed Before Exp 04 |
|---|---|---|---|
| **05 & 05-B1 Tier 1** | 39/42 answered each (`05`: `C05, F02, G02` err; `05-B1`: `B02, E05, F06` err) | Local Qdrant (`docker compose up -d qdrant`) | Run `resume_eval.py --no-judge` and finalize `n=31` Tier 1 comparison (`05` vs `01` vs `05-B1`). |
| **02 Hybrid Tier 2** | Retrieval **WIN** (`R@4 0.680`, `MRR 0.761`, `n=31`), 42/42 answered, 0 err | User approval for Groq judge quota (~5 days) | Decide whether to judge `02` (and/or `05`) before starting new retrieval experiments. |
| **05 + 02 Interaction** | `05` decomposed `C03` cleanly but dense `bge-small` collapsed onto `pep-0621`; `02` BM25 fixed `C03` | `05` & `02` prerequisites above | Decide whether next retrieval milestone is **04 (Query Rewrite)**, **05 + 02 (Hybrid + Decomposition)**, or **Phase 3.2 (Clarification for `D` 0/5)**. |

---

## 2. Empirical Evidence from `01` and `02` Retrieval Misses

Per-item `rank_run` inspection of `01` (Dense) and `02` (Hybrid, best retrieval so far) shows:

| Miss Class (in `02`) | Items | Why Single-Query Rewrite Helps or Fails |
|---|---|---|
| **Vocabulary / paraphrase gap** | `F03` (`Protocol`/structural subtyping), `F04` (`pyproject.toml`/`[build-system]`/`requires`) | **Targetable (2 items):** rewriting descriptive prose into canonical Python/PEP terminology can bridge lexical + semantic retrieval. |
| **Exact identifier / distractor trap** | `F01` (`from __future__ import annotations`, MRR `0.33`), `F05` (`__annotate__`, R@4 `0.00`) | **Not a vocabulary gap:** `F05` already names the exact identifier; `F01` suffers from BM25 distractors. |
| **Multi-document / multi-hop** | `C01` (`0.00`), `C02` (`0.33`), `C03` (`0.33`), `C04` (`0.50`), `C05` (`0.50`), `C06` (`0.00`), `G01`–`G06` | **Not targeted:** a single rewritten query still collapses onto one document (`PHASE-3.1-DESIGN.md` §5). |
| **Ambiguous (`D`)** | `D01`–`D05` (`0/5` clarification) | **Out of scope:** rewriting an ambiguous question guesses one interpretation instead of asking back (Phase 3.2 scope). |

**Experimental verdict (`experimenter`):** **DEFER (NO-GO now)** because only **2 answerable items (`F03`, `F04`)** directly test terminology bridging, making a standalone single-query rewrite run unlikely to clear statistical or practical significance on `n=31` ahead of `05` completion and `05 + 02` / Phase 3.2 / `06 CRAG`.

---

## 3. Reuse & License Audit (`reuse-auditor`)

Zero new dependencies are required; all components are already installed in `.venv`:

| Capability | Candidate | Version | License | Outcome | Rationale |
|---|---|---|---|---|---|
| Graph orchestration | `langgraph` (`StateGraph`) | 1.2.12 | MIT | **REUSE** | Matches `basic_rag` / `decompose_rag` experiment contract. |
| Single-query rewrite wrapper | `langchain_classic.retrievers.RePhraseQueryRetriever` | 1.0.8 | MIT | **REJECT** | `_aget_relevant_documents` raises `NotImplementedError` (`re_phraser.py:92`), and wrapping `make_retriever` hides `rewritten_query` from `target.record_keys`. |
| Structured rewrite call | `langchain-openai` `ChatOpenAI.with_structured_output` | 1.6.7 | MIT | **REUSE** | Same pattern as `decompose_rag.py` (`providers.chat_model`). |
| Prompt guardrails | `GiovanniPasq/agentic-rag-for-dummies` (`rewrite_query`) | `@394c4f7` | MIT | **ADAPT** | Preserve PEP numbers, identifiers, and technical terms; add no facts. Already credited in `THIRD_PARTY_NOTICES.md`. |
| Retriever & generation | `basic_rag.{make_retriever, PROMPT, format_documents}` | project | MIT | **REUSE** | Holds retriever, generation prompt, and model constant. |

---

## 4. Architecture Design (If Authorized Later — `GO WITH CONDITIONS`)

If Experiment 04 is later authorized after prerequisites resolve:

- **Control & Single Variable:** Use **`02` Hybrid (`exp02-hybrid-bm25.yaml`)** as the control (best retrieval so far), changing only `target.factory`, `target.record_keys: [rewritten_query, rewrite_error]`, and `system.rewrite` (plus repeat-variance measurement across RRF ties).
- **Graph (`src/archagenticrag/graphs/rewrite_rag.py`):**
  - `START -> rewrite -> retrieve -> generate -> END`
  - `build_graph(system, *, client=None, embeddings=None, llm=None, sparse_embeddings=None, encoder=None)`
  - `rewrite` produces `RewrittenQuery(query: str)` via `with_structured_output`, passing `config=config` so `_CallStats`, `UsageMetadataCallbackHandler`, and `RetrievalRecorder` trace every call.
  - **Fallback conditions:** On exception, non-`RewrittenQuery` return, or blank/whitespace output, fall back to original `state["question"]` and record `rewrite_error`.
  - **Generation condition:** `generate` answers the **original** `state["question"]` (not `rewritten_query`), using unchanged `basic_rag.PROMPT`.
- **Settings & Fingerprint (`rag/settings.py`, `evaluation/config.py`):**
  - Add `RewriteSettings` (`extra="forbid"`) and validate mutual exclusion between `decomposition` and `rewrite` in `RAGSettings`; raise `SettingsError` in `basic_rag.build_graph` if `settings.rewrite is not None`.
  - Add `rewrite: dict | None = None` to `SystemConfig` and drop `data["system"]["rewrite"]` when `None` in `EvalConfig.fingerprint()` so all 6 existing fingerprints remain unchanged.
- **Pre-registered Tier 1 Gates (`--defer-judge`, `n=31` paired):**
  - Beat `02`'s repeat range on chunk `Recall@4`, `MRR`, `nDCG@4`;
  - Improve `F` (`F03`/`F04`) without regressing `F01`/`F05` or `A`/`B`;
  - Keep Doc `Recall@4 >= 0.952`, `E` textual abstention `6/6`, no silent `D` disambiguation; record `+1` LLM call latency.
