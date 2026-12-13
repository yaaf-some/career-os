# Stage 01: Spec & Scope (`01_spec/`)

## Job
Frame the change before editing code: identify touched domains, risk tier, invariants, and owner gates.

## Read Scope
- `AGENTS.md` -> target domain `CONTEXT.md`
- `.github/risk-paths` (determine if change is `low`, `medium`, or `high` risk)

## Process
1. Read only the target domain `CONTEXT.md` and referenced Level 3 docs.
2. Confirm whether the change crosses a `risk:high` path or requires owner approval (scope, Access policy, secrets/tokens, money, or PII; `AGENTS.md` rule 5).
3. For multi-step changes, define a stacked PR plan (`base` on the PR below) or log it under `.agents/runs/<YYYY-MM>-<slug>/`.

## Verification Gate
Written scope covers files, acceptance criteria, and verification commands with zero unapproved `risk:high` assumptions.
