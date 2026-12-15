# Infrastructure changes (OpenTofu in CI)

Infra changes only through [`.github/workflows/infra.yml`](../../.github/workflows/infra.yml). There is no local apply.

```
PR touching infra/ ──► CI Gate: tofu fmt -check, tofu validate (no secrets)
merge to main      ──► release.yml: plan (read-only token) ──► plan in the run summary ──► owner approves ──► apply that exact plan ──► Deploy
```

The real plan runs on `main` only (ADR-046), so no branch's HCL ever runs with a secret in reach. You see the plan after merge, in the release run, and approve it there. A bad plan is fixed with a revert PR.

**Plan check.** A plan that changes nothing applies without waiting. A plan that destroys or replaces any resource gets a warning at the top of the run summary, listing the resources, so you read it before you approve; it no longer fails anything, since every plan that changes something waits for you. The check never prints values, only addresses and actions. Its logic and tests are `infra/scripts/plan-check.sh` and `plan-check.test.sh`, and CI runs the tests.

**Conformance** (`conformance.yml`). After every release that deployed, daily, and on demand, a read-only job reads the live state and checks it against what the project promises: TLS 1.2 floor, TLS 1.3 on, Always Use HTTPS, HSTS of at least 180 days, DNSSEC active (a WARN, not a failure, until you set the repository variable `DNSSEC_STRICT=true` after the registrar's DS record is live; with Cloudflare as registrar the DS record is added automatically and the dashboard DNSSEC card shows "pending" until then), exactly one Access policy that allows exactly one identity, has no exclude rules and requires a second factor, an enabled blocking rate-limit rule, and an unauthenticated request answered 3xx or 4xx with an HSTS header. A failure means the live system is not what the code says. The checks are `infra/scripts/conformance-check.sh` (tests: `conformance-check.test.sh`, run in CI); the job prints PASS or FAIL lines only, never values. The TLS 1.0/1.1 refusal is checked through the zone setting, not a probe, because a modern runner's client cannot reliably attempt those protocols.

**Drift** (`drift.yml`). Daily, `tofu plan -detailed-exitcode` with the read-only token. Exit 0: nothing to do. Exit 2: the live account differs from `infra/`, so one issue labelled `drift` is opened (or commented on) listing resource addresses and actions, never values, because this repository is public. Exit 1 fails the run. It never applies; fix drift through a PR and the Infra workflow. The D1 database ignores its computed `file_size`, `num_tables` and `version` so a clean account plans to no changes. If the first runs report drift you did not cause, read the issue and the run's plan before acting.

## Making a change (works from a cloud session)
1. Edit `infra/*.tf` on a branch; open a PR. `CI Gate` runs `tofu fmt -check` and `tofu validate`, with no secrets. The PR needs your CODEOWNERS review of the HCL.
2. Merge. The release's **Infra** run makes the real plan against live state on `main` and writes it to the run summary. A plan that changes something waits for you in `production-approval`.
3. Read the plan before you approve. Checklist: only the expected resources change; the Access policy still has exactly one `include` (the owner email); no `bypass` or `everyone` rules appear; nothing is destroyed unless you meant it (a warning at the top lists any destroy or replace).
4. Only the plan the job just made is applied (`tofu apply plan.bin`), and the apply job checks the plan file's hash first.

## Security properties
- **Least privilege per stage:** the plan job's token is read-only; the write token exists only in `infra-apply`, which runs only from `main` and, for a plan that changes something, only after you approve it in `production-approval`.
- **State is encrypted client-side** (AES-GCM, key derived from `TOFU_STATE_PASSPHRASE`; during a re-key from `TOFU_STATE_PASSPHRASE_NEW`, see below) before it reaches R2, and the saved plan is encrypted too. `enforced = true` means an unencrypted state or plan is refused.
- **State locking** (`use_lockfile`) plus `concurrency` stop overlapping runs.
- **D1 is protected** with `prevent_destroy`.
- Secrets are masked in logs; the allowed email is a `sensitive` variable, so plans redact it.

## Changing the allowed identity
Update the `ALLOWED_EMAIL` secret in the environments `infra-plan`, `infra-apply` and `production`, then run a release (Infra for the Access policy, Deploy for the Worker config). Both must match or the Worker returns 403.

## Lost or corrupt state
Restore from the R2 bucket's object versions if enabled, or recreate the bucket and `tofu import` the Access app, policy, ruleset and D1 database. The passphrase is required to read state; keep it in your password manager.

## Re-keying the state
OpenTofu changes the state key by making a new method primary and keeping the old one as a `fallback`: reads try both, saves always use the new one ([OpenTofu state encryption](https://opentofu.org/docs/language/state/encryption)). A pbkdf2 passphrase needs 16 or more characters. The state records which key provider encrypted it (`key_provider.pbkdf2.<name>`), so a key provider is never renamed; only the secret behind it may change.

Nobody needs to know the old passphrase: the workflows still read it from its secret.

1. You add the new passphrase (16+ characters, also in your password manager) as `TOFU_STATE_PASSPHRASE_NEW` in `infra-plan` and `infra-apply`. No environment may hold a secret named `TOFU_STATE_PASSPHRASE` with another value, because an environment secret hides the repository secret of the same name.
2. A PR adds key provider `v2` (from `TOFU_STATE_PASSPHRASE_NEW`) to `TF_ENCRYPTION` in `infra.yml` and `drift.yml`, makes method `v2` primary for `state` and `plan`, and keeps `main` (from `TOFU_STATE_PASSPHRASE`) as the `fallback`. Runs fail with "no passphrase provided" until step 1 is done.
3. After it merges, run **Infra** on `main`. A plan with no changes applies by itself, and the apply saves the state under `v2`. **Drift** then passes.
4. A second PR removes provider `main`, method `main` and the fallbacks, and points provider `v2` at `TOFU_STATE_PASSPHRASE`. You copy the new passphrase into `TOFU_STATE_PASSPHRASE` in `infra-plan` and `infra-apply` before it merges, and delete `TOFU_STATE_PASSPHRASE_NEW` after. A green Drift with no fallback proves the state is on the new key.
5. Only then delete the old `TOFU_STATE_PASSPHRASE` repository secret. Deleting it earlier leaves the state unreadable.

## Hardening backlog
IdP with MFA and a `require` rule (`auth_method`/`login_method`), Access service token for synthetic monitoring, R2 bucket lifecycle/versioning for state, GitHub OIDC-to-Cloudflare federation if/when supported.
