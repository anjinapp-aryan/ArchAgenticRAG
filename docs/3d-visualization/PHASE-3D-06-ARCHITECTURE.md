# Phase 3D-06 — Agentic RAG Backend-to-3D Architecture Mapping

**Date:** 2026-12-24  
**Baseline:** Commit `7cad799` on branch `feat/rag-simulator`  
**Audit Source:** Read-only inspection by Agent A of `src/archagenticrag/graphs/`, `src/archagenticrag/playground/strategies.py`, `schemas.py`, `server.py`, `providers.py`, `corpus.py`, `tests/playground/test_playground.py`, and `simulator-ui/src/app/playground/`.

---

## 1. Actual Backend Architecture (`playground_agentic_rag`)

There is a critical split between `src/archagenticrag/graphs/` and `src/archagenticrag/playground/strategies.py`:

- `src/archagenticrag/graphs/basic_rag.py` (`START -> retrieve -> generate -> END`) and `src/archagenticrag/graphs/decompose_rag.py` (`START -> decompose -> retrieve_one* -> merge -> generate -> END`) contain **no** Agentic RAG graph.
- When `POST /api/playground/run` receives `strategy="agentic"`, `run_strategy` (`strategies.py:1082-1431`) builds and compiles an **inline, per-request** LangGraph `StateGraph(AgentState)` named `"playground_agentic_rag"` **without a checkpointer**.
- Execution is **strictly synchronous blocking HTTP POST** (`agent_graph.invoke(...)`); there is no SSE/WebSocket streaming and no structured `agent_state` field on `PlaygroundResponse`.

---

## 2. Actual Nodes, Conditional Edges, State & Guardrails

### 2.1 LangGraph Nodes & Pre-Graph Entry
1. `corpus_loader` *(pre-graph setup, `strategies.py:570-586`)* — Loads/caches chunked corpus (`demo_peps`, `all_peps`, `custom`, or read-only `qdrant`); emits `TraceEvent(step="corpus")`.
2. `analyze` (`analyze_node`, `strategies.py:1111-1137`) — Initializes `current_query`, `seen_queries = [question.strip().lower()]`, `iteration = 0`, invokes `QueryAnalysis` (`needs_retrieval`, `intent`, `rationale`).
3. `direct_answer` (`direct_node`, `strategies.py:1139-1154`) — Skips retrieval (`documents = []`, `stopped_reason = "direct_no_retrieval"`), invokes direct LLM prompt, routes to `END`.
4. `select_strategy` (`select_node`, `strategies.py:1156-1184`) — Increments `iteration`, invokes `StrategyChoice` (`"dense" | "mmr" | "hybrid_rrf"`). Falls back to `"hybrid_rrf"` on timeout/budget/error.
5. `retrieve` (`retrieve_node`, `strategies.py:1186-1223`) — Executes selected retrieval strategy via `_get_store(kind)` + `basic_rag.make_retriever` (`reranker_model=None`, overwrites `state["documents"]`).
6. `grade_evidence` (`grade_node`, `strategies.py:1225-1268`) — Invokes `EvidenceGrade` (`is_relevant`, `is_sufficient`, `score 0..1`, `missing_info`) against original `state["question"]`.
7. `loop_guard` *(guardrail router / callback)* — Represents:
   - `route_after_grade` (`strategies.py:1367-1388`): checks `iteration >= max_iterations` (`MAX_ITERATIONS`), `callback.calls + 4 > max_llm_calls` (`CALL_BUDGET`), or `_timed_out()`.
   - `BudgetAndUsageCallback` overflow caught at outer level (`step="budget_guard"`, `node="callback"`).
8. `rewrite_query` (`rewrite_node`, `strategies.py:1270-1338`) — Invokes `QueryRewrite`, checks duplicate lowercased query against `seen_queries` (`LOOP_DETECTED`), `CallBudgetExceededError` (`CALL_BUDGET`), or error (`STOP`).
9. `generate` (`generate_node`, `strategies.py:1340-1359`) — Synthesizes final grounded answer from the latest `state["documents"]`, emits `TraceEvent(step="generate")`, routes to `END`.

