# Infrastructure changes (OpenTofu)

CI runs `fmt` and `validate` only. `apply` is run by the owner, after reading the plan.

```sh
cd infra && export CLOUDFLARE_API_TOKEN=...      # scoped infra token, not the deploy token
tofu init && tofu fmt -recursive && tofu plan -out plan.out
tofu apply plan.out
```

- **Review checklist for the plan:** only expected resources change; the Access policy still has exactly one `include`, the owner email; no `bypass`/`everyone` rules appear.
- **Changing the allowed identity:** update `allowed_email` in `terraform.tfvars` **and** `wrangler secret put ALLOWED_EMAIL`. Both must match or the Worker returns 403.
- **State:** local and git-ignored (`infra/*.tfstate`). Back it up, or move it to an R2 (S3-compatible) backend. If state is lost, `tofu import` the Access app, policy and ruleset.
- **Hardening later:** add an IdP with MFA and a `require` rule (`auth_method`/`login_method`), plus a service token policy for synthetic monitoring.
