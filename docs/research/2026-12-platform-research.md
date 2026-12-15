# Platform research digest, December 2026

Findings from a read-only research pass (official docs where possible). Each fact says where it came from. **UNVERIFIED** means the source could not confirm it: measure or re-check before relying on it. Nothing here changes behaviour by itself; decisions live in [ADR-019](../adr/ADR-019-cloud-session-first-and-agentops.md) and [the status page](../status.md).

## 1. Testing OpenTofu

- `tofu test` runs real applies by default and destroys what it created; `command = plan` creates nothing; `mock_provider` mocks provider calls. `expect_failures` does not cover provider-side validation. Source: opentofu.org/docs/cli/commands/test.
- Instance-level `override_*` inside `mock_provider` is buggy on OpenTofu 1.13 for `count` modules (issues 4759, 4838). Avoid overrides on `count`/`for_each` instances until fixed.
- `tofu plan -detailed-exitcode`: 0 no diff, 1 error, 2 diff. `-refresh-only` updates state without touching remote objects. The exit code of `-refresh-only -detailed-exitcode` on drift is **UNVERIFIED**: test it.
- Import blocks go inert once the resource is in state. Using a data source inside the import `id` is not documented but worked in our plan. Source: opentofu.org/docs/language/import.
- State encryption: never rename key providers or methods after use; use a `fallback` block to rotate. The pbkdf2 passphrase must be at least 16 characters.
- Cloudflare provider v5: computed attributes without `UseStateForUnknown` plan as "known after apply" every time, so an in-place update never converges (provider issue 7262, fixed on main, not yet released as of the research). The D1 database in this project shows exactly this symptom in every plan (`file_size`, `num_tables`, `version`). No documented D1 permadiff was found, so our own plan logs are the evidence. Rule `ref`s are required to keep rule IDs stable.
- Cloudflare API limit: 1,200 requests per 5 minutes per user (429 for 5 minutes beyond it); 50 user tokens per user, 500 account tokens per account.
- Trivy and TFLint document no OpenTofu or Cloudflare support: not adopted.

## 2. Cloudflare free plan (developers.cloudflare.com)

| Area | Free plan |
|---|---|
| Workers | 100,000 requests/day; **10 ms CPU** per request and per Cron run; 50 subrequests; 128 MB; 5 Cron Triggers; `waitUntil` up to 30 s after the response |
| D1 | 10 databases; 500 MB each; 50 queries per invocation (a batch counts as one); Time Travel 7 days. Daily row limits **UNVERIFIED** (re-check `docs/architecture.md`) |
| KV | 100k reads/day, 1,000 writes/day |
| R2 | 10 GB-month; 1M class A, 10M class B ops/month |
| Queues | Free; 10,000 operations/day; 100 messages per batch; 24 h retention |
| Workflows | Free; 10 ms CPU per step; 3,000 steps/day; 100 concurrent instances; counts toward the shared Worker request cap |
| Durable Objects | Free, SQLite-backed only |
| Workers AI | 10,000 Neurons/day, hard stop |
| AI Gateway | Core features free (caching, rate limits, analytics, logs) |
| Observability | Logs retention 7 days; Free event allowance **UNVERIFIED** |
| Access | Free up to 50 users; service tokens and passkey rules exist, Free-plan status **UNVERIFIED** |
| WAF / rate limiting | 5 custom rules; 1 rate-limit rule (10 s window, IP only) |
| Turnstile | Free; unlimited verifications |
| Workers Builds | 3,000 build-minutes/month (duplicates Actions; keep one) |

Implication: the 10 ms CPU limit, not request volume, is the design constraint. Fan out with Queues, keep each message small, and keep JSON parsing and validation of large model replies out of request paths. Whether awaiting I/O counts toward the CPU limit is **UNVERIFIED**: measure with a real Worker.

Releases: `wrangler versions upload` creates a version without deploying it; a version deployed at 0% can be smoke-tested with the `Cloudflare-Workers-Version-Overrides` header; a deployment holds at most two versions; `wrangler rollback` does not revert D1. D1 Time Travel restore is destructive, so record a bookmark before migrations. No OIDC or workload-identity federation was found in Cloudflare's docs (not proof it does not exist), so the scoped, expiring tokens stay.

## 3. Claude in the product (human in the loop)

Fits the existing ADRs: scoring stays in code (ADR-015); Claude extracts, explains, tailors and prepares; nothing is auto-sent (ADR-003); fetched text is data (`trust.md`).

- Tiers: Haiku for extraction and the digest (Batch API on Cron), Sonnet for explanations and interview prep, Opus only for tailoring (streamed, diff view, explicit approval). Workers AI is an opt-in bulk tier only (ADR-016).
- Controls: kill switch and daily token budget in D1, an Anthropic console spend limit as the outer cap, an audit row per call (task, model, prompt version, tokens, outcome), AI Gateway for logging with response caching off for extraction and tailoring, a golden set of about 20 postings rerun on every model or prompt change.
- Prices and limits are from Anthropic's pricing and Batch docs as read by the research worker and were not independently re-checked: re-check before budgeting.
- **UNVERIFIED, test before slice 1:** structured outputs inside Batch requests.

## 4. Agent operations

- A cloud session starts from a fresh clone and loads only the repo's `CLAUDE.md`, `.claude/rules`, `skills`, `agents`, `commands`, `settings.json` and `.mcp.json`. Nothing from `~/.claude/` or user-only plugins. Anything the cloud needs must live in the repo.
- `CLAUDE.md` should import `@AGENTS.md`; keep each memory file under about 200 lines; memory is context, not enforcement: use hooks, permissions and CI for hard rules.
- The GitHub proxy in cloud sessions **rejects GraphQL**, so `gh pr create`, `gh pr merge`, `gh pr checks` and `gh issue` fail there. REST works through `gh api`. It rejects branch deletes and does not limit which branches a push can update, so branch protection is what holds.
- Environment variables are readable by anything in the session; secrets belong in network secrets, which stay outside the VM.
- Auto-fix needs the Claude GitHub App and reacts to CI failures and review comments. Do not enable it where a comment can trigger infrastructure changes.
- Scheduled tasks (research preview): at most hourly, run as the owner's GitHub identity, and a fired prompt is not approval for owner-stop actions.
- Feeds that exist: Claude Code releases (`github.com/anthropics/claude-code/releases.atom`), Anthropic status (Atom/RSS), the API release notes and model-deprecation pages (HTML), `code.claude.com/docs/llms.txt` (docs drift), OpenAI news (RSS).

## 5. Frontend and zero trust

- Keep React, Vite and Base UI. Cap JavaScript and check it in CI (a bundle-size budget). A rewrite is not justified by the evidence.
- Add a second passkey check (`userVerification: "required"`) before any action that sends something. Access handles login; the passkey handles the risky action.
- Undo over confirm for triage; a real confirm only for send and delete-forever, with specific button labels. Keyboard first: WCAG 2.2 SC 2.5.7 means every drag or swipe needs a single-pointer alternative.
- Same-document View Transitions are Baseline; Speculation Rules are limited availability, so enhance only.
- `boot.js` runs inline, so a strict CSP needs a hash or nonce for it. Add Trusted Types only after a DOM-sink audit.
- **UNVERIFIED:** Free-plan status of Access service tokens and path-level policies; passkey hybrid-transport details.
