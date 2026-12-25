# Phase 3D-05 — Test & Browser QA Report

## 1. Automated Quality Gates (Per Category)

| Category | Command | Status | Exact Result |
|---|---|---|---|
| Frontend unit, layout & store tests | `cd simulator-ui; node --test tests/playground-helpers.test.mjs tests/visualization-foundation.test.mjs tests/advanced-rag-3d.test.mjs tests/modular-rag-3d.test.mjs tests/graph-rag-3d.test.mjs` | **PASS** | **53 passed, 0 failed, 0 skipped** (`224.84 ms` — 12 helpers + 15 foundation/store + 8 Advanced + 8 Modular + 10 Graph 3D) |
| TypeScript | `cd simulator-ui; npx tsc --noEmit` | **PASS** | **0 errors** (exit code 0) |
| ESLint | `cd simulator-ui; npm run lint` | **PASS** | **0 errors, 0 warnings** (`✔ No ESLint warnings or errors`) |
| Next.js production build | `cd simulator-ui; npm run build` | **PASS** | **16/16 routes built**; `/playground` = `62 kB` (`243 kB` First Load JS; shared `87.4 kB`). Pre-existing `onnxruntime-web` / `@huggingface/transformers` webpack warnings unchanged. |
| Frozen artifact guard | `python .claude/hooks/guard.py verify` | **PASS** | **14 OK, 0 MISMATCH, 0 SKIPPED** |
| Targeted Python regression tests | `.venv/Scripts/python -m pytest tests/playground/test_playground.py tests/rag/test_hybrid_rag.py tests/rag/test_rerank.py tests/rag/test_fusion_window.py -q` | **PASS** | **75 passed, 0 failed, 0 skipped** (`24.39 s`) |
| Full Python offline pytest | — | **NOT RUN (Phase 3D-05)** | Targeted 75-test suite passed; Phase 3D-04 recorded pre-existing `test_quota_safety.py` `EXP02_RUN` (`35 == 42`) failure, untouched |
| Python integration / live pytest | `-m integration`, `-m live` | **NOT RUN** | Sandbox lacks outbound LLM network; Qdrant server offline; quota preserved |
| Browser QA (Playwright + Chrome) | System Python Playwright + Chrome (`qa_phase_3d_05.py` against `uvicorn :8017` + `next start :3102`) | **PASS** | **17/17 checks passed**, WebGL canvas `873×460`, **0 page errors**, **0 unexpected console errors** |

---

## 2. Performance Observations (Measured)

- **Layout computation (`computeDeterministicGraphLayout3d`):** **`0.0228 ms/call`** averaged over 50 calls for a max-capped **40-node / 70-edge** graph in Node.js.
- **Chrome (SwiftShader WebGL) interaction timings** recorded in [qa-results.json](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/qa-results.json):
  - Initial Graph RAG 3D scene load: **`901.5 ms`**
  - Camera preset transitions (`click` to active state): **`60.5 ms`** (`Knowledge Graph`), **`67.9 ms`** (`Entity & Relation`), **`126.1 ms`** (`Graph Construction`)
  - Non-destructive KG entity type filter (`SPEC`): **`217.5 ms`**
- **Scalability bounds:** Backend caps display subgraph to `<= 40` nodes (`min(40, g.number_of_nodes())`); smart `<Html>` LOD limits always-on labels above 16 visible nodes to selected/hovered/neighbor/seed or top-12 highest-degree traversed nodes, and edge relation pills are shown only on selected edges or incident sets `<= 4`.

---

## 3. Browser QA Checks (`17/17 PASS`)

Recorded in [qa-results.json](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/qa-results.json):

