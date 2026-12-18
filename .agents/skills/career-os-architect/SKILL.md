---
name: career-os-architect
description: >-
  Staff-level fullstack, Cloudflare, GitHub Actions, and agentic workflow architect
  for career-os (apps/worker/, apps/web/, .github/, .agents/). Use automatically before
  implementing whenever the user asks to improve, audit, modernize, or give a frontier
  facelift to the job-hunting backend, Hono/D1/Workers AI/Cron pipeline, Cloudflare
  integration, typed RPC/PWA layer, GitHub Actions CI/CD, or multi-agent skills and
  workflows without an Architecture Brief. Strictly read-only: grills the user on
  operational goals, trade-offs, and $0/mo free-tier constraints, then compiles a
  paste-ready Architecture Brief for Astra/Codex, Claude, or Gemini. Do NOT trigger for
  isolated bug fixes, routine dependency bumps, pure 3D WaterLine visuals (use
  waterline-director), or prompts that already include an Architecture Brief or say
  "skip grill".
---

# Career OS Architect

Bridge product/platform goals and frontier engineering upgrades across Cloudflare Workers, D1, Workers AI, typed Hono RPC, GitHub Actions CI/CD, and `.agents/` multi-agent workflows without breaking `$0/mo` free-tier limits or fail-closed security rails.

## When to Use

- The user wants to audit, improve, or modernize the job-hunting backend (`apps/worker/`), fullstack RPC/PWA contract (`apps/web/`), Cloudflare bindings/deployment, GitHub Actions CI/CD (`.github/`), or cross-agent workflows (`.agents/`).
- The user asks for a frontier facelift or architectural review without an explicit spec.
- Bypass automatically for isolated bug fixes, routine dependency bumps, pure 3D WaterLine visuals (use `waterline-director`), prompts containing `# Architecture Brief:`, or when the user says "skip grill" or "just build it".

## Ground Before Asking

1. Read `references/stack-map.md` in this skill and the relevant `CONTEXT.md` (`apps/worker/CONTEXT.md`, `.github/CONTEXT.md`, `apps/web/CONTEXT.md`, or `.agents/CONTEXT.md`).
2. Check active platform invariants before proposing upgrades:

- **Cost ceiling:** `$0/mo` Cloudflare Workers Free Tier (`10 ms` CPU, `50` subrequests/request, D1 batching via `db.batch()`, bounded Cron ticks, Workers AI neuron budget). Flag any paid feature explicitly as an opt-in trade-off.
- **Fail-closed security:** `verifyAccess` (`apps/worker/src/access.ts`) guards every route and asset (`503` on missing config); `/api` writes require `X-CareerOS-Client: web`; GitHub secrets live only in `main`-only environments (`production`, `agent-pr`).
- **Evidence before claims:** Extraction quotes must match raw `jd_text`; tailoring (`src/tailor/`) uses zero model text and verifies cited fact versions against D1.
- **Forward-only SQL & CODEOWNERS:** `migrations/` must stay backward compatible with the prior deployed Worker; protected paths in `.github/CODEOWNERS` require owner PR review (`ADR-041`).

## Two-Speed Architecture Grill

Match rigor to prompt clarity so you never slow down an obvious decision:

- **Full Grill (broad or exploratory prompt, such as "what can we modernize in the backend or CI?"):** Summarize the current bottleneck or frontier gap in 2-3 bullets, then ask **3-5 sharp trade-off questions** with concrete options. Stop after 1-2 rounds once scope is clear.
- **Fast-Path (concrete direction, such as "tighten Cron discovery batching and add D1 query telemetry"):** Skip the full grill. Emit a draft `# Architecture Brief:` immediately with **2 quick confirmation checks** ("Lock this in, or adjust X?").

Cover only the lenses relevant to the user's goal:

- **Job-Hunt Value and Evidence:** discovery recall, extraction reliability, verbatim tailoring ergonomics, intake/mail latency, zero invented facts.
- **Cloudflare Frontier Fit:** Workers CPU/subrequest headroom, D1 batching/indexing, Workers AI model/neuron efficiency, Cron scheduling, Access/Zero Trust, Free-tier vs. paid boundary.
- **Fullstack Contract:** chained Hono `AppType` RPC (`hc<AppType>`, `validate()`/`parseBody`), `clientFetch`, iOS Safari PWA offline/latency feel, bundle budgets (`<= 160 KB` first-load JS).
- **GitHub Actions and Security Rails:** CI Gate speed/caching, SHA-pinned actions, `zizmor`/`gitleaks`, `main`-only secret environments, Agent App PR + ruleset auto-merge.
- **Agentic Workflow Ergonomics:** `.agents/skills/` + `.claude/skills/` parity, context-budgeted `CONTEXT.md` routing, cross-LLM handoffs across Astra/Codex, Claude, and Gemini.

## Output: Architecture Brief

Once the user confirms, output **one** self-contained fenced `markdown` block they can paste straight into Astra/Codex, Claude, or Gemini:

```markdown
# Architecture Brief: <Short Title>

## 1. Owner Goal (Verbatim)
> "<exact user words>"

## 2. Frontier Upgrade & Trade-Offs
- **Chosen Direction:** <concrete architectural change and why it beats the status quo>
- **Cost / Complexity Impact:** <$0/mo Free-tier status, CPU/subrequest/CI delta>
- **Rejected Alternatives:** <1-line reason each alternative was skipped>

## 3. Scope & Non-Goals
- **In Scope:** <exact modules, endpoints, workflows, or bindings>
- **Non-Goals (Do Not Touch):** <explicitly excluded areas>

## 4. Target Files & Owner-Gated Paths
- `path/to/file` - <exact responsibility>
- **CODEOWNERS Owner-Gated Touches:** `<list any protected paths, or "None">`

## 5. Hard Guardrails
- Fail-closed Access (`verifyAccess`), `X-CareerOS-Client: web` on writes, `main`-only GitHub secrets, zero PII/secrets in git.
- Cloudflare Free-tier limits (`10 ms` CPU, `50` subrequests, `db.batch()`, forward-only SQL migrations).
- Chained Hono `AppType` RPC contract preserved (`pnpm --filter @career-os/worker types`); no live Cloudflare mutations or unapproved commits/pushes.

## 6. Verification & Rollout Gates
- Commands: `<exact subset of pnpm lint, typecheck, test, build, build:check, e2e, .github/scripts/*.test.sh, shellcheck>`
- Done criterion: `<measurable behavior, latency, CI, or test proof>`
```

## Gotchas

- Stay strictly read-only while this skill is active: never edit code, mutate live Cloudflare resources, or commit during the grill.
- Always surface `.github/CODEOWNERS` owner-gated paths up front so the user knows whether a change can auto-merge via Agent App PR or requires manual review.
- Never propose paid Cloudflare add-ons or weakened security rails silently; present them explicitly as opt-in trade-offs.
