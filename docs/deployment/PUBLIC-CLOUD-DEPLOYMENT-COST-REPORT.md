# ArchAgenticRAG — Public Cloud Deployment Cost & Free-Tier Report (Stage A)

**Policy:** Strict **Zero-Paid-Service Policy** — no credit cards added, no paid tiers provisioned, and no auto-upgrading resources created.

---

## 1. Verified Free-Tier Specifications & Limits

| Service | Plan | Verified Free Allowance | Critical Restrictions & Failure Modes | Estimated Monthly Cost (Stage A) |
|---|---|---|---|---|
| **Vercel** | Hobby | • No credit card required<br>• `100 GB` Fast Data Transfer / mo (`10 GB` Fast Origin Transfer)<br>• `1,000,000` serverless invocations / mo<br>• `4` Active CPU-hours & `360 GB-hours` provisioned memory / mo<br>• Fluid Compute `maxDuration`: **300s default & max**<br>• `100` deployments/day, `45 min` build limit | • **Personal, non-commercial use only**.<br>• Exceeding limits pauses/throttles the project rather than charging overages.<br>• In-memory BFF rate limiting is per lambda instance, not globally shared. | **\$0 / month** (strictly non-billable cap; pauses if exceeded) |
| **Render** | Free Web Service (Docker) | • `512 MB` RAM, `< 1` shared vCPU<br>• `750` free instance hours / workspace / month<br>• Free bandwidth tier (`5 GB`–`100 GB` workspace allowance depending on account tier) | • **Auto-spins down after 15 min inactivity** -> **~50–60s cold start**.<br>• **Ephemeral filesystem**: `/tmp` graph & FastEmbed caches wipe on spin-down/deploy.<br>• **512 MB RAM ceiling**: measured `310.2 MB` RSS after Docling `demo_peps` alone; heavy uncached Docling + multi-model ONNX reranking risks OOM unless using pre-ingested `corpus_mode="qdrant"`.<br>• Service suspends cleanly for the month if free hours/bandwidth exhaust without a card. | **\$0 / month** (suspends if limits exhaust; requires payment card **only** if upgrading/exceeding bandwidth policy) |
| **Qdrant Cloud** | Free Tier Cluster | • `1 GB` RAM, `4 GB` disk, `0.5` vCPU, 1 shared node<br>• Supports ~1M 768d vectors (PEP corpus is ~455 chunks at 384d dense/sparse, <5% capacity) | • **Suspends automatically after 1 week of inactivity**.<br>• **Permanently deleted after 4 weeks of total inactivity** (manual reactivation needed in dashboard or re-ingest). | **\$0 / month** |
| **GitHub Actions** | Free Tier | • Public repo `anjinapp-aryan/ArchAgenticRAG`: free standard GitHub-hosted runners (`ubuntu-latest`) | • Private repos are capped (`2,000` free min/mo), whereas public repos get free standard runner minutes. | **\$0 / month** |
| **LLM Providers** | Free API Tiers (BYOK env keys) | • Variable free-tier RPM/RPD quotas on **Groq, Gemini, OpenRouter, NVIDIA, Cerebras, SambaNova** (depends on each provider account's current policy) | • **Variable / Potentially Billable if misconfigured:** Never attach OpenAI/xAI paid keys or enable paid billing if zero-spend is required. Stage A keeps `enable_fallback=False` by default and caps LLM calls (`<= 6` to `<= 16` calls/run). | **\$0** (when configured exclusively with free-tier provider keys; billed only if user supplies a pay-as-you-go key) |

---

## 2. Cost Summary Breakdown

- **Guaranteed Fixed Cloud Hosting Cost (Vercel Hobby + Render Free + Qdrant Cloud Free + Public GitHub Actions):** **\$0.00 / month** (hard-capped / suspended / paused on limit exhaustion when no billing method is attached).
- **Variable / Account-Dependent Component:** **External LLM API usage.** While providers like Groq, Gemini free tier, OpenRouter `:free` models, and NVIDIA NIM developer credits offer free tiers, supplying a paid OpenAI/Anthropic/Groq Tier key will incur usage charges if public users trigger runs. Always enable **Vercel Deployment Protection / password / firewall** or bind strictly free-tier-capped keys before sharing the URL publicly.
