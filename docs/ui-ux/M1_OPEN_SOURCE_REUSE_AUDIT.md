# M1: Open source reuse audit

Licenses were read from each repository or package on 2026-12-28. An unclear or restrictive license means REJECT.

| Candidate | License | Decision | Reason |
|---|---|---|---|
| shadcn/ui | MIT | ADOPT (in use) | Base components, restyled with our tokens |
| Radix Primitives | MIT | ADOPT (in use) | Accessible behavior for tabs, select, scroll area |
| Tailwind CSS 3.4 | MIT | ADOPT (in use) | Version 4 would be a migration without user benefit |
| Lucide | ISC, some icons MIT | ADOPT (in use) | One icon set |
| React Three Fiber, Drei | MIT | ADOPT (upgraded) | React 19 needs Fiber 9 and Drei 10 |
| Inter, Space Grotesk, JetBrains Mono | OFL-1.1 | ADOPT | Self-hosted, license texts shipped |
| Playwright | Apache-2.0 | ADOPT (dev) | Browser tests |
| axe-core | MPL-2.0 | ADOPT (dev, unmodified) | Accessibility tests |
| RAG-Play | MIT, © 2024 Kain Shu | ADAPT (in use) | Origin of the Pipeline Lab; notice kept |
| React Flow (xyflow) | MIT | REFERENCE | The existing SVG engine already shares its plan with 3D and playback |
| Vercel AI Elements | Apache-2.0 | REFERENCE | Chat-shaped, our results are not a chat |
| shadcn-admin, next-shadcn-dashboard-starter, Langflow | MIT | REFERENCE | Layout ideas only |
| cmdk | MIT | REFERENCE | Five routes do not need a command palette |
| Magic UI, Motion, motion-primitives, tsParticles | MIT | REFERENCE | CSS and one static SVG cover the motion we want |
| Recharts, Tremor | MIT, Apache-2.0 | REFERENCE | Six bars do not justify a chart library; Tremor's package targets React 18 |
| React Bits | MIT with Commons Clause | REJECT | Restricts commercial use |
| Aceternity UI | Proprietary terms | REJECT | Terms forbid redistribution |
| RAG visualizer repositories without a license file | None | REJECT | No permission to reuse |

The attached reference images were used for direction only. Nothing was copied from them.

Removed: `ai`, `langchain`, `tiktoken`, `next-themes`. The first was replaced by a small stream reader that keeps the existing wire format.
