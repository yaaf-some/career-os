# Project State

**What this file is for.** The part that does not change from day to day: the phase, the scope boundary and the standing gotchas. It holds no branch names, commit hashes, counts, PR numbers or "what is in flight". Those go stale on the next merge, which is how this file went wrong before.

Read live state from the sources, not from here:

```bash
git status --short && git log --oneline -3   # what is checked out and what landed
gh pr list --state open                       # work in flight
gh run list --limit 5                         # what actually passed
```

Live work state (what each workstream is doing, and what is next) lives on the Hermes kanban board `career-os`. For a ticket's own progress, read its `plan.md` and `evidence/check.md`. For the catalog, the order and what was cut, read `ROADMAP.md`.

## Phase

The engine is the product: scanning, gating, scoring, discovery, the bench, the tailnet edge, and the removal of the old Google paths. The web client is live and covered by tests. It is the last priority, not out of scope. Research, tailoring and tracking live in Hermes, not in this repo.

## Scope boundary

**In:** scanning, extraction with evidence, hard gates, scoring, discovery, the bench, the tailnet edge, teardown of the old paths, and the web client as a convenience.

**Out:** Hermes-side job-search work. It runs in Hermes, not in this repo.

## Standing gotchas

- **A slice is not done until the test that constrains it ships with it.** A gate merged without its shuffle test later showed order-dependent results.
- **Start from current `main`.** Work from a fresh worktree off `origin/main`, and pull `main` after every merge. A stale local `main` has cost wasted runs before.
- **Gate and merge:** the required check on `main` is **CI Gate** (ruleset "Protect main": pull request required, linear history, review threads resolved, strict up-to-date off). Merge with `gh pr merge <N> --squash`.
- **Deploy:** only `bash scripts/deploy.sh --slug <x>` from a clean `main`. The script refuses any other branch (`--no-pull-check` is for a drill only). Images are built locally (`pull_policy: never`).
- **Heavy local runs:** `scripts/queue.sh <command>`, one at a time, so builds do not fight a deploy.
- **OrbStack:** if `docker build` stalls on `load metadata`, run `orbctl stop && orbctl start`.
- **Local checks:** `source scripts/lib/docker-env.sh; career_os_docker_env`. Requests to localhost need a `Tailscale-User-Login` header.
- **Owner-only:** live `.env`, keys, spend, personal data, the live deploy.
