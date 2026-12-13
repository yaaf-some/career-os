# Stage 01: Spec & Scope (`01_spec/`)

## Job
Frame the change before editing code: identify touched domains, invariants, and owner gates.

## Read Scope
- `AGENTS.md` -> target domain `CONTEXT.md`
- `.github/CODEOWNERS` (the protected paths: a PR touching one waits for the owner's review, `ADR-041`)

## Process
1. Read only the target domain `CONTEXT.md` and referenced Level 3 docs.
2. Confirm whether the change touches a CODEOWNERS path or requires owner approval (scope, Access policy, secrets/tokens, money, or PII; `AGENTS.md` rule 5).
3. For multi-step changes, plan independent PRs that each branch off `main` (no stacks, `ADR-040`), or log the plan under `.agents/runs/<YYYY-MM>-<slug>/`.

## Verification Gate
Written scope covers files, acceptance criteria, and verification commands with zero unapproved owner-gated assumptions.
