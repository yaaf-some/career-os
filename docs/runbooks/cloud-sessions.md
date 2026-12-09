# Working from a cloud session

Roadmap Track 1, item 8. In a cloud session the GitHub proxy rejects GraphQL, so `gh pr create`, `gh pr merge`, `gh pr checks`, `gh pr ready` and `gh issue` fail. Use REST through `gh api`. Bodies go in a file written with the Write tool (AGENTS.md rule 9). The REST calls below were exercised from a desktop session; the cloud proxy itself is **UNVERIFIED** until a cloud session runs them.

Set once: `REPO=yaaf-some/career-os` (the repository path, never an email).

## Open a draft PR
Write `pr.json` with Write:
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
Merging to `main` starts **Release** (`release.yml`). Infra runs first only when plan-affecting files under `infra/` changed, and its apply stops at the `infra-apply` environment for the owner's approval; a Deploy queued behind it waits. Do not approve it from a session: approval is the owner's (AGENTS.md rule 5). Say so and move on to work that does not depend on it.
```sh
gh api "repos/$REPO/actions/runs?event=push&per_page=5" --jq '.workflow_runs[] | "\(.name) \(.status) \(.conclusion) \(.head_sha[0:7])"'
```

## Network the cloud environment needs (allowlist)
UNVERIFIED against a real cloud session; this is what the commands above and the checks need.

| Host | For |
|---|---|
| `github.com`, `api.github.com` | git push and pull, the REST calls above |
| `registry.npmjs.org` | `npm ci` in `worker/` and `web/` |
| `objects.githubusercontent.com`, `github-releases.githubusercontent.com` | release downloads (CI downloads OpenTofu there; a session does not need it) |

Not needed, on purpose: `api.cloudflare.com` and the R2 endpoint. Infra changes only through CI (AGENTS.md rule 5), and OpenTofu cannot run in the sandbox. `npx wrangler deploy --dry-run` needs no network beyond npm.

## Tools a session may find missing
`actionlint`, `zizmor` and `shellcheck` run in CI (`CI Gate`); install them locally only if the environment allows, otherwise let CI be the check.