### 2.2 Actual Edges & Conditional Routing
- **Unconditional:** `START -> analyze`, `corpus_loader -> analyze` (execution order), `select_strategy -> retrieve`, `retrieve -> grade_evidence`, `direct_answer -> END`, `generate -> END`.
- **Conditional 1 (`route_after_analyze`):** `analyze -> direct_answer` (`!needs_retrieval`) | `analyze -> select_strategy` (`needs_retrieval`).
- **Conditional 2 (`route_after_grade`):** `grade_evidence -> generate` (`is_sufficient` or `_timed_out()`), `grade_evidence -> loop_guard -> generate` (`MAX_ITERATIONS` / `CALL_BUDGET`), or `grade_evidence -> rewrite_query` (insufficient & budget/iterations remain).
- **Conditional 3 (`route_after_rewrite`):** `rewrite_query -> select_strategy` (unique rewrite, `status="retried"`) | `rewrite_query -> generate` (`CALL_BUDGET` / `LOOP_DETECTED` / `STOP` sets `is_sufficient=True` & `stopped_reason`).

### 2.3 Unsupported Conceptual Features (Explicitly Marked N/A / Unsupported)
- **No `@tool` / `ToolNode` / `bind_tools` registry:** Strategy selection is a 3-way literal enum (`dense`, `mmr`, `hybrid_rrf`).
- **No Supervisor-Worker / Multi-Agent subgraphs:** Single flat `StateGraph`.
- **No Checkpointer / Cross-Turn Memory:** Ephemeral workflow-local `AgentState` (`TypedDict`, default overwrite, no reducers).
- **No Reranker / Context Compression / Multi-Turn Chunk Accumulation inside `"agentic"`.**
- **No Live Streaming or Per-Node `AgentState` Snapshots in `PlaygroundResponse`:** Reconstructable state is derived strictly from `TraceEvent[]`, `query`, `effective_queries`, `metrics`, and `error`.

---

## 3. 3D Topology & Spatial Layout Mapping

| Zone / Coordinates `(x, y, z)` | 3D Node ID | Category | `matchSteps` | Mapped 2D ID (`ARCHITECTURE_LAYOUTS_2D.agentic`) |
|---|---|---|---|---|
| Entry & Corpus `[-11.8, 0.35, 0.0]` | `corpus_loader` | `source` | `["corpus"]` | `analyze` |
| Orchestrator `[-7.6, 0.65, 0.0]` | `analyze` | `control` | `["analyze"]` | `analyze` |
| Direct Shortcut `[-7.6, 0.25, +5.2]` | `direct_answer` | `output` | `["direct_answer"]` | `direct` |
| Strategy Action `[-2.8, 0.45, 0.0]` | `select_strategy` | `control` | `["select_strategy"]` | `select` |
| Retrieval Arena `[+1.8, 0.45, 0.0]` | `retrieve` | `retrieval` | `["retrieve"]` | `retrieve` |
| Evidence Router `[+6.4, 0.70, 0.0]` | `grade_evidence` | `control` | `["grade_evidence"]` | `grade` |
| Retry Arc `[+1.8, 1.35, -4.8]` | `rewrite_query` | `processing` | `["rewrite_query"]` | `rewrite` |
| Guardrail Gate `[+8.2, 0.35, +4.6]` | `loop_guard` | `control` | `["loop_guard", "budget_guard"]` | `rewrite` |
| Grounded Output `[+11.6, 0.55, 0.0]` | `generate` | `ai` | `["generate", "error"]` | `gen` |

**3D Edges (11 directional edges -> zero-drop mapping to all 7 2D edges):**
`corpus_loader->analyze`, `analyze->direct_answer`, `analyze->select_strategy`, `select_strategy->retrieve`, `retrieve->grade_evidence`, `grade_evidence->generate`, `grade_evidence->rewrite_query`, `grade_evidence->loop_guard`, `loop_guard->generate`, `rewrite_query->select_strategy`, `rewrite_query->generate`.

---

## 4. Camera Presets, Execution Modes & Metrics
- **Camera Presets (`6` backend-grounded presets):** `Full Workflow`, `Orchestrator`, `Bounded Loop`, `Strategy Dispatch`, `Guardrails & State`, `Direct Shortcut`.
- **Execution Modes:**
  - `static`: topology preview with config-reactive limits (`max_iterations`, `max_llm_calls`, `timeout_s`, `recursion_limit`).
  - `demo`: 9-step clearly labeled **DEMO / SIMULATED** 2-iteration loop (`dense` insufficient `0.45` → `rewrite_query` → `hybrid_rrf` sufficient `0.92` → `generate`).
  - `real`: consumes actual `TraceEvent[]` + `PlaygroundResponse` metrics; unavailable metrics (`Tool Registry Calls`, backend internal `stopped_reason` when not emitted, per-iteration intermediate state snapshots) display `N/A`, never `0`.
