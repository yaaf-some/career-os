# ADR-047: Fewer stored keys: R2 keys from the token, plain state, IDs as variables, rules set by hand

- **Status:** accepted 2026-12-15 (the owner picked "Design A plus dropping rulesets"); built in two PRs.
  PR 1 makes every change with a fallback to the old secrets; PR 2 removes the fallbacks after the
  first release apply has rewritten the state without encryption.
- **Amends:** ADR-046 decision 2 (the infra apply waits for the owner as the required reviewer of
  `infra-apply`, not in `production-approval`) and decision 3 (fewer secrets in those environments).
  ADR-041 decision 2 (the ruleset and repository settings are no longer applied by a workflow).
- **Builds on:** ADR-018 (infra only through CI), ADR-046 (no secret within a branch's reach).

## Context

After ADR-046 the repository stores 24 secret values across five environments: three Cloudflare API
tokens, a separate R2 key pair for the state bucket, a state passphrase, account and zone IDs, the
owner's email, the service-token IDs and their client map (some in two environments), a health-check
token, and two GitHub App keys. Each one is something to rotate and to keep in step. The owner asked
whether all of it is needed.

Read from the docs (2026-12-15):

- An R2 S3 key pair can be derived from any API token that has R2 permissions: the Access Key ID is the
  token's id and the secret is the SHA-256 of the token value (Cloudflare R2, "Authentication").
- The state holds no secrets by design (ADR-018) and lives in a private bucket that only the plan and
  apply tokens reach. The account has one R2 bucket, so account-wide R2 permission reaches only it.
- OpenTofu turns state encryption off by making `unencrypted` the primary method with the old method as
  `fallback`, applying once, then removing the encryption block (OpenTofu, "State and plan encryption").
- An Access policy can include every service token carrying a tag (`service_token_tag`), and Deploy can
  read the service tokens and the owner-only policy with its own token, so the IDs, the client map and
  the owner's email need not be stored in GitHub.
- GitHub holds an environment's secrets back until its protection rules pass, so a required reviewer
  on `infra-apply` gates the apply token as well as the job.
- Account and zone IDs are not secrets; Cloudflare prints them on every dashboard page.
- In a public repository any signed-in user can download a workflow artifact, so an unencrypted plan
  cannot be passed between jobs as one.

## Decision

1. **R2 keys come from the job's token.** `infra/scripts/r2-creds.sh` verifies the plan or apply token,
   takes its id and hashes its value. The plan and apply tokens gain R2 Storage edit. The separate R2
   key pair is removed.
2. **State and plans are stored unencrypted** in the private bucket. The first release apply after PR 1
   rewrites the state with the passphrase as a fallback; PR 2 removes `TF_ENCRYPTION` and the passphrase.
   The saved plan goes to the same bucket (`plans/pending.bin`), checked by its SHA-256, and is deleted
   after the apply.
3. **The apply waits for the owner as `infra-apply`'s required reviewer.** The extra
   `production-approval` job for infra is removed; the apply job fails closed if `infra-apply` has no
   required reviewer, and runs only when the plan changes something.
4. **Service tokens are allowed by tag.** The service-token Access policy includes every token tagged
   `app=career-os`. Conformance accepts that one tag rule and still rejects any other. `ACCESS_SERVICE_TOKEN_IDS`
   goes in PR 2.
5. **Deploy reads the client map and the owner's email from Cloudflare** with its own token (Access
   service tokens and policies, read). `ACCESS_SERVICE_CLIENTS` and `ALLOWED_EMAIL` leave `production`
   in PR 2. Infra still needs `ALLOWED_EMAIL`, since the policy is written from it.
6. **Account and zone IDs are repository variables** (`CF_ACCOUNT_ID`, `CF_ZONE_ID`).
7. **No Rulesets workflow.** `.github/rulesets/main.json` and `.github/repo-settings.json` stay as the
   record of the intended rules, the owner sets them in Settings, and Ruleset conformance still diffs the
   live rules against the files and runs the canary weekly. The admin App, its key and the
   `rulesets-apply` environment are deleted. Changing the rules was already the owner's decision; the
   workflow only typed it in.
8. **OpenTofu stays.** It is the one place Access, WAF and DNS are written down and checked for drift.

## Consequences

- (+) Stored secrets go from 24 values to seven: three Cloudflare API tokens, `ALLOWED_EMAIL` (one copy
  each in `infra-plan` and `infra-apply`), the health-check token pair and the agent App key.
- (+) Two fewer things to rotate (the R2 pair and the passphrase) and one fewer GitHub App.
- (+) A new service token works once it is tagged, with no GitHub change.
- (−) Anyone who can tag service tokens in the account can get a token past Access. The Worker still
  refuses it (403) unless Deploy mapped its client ID to a role, which it does only for the names
  `career-os-widget` and `career-os-operator`, and the daily audit-log check (ADR-046) shows the change.
- (−) The plan and apply tokens can write the state bucket (they already could through the R2 pair).
- (−) Anyone holding the plan or apply token can read the state. It holds no secrets; its one personal
  value is the owner's email in the Access policy. The R2 pair and the passphrase sat in the same
  environments, so the same holder could already read it.
- (−) A ruleset change is typed in Settings by the owner; conformance catches a mismatch within a week.