- `01_graph_2d_default`: **PASS** — Graph RAG 2D SVG rendered 5 stages (`Cached KG`, `Entity Match`, `K-Hop Traverse`, `Support Chunks`, `LLM Answer`).
- `02_graph_3d_full`: **PASS** — WebGL canvas `873×460`, 10 stage buttons, `STATIC ARCHITECTURE`, load `901.5 ms`.
- `03_graph_3d_construction`: **PASS** — `Graph Construction` preset activated (`126.1 ms`).
- `04_graph_3d_extraction`: **PASS** — `Entity & Relation` preset activated (`67.9 ms`).
- `05_graph_3d_knowledge_graph`: **PASS** — `Knowledge Graph` arena preset activated (`60.5 ms`).
- `06_graph_3d_demo_mode`: **PASS** — `DEMO / SIMULATED`, step `6/8`, 2 query entities, illustrative KG `14/18`.
- `07_graph_3d_entity_inspector`: **PASS** — 3D KG entity selected; Entity Inspector rendered ID, type, relevance, `Match Score: N/A`, `Hop Distance: N/A`, degree, source docs, chunks, and clickable relationships.
- `08_graph_3d_relationship_inspector`: **PASS** — Relationship Inspector rendered clickable source/target, type, `"Directed in DiGraph; undirected in BFS"`, weight, evidence, chunks, traversal status, and entity navigation.
- `09_graph_3d_filtered_graph`: **PASS** — Non-destructive filters verified (`SPEC=3/14`, `SPEC+Traversed=2/14`, `TraversedOnly=10/14` / `12/18 edges`, `Reset` restored `14/14`, `217.5 ms`).
- `10_graph_3d_retrieval_preset`: **PASS** — `Query Retrieval` preset focused `User Query` → `Entity Matcher` → `K-Hop BFS`.
- `11_graph_3d_context_gen_preset`: **PASS** — `Context & Gen` preset focused; `Hybrid Backfill` toggled `ON` → `OFF` updating dashed state.
- `12_graph_3d_real_error`: **PASS** — Real FastAPI HTTP `422` surfaced cleanly (`REAL EXECUTION · ERROR`, `ERROR` state, awaiting real KG message, zero demo leak).
- `13_graph_3d_cancel`: **PASS** — `2D↔3D` preserved selection + filter; mid-run toggle issued `1` request and `Cancel` surfaced `"Execution cancelled by user."`.
- `14_naive_3d_regression`: **PASS** — Naive RAG 3D mounted cleanly (`9 nodes / 9 connections`).
- `15_advanced_3d_regression`: **PASS** — Advanced RAG 3D mounted cleanly (`11 nodes / 12 connections`).
- `16_modular_3d_regression`: **PASS** — Modular RAG 3D mounted cleanly (`13 nodes / 15 connections`).
- `17_zero_page_and_console_errors`: **PASS** — `0` page errors, `0` unexpected console errors (`1` expected HTTP `422` log in check `12`).

---

## 4. Screenshots Captured (`docs/3d-visualization/screenshots/phase-3d-05/`)

1. [01-graph-2d-default.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/01-graph-2d-default.png)
2. [02-graph-3d-full.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/02-graph-3d-full.png)
3. [03-graph-3d-construction.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/03-graph-3d-construction.png)
4. [04-graph-3d-extraction.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/04-graph-3d-extraction.png)
5. [05-graph-3d-knowledge-graph.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/05-graph-3d-knowledge-graph.png)
6. [06-graph-3d-demo-mode.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/06-graph-3d-demo-mode.png)
7. [07-graph-3d-entity-inspector.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/07-graph-3d-entity-inspector.png)
8. [08-graph-3d-relationship-inspector.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/08-graph-3d-relationship-inspector.png)
9. [09-graph-3d-filtered-graph.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/09-graph-3d-filtered-graph.png)
10. [10-graph-3d-retrieval-preset.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/10-graph-3d-retrieval-preset.png)
11. [11-graph-3d-context-gen-preset.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/11-graph-3d-context-gen-preset.png)
12. [12-graph-3d-real-error.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/12-graph-3d-real-error.png)
13. [13-graph-3d-cancel.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/13-graph-3d-cancel.png)
14. [14-naive-3d-regression.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/14-naive-3d-regression.png)
15. [15-advanced-3d-regression.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/15-advanced-3d-regression.png)
16. [16-modular-3d-regression.png](file:///D:/WORK_SPACE/ArchAgenticRAG/docs/3d-visualization/screenshots/phase-3d-05/16-modular-3d-regression.png)
