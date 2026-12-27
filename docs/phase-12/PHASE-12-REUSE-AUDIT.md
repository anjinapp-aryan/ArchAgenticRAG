# Phase 12 Reuse Audit

**Policy applied:** `REUSE → ADAPT → COMPOSE → REFERENCE → BUILD`. No new Python or JS dependencies and no new agent or visualization frameworks were introduced.

| Capability Needed | Decision | Reused / Adapted Component | Justification |
|---|---|---|---|
| Multi-agent orchestration state machine | **REUSE** | `langgraph.graph.StateGraph` (existing dependency) | Deterministic conditional wave routing and recursion limits with zero new framework dependency. |
| Cycle & DAG topological validation | **REUSE** | Python stdlib `graphlib.TopologicalSorter` + `CycleError` | Standard, deterministic cycle detection across `parent_task_id` and `depends_on` edges. |
| Bounded parallel task execution & timeouts | **REUSE** | Python stdlib `concurrent.futures.ThreadPoolExecutor` | Matches existing `authorization.py` timeout isolation pattern without introducing Celery/Ray. |
| Strict agent & delegation schema validation | **REUSE** | `pydantic.BaseModel` with `ConfigDict(extra="forbid")` | Rejects undeclared model-generated fields identically to Phase 11.1 tool schemas. |
| Runtime tool authorization, revocations & bound approvals | **REUSE / ADAPT** | [authorization.py](file:///D:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/authorization.py) | Added `"agent:delegate"` to `executor` and `operator` role policies and `"all_peps"` to `RetrievalSearchInput.corpus_mode`. |
| Durable persistence, idempotency & audit log | **REUSE / ADAPT** | [store.py](file:///D:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/store.py) | Added `multi_agent_executions` and `delegation_records` tables plus `VersionConflictError` and `_AGENT_RESUME_OPS`-scoped `RUNNING -> APPROVAL_PENDING`. |
| AG-UI SSE event encoding & streaming | **REUSE / ADAPT** | [agui.py](file:///D:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/agui.py) | Reused `AGUIEventEncoder`, typed events, and `stream_idempotent_replay_events`; added `stream_multi_agent_events`. |
| Corpus & Graph RAG specialist execution | **REUSE** | `corpus.py`, `graph_rag.py` | Specialists invoke existing bounded corpus loaders and cached NetworkX graph builder/query functions. |
| Secret redaction & error sanitization | **REUSE** | `providers.redact_secrets`, `security.sanitize_error_detail` | Scrubbed delegated contexts, untrusted outputs, audit events, and error responses. |
| BFF header allowlists, origin checks & rate limits | **REUSE** | `simulator-ui/src/lib/bff-security.ts` | Reused `extractSafeExecutionHeaders`, `proxyBackendResponse`, and `proxyAguiStreamPost`. |
| 2D/3D architecture visualization & playback | **REUSE / ADAPT** | `plans.ts`, `playback.ts`, `types.ts`, `visualization-store.ts`, `scene-3d-viewport.tsx` | Extended `VisualizationArchitectureId` with `"multi_agent"` via `multi-agent-3d.ts`; preserved all 5 RAG architectures. |
| Bounded specialist registry & coordinator module | **BUILD (new, minimal)** | [multi_agent.py](file:///D:/WORK_SPACE/ArchAgenticRAG/src/archagenticrag/playground/multi_agent.py) | No existing multi-agent identity, delegation validator, or wave coordinator existed in the repository. |

## Explicit Non-Additions

- No AutoGen, CrewAI, Swarm, or external orchestrator framework.
- No dynamic plugin marketplace or runtime code loading.
- No separate visualization engine (existing 2D SVG + R3F 3D viewport reused).
- No new paid or cloud infrastructure.
