# Third-party notices

## Evaluation corpus

`data/corpus/peps/*.rst` are unmodified copies of Python Enhancement Proposals from
https://github.com/python/peps (commit `50803e5f0aa404f34093c16d13a9bd7d21d904d1`).

Each document states that it is placed in the public domain, or that it is "in the public domain or under the CC0-1.0-Universal license, whichever is more permissive".

Per-file details are in `data/corpus/peps/MANIFEST.json`.

## Adapted patterns (no code copied)

| Project | License | Commit | What we adapted | Where |
|---|---|---|---|---|
| [langchain-ai/langgraph](https://github.com/langchain-ai/langgraph) `examples/rag/langgraph_crag.ipynb`, `langgraph_agentic_rag.ipynb` | MIT, Copyright (c) LangChain, Inc. | `4be610c6bc7c042038f671d6def9f523ca385a69` | The retrieve → generate node structure and the context formatting | `src/archagenticrag/graphs/basic_rag.py` |
| [GiovanniPasq/agentic-rag-for-dummies](https://github.com/GiovanniPasq/agentic-rag-for-dummies) `project/db/vector_db_manager.py` | MIT, Copyright (c) 2025 Giovanni Pasqualino | `2461e5251c6b9a6be71d13176ab43301f3c0a068` | Refusing a Qdrant collection whose vector size does not match the embedding model | `src/archagenticrag/rag/vector_store.py` |
| [GiovanniPasq/agentic-rag-for-dummies](https://github.com/GiovanniPasq/agentic-rag-for-dummies) `project/rag_agent/schemas.py`, `prompts.py`, `edges.py` | MIT, Copyright (c) 2025 Giovanni Pasqualino | `394c4f7` | Phase 3.1: the sub-question schema shape (`questions: list[str]`), the rules "split only truly separate information needs, max 3 / preserve names exactly / do not add facts", and one LangGraph `Send` per sub-question. Clarification branch, agent loop and per-sub-question answering not used. | `src/archagenticrag/graphs/decompose_rag.py` |

| [Donchitos/Claude-Code-Game-Studios](https://github.com/Donchitos/Claude-Code-Game-Studios) | MIT, Copyright (c) 2026 Donchitos | `05ad7c8` | Ideas only, no code copied (REFERENCE): path-scoped rules, guard hooks on commit/push/write, a static linter for agent instructions | `.claude/rules/`, `.claude/hooks/guard.py`, `tests/ai_development/`; rationale in `docs/ai-development/STUDIO_REUSE_AUDIT.md` |
| [Kain-90/RAG-Play](https://github.com/Kain-90/RAG-Play) | MIT, Copyright (c) 2024 Kain Shu | `b6a3f5ce06a1e2f6ddf9958f52e348d819eaffb4` | Visual RAG Playground Next.js/shadcn UI shell (stripped `@vercel/analytics` and hardcoded Groq/Mistral configs; added `PipelineSimulatorTab` and `/api/pipelines`, `/api/simulate` proxies) | `simulator-ui/` |
| [RUC-NLPIR/FlashRAG](https://github.com/RUC-NLPIR/FlashRAG) | MIT, Copyright (c) 2024 Jiajie Jin | `v0.4.1` (`221e30d365c6e7bd73fea9f3805ceb69d04b6d5a`) | `Config`, `Dataset`, `PromptTemplate`, `SequentialPipeline` wrapped in FastAPI simulation endpoints | `simulator-api/` |

Both projects are MIT licensed. Their notice is reproduced here:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.

## Model weights (downloaded at runtime, not redistributed)

| Model | License | Source |
|---|---|---|
| BAAI/bge-small-en-v1.5 (embeddings, tokenizer) | MIT | https://huggingface.co/BAAI/bge-small-en-v1.5 (`5c38ec7`). The ONNX export is https://huggingface.co/Qdrant/bge-small-en-v1.5-onnx-Q (`aa8f8b0`, MIT). |
| Qdrant/bm25 (Experiment 02 sparse model) | Apache-2.0 | https://huggingface.co/Qdrant/bm25 (`22b8d2a`) |
| jinaai/jina-reranker-v1-tiny-en (Experiment 03 reranker) | Apache-2.0 | https://huggingface.co/jinaai/jina-reranker-v1-tiny-en (`aca45de`) |

## Libraries (used as dependencies, not copied)

| Package | License | Use |
|---|---|---|
| langgraph 1.2.12 | MIT | Graph orchestration |
| langchain-openai 1.6.7 | MIT | Chat model client for OpenAI-compatible providers |
| langchain-community 0.3.31 | MIT | FastEmbedEmbeddings wrapper; Ragas dependency |
| langchain-core | MIT | Documents, prompts, callbacks |
| langchain-qdrant 1.1.0 | MIT | Qdrant vector store / retriever |
| qdrant-client 1.19.1 | Apache-2.0 | Qdrant client |
| fastembed 0.8.1 | Apache-2.0 | Local ONNX embeddings |
| onnxruntime | MIT | Embedding inference |
| docling-slim 2.131.0, docling-core 2.99.0 | MIT | HTML conversion, HybridChunker |
| docutils 0.23 | Public domain (core and PEP reader); parts BSD-2 / GPL-3 per its COPYING | reStructuredText → HTML |
| beautifulsoup4 | MIT | Docling HTML backend |
| transformers, tokenizers | Apache-2.0 | Tokenizer for chunk sizing (no model inference) |
| ragas 0.4.3 | Apache-2.0 | Evaluation metrics |
| langfuse 4.16.0 (Python SDK) | MIT | Experiment runner, datasets |
| openai | Apache-2.0 | OpenAI-compatible client for the Ragas judge |
| ir-measures 0.4.3 | Apache-2.0 | Ranking metrics (Recall@K, MRR, nDCG) |
| langchain-classic 1.0.8, langchain-text-splitters | MIT | `ContextualCompressionRetriever` (Experiment 03) |
| pytrec-eval-terrier 0.5.11 | MIT | trec_eval backend of ir-measures |
| scipy | BSD-3-Clause | Paired permutation test and FDR correction in retrieval sweeps |
| pydantic, PyYAML | MIT | Config and schema validation |
| python-dotenv | BSD-3-Clause | Loads `.env` |
| fastapi, uvicorn, starlette | MIT / BSD-3-Clause | Simulator FastAPI HTTP bridge (`simulator-api/`) and optional Playground API (`src/archagenticrag/playground/server.py`) |
| networkx | BSD-3-Clause | Lightweight in-memory knowledge graph construction and traversal for Graph RAG Playground (`src/archagenticrag/playground/graph_rag.py`) |
| umap-learn | BSD-3-Clause | 2D embedding-space projection (`simulator-api/`) |
| bm25s, rank-bm25, faiss-cpu | MIT | Sparse BM25 and dense vector indexing for FlashRAG simulator (`simulator-api/`) |
| three 0.170.0, @types/three 0.170.0 | MIT | WebGL 3D rendering foundation for `simulator-ui/` (`src/app/playground/components/three/`) |
| @react-three/fiber 9.8.2 | MIT | React 19 reconciler for Three.js (`simulator-ui/`) |
| @react-three/drei 10.7.9 | MIT | OrbitControls and offline-safe HTML labels for R3F (`simulator-ui/`) |
| next 15.5.31, react and react-dom 19.2.9 | MIT | Web framework (`simulator-ui/`) |
| @langchain/core, @langchain/textsplitters | MIT | Text splitting in the Pipeline Lab (`simulator-ui/`) |
| Inter, Space Grotesk, JetBrains Mono (variable, latin subset) | OFL-1.1 | Self-hosted fonts; licence texts in `simulator-ui/src/app/fonts/OFL-*.txt` |
| @playwright/test | Apache-2.0 | Browser tests, development only (`simulator-ui/`) |
| axe-core, @axe-core/playwright | MPL-2.0 | Accessibility tests, development only, unmodified (`simulator-ui/`) |

## Services (not redistributed)

| Service | License / terms |
|---|---|
| Qdrant server (`qdrant/qdrant:v1.19.1` Docker image) | Apache-2.0 |
| Groq, Google Gemini and NVIDIA NIM APIs | Provider terms of service |
| Cerebras Cloud, SambaNova Cloud, Cloudflare Workers AI, OpenRouter APIs (optional fallback providers, OpenAI-compatible endpoints; no SDK added) | Provider terms of service |
| Langfuse server (optional, self-hosted from the official `langfuse/langfuse` docker compose; not vendored) | MIT (core) |
