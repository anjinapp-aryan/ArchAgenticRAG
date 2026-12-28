# ArchAgenticRAG web app

The Next.js front end of [ArchAgenticRAG](https://github.com/anjinapp-aryan/ArchAgenticRAG): run, compare and study RAG architectures.

| Route | What it does |
|---|---|
| `/` | Overview of the five architectures and the labs |
| `/playground` | Run Naive, Advanced, Modular, Graph or Agentic RAG, or compare them on one question |
| `/experiment` | Pipeline Lab: split, embed, search and generate, one stage at a time |
| `/multi-agent` | Multi-Agent Lab: a coordinator and specialist agents under fixed limits |
| `/evaluation` | Recorded results of the controlled experiments |
| `/learn` | How the architectures differ |
| `/credits` | Open source components and their licenses |

## Run it

Start the backend from the repository root:

```bash
.venv/Scripts/uvicorn archagenticrag.playground.server:app --reload --port 8000
```

Then the web app, with Node 24:

```bash
cd simulator-ui
npm ci
npm run dev
```

The app reads `SIMULATOR_API_URL` (default `http://localhost:8000`), `PLAYGROUND_API_TOKEN` and `BFF_RATE_LIMIT_RPM` on the server. LLM keys belong to the backend only; see [PROVIDER_FAILOVER.md](../docs/ui-ux/PROVIDER_FAILOVER.md).

## Check it

```bash
npm run lint
npx tsc --noEmit
npm test                         # unit tests
npm run build && npm run test:e2e   # browser tests, needs Chrome; API calls are mocked
```

`scripts/build-evaluation-snapshot.mjs` refreshes the data behind `/evaluation` from the output of `eval/runners/benchmark.py --all --json`.

## License

The Pipeline Lab and the original application shell are adapted from [RAG-Play](https://github.com/Kain-90/RAG-Play), MIT License, Copyright (c) 2024 Kain Shu. The notice is kept in [LICENSE](LICENSE). Other components are listed in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
