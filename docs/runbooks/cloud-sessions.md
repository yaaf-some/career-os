# Working from a cloud session

Roadmap Track 1, item 8. In a cloud session the GitHub proxy rejects GraphQL, so `gh pr create`, `gh pr merge`, `gh pr checks`, `gh pr ready` and `gh issue` fail. Use REST through `gh api`. Bodies go in a file written with the Write tool (AGENTS.md rule 9). The REST calls below were exercised from a desktop session; the cloud proxy itself is **UNVERIFIED** until a cloud session runs them.

Set once: `REPO=yaaf-some/career-os` (the repository path, never an email).

## Open a PR
Branch off `main`, push, write the description to `pr.md` with Write, then have the agent App open the PR (ADR-030, ADR-040). It opens ready (not draft) and arms squash auto-merge, so it lands when `CI Gate` is green, and, on a CODEOWNERS path, once the owner approves:
```sh
gh api -X POST repos/$REPO/actions/workflows/agent-pr.yml/dispatches -f ref=main \
  -f 'inputs[head]=branch-name' -f 'inputs[title]=…' -F 'inputs[body]=@pr.md'
```
Add `-f 'inputs[draft]=true'` only for work in progress (no auto-merge until it is marked ready). There are no stacked PRs: every PR branches off `main`; if a step needs the one before it, wait for that PR to merge, then branch again. The dispatch returns nothing; find the PR a few seconds later:
```sh
gh api "repos/$REPO/pulls?state=open&head=${REPO%%/*}:branch-name" --jq '.[0] | "\(.number) \(.user.login)"'
```
The author should be `career-os-agent-ys[bot]`. If no PR appears, read the Agent PR run (`gh api "repos/$REPO/actions/workflows/agent-pr.yml/runs?per_page=1"`, then its jobs, as under "Read a failed CI log").

**Before the App exists** the run fails with "The agent App is not set up yet". Then open the PR directly and say so in its body. Write `pr.json` with Write:
```json
{ "title": "…", "head": "branch-name", "base": "main", "draft": false, "body": "…" }
```
```sh
gh api repos/$REPO/pulls --input pr.json --jq '.number'
```

## Read CI (the `CI Gate` check)
```sh
sha=$(git rev-parse HEAD)
gh api repos/$REPO/commits/$sha/check-runs --jq '.check_runs[] | "\(.name): \(.status) \(.conclusion)"'
```
Wait for it by polling that call every 10 to 15 seconds until `CI Gate` is `completed`; do not sleep for long fixed times.

## Merging is not a session's job
A session never merges and never turns auto-merge on or off; the guard refuses `gh pr merge`, `pulls/N/merge` and `ccr/auto_merge` (ADR-041). Agent PR arms squash auto-merge when it opens the PR, the Auto-merge workflow re-arms any agent PR where that failed (every 15 minutes and after each CI run, ADR-036), and GitHub merges when the `main` ruleset is satisfied: `CI Gate` is green and, on a CODEOWNERS path, the owner has approved. Nothing is left to do after the dispatch. If a PR sits open, read why:
```sh
gh api repos/$REPO/pulls/$N --jq '{state: .mergeable_state, auto: (.auto_merge != null)}'
```
`blocked` on a CODEOWNERS path means it waits for the owner; `blocked` elsewhere means `CI Gate` has not passed. If `auto` is false on a ready agent PR, the sweep arms it within 15 minutes, unless the Ruleset conformance issue is open, which means the live rules do not match the repository and auto-merge stays off until they do.

A draft cannot be merged: GitHub answers `405 Pull Request is still a draft`. **REST has no "ready for review" call.** Marking ready needs GraphQL (`gh pr ready`, which works from a desktop session) or the GitHub connector's update-pull-request tool with `draft: false`; or re-dispatch Agent PR without `inputs[draft]`.

## Read a failed CI log
```sh
# which run and which job failed
gh api "repos/$REPO/actions/runs?head_sha=$sha" --jq '.workflow_runs[] | "\(.id) \(.name) \(.conclusion)"'
gh api repos/$REPO/actions/runs/$RUN/jobs --jq '.jobs[] | "\(.id) \(.name): \(.conclusion) | failed steps: \([.steps[]? | select(.conclusion=="failure") | .name] | join(","))"'
# the log, with colour codes removed, narrowed to the problem
gh api --allow-escape-sequences repos/$REPO/actions/jobs/$JOB/logs | sed 's/\x1b\[[0-9;]*m//g' | grep -nE 'Error|error|FAIL|denied' -A3 | head -60
```
`gh api` refuses a log containing terminal escapes unless `--allow-escape-sequences` is given; the `sed` strips them. Logs can contain resource names: do not paste them into issues or PR text unread (the repository is public). Read a plan's summary the same way; the Infra plan job's log holds the plan.

