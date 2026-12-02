# Project State (Elephant Handoff — career-os)

**Last updated:** 2026-12-03 · **Main:** EVO-29 + EVO-30 docs PR (follows #130–#133). **Live:** `41b52f6`, deployed by `scripts/deploy.sh --slug evo29-p5c` (backup `career-os-20261202T202334Z.db`, rollback tag `:rollback-pre-evo29-p5c`).
**Host:** M2 Mac mini (16 GB, arm64) running OrbStack (`fnm` default `v26.13.1` matching Dockerfile; native macOS only for Metal GPU inference or host bridges).

## Current Focus

- **Shipped since `41b52f6` (2026-12-03):** #128 (`deploy.sh` self-re-exec), #130 (Settings Morning email defaults to `08:00` local; server fallback stays `13:00` UTC in `config.rs:78`), #131 (removed unused `@hey-api/openapi-ts` codegen), #132 (local gate pinned to Node 26), #133 (`automerge` label in `ci-watch.sh` + `merge-pr.sh --automerge`), and EVO-29 P6 + EVO-30 docs (`ADR-013`, `docs/`, `README.md`, `.env.example`, `CONTRIBUTING.md`).
- **Next deploy:** #130 changed `web/` (`08:00` local default in Settings); run `bash scripts/deploy.sh --slug digest-0800` when ready to update the live container.
- **Backlog, each needing owner go-ahead:** real-device checks → EVO-27b (plan amendment first) → EVO-18 PR 4/5 → EVO-11 (confirm approval) → EVO-28 (new spec). Small follow-ups open in EVO-29 P5c: Alerts edit sheet in Settings and unlock-expiry E2E coverage.

## Open PRs

- **#69 (EVO-10c ai-bench):** kept open. EVO-11 PR 2 and EVO-18 PR 7 depend on it. Refresh (`gh pr update-branch 69`, re-gate) before either starts.
- **Closed 2026-12-02:** #82/#86/#89 superseded by #90 (EVO-22 done); #87 folded into EVO-28.

## Owner-only

- iPhone and Mac checks: EVO-31 Calendar & Reminders checklist; EVO-27 push steps 3–8; digest test send; P5c password "keep" autofill and Escape/Cancel on the passkey sheet over an edit sheet.
- Remove `radicale_data` volume and superseded `RADICALE_*` / `IMAP_*` / `SMTP_*` / `VAPID_*` `.env` lines after verifying `"Set in the app"` in Settings (keep `SECRETS_KEY` / `${DATA_DIR}/secrets.key` backed up).

## Standing Gotchas

- **Gate and merge:** CI is local only (`scripts/ci-local.sh --pr N` -> `local-ci/gate`). Merge manual/Dependabot PRs with `scripts/merge-pr.sh N`; owner PRs labelled `automerge` inside approved plans merge via `scripts/ci-watch.sh` -> `scripts/merge-pr.sh --automerge`. Strict ruleset: update branch and re-gate when `main` moves.
- **Deploy:** only via `bash scripts/deploy.sh --slug <x>` from clean `main` (`pull_policy: never`; never edit files in the main checkout).
- **Heavy checks:** use `scripts/queue.sh` (shares `~/.career-os-ci/lock` with gates and deploys).
- **OrbStack Docker note:** if `docker build` / `docker pull` stalls in `load metadata`, restart OrbStack (`orbctl stop && orbctl start`) and pre-pull base images once if needed.
- **CSP & writes:** `worker-src 'self'` and `trusted-types editor-paste career-os-sw` in `APP_CSP`; `UntrustedMarkdown` for postings/emails; `X-CareerOS-Client` on non-GET; digest to `SMTP_TO` is the only outbound mail.
- **Live & checks:** `source scripts/lib/docker-env.sh; career_os_docker_env`; localhost needs `Tailscale-User-Login`. Max 2 cargo target slots (`slot-a/b`). E2E: `cd e2e && E2E_PORT=18300 npm test`.
- **EVO-27b caution:** live in-app secrets are sealed with `TOKEN_ENCRYPTION_KEY`, and migration `0016` is taken. Amend the plan before teardown.
- **Git:** never push to `main` or force-push; commit as `yaaf-some` noreply; zero PII/secrets (scan untracked files too).
