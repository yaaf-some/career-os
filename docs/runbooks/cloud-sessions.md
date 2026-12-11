# Working from a cloud session

Roadmap Track 1, item 8. In a cloud session the GitHub proxy rejects GraphQL, so `gh pr create`, `gh pr merge`, `gh pr checks`, `gh pr ready` and `gh issue` fail. Use REST through `gh api`. Bodies go in a file written with the Write tool (AGENTS.md rule 9). The REST calls below were exercised from a desktop session; the cloud proxy itself is **UNVERIFIED** until a cloud session runs them.

Set once: `REPO=yaaf-some/career-os` (the repository path, never an email).

## Open a draft PR
Push the branch, write the description to `pr.md` with Write, then have the agent App open the PR (ADR-030), so the owner can approve it if it is high risk:
```sh
gh api -X POST repos/$REPO/actions/workflows/agent-pr.yml/dispatches -f ref=main \
  -f 'inputs[head]=branch-name' -f 'inputs[title]=…' -F 'inputs[body]=@pr.md'
```
For work in several steps, open a **stack**: one small PR per step, each with `-f 'inputs[base]=<branch of the PR below>'`. The layers are plain PRs on the branch below, not a linked GitHub stack, because GitHub refuses auto-merge on a linked stack (ADR-036). Each layer is reviewed and approved on its own; when a layer below merges, its branch is deleted, GitHub moves the next layer onto `main`, the owner's approval carries over as long as the layer's change is the same (ADR-034), and the Auto-merge workflow turns auto-merge on for it. Mark each layer ready once it is done; nothing else is needed for it to land. The dispatch returns nothing; find the PR a few seconds later:
```sh
gh api "repos/$REPO/pulls?state=open&head=${REPO%%/*}:branch-name" --jq '.[0] | "\(.number) \(.user.login)"'
```
The author should be `career-os-agent-ys[bot]`. If no PR appears, read the Agent PR run (`gh api "repos/$REPO/actions/workflows/agent-pr.yml/runs?per_page=1"`, then its jobs, as under "Read a failed CI log").

**Before the App exists** the run fails with "The agent App is not set up yet". Then open the PR directly and say so in its body. Write `pr.json` with Write:
```json
{ "title": "…", "head": "branch-name", "base": "main", "draft": true, "body": "…" }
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

## Merge once `CI Gate` is green (squash)
`CI Gate` must be `success`, and rule 4 of AGENTS.md says when to stop for the owner. Write the merge body to `merge.txt`, then:
```sh
gh api -X PUT repos/$REPO/pulls/$N/merge -f merge_method=squash \
  -f commit_title='… (#N)' -F commit_message=@merge.txt --jq '.merged'
