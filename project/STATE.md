# Project State (Elephant Handoff — career-os)

**Last updated:** 2026-12-03 · **Main:** `472c2db` (+ EVO-27b plan amendment PR pending approval). **Live:** `472c2db`, deployed by `scripts/deploy.sh --slug digest-0800` (backups `career-os-20261203T061449Z.db`, `career-os-20261203T062645Z.db`, rollback `:rollback-pre-digest-0800`).
**Host:** M2 Mac mini (16 GB, arm64) running OrbStack (`fnm` default `v26.13.1` matching Dockerfile; native macOS only for Metal GPU inference or host bridges).

## Current Focus

- **Deployed & verified on real devices (2026-12-03):** #130–#134 live on `472c2db`; owner checks done (EVO-31 Calendar & Reminders, EVO-27 push & digest, EVO-29 P5c passkey/keep-password); `career-os_radicale_data` volume removed (`EVO-31` R6 complete).
- **Next (awaiting owner approval):** amended **EVO-27b** plan (`project/changes/EVO-27-imap-apple-alerting/{spec,plan}.md` — keeps `crypto.rs`/`secrets.rs`/`aes-gcm`, `TOKEN_ENCRYPTION_KEY` fallback, and bumps migration to `0017`).
- **Backlog, each needing owner go-ahead:** EVO-27b (approve amended plan) → EVO-18 PR 4/5 → EVO-11 (confirm approval) → EVO-28 (new spec). Small follow-ups open in EVO-29 P5c: Alerts edit sheet in Settings and unlock-expiry E2E coverage.

## Open PRs

- **Amendment PR (`docs/evo27b-plan-amendment`):** EVO-27b spec/plan amendment + post-check status sync; awaiting owner approval.
- **#69 (EVO-10c ai-bench):** kept open. EVO-11 PR 2 and EVO-18 PR 7 depend on it. Refresh (`gh pr update-branch 69`, re-gate) before either starts.
- **Closed 2026-12-02:** #82/#86/#89 superseded by #90 (EVO-22 done); #87 folded into EVO-28.

## Owner-only

- **Live `.env` state (2026-12-03 check):** `caldav`, `mail`, and `smtp` are saved in `integration_config` sealed by `TOKEN_ENCRYPTION_KEY` (no `SECRETS_KEY` or `secrets.key` on disk). Keep `TOKEN_ENCRYPTION_KEY` (or copy to `SECRETS_KEY`) and keep `VAPID_*` (`push` is not in `integration_config` yet). Only `RADICALE_*` lines are superseded if you choose to clean them up.

## Standing Gotchas

- **Gate and merge:** CI is local only (`scripts/ci-local.sh --pr N` -> `local-ci/gate`). Merge manual/Dependabot PRs with `scripts/merge-pr.sh N`; owner PRs labelled `automerge` inside approved plans merge via `scripts/ci-watch.sh` -> `scripts/merge-pr.sh --automerge`. Strict ruleset: update branch and re-gate when `main` moves.
- **Deploy:** only via `bash scripts/deploy.sh --slug <x>` from clean `main` (`pull_policy: never`; never edit files in the main checkout).
- **Heavy checks:** use `scripts/queue.sh` (shares `~/.career-os-ci/lock` with gates and deploys).
- **OrbStack Docker note:** if `docker build` / `docker pull` stalls in `load metadata`, restart OrbStack (`orbctl stop && orbctl start`) and pre-pull base images once if needed.
- **CSP & writes:** `worker-src 'self'` and `trusted-types editor-paste career-os-sw` in `APP_CSP`; `UntrustedMarkdown` for postings/emails; `X-CareerOS-Client` on non-GET; digest to `SMTP_TO` is the only outbound mail.
- **Live & checks:** `source scripts/lib/docker-env.sh; career_os_docker_env`; localhost needs `Tailscale-User-Login`. Max 2 cargo target slots (`slot-a/b`). E2E: `cd e2e && E2E_PORT=18300 npm test`.
- **EVO-27b caution:** live in-app secrets are sealed with `TOKEN_ENCRYPTION_KEY`, and migration `0016` is taken. Amend the plan before teardown.
- **Git:** never push to `main` or force-push; commit as `yaaf-some` noreply; zero PII/secrets (scan untracked files too).
