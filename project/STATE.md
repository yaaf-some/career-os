# Project State

**Last updated:** 2026-12-05 · **Branch:** `chore/project-os-restructure` (structure + CI, not yet merged)

## Current phase

**The engine, and only the engine.** Seven tickets: discovery, scanner cut-over, gates and rubric, tests,
bench, edge, teardown. The client is deprioritised; research, tailoring and tracking live in Hermes. Six
tickets were archived with the re-cut (see `ROADMAP.md`).

## In flight

- **This PR** — tickets-as-folders, CI back on GitHub Actions (ADR-014), `docs/OVERVIEW.md`, `docs/evidence/`.
- **EVO-17** — 6 Vitest specs written, 15 Playwright files deleted, **31 files still uncommitted** on
  `feat/add-floorplan-submodule`. First ticket to execute under the new structure.

## Next

1. Land this restructure.
2. EVO-17: commit or park the Vitest migration.
3. EVO-11 → EVO-08 → EVO-18: facts and gates, then one scanner, then discovery.

## Standing gotchas

- **Gate and merge:** CI is GitHub Actions (`CI Gate`), required on `main`. `gh pr checks <N> --watch`,
  then `gh pr merge <N> --squash --auto`. Strict up-to-date is off; if `main` moved, re-run before merging.
- **Deploy:** only `bash scripts/deploy.sh --slug <x>` from clean `main` (`pull_policy: never`).
- **Heavy local runs:** `scripts/queue.sh <command>` — one at a time, so builds don't fight a deploy.
- **OrbStack:** if `docker build` stalls on `load metadata`, `orbctl stop && orbctl start`.
- **Local checks:** `source scripts/lib/docker-env.sh; career_os_docker_env`; localhost needs
  `Tailscale-User-Login`.
- **Owner-only:** live `.env`, keys, spend, personal data, the live deploy.