```
A `risk:high` PR merges only if the agent App opened it, the owner's latest review approves its latest commit, and `CI Gate` and `Risk Gate` are `success` on that commit (rule 4). Read the head (`gh api repos/$REPO/pulls/N --jq .head.sha`), check those three, and pin it in the call with `-f sha=<the full sha>`; the guard refuses a `risk:high` merge without the pin or with any of the three missing. A `risk:high` PR under the owner's account stays the owner's.

Auto-merge is on for every agent PR into `main` without anyone asking: the Auto-merge workflow turns it on as the agent App after each Risk run on the PR, and sweeps every 15 minutes (which also covers a PR moved onto `main`) (ADR-036). GitHub merges it when every required check is green, which for a `risk:high` PR means after the owner approves. A session can also turn it on itself, straight away:
```sh
gh api -X PUT repos/$REPO/pulls/N/ccr/auto_merge -f merge_method=squash
```
The `ccr/auto_merge` path is the Claude session proxy's stand-in for GitHub's GraphQL auto-merge, so it works only in a Claude cloud session. The guard refuses it while `main` requires only `CI Gate`, because auto-merge would then skip the owner. `-X DELETE` on the same path turns it off.

A draft cannot be merged: GitHub answers `405 Pull Request is still a draft`. **REST has no "ready for review" call.** Marking ready needs GraphQL (`gh pr ready`, which works from a desktop session) or the GitHub connector's update-pull-request tool with `draft: false`. UNVERIFIED which of these a cloud session has; if neither, open the PR as `"draft": false` when you intend to merge it in the same session.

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
Merging to `main` starts **Release** (`release.yml`). Infra runs first only when plan-affecting files under `infra/` changed, and it applies the plan the owner approved on the PR without asking again (ADR-033). Any other plan stops at `production-approval` for the owner; a Deploy queued behind it waits. Do not approve it from a session: approval is the owner's (AGENTS.md rule 5). Say so and move on to work that does not depend on it.
```sh
gh api "repos/$REPO/actions/runs?event=push&per_page=5" --jq '.workflow_runs[] | "\(.name) \(.status) \(.conclusion) \(.head_sha[0:7])"'
```

## The cloud environment (2026-12-10)
Sessions for this repository run in the owner's personal cloud environment named `career-os` (claude.ai → Settings → Environments). Nothing here assumes the Mac.

**Setup script** (runs as root on each fresh container, before Claude starts): `npm ci` in `worker/` and `web/`, `apt-get install gitleaks shellcheck`, and Playwright's WebKit at the preinstalled Playwright's version (Chromium comes preinstalled; WebKit does not). Each step warns instead of failing, so a broken step never blocks a session. Checked on 2026-12-10: both installs, `typecheck`, `npm test` in both packages, `npm run build`, `wrangler deploy --dry-run`, and a WebKit launch with the iPhone 15 Pro profile. Playwright in the image is global, so an ES module check (`import … from 'playwright'`) needs `npm i playwright@<same version>` in its scratch folder (`docs/design/handoff.md`).

**Network:** limited. Package registries (npm, apt) and connector hosts are open; the allowlist adds `github.com`, `api.github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`, `api.cloudflare.com` (Workers AI), `cdn.playwright.dev` and `playwright.download.prss.microsoft.com` (WebKit download), and the three job boards' APIs (`boards-api.greenhouse.io`, `api.lever.co`, `api.ashbyhq.com`) for debugging discovery. The app's own hostname is added by the owner with the operator secret below. A request the proxy refuses names the host; the owner widens the list in Settings.

### What the environment holds
Secrets go in **Network secrets**: the proxy adds the header to requests for that host, so the value never enters the container, a log or a transcript. Non-secret values go in **Environment variables**. Never paste either into chat.

| Name | Kind | For | Value from | Scope |
|---|---|---|---|---|
| `CAREER_OS_HOST` | variable | operator calls (`https://$CAREER_OS_HOST/api/...`) | the app's custom domain | not secret, but never committed (rule 1) |
| `CLOUDFLARE_ACCOUNT_ID` | variable | the Workers AI REST path | Cloudflare dashboard, account home | identifier |
| `CF-Access-Client-Id` on the app host | network secret | the operator lane (`docs/runbooks/operator.md`) | the `career-os-operator` service token | Access lets it read `/api/*`; the Worker lets it write only its lane |
| `CF-Access-Client-Secret` on the app host | network secret | same | same; if the secret was not kept, refresh the token (Zero Trust → Access → Service credentials) and put the new one here | same |
| `Authorization` on `api.cloudflare.com`, value `Bearer <token>` | network secret, optional | running `@cf/openai/gpt-oss-120b` from a session: the golden set (`docs/runbooks/golden-set.md`), reader comparisons | a new custom API token | **Account → Workers AI → Read** only, this account only, with an expiry |

The Workers AI token draws on the same 10,000 free Neurons a day as the extraction Cron (capped at 8,000), so a golden-set run of about 20 postings belongs on a day the Cron has headroom, or the Cron's share is lowered first. With this secret set, every request a session makes to `api.cloudflare.com` carries that read-only token; that is intended.

### Deliberately absent
- **Write-scoped Cloudflare tokens** (deploy, infra, D1 edit). Deploys and infra go through CI (rules 4 and 5). D1 reads and audits use the Cloudflare connector, which is already linked. A D1 write the owner approves (import, restore) uses the connector, or a short-lived D1 Edit token the owner creates for that one job and revokes afterwards.
- **GitHub tokens:** the session's GitHub access covers git and `gh api`.
- **An Anthropic API key:** the session is the Claude reader; the operator lane needs only the service token.
- **R2 keys and `TOFU_STATE_PASSPHRASE`:** CI only.

### Check what a session has, without printing values
```sh
for v in CAREER_OS_HOST CLOUDFLARE_ACCOUNT_ID; do [ -n "${!v:-}" ] && echo "$v set" || echo "$v missing"; done
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-CareerOS-Client: web' "https://$CAREER_OS_HOST/api/operator/queue?limit=1"   # 200: operator secret works
curl -s "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/ai/models/search?per_page=1" | jq .success  # true: Workers AI token works
```
A 403 or 302 from the app means the operator headers are missing or wrong; `false` from Cloudflare means the AI token is missing or lacks the permission.

## Tools
Installed by the setup script: `gitleaks`, `shellcheck`, WebKit. Preinstalled: Node 22, `gh`, `jq`, Chromium with Playwright. `wrangler` comes from `worker/node_modules`. Not installed: `actionlint`, `zizmor`, OpenTofu, and Hallmark's `sloplint` (it lived on the Mac; until its source is in a cloud session, CI and the WebKit checks are the bar). `CI Gate` stays the merge check.
