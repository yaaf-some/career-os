# ADR-046: No secret within a branch's reach, and a daily credentials check in the app

- **Status:** accepted 2026-12-15 (the owner's design grill, seven answers); decisions 1 to 4 and 6 to 8 built (#472 to #475; "Today" is `GET /api/today`, the widget and the Port's Ice house, since the web app has no Today screen), 5 waits for the owner to give each key an expiry (#476). Decisions 2 and 3 amended by ADR-047 (2026-12-15): the apply waits for the owner in `infra-apply`, and fewer values are stored.
- **Supersedes:** ADR-037 (Secrets Store and the OIDC token service, never built) and ADR-033 (the PR
  approval covers the infra plan)
- **Builds on:** ADR-018 (infra only through CI), ADR-030 (agent identity), ADR-041 (ruleset as code)

## Context

Every same-repository pull request runs its own copy of the workflows, and GitHub gives that run the
repository's secrets. Today those are the state bucket keys (`R2_ACCESS_KEY_ID`,
`R2_SECRET_ACCESS_KEY`), `TOFU_STATE_PASSPHRASE`, `ALLOWED_EMAIL`, the feed keys and the analytics
token. The environment `infra-plan` (the read-only Cloudflare token) is not
limited to `main` either. So a branch that edits any workflow, `ci.yml` as much as `infra.yml`, can
read them, and a PR's `tofu plan` runs the PR's own HCL with them in reach. Cloud agent sessions and
the agent App can push branches, so this is the path a hijacked session or a poisoned dependency would
take (the `HCSEC-2026-64` pattern ADR-037 cited).

ADR-037 answered with a Secrets Store migration and an OIDC token-minting Worker (`apps/sts`, Wave 5).
None of it was built. The token service would be one more critical app to run, and its own master keys
would still be permanent.

Separately, the credentials check runs once a week and reports by GitHub issue (#435), which is too
slow and too easy to miss. Cloudflare has no notification for API token expiry or for token changes;
its "Expiring Access Service Token" alert covers service tokens only and is listed under an Access
purchase. Audit Logs v2 keep 18 months of account changes, readable by API, with no alert rules.
(Cloudflare docs, read 2026-12-15.)

## Decision

1. **Scope: every branch.** No secret is readable by a workflow run from any branch but `main`.
2. **The infra plan runs on `main` only.** PRs touching `infra/` get `tofu fmt -check` and
   `tofu validate` with no secrets (CI Gate, as today). Infra loses its `pull_request` trigger. On
   `main`, the release makes the plan, shows it in the run summary, and every plan that changes
   something waits for the owner in `production-approval` before `apply`. The plan fingerprint and its
   commit status (`infra-plan/approved-plan`, ADR-033) are removed. The destroy and replace gate becomes
   a warning at the top of the plan summary, since a human approval now precedes every apply.
3. **CI secrets live in GitHub environments limited to `main`.** The R2 state keys and the passphrase
   move from repository secrets into `infra-plan` and `infra-apply`; `ALLOWED_EMAIL`, `CF_ACCOUNT_ID`,
   `CF_ZONE_ID` and `ACCESS_SERVICE_*` move into the environments that use them. `infra-plan` and every other environment that holds a
   secret admits `main` only. Drift and Conformance already run from `main`. No token
   service is built and `apps/sts` is dropped from CODEOWNERS. A CI check fails any job that reads a
   secret (other than `GITHUB_TOKEN`) without one of these environments, and the weekly ruleset
   conformance check fails when an environment holding secrets admits a branch other than `main`.
4. **The app's own keys live in Cloudflare only.** The feed keys (`ADZUNA_*`, `USAJOBS_*`) and
   `CF_ANALYTICS_TOKEN` are Worker secrets, set once by the owner with `cf` or the dashboard; GitHub
   stops holding them and Deploy stops sending them. Deploy keeps setting the Access settings it reads
   from Cloudflare (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD*`, `SERVICE_CLIENTS`) and `ALLOWED_EMAIL`, which
   Infra also needs. No Secrets Store: it is still in beta and adds nothing for one Worker.
5. **Every key expires.** The Cloudflare API tokens (plan, apply, deploy) and the R2 state keys last
   one year; a missed rotation fails closed. The Access service tokens keep their limits: one year for
   the widget and Deploy's health check, 60 days for `career-os-operator`, which an agent holds. New
   Cloudflare API tokens are account-owned, so the check below can read their dates.
6. **The credentials check runs in Career-OS, daily.** The Worker's daily Cron (06:00 UTC) and the first
   scheduled run after each release read every key's expiry from Cloudflare (account API tokens and
   Access service tokens) and compare it with `.github/credentials.json`, bundled into the Worker at
   build (names and dates only). Keys Cloudflare cannot report (the R2 keys and the GitHub App
   keys) are checked by their recorded date. Anything expiring within 14 days, past
   its limit, without an expiry, missing or disagreeing with the inventory shows as one line on Today
   and on the widget until fixed. The weekly `credentials.yml` workflow and its issue are removed.
7. **The same run watches the audit log.** It reads the last day of Cloudflare's account audit log and
   shows a line on Today when an API token, an Access application, policy or service token, or an
   account member was created, changed or deleted by anyone other than the apply or deploy token.
8. **One read token for the app.** `CF_ANALYTICS_TOKEN` gains read-only permissions for account API
   tokens, Access service tokens and audit logs; it still cannot change anything.

## Consequences

- (+) A branch, a PR or an agent session can read no secret. The only way to one is a change to a
  `main` workflow, which needs the owner's CODEOWNERS review.
- (+) Nothing new to run: no token service, no Secrets Store, no extra Worker.
- (+) Credential trouble shows in the app the owner opens daily, within a day, plus a sign of a leaked
  key being used.
- (−) The owner sees an infra plan after merge, not on the PR, and approves it in the release run. A
  bad plan is fixed by a revert PR. Approvals stay at one per infra change.
- (−) The CI keys are still long-lived secrets, now one year at most and reachable only from `main`.
- (−) Owner steps, once: lock `infra-plan` (and `rulesets-apply`) to `main`; move the
  repository secrets into environments; set the feed and analytics keys on the Worker; give the app's
  read token its new permissions; recreate the apply and deploy tokens and the R2 keys with a one-year
  expiry as account-owned tokens; delete the old repository secrets.
- (−) The app now holds a token that can list token names and read the audit log. A leak of it shows
  which keys exist and when they expire, not their values.
