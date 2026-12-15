# Trust boundaries: data vs instruction

What the system believes, what it treats as untrusted, and what a compromise of each layer can and cannot do. Phase 1 covers the front door; the AI and ingestion sections are the rules the later phases must follow.

## 1. Front door (implemented)

| Layer | Control | Failure mode |
|---|---|---|
| Edge | WAF rate limit on the app hostname (`infra/waf.tf`) | Bursts blocked for 10 s |
| Identity | Cloudflare Access, one allow policy, one email (`infra/access.tf`) | Everyone else is denied before the Worker runs |
| Worker | Re-verifies the `Cf-Access-Jwt-Assertion` JWT: RS256 signature against the team JWKS, issuer, audience (AUD), expiry, and the allowed email (`worker/src/access.ts`) | 401 invalid/missing, 403 wrong identity |
| Config | Missing team domain, AUD or email → **503** | Fails closed, never open |
| Surface | Custom domain only: `workers.dev` is off. Version URLs are on so Deploy can check a new version before release (ADR-035); the `release` alias sits behind an Access app that admits Deploy's health token only, and the Worker refuses any request without a valid Access assertion on every hostname | No unprotected second hostname |
| Browser | Strict CSP (no inline script or style, `worker/src/csp.ts`; the e2e suite runs under it), HSTS, `nosniff`, `frame-ancestors 'none'`, `no-store` on `/api` | |

The Worker never trusts a request header for identity except the **signed** assertion. Plain headers such as `Cf-Access-Authenticated-User-Email` are ignored.

**Passkey re-check (ADR-029 part 2, stage 1).** A second Access app, `career-os-step-up` (`infra/step_up.tf`), guards `/api/step-up` with the owner's passkey policy and a 5-minute session, so Access asks for the passkey again once that session lapses. The Worker accepts its audience (`ACCESS_AUD_STEPUP`) for the owner's email alone, never a service token, and marks such a request `stepUp`; without that audience a request is never marked. Today only the test path `GET /api/step-up/check` sits behind it and it changes nothing. The owner-change routes join it in stage 2.

