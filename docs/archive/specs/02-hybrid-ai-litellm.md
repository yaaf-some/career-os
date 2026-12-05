# Career-OS — Hybrid AI Harness & Agent Prompts Spec

**Goal:** Cut subscription agent credit burn by \~80–90% on an always-on **16 GB Mac mini M2** by routing extraction/triage/scoring to local Metal MLX (`$0`) and gating subscription CLIs (`claude -p` / `agy -p`) strictly behind human shortlisting.

*Reference diagram:* `mockups/06-career-os-16gb-m2-memory-and-ai-funnel.jpg`

## 1\. 16 GB M2 Runtime & Memory Constraints

- **macOS GPU Rule:** Regular Docker containers on macOS cannot access Apple Metal GPU ([DeepLM](https://www.deeplm.ai/docs/getting-started/install-macos)). Run inference on host Metal via [Docker Model Runner (`vllm-metal`)](https://www.docker.com/blog/docker-model-runner-vllm-metal-macos/) or native [Ollama (default MLX on Apple Silicon since Sept 2026\)](https://medium.com/data-science-collective/what-is-the-best-local-llm-for-mac-in-2026-74997dc26341) with `OLLAMA_KEEP_ALIVE=5m` (\~15–30% faster, \~10% less RAM than GGUF per [Will It Run AI](https://willitrunai.com/blog/mlx-vs-ollama-apple-silicon-benchmarks)).  
- **RAM Budget:** macOS reserves \~1/3 of unified memory ([ThreatFrontier](https://threatfrontier.com/articles/best-local-llm-16gb-vram-rtx-5060-ti-mac-mini-m4)), leaving \~9–10 GB usable. Cap Docker VM at **2–3 GB**; run **one 4-bit MLX model at a time** (`LOCAL_LLM_CONCURRENCY=1`).

## 2\. Late-2026 Local Model Matrix (4-bit MLX on 16 GB M2)

| Model | RAM | Role | Notes |
| :---- | :---- | :---- | :---- |
| [`Qwen3.5-9B`](https://vdf.ai/blog/best-local-llm-for-mac/) | \~5.5–6 GB | Primary | JD extraction, summary, scoring; Apache 2.0, 262K context, vision, hybrid thinking toggle ([MindStudio](https://www.mindstudio.ai/blog/gemma-4-vs-qwen-3-5-open-weight-comparison)). |
| [`Gemma 4 E4B`](https://www.ertas.ai/blog/on-device-tool-calling-2026-qwen3-gemma4-phi4) | \~2.5–3 GB | Batch | Overnight batch triage & JSON; native function-call tokens \-\> lower schema variance ([Ertas AI](https://www.ertas.ai/blog/on-device-tool-calling-2026-qwen3-gemma4-phi4)). |
| [`Gemma 4 12B`](https://threatfrontier.com/articles/best-local-llm-16gb-vram-rtx-5060-ti-mac-mini-m4) | \~7–8 GB | Heavy | Deep company research / critiques; tightest fit on 16 GB; keep Docker VM \<= 2.5 GB. |
| [`Qwen3-4B` / `Phi-4-Mini`](https://www.ertas.ai/blog/on-device-tool-calling-2026-qwen3-gemma4-phi4) | \~2.5 GB | Classification | Fast sub-7B tool calling (`Qwen3-4B`) and multi-turn reasoning (`Phi-4-Mini`). |

**Skip on 16 GB:** `Qwen3.8-27B` (\~14.95 GiB) and `Qwen3.6-35B-A3B` (\~19 GiB) require 24–32 GB+ Macs ([Nov 2026 Guide](https://saintlypioneer.medium.com/best-local-llms-for-coding-on-your-mac-in-november-2026-16gb-to-128gb-picks-68625d99becd)).

## 3\. 4-Tier Hybrid Funnel ([LiteLLM](https://www.litellm.ai/))

- **Tier 0 (Rust, 0 tokens):** ATS JSON/HTML/JSON-LD fetch, URL dedup, hard location/salary/keyword filters. Drops \~50% of noise before any model wakes up.  
- **Tier 1 (Local MLX, `$0`):** `jd-triage` alias \-\> `Gemma 4 E4B` or `Qwen3.5-9B` outputs strict JSON facts; **Rust deterministically computes the 4-Part Fit Score**.  
- **Tier 2 ([LiteLLM Router](https://docs.litellm.ai/docs/routing)):** Task aliases (`jd-triage`, `resume-studio`), [exact/semantic caching](https://docs.litellm.ai/docs/proxy/caching), [fallbacks](https://docs.litellm.ai/docs/proxy/reliability), daily spend caps, and audit logs (reused in `stator` Lab 07).  
- **Tier 3 (Human-Gated Bridge):** `resume-studio` alias \-\> `ai-bridge` (`claude -p` / `agy -p`) triggered only on shortlisted roles.

## 4\. Data Contracts, LiteLLM Config & No-Silent-Fallback Rules

### A. Strict JSON Extraction Schema (`ExtractedJobFacts`)

```json
{
  "role_title": "string",
  "company": "string",
  "work_mode": "remote | hybrid | onsite | unknown",
  "location": "string",
  "min_years_exp": "integer | null",
  "comp_range_usd": { "min": "integer | null", "max": "integer | null" },
  "must_have_skills": ["string"],
  "nice_to_have_skills": ["string"],
  "red_flags": ["string"],
  "summary_bullets": ["string (max 3 concise bullets)"]
}
```

### B. Deterministic Rust 4-Part Fit Rubric & SQLite Columns

- **Weights (computed in Rust):** `fit_stack` (35%), `fit_scope` (25%), `fit_growth` (20%), `fit_comp` (20%) \-\> `fit_total` (0–100).  
- **Additive SQLite columns on `jobs`:** `user_id TEXT NOT NULL`, `ai_extracted_json TEXT`, `fit_stack INTEGER`, `fit_scope INTEGER`, `fit_growth INTEGER`, `fit_comp INTEGER`, `fit_total INTEGER`, `triage_status TEXT DEFAULT 'pending'` (`pending | queued_local | scored | shortlisted | archived | snoozed`), `triage_model TEXT`, `scored_at TEXT`.

### C. Target `litellm_config.yaml` Skeleton

```
model_list:
  - model_name: jd-triage
    litellm_params:
      model: ollama_chat/qwen3.5:9b # or gemma4:e4b (4-bit MLX)
      api_base: http://host.docker.internal:11434
  - model_name: resume-studio
    litellm_params:
      model: openai/claude-bridge
      api_base: http://host.docker.internal:8787/v1
      api_key: os.environ/AI_BRIDGE_TOKEN

litellm_settings:
  cache: true
  cache_params:
    type: local
  max_budget: 2.00
  budget_duration: 1d
```

### D. Hard Failure-Mode & Cost Guardrails

- **NEVER silently fall back from `jd-triage` to `resume-studio`:** If local Ollama / Docker Model Runner is offline or times out, mark `triage_status = 'queued_local'` and retry next batch.  
- **Human-Gate Enforcement:** `resume-studio` endpoint MUST return `403 Forbidden` unless `triage_status == 'shortlisted'` (or explicit manual override).  
- **Concurrency Cap:** Enforce `LOCAL_LLM_CONCURRENCY=1`.  
- **Multi-User AI Isolation & BYOK:** Pass `user: <user_id>` (or [LiteLLM per-user virtual keys](https://docs.litellm.ai/docs/proxy/keys_teams_router_settings)) on every request. Restrict personal `ai-bridge` strictly to the owner's `user_id`; route additional users to local MLX (`$0`) or BYOK.

## 5\. Drop-In Agent Implementation Prompts

- **Prompt 1 — Proxy Auth & `career.example.com` Caddy DNS-01:** Refactor Axum `ALLOWED_TAILSCALE_USER` to configurable `AUTH_USER_HEADER`; add `Caddyfile` (`dns.providers.cloudflare`), update `docker-compose.yml` and OAuth redirect docs. *Done when:* `curl -I https://career.example.com` succeeds over tailnet and custom header auth tests pass.  
- **Prompt 2 — Replace Node.js `scanner` with Rust \+ Lightpanda:** Audit `scanner/`; implement native Rust `reqwest`\+`scraper` extractors (Greenhouse, Lever, Ashby, JSON-LD); add optional ephemeral Lightpanda CDP fallback (non-root, `read_only: true`, `cap_drop: [ALL]`); remove Node.js service. *Done when:* integration tests pass and Node `scanner` container is gone.  
- **Prompt 3 — Litestream R2 \+ Scratch Multi-Arch CI:** Add Litestream sidecar replicating SQLite WAL to Cloudflare R2; convert `Dockerfile` to multi-stage musl Rust \+ static React `scratch`/distroless image for `arm64`\+`amd64`; add Trivy CVE+SBOM GitHub Actions gate. *Done when:* CI builds both arches, Trivy passes, and R2 restore script verified.  
- **Prompt 4 — LiteLLM Hybrid Harness & Deterministic Scorer:** Point career-os AI client at OpenAI-compatible `AI_GATEWAY_URL`; add `litellm_config.yaml`; define Rust `ExtractedJobFacts` structs \+ deterministic Fit Score rubric \+ `403` shortlist gate. *Done when:* overnight triage runs at `$0` subscription tokens and unit tests verify rubric scoring.