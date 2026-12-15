# Infrastructure changes (OpenTofu in CI)

Infra changes only through [`.github/workflows/infra.yml`](../../.github/workflows/infra.yml). There is no local apply.

```
PR touching infra/ ──► plan (read-only token) ──► plan in the job summary
merge to main      ──► release.yml: plan again ──► apply job waits ──► owner approves ──► apply that exact plan ──► Deploy
```

**Plan gate.** A PR whose plan destroys or replaces any resource fails the Infra plan check, with the resources listed in the job summary. If that is intended, add the `allow-destroy` label to the PR; adding it runs the plan again (a re-run of the old run keeps the old labels and still fails). The label is the explicit decision. The gate does not block `main` (the apply still needs your approval) and never prints values, only addresses and actions. Its logic and tests are `infra/scripts/plan-gate.sh` and `plan-gate.test.sh`, and CI runs the tests.

**Conformance** (`conformance.yml`). After every release that deployed, daily, and on demand, a read-only job reads the live state and checks it against what the project promises: TLS 1.2 floor, TLS 1.3 on, Always Use HTTPS, HSTS of at least 180 days, DNSSEC active (a WARN, not a failure, until you set the repository variable `DNSSEC_STRICT=true` after the registrar's DS record is live; with Cloudflare as registrar the DS record is added automatically and the dashboard DNSSEC card shows "pending" until then), exactly one Access policy that allows exactly one identity, has no exclude rules and requires a second factor, an enabled blocking rate-limit rule, and an unauthenticated request answered 3xx or 4xx with an HSTS header. A failure means the live system is not what the code says. The checks are `infra/scripts/conformance-check.sh` (tests: `conformance-check.test.sh`, run in CI); the job prints PASS or FAIL lines only, never values. The TLS 1.0/1.1 refusal is checked through the zone setting, not a probe, because a modern runner's client cannot reliably attempt those protocols.

**Drift** (`drift.yml`). Daily, `tofu plan -detailed-exitcode` with the read-only token. Exit 0: nothing to do. Exit 2: the live account differs from `infra/`, so one issue labelled `drift` is opened (or commented on) listing resource addresses and actions, never values, because this repository is public. Exit 1 fails the run. It never applies; fix drift through a PR and the Infra workflow. The D1 database ignores its computed `file_size`, `num_tables` and `version` so a clean account plans to no changes. If the first runs report drift you did not cause, read the issue and the run's plan before acting.

## Making a change (works from a cloud session)
1. Edit `infra/*.tf` on a branch; open a PR. `CI Gate` runs `tofu fmt -check` and `tofu validate`; the **Infra** workflow runs a real plan against live state, writes it to the summary, and records its fingerprint on the commit (status `infra-plan/approved-plan`).
2. Read the plan before you approve the PR: approving the PR approves this plan. Checklist: only the expected resources change; the Access policy still has exactly one `include` (the owner email); no `bypass` or `everyone` rules appear; nothing is destroyed.
3. Merge. The **Infra** run on `main` produces the plan again. If it is exactly the plan on the commit you approved (same fingerprint, recorded before your review), it is applied without asking (ADR-033). If not (Cloudflare changed since, several infra PRs land together, or a manual run), it waits for you in `production-approval`; read the new plan in the summary first.
4. Only the plan the job just made is applied (`tofu apply plan.bin`), and the apply job checks the plan file's fingerprint again first.

## Security properties
- **Least privilege per stage:** the plan job's token is read-only; the write token exists only in `infra-apply`, which runs only from `main` and only after the plan was approved (your PR review of that exact plan, or `production-approval`).
- **State is encrypted client-side** (AES-GCM, key derived from `TOFU_STATE_PASSPHRASE`) before it reaches R2, and the saved plan is encrypted too. `enforced = true` means an unencrypted state or plan is refused.
- **State locking** (`use_lockfile`) plus `concurrency` stop overlapping runs.
- **D1 is protected** with `prevent_destroy`.
- Secrets are masked in logs; the allowed email is a `sensitive` variable, so plans redact it.

## Changing the allowed identity
Update the `ALLOWED_EMAIL` repository secret, then run **Infra** (Access policy) and **Deploy** (Worker config). Both must match or the Worker returns 403.

## Lost or corrupt state
Restore from the R2 bucket's object versions if enabled, or recreate the bucket and `tofu import` the Access app, policy, ruleset and D1 database. The passphrase is required to read state; keep it in your password manager.

## Hardening backlog
IdP with MFA and a `require` rule (`auth_method`/`login_method`), Access service token for synthetic monitoring, R2 bucket lifecycle/versioning for state, GitHub OIDC-to-Cloudflare federation if/when supported.
