# Trust boundaries: data vs instruction

What the system believes, what it treats as untrusted, and what a compromise of each layer can and cannot do. Phase 1 covers the front door; the AI and ingestion sections are the rules the later phases must follow.

## 1. Front door (implemented)

| Layer | Control | Failure mode |
|---|---|---|
| Edge | WAF rate limit on the app hostname (`infra/waf.tf`) | Bursts blocked for 10 s |
| Identity | Cloudflare Access, one allow policy, one email (`infra/access.tf`) | Everyone else is denied before the Worker runs |
| Worker | Re-verifies the `Cf-Access-Jwt-Assertion` JWT: RS256 signature against the team JWKS, issuer, audience (AUD), expiry, and the allowed email (`worker/src/access.ts`) | 401 invalid/missing, 403 wrong identity |
| Config | Missing team domain, AUD or email → **503** | Fails closed, never open |
| Surface | Custom domain only: `workers.dev` and preview URLs are off | No unprotected second hostname |
| Browser | Strict CSP (no inline script), HSTS, `nosniff`, `frame-ancestors 'none'`, `no-store` on `/api` | |

The Worker never trusts a request header for identity except the **signed** assertion. Plain headers such as `Cf-Access-Authenticated-User-Email` are ignored.

Secrets (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAIL`) are Worker secrets. They are not in the repo, `wrangler.jsonc` or CI logs. The repo uses placeholders only.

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
- `audit_log` records owner actions (append-only). Each closed UTC day is copied to a locked R2 bucket that refuses overwrites and deletes for 400 days, and the daily files are chained by SHA-256, so a later edit to the log breaks the chain where anyone can see it (`docs/runbooks/audit-export.md`). Access's own login log, which the app cannot change, is checked daily for refused or unusual logins.

## 5. CI/CD

- Actions are pinned by commit SHA; workflows are audited with zizmor; secrets are scanned with gitleaks.
- The deploy token is scoped to Workers + D1 edit for this account, stored as a GitHub environment secret (`production`), and used only by `deploy.yml` on `main`.
- Infra (`tofu apply`) is run by the owner with a separate scoped token, after reading the plan.
