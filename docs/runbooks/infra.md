# Infrastructure changes (OpenTofu in CI)

Infra changes only through [`.github/workflows/infra.yml`](../../.github/workflows/infra.yml). There is no local apply.

```
PR touching infra/ ──► CI Gate: tofu fmt -check, tofu validate (no credentials)
merge to main      ──► release.yml: plan (15-min read-only OIDC token from career-os-sts) ──► encrypted plan in R2 + summary ──► owner approves infra-apply ──► apply that exact plan ──► Deploy
```

The real plan runs on `main` only (ADR-046), so no branch's HCL ever runs with credentials in reach. You see the plan after merge, in the release run, and approve it as the required reviewer of `infra-apply` (ADR-047). A bad plan is fixed with a revert PR.

**Plan check.** A plan that changes nothing ends without calling `apply`. A plan that destroys or replaces any resource gets a warning at the top of the run summary, listing the resources, so you read it before you approve; it no longer fails anything, since every plan that changes something waits for you. The check never prints values, only addresses and actions. Its logic and tests are `infra/scripts/plan-check.sh` and `plan-check.test.sh`, and CI runs the tests.

**Conformance** (`conformance.yml`). After every release that deployed, daily, and on demand, a read-only job reads the live state using a 15-minute OIDC token and checks it against what the project promises: TLS 1.2 floor, TLS 1.3 on, Always Use HTTPS, HSTS of at least 180 days, DNSSEC active (a WARN, not a failure, until you set the repository variable `DNSSEC_STRICT=true` after the registrar's DS record is live; with Cloudflare as registrar the DS record is added automatically and the dashboard DNSSEC card shows "pending" until then), exactly one Access policy that allows exactly one identity, has no exclude rules and requires a second factor, an enabled blocking rate-limit rule, and an unauthenticated request answered 3xx or 4xx with an HSTS header. A failure means the live system is not what the code says. The checks are `infra/scripts/conformance-check.sh` (tests: `conformance-check.test.sh`, run in CI); the job prints PASS or FAIL lines only, never values. The TLS 1.0/1.1 refusal is checked through the zone setting, not a probe, because a modern runner's client cannot reliably attempt those protocols.

**Drift** (`drift.yml`). Daily, `tofu plan -detailed-exitcode` with a 15-minute read-only OIDC token and read-only R2 temp credentials. Exit 0: nothing to do. Exit 2: the live account differs from `infra/`, so one issue labelled `drift` is opened (or commented on) listing resource addresses and actions, never values, because this repository is public. Exit 1 fails the run. It never applies; fix drift through a PR and the Infra workflow. The D1 database ignores its computed `file_size`, `num_tables` and `version` so a clean account plans to no changes. If the first runs report drift you did not cause, read the issue and the run's plan before acting.

## Making a change (works from a cloud session)
1. Edit `infra/*.tf` on a branch; open a PR. `CI Gate` runs `tofu fmt -check` and `tofu validate`, with no credentials. The PR needs your CODEOWNERS review of the HCL.
2. Merge. The release's **Infra** run makes the real plan against live state on `main`, saves the encrypted `plan.bin` to the private `career-os-tfstate` bucket (never a public workflow artifact), and writes the plan text to the run summary. A plan that changes something waits for you on `infra-apply`.
3. Read the plan before you approve. Checklist: only the expected resources change; the Access policy still has exactly one `include` (the owner email); no `bypass` or `everyone` rules appear; nothing is destroyed unless you meant it (a warning at the top lists any destroy or replace).
4. Only the plan the job just made is applied (`tofu apply plan.bin`), and the apply job checks the plan file's SHA-256 hash first and deletes it from R2 afterwards.

## Security properties
- **Zero static secrets in GitHub:** GitHub holds no Cloudflare, R2, email, or passphrase secret. Each job exchanges a signed GitHub OIDC JWT from `refs/heads/main` with `career-os-sts` for 15-minute scoped credentials (`ADR-047`), revoked at job end.
- **Least privilege per stage:** `infra-plan` receives read-only Cloudflare permissions; `infra-apply` receives write permissions only after the owner approves `infra-apply` (the job fails closed if `infra-apply` has no required reviewer).
- **State is encrypted client-side** (AES-GCM, key derived from `TOFU_STATE_PASSPHRASE` fetched from `career-os-sts`) before it reaches R2, and the saved plan is encrypted too. `enforced = true` means an unencrypted state or plan is refused.
- **State locking** (`use_lockfile`) plus `concurrency` stop overlapping runs.
- **D1 is protected** with `prevent_destroy`.
- Secrets are masked in logs; the allowed email is a `sensitive` variable, so plans redact it.

## Changing the allowed identity
Update the `ALLOWED_EMAIL` Worker secret on `career-os-sts` (in Cloudflare dashboard or via `cf workers secrets update ALLOWED_EMAIL --worker career-os-sts --type secret_text --text ...`), then run a release (Infra for the Access policy, Deploy for the Worker config). Both must match or the Worker returns 403.

## Lost or corrupt state
Restore from the R2 bucket's object versions if enabled, or recreate the bucket and `tofu import` the Access app, policy, ruleset and D1 database. The passphrase is required to read state; keep it in your password manager.

## Hardening backlog
IdP with MFA and a `require` rule (`auth_method`/`login_method`), Access service token for synthetic monitoring, R2 bucket lifecycle/versioning for state, native GitHub OIDC-to-Cloudflare federation if/when supported.
