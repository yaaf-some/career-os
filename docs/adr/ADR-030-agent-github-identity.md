# ADR-030: Agents open PRs as their own GitHub App

> Amended by ADR-040 and ADR-041 (2026-12-13): the Risk Gate and risk tiers described below no longer exist; the `main` ruleset (CI Gate plus code-owner review) is the gate. The App identity itself stands.

- **Status:** accepted, 2026-12-11. The workflow is built (`.github/workflows/agent-pr.yml`). The owner created the App and stored its key on 2026-12-11 (UNVERIFIED from a session, which cannot read environments; the drill below verifies it once this merges).
- **Builds on:** `docs/runbooks/change-control.md` (risk tiers and the Risk Gate), `docs/runbooks/cloud-sessions.md` (how sessions use GitHub)

## Context
Claude sessions reach GitHub through the owner's own connected account, so every PR an agent opens is authored by the owner. GitHub does not let anyone approve their own PR, and the Risk Gate needs the owner's approval for a high-risk PR. So every high-risk agent PR stays red, and the owner merges it with the admin bypass. That works, but it trains the habit of bypassing, and the merge history cannot tell an agent's change from the owner's.

What the session itself signs in as is set by the owner's GitHub connection in Claude, not by this repository. What the repository can change is who **opens** the PR.

## Options

| | A. GitHub App, PRs opened from CI (recommended) | B. Machine user with a fine-grained token | C. Leave it |
|---|---|---|---|
| PR author | `career-os-agent-ys[bot]` | a second GitHub account | the owner |
| Owner can approve high-risk agent PRs | yes | yes | no, bypass every time |
| Credential | App private key, only in a GitHub environment; each run mints a token that lasts 1 hour | a long-lived personal token | none new |
| What a leak allows | open PRs in this repository, nothing else (no push, no merge, no secrets) | whatever the token's scopes allow, until revoked | n/a |
| Extra account or seat | no | a second GitHub account (GitHub allows one machine account per person) | no |
| Cost | free | free | free |

A is recommended: no second account, short-lived tokens, and a key the session never holds.

## Decision
1. **The App.** `career-os-agent`, private to the owner's account, installed on this repository only. Repository permissions: **Pull requests: Read and write**, **Contents: Read-only**, nothing else. No webhook. It cannot push, merge, approve, or read secrets. (ADR-036 raises Contents to Read and write so the App can turn auto-merge on; it still cannot approve, and `main` still needs the owner's approval and both gates.)
2. **Where the key lives.** A GitHub environment `agent-pr` whose deployment branches are `main` only, holding the secret `AGENT_APP_PR_KEY` and the variable `AGENT_APP_CLIENT_ID`. Because only `main` may use the environment, a branch cannot change the workflow and reach the key.
3. **How an agent opens a PR.** The session pushes its branch as it does today, then dispatches **Agent PR** (`.github/workflows/agent-pr.yml`, run from `main`) with the branch, title and body. The workflow mints an App token (`actions/create-github-app-token`, pinned) and opens the PR as a draft through REST. Inputs reach the script as environment variables, never interpolated into it, and the branch name must match the agent prefixes (`claude/`, `platform/`, `feat/`, `fix/`, `docs/`) and never be `main`. The job runs only from `main`, and the environment admits only `main`. A PR opened with an App token triggers CI and the Risk Gate as usual, unlike one opened with the workflow's own `GITHUB_TOKEN`.
4. **Approving.** The PR's author is the App, so the owner approves a high-risk agent PR like any other, and the Risk Gate turns green on that approval. The bypass is left for the owner's own high-risk PRs. Since 2026-12-11 the owner's approval is the decision and an agent may do the merge: once the owner approved the PR's latest commit and both gates are green on it, the agent squash-merges it with that commit pinned (AGENTS.md rule 4, `docs/runbooks/change-control.md`). ADR-031 makes GitHub enforce this with no bypass, and the owner's own high-risk PRs then go through Agent PR too.
5. **If the workflow fails.** When it says the App is not set up, the agent opens the PR directly, as before, and says so in the PR body. Any other failure the agent reports and stops; it does not fall back without saying so.

## What is built, and what is left
- Built here: `.github/workflows/agent-pr.yml`; `AGENTS.md` rule 4 and `docs/runbooks/cloud-sessions.md` (agents open PRs through Agent PR); `docs/runbooks/change-control.md`.
- Built in the weekly metrics PR: the App's PRs count as agent PRs (a `[bot]` author otherwise counts as Dependabot and is left out). The login is the repository variable `AGENT_LOGIN`, default `career-os-agent-ys[bot]` (the App was created as `career-os-agent-ys`).
- Built in the credential inventory PR: the key in `.github/credentials.json` and `docs/runbooks/secrets.md`, with a yearly rotation date (2027-12-11). App keys do not expire on their own, and the weekly Credentials check cannot read GitHub, so the date is the one recorded.

**Verify (drill):** from a session, open a docs-only PR and a high-risk PR through Agent PR. Both show `career-os-agent-ys[bot]` as author and run CI. Risk Gate passes the first, waits on the second, and passes it after the owner approves.

## Owner steps (once)
Preconditions: signed in to GitHub as the repository owner, with `gh` in a terminal.

1. GitHub → Settings → Developer settings → GitHub Apps → **New GitHub App**.
   - Name: `career-os-agent` (names are global; add a suffix if it is taken).
   - Homepage URL: this repository's URL.
   - Webhook: untick **Active**.
   - Repository permissions: **Pull requests: Read and write**, **Contents: Read and write** (Read-only before ADR-036). Leave everything else at No access.
   - Where can this GitHub App be installed: **Only on this account**.
   - Create.
2. On the App's page, note the **Client ID**. Under Private keys, **Generate a private key**; a `.pem` file downloads.
3. **Install App** → your account → **Only select repositories** → this repository → Install.
4. Repository → Settings → Environments → **New environment** `agent-pr`. No required reviewers (it must run without you). Deployment branches: Selected, `main`. Then, from the terminal:
   ```
   gh secret set AGENT_APP_PR_KEY --env agent-pr < path/to/the-key.pem
   gh variable set AGENT_APP_CLIENT_ID --env agent-pr --body <the Client ID>
   ```
   Keep the `.pem` in your password manager and delete the downloaded copy. Never paste it into a chat or a session.
5. If you named the App something other than `career-os-agent`, set the repository variable `AGENT_LOGIN` to `<its name>[bot]`.
6. Tell Claude the App exists, with the day you made the key. Claude adds it to the credential inventory and runs the drill above.

**Rollback:** delete the `agent-pr` environment and uninstall or delete the App. Agents go back to opening PRs under the owner's account, and high-risk ones go back to the bypass.

**If the key leaks:** delete it on the App's page (Private keys) and generate a new one. The worst it allows is opening PRs in this repository.

## Consequences
- (+) High-risk agent PRs pass the Risk Gate on the owner's normal approval; the bypass becomes rare and stands out.
- (+) The PR list shows which changes an agent started.
- (−) The session still signs in as the owner to push, so an agent that ignored its rules could still merge with the bypass. The agent guard (`.claude/hooks/guard.sh`) asks before any merge call, and `production-approval` still stops a high-risk release. Closing that fully needs sessions to sign in as a non-admin identity, which this repository cannot set.
- (−) One more credential to rotate, once a year.
