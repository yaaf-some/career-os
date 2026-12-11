# Stage 02: Build (`02_build/`)

## Job
Implement scoped, clean changes on a dedicated feature/platform branch with matching tests and docs.

## Read Scope
- Domain `CONTEXT.md` for every touched directory (`apps/web/`, `apps/worker/`, `apps/sts/`, `infra/`, `.github/`)
- `.github/pull_request_template.md`

## Process
1. Branch from `main` or the PR branch below (`claude/`, `platform/`, `feat/`, `fix/`, `docs/`). Never push to `main`.
2. Edit strictly with editor file tools (`AGENTS.md` rule 9 — never heredocs or inline scripts).
3. Update tests, `CONTEXT.md`, `docs/status.md`, ADRs, and runbooks in the same PR when behavior or structure changes.
4. Keep zero PII and zero secrets in code, fixtures, comments, or logs.

## Verification Gate
Local domain checks pass cleanly before moving to Stage 03.
