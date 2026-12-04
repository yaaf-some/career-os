# Project State (Elephant Handoff — career-os)

**Last updated:** 2026-12-04 · **Main:** EVO-27b archived, #136/#138/#139 merged, EVO-29 P5c Alerts sheet + unlock-expiry E2E, EVO-17 PR 1 (`scripts/devtools.sh`), EVO-18 PR 4 (ATS index + board probe) & PR 5 (Discovered web queue). **Live:** `472c2db` (mounted to `./data`; ready for `scripts/deploy.sh --slug evo27b-evo18` when owner confirms).
**Host:** M2 Mac mini (16 GB, arm64) running OrbStack (`fnm` default `v26.13.1` matching Dockerfile; native macOS only for Metal GPU inference or host bridges).

## Current Focus

- **Shipped (2026-12-04):** EVO-27b complete & archived; merged #136/#138/#139/#141; EVO-29 P5c Alerts edit sheet (`/settings?edit=alerts`) + unlock-expiry E2E; EVO-17 PR 1 (`scripts/lib/node26.sh`, `scripts/devtools.sh`, `scripts/devtools.test.sh`); EVO-18 PR 4 (`ats_index.rs` + `probe.rs`) & PR 5 (`DiscoveredSection` web queue).
- **Next deploy:** run `bash scripts/deploy.sh --slug evo27b-evo18` from clean `main` when ready to ship to the live container.
- **Remaining backlog:** EVO-17 PR 2–3 (migrate `e2e/` from Playwright to Vitest + `puppeteer-core`, docs/archive), EVO-18 PR 6+ (waits on EVO-8 posting guard), EVO-11 (needs owner decisions on `project/changes/EVO-11-fit-gates/spec.md`), EVO-28 (needs new spec).

## Open PRs

- None (closed #69 and merged #136/#138/#139 on 2026-12-04).

## Owner-only

- **Live `.env` state (2026-12-03 check):** `caldav`, `mail`, and `smtp` are saved in `integration_config` sealed by `TOKEN_ENCRYPTION_KEY` (no `SECRETS_KEY` or `secrets.key` on disk). Keep `TOKEN_ENCRYPTION_KEY` (or copy to `SECRETS_KEY`) and keep `VAPID_*` (`push` is not in `integration_config` yet). Only `RADICALE_*` lines are superseded if you choose to clean them up.

## Standing Gotchas

- **Gate and merge:** CI is local only (`scripts/ci-local.sh --pr N` -> `local-ci/gate`). Merge manual/Dependabot PRs with `scripts/merge-pr.sh N`; owner PRs labelled `automerge` inside approved plans merge via `scripts/ci-watch.sh` -> `scripts/merge-pr.sh --automerge`. Strict ruleset: update branch and re-gate when `main` moves.
- **Deploy:** only via `bash scripts/deploy.sh --slug <x>` from clean `main` (`pull_policy: never`; never edit files in the main checkout).
- **Heavy checks:** use `scripts/queue.sh` (shares `~/.career-os-ci/lock` with gates and deploys).
- **OrbStack Docker note:** if `docker build` / `docker pull` stalls in `load metadata`, restart OrbStack (`orbctl stop && orbctl start`) and pre-pull base images once if needed.
- **CSP & writes:** `worker-src 'self'` and `trusted-types editor-paste career-os-sw` in `APP_CSP`; `UntrustedMarkdown` for postings/emails; `X-CareerOS-Client` on non-GET; digest to `SMTP_TO` is the only outbound mail.
- **Live & checks:** `source scripts/lib/docker-env.sh; career_os_docker_env`; localhost needs `Tailscale-User-Login`. Max 2 cargo target slots (`slot-a/b`). E2E: `cd e2e && E2E_PORT=18300 npm test`.
- **EVO-27b complete:** `integration_config` still accepts `TOKEN_ENCRYPTION_KEY` as a fallback behind `SECRETS_KEY`; keep `TOKEN_ENCRYPTION_KEY` in `.env` until rotated.
- **Git:** never push to `main` or force-push; commit as `yaaf-some` noreply; zero PII/secrets (scan untracked files too).