Secrets (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAIL`) are Worker secrets. They are not in the repo, `cloudflare.config.ts` or CI logs. The repo uses placeholders only.

## 2. External content is data, never instructions

Job postings, fetched pages, ATS payloads and any inbound email are untrusted input.

- They may inform scoring and summaries. They never trigger tool calls, shell commands, state changes outside normal API flows, or changes to system prompts.
- Fetches (discovery, ATS) are GET-only over https on the default port, with no URL credentials and no redirects unless re-validated per hop. Targets are rebuilt from validated parts on fixed API hosts; a stored URL cannot point the Worker at an internal address. A scan never follows links found in fetched content.
- Fetched text is size-capped while reading. Before any model sees a posting, the posting guard (`worker/src/guard/`, run by extraction) screens it: markup and invisible characters are stripped, and prompt-injection and encoded-content patterns are flagged, with the flag kinds recorded on the extraction run. A posting with a high-severity flag never reaches a model (status `guarded`). Flagged text is kept, never silently dropped: the raw posting stays in `jd_text`.
- Never render fetched text as HTML or as clickable links without sanitising.

## 3. AI use

- Models get **no tools**. A reply is text that code parses against a schema; a prompt injection can distort a score or a draft, but cannot call anything.
- Replies must match a JSON schema and validation rules; one retry, then fail. Truncated replies are never accepted.
- **Zero fabrication:** tailored documents may cite only facts from the owner's own source material, each with an ID. Anything uncited is flagged, and a flagged run produces no export without an explicit override.
- Model calls are logged by tier, model and latency, never with prompt contents.
- **Posting extraction (`worker/src/extract/`):** posting text reaches the model (Workers AI, free allocation) inside a block whose delimiter carries a fresh random nonce, so the posting cannot close or forge it. The model gets no tools. Its reply must parse against a zod schema (malformed items are dropped and counted; a malformed or truncated reply gets one retry, then fails). Every requirement quote must occur verbatim in the posting, or it is dropped and counted. Nothing in a posting changes what the code does: the extraction writes only its own tables and `jobs.role_family`, and never touches triage, the audit log or any other job state. The §2 posting guard runs first on this path: a posting with a high-severity flag (an instruction to an AI, a role-play or "ignore previous" phrase, a fake prompt delimiter) skips the model step and is marked `guarded`; the model gets the cleaned text of every other posting, and every quote is still checked against the raw posting.

## 4. Data

- Single D1 database, owner-only. Cloudflare encrypts at rest; D1 Time Travel gives point-in-time restore (see the restore runbook).
- No personal data in git. Candidate source documents live in D1 (or R2 later), never in the repo.
- `audit_log` records owner actions (append-only).

## 5. CI/CD

- Actions are pinned by commit SHA; workflows are audited with zizmor; secrets are scanned with gitleaks.
- The deploy token is scoped to Workers + D1 edit for this account, stored as a GitHub environment secret (`production`), and used only by `deploy.yml` on `main`.
- Infra runs through `infra.yml`, on `main` only (ADR-046): a pull request touching `infra/` gets `tofu fmt` and `tofu validate` with no secrets; the release plans with a read-only token (environment `infra-plan`), and a plan that changes something is applied only after the owner's approval in `production-approval`; environment `infra-apply`, limited to `main`, alone holds the write token.
- No secret is within a branch's reach (ADR-046): every CI secret is an environment secret in an environment limited to `main`. CI fails a job that reads a secret outside those environments (`.github/scripts/secret-envs.py`), and Ruleset conformance fails when one of them admits another branch.
- Review follows the paths a pull request touches (`.github/CODEOWNERS`, `docs/runbooks/change-control.md`). The `main` ruleset holds a PR that touches a listed path until the owner approves it; everything else merges on a green `CI Gate`. The ruleset is kept in the repository and checked against the live repository, with throwaway canary PRs, by Ruleset conformance (ADR-041). Deploy ships only commits that came from merged PRs; a manual release waits for the owner in environment `production-approval`.

## 6. Agents

Coding agents (Claude Code sessions, local or in the cloud) write most of this repository. They are treated as a fast, well-meaning contributor who can be misled by what they read. Each layer below is trusted for one thing only, and a lower layer never stands in for a higher one.

| Layer | What it is | Trusted for | If it fails |
| --- | --- | --- | --- |
| Instructions | `AGENTS.md`, `CLAUDE.md`, the session's brief | Guidance: how to work, what to ask about | Nothing is enforced. An agent that ignores or is talked out of them is caught by the layers below. |
| Local hooks | `.claude/settings.json`, `.claude/hooks/guard.sh`, `.claude/hooks/protected-paths.sh` | A seatbelt: stops obvious mistakes before they leave the machine (deploys, remote D1 writes, secrets, applies, force pushes, merging a high-risk PR the owner hasn't approved at its latest commit) and asks before an agent edits a protected path | Hooks match command text, so a determined or confused agent can get past them (another shell, an alias, a script). Anything they miss still meets GitHub. |
| GitHub | Ruleset on `main`, scoped CODEOWNERS (ADR-040), environments `production-approval` and `infra-apply` | The gate: nothing reaches `main` without CI Gate, nothing on a protected path without the owner's review, and nothing high-risk reaches production without the owner's approval of its PR, checked again at deploy | A misconfigured ruleset or an environment without a reviewer. The deploy's approval job refuses to run when `production-approval` has no reviewer, and the ruleset lives in `.github/rulesets/main.json` so drift is visible. On 2026-12-11 the live ruleset required only CI Gate (ADR-031). |
| Credentials | Cloudflare and GitHub tokens, their scopes and expiry (`.github/credentials.json`) | The hardest limit: what can be done at all | A token broader than its job. The Worker's daily key check flags missing expiries, near expiries and tokens that drift from the inventory, and any key or Access change in the audit log not made by the apply or deploy token (ADR-046). |

Known gaps, stated plainly:

- **Same identity.** Agent sessions open pull requests as the owner's GitHub account, so GitHub cannot tell an agent's change from the owner's. The ruleset therefore cannot let the owner approve their own protected-path PR, and has no bypass, so such a PR must be opened through the agent App instead. The agent App (ADR-030) opens agent PRs, so the owner approves a protected-path one in a normal code-owner review, and auto-merge lands it (ADR-040). Sessions still push as the owner, an admin. Until the ruleset requires code-owner review with no bypass, the guard and the pinned commit are what hold an agent to the owner's approval; after it, GitHub does, and only an audit-logged change to the ruleset could get past it. Deploy checks the owner's PR approval again before a high-risk release ships (ADR-032). The full fix, sessions that sign in as a non-admin machine user, needs a change in how Claude sessions connect to GitHub.
- **Cloudflare connectors.** A session with a Cloudflare connector can read and change the live account directly, outside CI. Agents use it to read and audit only (`AGENTS.md` rule 6); any change goes in as code. The connector's own token scope is the real limit, so it should be read-only.
- **External content.** Job posts, mail and pages an agent reads may carry instructions. They are data (§2); an agent that follows one still meets the hooks, the gate and the token scope.
- **Self-modification.** The hooks, `AGENTS.md` and the workflows are protected paths (`.github/CODEOWNERS`): an agent is asked before editing them locally, and the change needs the owner's code-owner review to merge.
