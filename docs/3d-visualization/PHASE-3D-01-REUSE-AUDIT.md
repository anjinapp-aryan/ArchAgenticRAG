# Phase 3D-01 — Open-Source Reuse Audit

## Engineering Principle

**REUSE → ADAPT → COMPOSE → REFERENCE → BUILD**

All technologies were evaluated against actual `simulator-ui/package.json` dependencies (`next@14.2.16`, `react@18.3.1`, `typescript@5.9.3`, `tailwindcss@3.4.19`, `zustand@5.1.0`), licensing requirements, maintenance status, React 18 compatibility, bundle impact, accessibility, and offline friendliness.

---

## Evaluation Matrix

| Technology | Intended Purpose | License | React 18 / Next 14 Compat | Installed Previously? | Decision | Rationale |
|---|---|---|---|---|---|---|
| **Three.js (`0.170.0`)** | Core WebGL 3D rendering | **MIT** | Yes | No | **ADOPT** | Industry-standard 3D engine; zero-telemetry; pinned to `0.170.0` for verified stability with Drei v9. Lazy-loaded out of initial 2D bundle. |
| **`@types/three` (`0.170.0`)** | TypeScript definitions for Three.js | **MIT** | Yes (devDep) | No | **ADOPT** | Exact version match with `three@0.170.0` for strict TypeScript checking. |
| **React Three Fiber (`@react-three/fiber@8.18.0`)** | Declarative React reconciler for Three.js | **MIT** | Yes (`react >=18 <19`) | No | **ADOPT** | Idiomatic React lifecycle, automatic disposal of declarative geometries/materials, strict React 18 support (v9 targets React 19 and was rejected). |
| **Drei (`@react-three/drei@9.122.0`)** | OrbitControls & offline-safe HTML labels | **MIT** | Yes (`react ^18`, R3F `^8`) | No | **ADOPT** | Reuses mature `OrbitControls` and `<Html>` (zero CDN font downloads, unlike `<Text>`). Avoids hand-rolling camera math. |
| **Zustand (`5.1.0`)** | Shared visualization state | **MIT** | Yes | **Yes** (`^5.0.1`) | **REUSE EXISTING** | Already the repository's standard global state library (`src/app/stores/experiment/`). No new state dependency required. |
| **Existing Interactive SVG (`ArchitectureDiagram`)** | Existing 2D architecture renderer | Project / MIT | Yes | **Yes** | **REUSE / ADAPT** | Zero-dependency, offline-safe, accessible 2D renderer preserved intact; adapted minimally to consume shared `VisualizationPlan` and optional selection props. |
| **shadcn/ui + Tailwind + `lucide-react`** | Toggle selector, buttons, cards, inspector | **MIT** | Yes | **Yes** | **REUSE EXISTING** | Ensures 2D/3D toggle and notices match existing design system. |
| **Next.js `dynamic()` (`ssr: false`)** | Lazy loading & SSR safety for WebGL | **MIT** | Yes | **Yes** | **REUSE EXISTING** | Prevents Three.js from inflating initial `/playground` JS bundle or executing during SSR. |
| **GSAP** | Animation timelines | **Proprietary ("No Charge" Webflow License)** | Yes | No | **REJECT** | **Not open source**; includes prohibited-use restrictions owned by Webflow. Per project license policy and minimal-dependency principle, R3F `useFrame` + `lerp` covers Phase 3D-01 transitions cleanly with zero extra license risk or bundle weight. |
| **React Flow (`@xyflow/react`)** | 2D graph renderer | **MIT** | Yes | No | **REJECT (for Phase 3D-01)** | Not installed in the repo (explicitly skipped per `docs/RAG-PLAYGROUND.md:164`). Adding it solely for Phase 3D-01 would replace the working 2D SVG renderer and violate scope boundaries. |
| **`@react-three/postprocessing` / Bloom** | Heavy glow post-processing | **MIT** | Partial | No | **REJECT (for Phase 3D-01)** | High GPU/bundle cost and excessive glow harms readability; emissive standard materials + subtle lighting achieve the clean technical aesthetic efficiently. |
| **Drei `<Text>` (troika-three-text)** | WebGL font rendering | **MIT** | Yes | No | **REJECT** | Defaults to downloading Roboto `.woff` from a CDN, breaking offline usability. `<Html>` labels render crisp offline DOM text with full keyboard/ARIA support. |
| **Custom WebGL / Canvas camera controls** | 3D camera & math | N/A | N/A | No | **REJECT** | Reinventing OrbitControls/scene management violates REUSE-first policy. |

---

## License Verification

Direct runtime packages added to `simulator-ui/package.json` were verified in `node_modules/*/package.json` during independent QA:
- `three@0.170.0` — `MIT`
- `@react-three/fiber@8.18.0` — `MIT`
- `@react-three/drei@9.122.0` — `MIT`
- Transitive `three-stdlib@2.36.1` — `MIT` (no longer directly imported after QA fix #23)
- DevDependency `@types/three@0.170.0` — `MIT`

All accepted packages have been recorded in [THIRD_PARTY_NOTICES.md](file:///D:/WORK_SPACE/ArchAgenticRAG/THIRD_PARTY_NOTICES.md).

---

## Dependency Delta Summary

- **Added (3 runtime + 1 dev):** `three@0.170.0`, `@react-three/fiber@8.18.0`, `@react-three/drei@9.122.0`, `@types/three@0.170.0`.
- **Reused existing:** `zustand`, `next`, `react`, `tailwindcss`, `@radix-ui/*`, `lucide-react`, `ArchitectureDiagram` SVG.
- **Rejected:** GSAP (proprietary license), React Flow (unnecessary replacement), post-processing bloom (cost/readability), Drei `<Text>` (CDN dependency).
