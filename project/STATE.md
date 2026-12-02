# Project State (Elephant Handoff — career-os)

**Last updated:** 2026-12-02 · **Main:** `41b52f6` (EVO-29 P5c, #126). **Live:** `41b52f6`, deployed by `scripts/deploy.sh --slug evo29-p5c` (backup `career-os-20261202T202334Z.db`, rollback tag `:rollback-pre-evo29-p5c`).
**Host:** M2 Mac mini (16 GB, arm64) running OrbStack (container-first; native macOS only for Metal GPU inference or host bridges).

## Paused (owner, 2026-12-02): next manager session starts here
1. **Merge #128** if the owner hasn't already: `bash scripts/merge-pr.sh 128`. It is green on `96ccb15`, and a Paseo reviewer approved it on 2026-12-02; there is no GitHub review. The owner gave the manager merges through `merge-pr.sh`, but a permission check blocked the worker's merge. It changes host scripts only, so no deploy. If main moved: update-branch, re-gate.
2. **Small PRs from the owner's 2026-12-02 decisions** (no OpenSpec needed):
   - **Digest default 08:00 local (owner).** The wizard (`DigestStep.tsx:33`) already starts at 08:00 device-local and converts to UTC.
     - The Settings `DigestEditSheet` must do the same, replacing `DEFAULT_DIGEST_UTC = '13:00'` in `web/src/features/setup/time.ts`.
     - The server's fallback (`config.rs:78`, 13:00 UTC) applies only when no time was ever saved, and it is a fixed UTC value. Ask the owner whether to change it.
   - **Remove codegen.** Drop `@hey-api/openapi-ts`, the `codegen` script, its config, and the `overrides` added in #123, if nothing else needs them. Check first whether generated client files are committed and imported.
   - **Automerge label (EVO-30 spec Goal 4).** A green owner PR labelled `automerge` is merged by the local tooling through `merge-pr.sh`. Update AGENTS rule 6 and `plan.md:21` to match.
   - **Pin the gate's Node to 26** (the Dockerfile's `node:26.13.1`). The gate uses host Node 27 alpha today. Installing a host Node version is a host change, so ask the owner first.
3. **Docs PR (EVO-29 P6 + EVO-30 docs):** README setup and Operate sections, `docs/trust.md:99-100`, `docs/architecture.md:147`, glossary, `.env.example`, ADR-013 (onboarding and secrets), `CONTRIBUTING.md:8-16`, `deploy/trivy/litestream.trivyignore:1`, EVO-29 rollout notes. Tick the plan boxes, then close JOB-36 and JOB-37.
4. **Backlog, each needing the owner's go-ahead:** real-device checks → EVO-27b (plan amendment first) → EVO-18 PR 4/5 → EVO-11 (confirm approval) → EVO-28 (new spec). Details: the manager's `backlog-proposal.md`.

## Open PRs
- **#128:** ready (see 1).
- **#69 (EVO-10c ai-bench):** kept open. EVO-11 PR 2 and EVO-18 PR 7 depend on it. Refresh it (update-branch, re-gate) before either starts.
- **Closed 2026-12-02:**
  - #82, #86 and #89 were superseded by #90; EVO-22 is done.
  - #87 (EVO-10d hybrid AI) was folded into EVO-28. Reuse its text in the EVO-28 spec and renumber its ADR, since ADR-008 is taken.

## Owner-only
- iPhone and Mac checks:
  - the EVO-31 Calendar and Reminders checklist
  - EVO-27 push steps 3–8
  - a digest test send
  - P5c: password "keep" autofill, and Escape/Cancel on the passkey sheet over an edit sheet
- Remove the `radicale_data` volume and the `RADICALE_*` lines in `.env`.

## Standing Gotchas
- **Gate and merge:**
  - CI is local only. `scripts/ci-local.sh --pr N` posts `local-ci/gate`. The ruleset is strict, so every main move needs `gh pr update-branch N` and a re-gate.
  - Merge only with `scripts/merge-pr.sh N`.
  - Dependabot PRs get no automatic gate; run it by hand.
  - The `com.career-os.ci` watcher can be slow; run the gate by hand after about 5 minutes.
- **Deploy:**
  - Only through `bash scripts/deploy.sh --slug <x>`, from the clean main checkout. It handles the backup, rollback tags, force-recreate, the image-ID check, `/readyz` and automatic rollback.
  - Compose images are local builds (`pull_policy: never`); the `ghcr.io/...` names in compose are local tags, and nothing is published to GHCR any more.
  - A dirty main checkout blocks deploys, so never edit files there.
- **Heavy checks:** use `scripts/queue.sh`. It shares the CI lock with gates and deploys.
- **npm is build-time only for `web/`** (Vite, Vitest, tsc). The app image has no Node. The scanner still runs Node until EVO-9 retires it.
- **CSP:** `worker-src 'self'` and `trusted-types editor-paste career-os-sw` are in `APP_CSP` only. Keep `UntrustedMarkdown` for postings and emails.
- **Writes:** send `X-CareerOS-Client` on non-GET requests. Never auto-send email; the SMTP digest to `SMTP_TO` is the only outbound mail.
- **Live:** `docker compose -p career-os` after `source scripts/lib/docker-env.sh; career_os_docker_env`. Localhost calls need `Tailscale-User-Login`.
- **Rust & E2E:** at most two cargo builds (`CARGO_TARGET_DIR` slot-a/b). E2E: `cd e2e && E2E_PORT=18300 npm test`.
- **EVO-27b caution:** the live in-app secrets are sealed with `TOKEN_ENCRYPTION_KEY`, and migration `0016` is taken. Amend the plan before any teardown.
- **Git:** never push to `main` or force-push. Commit as the `yaaf-some` noreply address. No PII or secrets; scan untracked files too.
