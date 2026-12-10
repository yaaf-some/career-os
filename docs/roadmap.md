# Roadmap

One project, worked mostly from Claude cloud sessions with a human in the loop ([ADR-019](adr/ADR-019-cloud-session-first-and-agentops.md)). Evidence and unverified items are in [the research digest](research/2026-12-platform-research.md). "Owner" marks a step only the owner can do (AGENTS.md rule 5); everything else is a PR from a cloud session.

## Status at 2026-12-10 (read this first)
**Done (all merged, PRs 295–326):** Track 1 is built (Release workflow, plan gate, CODEOWNERS, D1 baseline, conformance, drift detection, versioned deploy, cloud-session ergonomics). Track 3 slices 1 to 3 are built except the weekly digest: extraction and scoring, tailoring (cover note and tailored CV), PDF and Word export (pdfmake and docx.js, in the browser), the ATS-safe baseline CV template, interview prep. Track 6: the Playwright WebKit and Chromium suites in CI, the JavaScript budget. Product work shipped on 2026-12-10: the cloud environment and its runbook (#295), the golden set (#298, baseline pending), Today and decide redesign with Your week (#302–#306), application outcomes (#312), AI usage on You (#311), `<65` hidden and the Northridge/Los Angeles location filter (#313), Closed list paging and 127 imported jobs restored (#314, #315), `/api/version` and the Build line on You (#319), fact card fixed height (#320), Remove from list and auto-gone (#321), Add a job from Today with dedupe and operator import (#323), nine new sources (#322, #324, #325), and job-alert email ingestion (#326).

**Open, and who owns it:**
- Owner: approve the `infra-apply` for #326 (Email Routing; a fresh plan is waiting on the re-run of the whole Release run, and it includes an in-place Access policy change to read first); the Cloudflare verification email; forward alerts to `jobs@`; Adzuna and USAJOBS keys as GitHub secrets; load the CV template and cover-note templates; the real-iPhone check; finish the Indeed connector sign-in.
- Pending: the first golden-set baseline (after the 00:00 UTC Neuron reset; the Workers AI bearer now works), which sets the floors.
- Optional, not approved (cost): a daily Indeed, ZipRecruiter or Dice feed through a connector, pushed by the operator import.
- Next candidates: the weekly digest; LLM parsing of postings only after the connectors exist.

**Cost policy:** Sonnet 5.5 only, one session at a time, and the owner approves each next step. Nothing starts on its own.

## Track 1: Foundations (built 2026-12-10)
Each item was a small PR with a green `CI Gate`.

1. **Release workflow.** Infra, then Deploy, in one workflow joined by `needs:` and the `infra-apply` and `production` environments, so Deploy never races the apply. Deploy waits for infra only when `infra/` changed. Do not use `workflow_run` unless the conclusion is checked and no untrusted code is checked out.
2. **Plan gate.** Parse `tofu show -json` and fail a PR whose plan destroys or replaces anything, unless it carries an explicit label.
3. **CODEOWNERS** for `.github/workflows/`, `infra/` and `docs/trust.md`, so a change to the pipeline needs the owner.
4. **D1 baseline.** The D1 database shows an in-place update in every plan (computed attributes). Get a clean plan, with narrow `lifecycle { ignore_changes }` or a provider release that fixes it, before turning on drift detection.
5. **Conformance suite.** A read-only job after every apply, and on a schedule, that checks live state: TLS 1.2 floor, HSTS, DNSSEC active, the Access app and policy, the rate-limit rule, and an unauthenticated request refused.
6. **Drift detection.** Scheduled `tofu plan -detailed-exitcode` with the read-only token; open an issue on exit code 2. Test the `-refresh-only` exit code first.
7. **Versioned deploy.** `versions upload`, smoke-test the version, promote, roll back on failure; record a D1 bookmark before migrations.
8. **Cloud-session ergonomics.** REST equivalents for PR open, merge and checks in a skill; the network allowlist the cloud environment needs; how to read CI logs.

## Track 2: Infrastructure testing at scale
1. `tofu test` with `command = plan` and `mock_provider` for logic and policy invariants (MFA list, owner-only `include`, no wide-open rules). Pin the OpenTofu version; avoid `override_*` on `count` and `for_each`.
2. **Sandbox apply** (owner creates a separate free Cloudflare account, a scoped token and a GitHub environment secret). Account-scoped resources only: Workers, D1, R2, an Access app if verified. Per run: unique name suffix, per-run state key, then `apply`, `plan -detailed-exitcode` (must be 0), `destroy`. Run on `infra/` changes and nightly, behind an environment gate.
3. **Janitor:** a scheduled job that deletes sandbox resources by name prefix and age, not from state, because a crashed run leaves nothing in state. D1's 10-database cap makes this mandatory.
4. Zone-scoped resources stay plan-only plus conformance unless the owner approves a free test domain.

## Track 3: Claude in the product (human in the loop)
Division of labour is decided in [ADR-020](adr/ADR-020-automation-first-ai-second.md): automation first, then Workers AI, then Claude as operator, and the $5 API last. Bringing in the earlier local system (code, data, rebuild) is in [the import plan](import-plan-icloud-career.md); D1 and R2 are the source of truth.

Customer-facing roles are a second family with code-extracted signals ([ADR-021](adr/ADR-021-customer-facing-role-family.md)); claims need real artifacts first ([ADR-022](adr/ADR-022-evidence-before-claims.md)).

Slices, each shippable on its own. Calls go through AI Gateway with a D1 kill switch, a daily budget and an audit row per call.
1. **Extraction and scoring:** built. Code signals, the posting guard and a title pre-filter run first; then Workers AI (`@cf/openai/gpt-oss-120b`, picked over Haiku and the smaller models by a ten-posting pilot on 2026-12-10) reads the rest on Cron, each requirement kept only if its quote is verbatim; code scores against the fact bank. A Claude session can read the backlog through the operator lane (`docs/runbooks/operator.md`). The golden set is built (2026-12-10): 20 fictional postings with hand-checked requirements, an offline scorer in CI, and a recorder (`docs/runbooks/golden-set.md`). Still open: the first recorded gpt-oss-120b baseline, which sets the floors.
2. **Tailoring ([ADR-026](adr/ADR-026-tailoring-by-template.md)):** no model text. The owner's template plus verbatim fact statements for covered requirements, gaps listed, a final trace check, pinned fact versions, explicit approval. Slices: the composer (pure code), storage and routes, the send card. The tailored CV ([ADR-027](adr/ADR-027-tailored-cv.md)) follows in the same slices: built: its composer, storage and routes (`worker/src/tailor/cv.ts`, `routes/cv.ts`), the CV beside the cover note, and its page in You. Export (ADR-023) is built too: PDF and Word in the browser.
3. **Interview prep and the weekly digest.** Interview prep is built ([ADR-028](adr/ADR-028-interview-prep.md)): a sheet section on applications at They replied or Interviewing. The weekly digest is open.
4. **Claude Code in the loop:** a Claude GitHub Action for PR review, scheduled repo-health tasks. Owner creates the secret and installs the app.
5. Workers AI as the bulk tier: done for extraction (slice 1). Keep checking its quality on the golden set (`docs/runbooks/golden-set.md`).

Collection: feeds first, a browser only as an identified fallback, runners that pull tasks from the Worker, in the cloud or on the owner's machine ([ADR-025](adr/ADR-025-collection-policy-and-runners.md)).

Data model: [ADR-024](adr/ADR-024-d1-data-model.md) (tables land with their features; limits in the [verified limits digest](research/2026-12-verified-limits.md)).

Documents ([ADR-023](adr/ADR-023-documents-in-app.md)), alongside slice 1: Markdown in R2 with append-only versions, an editor with citation checks, export (Markdown, PDF, DOCX, zip) and a scheduled backup; then an ICS calendar feed and the Shortcut capture action.

## Track 4: Cloudflare at the free-tier peak
Design for the 10 ms CPU limit: Cron dispatches one Queues message per source, consumers batch, writes use `db.batch`, large parsing stays out of request paths. Keep a limits budget table in D1; at 80% of a daily cap, stop discovery and keep the app read-only. Verify before relying on them: Free-plan status of Access service tokens, Observability allowance, D1 daily row limits.

## Track 5: Agent operations (inside this repo)
Layout, extractable later: `.claude/rules/` (path-scoped), `.claude/skills/` (verify-worker, verify-web, new-adr, docs-drift, pr-open via REST), `.claude/agents/` (a read-only reviewer on Haiku), `docs/agentops/`, and agent runbooks (session start, PR flow, failure playbook). Review the existing `.claude/settings.json` and hooks first and extend them. A docs-drift CI check keeps docs true. A weekly workflow collects release and status feeds and opens an issue (no LLM). Owner: adding feed hosts to the cloud environment's network allowlist, and creating any scheduled task.

## Track 6: Frontend and zero trust
React, Vite and plain CSS (2026-12-09: the earlier app and its libraries are gone); the JavaScript budget is built (2026-12-10, `web/scripts/budget.mjs`, run by `npm run build`, so CI's `web` job fails over budget). Undo over confirm for triage; keyboard first with a non-drag alternative for every swipe (WCAG 2.5.7). Passkey step-up for sending. Trusted Types only after a DOM-sink audit. axe and Playwright keyboard tests in CI: built 2026-12-10 (`web/e2e/`, the `e2e` job in `CI Gate`); add a test per new screen.

## Owner-only steps (for reference)
- Registrar: none. The domain is on Cloudflare Registrar, which publishes the DNSSEC DS record itself (`docs/runbooks/bootstrap.md`, "DNSSEC").
- Sandbox Cloudflare account, token and secret; any test domain.
- Anthropic API key and console spend limit; Claude GitHub App install.
- Network allowlist changes in the cloud environment; creating scheduled tasks.
- Token rotation every 90 days until a scheduled reminder exists.
