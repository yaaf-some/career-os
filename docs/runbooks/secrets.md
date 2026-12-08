# Secrets and tokens

| Secret | Where | Rotate |
|---|---|---|
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAIL` | Worker secrets | On change of team, app or identity: `npx wrangler secret put NAME` |
| Infra API token | Owner's shell/password manager only | Quarterly; recreate with the same scopes |
| Deploy API token + account ID | GitHub environment `production` | Quarterly; Workers Scripts Edit + D1 Edit only |

**Never** put these in the repo, `wrangler.jsonc`, tfvars that are committed, issues or PRs. gitleaks runs on every PR; if it fires, treat the value as leaked and rotate it first.

**Rotation steps (deploy token):** create the new token → update the GitHub secret → run `deploy.yml` via `workflow_dispatch` → delete the old token in the dashboard.
