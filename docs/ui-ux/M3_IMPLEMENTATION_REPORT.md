# M3: Implementation report

## Pages

| Route | Result |
|---|---|
| `/` | Hero with both calls to action, an explorer for the five architectures, Pipeline Lab, Evaluation, Multi-Agent Lab, learning path |
| `/playground` | Run one or compare. Same five architectures and request fields. Answer, sources, provider attempts, metrics, chunks and trace on one page |
| `/experiment` | Pipeline Lab with stage navigation. Works on phones. Generation can be stopped |
| `/multi-agent` | Delegated tasks, state ownership, agent permissions read from the server |
| `/evaluation` | Recorded benchmark results, ranking and answer quality kept apart |
| `/learn`, `/credits` | Architecture guide; open source notices |

## Decisions worth knowing

- **Provider "Automatic"** is the default. The backend walks Gemini, Groq, OpenRouter. Every attempt is listed under the answer, and the answer is credited to the provider that wrote it.
- **Evaluation data is a snapshot** of `benchmark.py --all --json`, copied by [build-evaluation-snapshot.mjs](../../simulator-ui/scripts/build-evaluation-snapshot.mjs). It does not update itself.
- **`useChat` was replaced** by a small stream reader. The `/api/chat` format did not change.
- **Phone block removed.** `src/middleware.ts` and `/device-not-supported` existed only to turn phones away from the Pipeline Lab. The embedding model downloads only from the Embedding stage on.
- **3D labels** show details only for the node in focus, because on every node they covered each other.

## Dependencies

| | Before | After |
|---|---|---|
| Next.js | 14.2.16 | 15.5.31 |
| React | 18 | 19.2.9 |
| React Three Fiber, Drei | 8, 9 | 9, 10 |
| `npm audit`, production | 1 critical, 15 high, 1 moderate | 0 |

Next.js 14.2.35 still had a critical advisory. Version 16 was clean but a larger jump, so 15.5.31 was chosen. `postcss`, `sharp` and `tar` are pinned to patched versions through `overrides`. The lockfile was regenerated, so other packages moved within their allowed ranges.

## Cost

| First load JS | Before | After |
|---|---|---|
| `/` | 99 kB | 194 kB |
| `/playground` | 266 kB | 282 kB |
| `/experiment` | 643 kB | 707 kB |

Home now ships the interactive diagram. The Pipeline Lab was heavy before because of the in-browser embedding library, and is the best target for a later size reduction.
