# Infrastructure changes (OpenTofu in CI)

Infra changes only through [`.github/workflows/infra.yml`](../../.github/workflows/infra.yml). There is no local apply.

```
PR touching infra/ ──► plan (read-only token) ──► plan in the job summary
merge to main      ──► release.yml: plan again ──► apply job waits ──► owner approves ──► apply that exact plan ──► Deploy
```

**Plan gate.** A PR whose plan destroys or replaces any resource fails the Infra plan check, with the resources listed in the job summary. If that is intended, add the `allow-destroy` label to the PR and re-run the plan; the label is the explicit decision. The gate does not block `main` (the apply still needs your approval) and never prints values, only addresses and actions. Its logic and tests are `infra/scripts/plan-gate.sh` and `plan-gate.test.sh`, and CI runs the tests.

## Making a change (works from a cloud session)
1. Edit `infra/*.tf` on a branch; open a PR. `CI Gate` runs `tofu fmt -check` and `tofu validate`; the **Infra** workflow runs a real plan against live state and writes it to the summary.
2. Read the plan. Checklist: only the expected resources change; the Access policy still has exactly one `include` (the owner email); no `bypass` or `everyone` rules appear; nothing is destroyed.
3. Merge. The **Infra** run on `main` produces the plan again and stops at `infra-apply`.
4. Approve in the Actions UI. Only the plan the job just made is applied (`tofu apply plan.bin`).

## Security properties
- **Least privilege per stage:** the plan job's token is read-only; the write token exists only in `infra-apply`, which needs your approval and only runs from `main`.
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
