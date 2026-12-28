# M0: Design and reuse audit

Audited on 2026-12-28 against `main` at `6c1c34f` and the live site.

## What existed

| Surface | State before | Decision |
|---|---|---|
| Home | RAG-Play hero, two links | Rebuild |
| Five RAG Playground | One 1,684-line component with four tabs, tiny text, light and dark styles mixed | Keep behavior and API contracts, rebuild layout |
| 2D diagram, playback, 3D viewport | Custom SVG and React Three Fiber, driven by one plan model | Keep the engines, retheme |
| Pipeline Lab | RAG-Play UI, blocked on phones by middleware | Restyle, open to phones |
| Multi-agent run (Phase 12) | A tab inside the playground | Own route, same API |
| Evaluation | Reports in the repository only | New page from recorded benchmark output |
| Header, footer | RAG-Play branding | Replace; keep the license notice |

## Baseline measurements

- Unit tests 87 of 87 passed. Type check, lint and build passed.
- `npm audit` (production): 1 critical, 15 high, 1 moderate.
- axe, WCAG A and AA, 10 views at 3 widths: unlabeled buttons and inputs, low contrast, and unlabeled progress bars on the playground, multi-agent and Pipeline Lab views. Home was clean.
- No horizontal overflow and no console errors.

## Production findings

- "No configured LLM provider found" is a real configuration gap: the Render service reports every cloud key as missing. The Vercel to Render connection works.
- Ollama was reported as configured on Render although nothing runs there. Fixed; see [PROVIDER_FAILOVER.md](PROVIDER_FAILOVER.md).
- No Qdrant server is configured in production, so the playground uses in-memory indexes.