## Release and approvals
Merging to `main` starts **Release** (`release.yml`). Infra runs first only when plan-affecting files under `infra/` changed. It makes the plan on `main` (ADR-046); a plan that changes something stops at `infra-apply` for the owner's approval, and a Deploy queued behind it waits. Do not approve it from a session: approval is the owner's (AGENTS.md rule 5). Say so and move on to work that does not depend on it.
```sh
gh api "repos/$REPO/actions/runs?event=push&per_page=5" --jq '.workflow_runs[] | "\(.name) \(.status) \(.conclusion) \(.head_sha[0:7])"'
```

## The cloud environment (2026-12-10)
Sessions for this repository run in the owner's personal cloud environment named `career-os` (claude.ai → Settings → Environments). Nothing here assumes the Mac.

**Setup script** (runs as root on each fresh container, before Claude starts): `pnpm install --frozen-lockfile` at the repository root (one pnpm workspace, `apps/web` and `apps/worker`), `apt-get install gitleaks shellcheck`, and Playwright's WebKit at the preinstalled Playwright's version (Chromium comes preinstalled; WebKit does not). Each step warns instead of failing, so a broken step never blocks a session. The checks a session runs are `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` (which includes the `cf deploy --prebuilt --dry-run` bundle check, ADR-042). Playwright in the image is global, so an ES module check (`import … from 'playwright'`) needs `playwright@<same version>` installed in its scratch folder.

**Network:** limited. Package registries (npm, apt) and connector hosts are open; the allowlist adds `github.com`, `api.github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`, `cdn.playwright.dev` and `playwright.download.prss.microsoft.com` (WebKit download), and the three job boards' APIs (`boards-api.greenhouse.io`, `api.lever.co`, `api.ashbyhq.com`) for debugging discovery. The app's own hostname is added by the owner with the operator secret below. A request the proxy refuses names the host; the owner widens the list in Settings.

### What the environment holds
Secrets go in **Network secrets**: the proxy adds the header to requests for that host, so the value never enters the container, a log or a transcript. Non-secret values go in **Environment variables**. Never paste either into chat.

| Name | Kind | For | Value from | Scope |
|---|---|---|---|---|
| `CAREER_OS_HOST` | variable | operator calls (`https://$CAREER_OS_HOST/api/...`) | the app's custom domain | not secret, but never committed (rule 1) |
| `CF-Access-Client-Id` on the app host | network secret | the operator lane (`docs/runbooks/operator.md`) | the `career-os-operator` service token | Access lets it read `/api/*`; the Worker lets it write only its lane |
| `CF-Access-Client-Secret` on the app host | network secret | same | same; if the secret was not kept, refresh the token (Zero Trust → Access → Service credentials) and put the new one here | same |

### Deliberately absent
- **A Workers AI token:** model tests run in the Worker, through its own AI binding, on the owner's route (`docs/runbooks/golden-set.md`, ADR-046). If an older environment still has an `Authorization` network secret on `api.cloudflare.com` or a `CLOUDFLARE_ACCOUNT_ID` variable, delete them and revoke that token.
- **Write-scoped Cloudflare tokens** (deploy, infra, D1 edit). Deploys and infra go through CI (rules 4 and 5). D1 reads and audits use the Cloudflare connector, which is already linked. A D1 write the owner approves (import, restore) uses the connector, or a short-lived D1 Edit token the owner creates for that one job and revokes afterwards.
- **GitHub tokens:** the session's GitHub access covers git and `gh api`.
- **An Anthropic API key:** the session is the Claude reader; the operator lane needs only the service token.
- **State bucket keys:** CI only, derived from the plan or apply token inside the job (ADR-047).

### Check what a session has, without printing values
```sh
[ -n "${CAREER_OS_HOST:-}" ] && echo "CAREER_OS_HOST set" || echo "CAREER_OS_HOST missing"
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-CareerOS-Client: web' "https://$CAREER_OS_HOST/api/operator/queue?limit=1"   # 200: operator secret works
```
A 403 or 302 from the app means the operator headers are missing or wrong.

## Tools
Installed by the setup script: `gitleaks`, `shellcheck`, WebKit. Preinstalled: Node 22, `gh`, `jq`, Chromium with Playwright. `cf` comes from `apps/web/node_modules` (ADR-042); sessions use it for builds, dry runs and read-only commands, and the guard refuses anything that deploys or writes the live account. Not installed: `actionlint`, `zizmor`, OpenTofu, and Hallmark's `sloplint` (it lived on the Mac; until its source is in a cloud session, CI and the WebKit checks are the bar). `CI Gate` stays the merge check.
