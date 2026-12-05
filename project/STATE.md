# Project State

**Last updated:** 2026-12-05 · **Branch:** `chore/project-os-restructure` (project restructure, not yet merged)

## Current phase

**Restructure.** The repo was reorganised around tickets-as-folders: `AGENTS.md` routes only, `docs/` is
stable truth, `project/tickets/` is the work. 13 live tickets, 15 shipped ones archived, the old roadmap and
blueprints moved to `docs/archive/`. Linear is no longer the source of truth.

## In flight

- **This PR** — skeleton, ticket folders, docs index, skills de-duplicated. No source files touched.
- **EVO-17** — 6 Vitest specs written, 15 Playwright files deleted, **31 files still uncommitted** on
  `feat/add-floorplan-submodule`. First ticket to execute under the new structure.

## Next

1. Land this restructure.
2. EVO-17: commit or park the Vitest migration.
3. EVO-11 → EVO-08: the facts + gates pipeline that unblocks the scanner cut-over and EVO-18 PR 6+.

## Standing gotchas

- **Gate and merge:** CI is GitHub Actions (`CI Gate`), required on `main`. Watch it with
  `gh pr checks <N> --watch`, merge with `gh pr merge <N> --squash --auto`. Strict ruleset: the branch must
  be up to date, so expect a re-run when `main` moves (or use the merge queue).
- **Deploy:** only `bash scripts/deploy.sh --slug <x>` from clean `main` (`pull_policy: never`).
- **Heavy checks:** `scripts/queue.sh <command>` — shares the lock with gates and deploys.
- **OrbStack:** if `docker build` stalls on `load metadata`, `orbctl stop && orbctl start`.
- **Local checks:** `source scripts/lib/docker-env.sh; career_os_docker_env`; localhost needs
  `Tailscale-User-Login`. Max 2 cargo target slots.
- **Owner-only:** live `.env`, keys, spend, personal data, the live deploy.
