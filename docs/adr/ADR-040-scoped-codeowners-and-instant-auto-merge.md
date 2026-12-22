# ADR-040: Scoped CODEOWNERS, informational Risk label, instant auto-merge, runtime-scoped release

> Amended by ADR-052 (2026-12-22): most written rules and the roadmap leave CODEOWNERS.

> Amended by ADR-041 (2026-12-13): the informational Risk label, `approved-diff.sh` and the Deploy approval re-check are removed, and the ruleset is applied and proven by workflows instead of an owner rollout order.

- **Status:** accepted, 2026-12-13.
- **Amends:** ADR-031 (two required gates), ADR-034 (approval carry-over in Risk Gate), ADR-036 (auto-merge after Risk). ADR-030 (agent App), ADR-032 (Deploy provenance) and ADR-033 (infra plan approval) stand.
- **Scope:** a single-owner hobby repository. A larger team would keep stricter rules (required reviewers, a merge queue, stacked PRs); this ADR does not argue those away, it records that they cost more than they protect here.

## Context

The Risk Gate was a custom required check that stayed red until the owner approved, then needed a "Refresh earlier Risk Gate results" job to re-run the stale red result. Approvals needed patch-id carry-over logic so a rebase or restack did not lose them. Agent PRs opened as drafts, stacked on each other, and needed a manual ready step that REST cannot do. Every file in the repo, including docs, skills and `CONTEXT.md`, needed the owner's click. Every merge ran Deploy and Conformance, including pure docs merges.

## Decision

1. **Every PR branches off `main` and merges alone** (squash). No stacked PRs: no restack conflicts, cascade syncs, or CI re-runs across layers. Agent PR accepts only `base=main`.
2. **GitHub's own mechanism enforces owner review.** `.github/CODEOWNERS` lists only the protected paths (it no longer has `* @yaaf-some`). `.github/rulesets/main.json` requires `CI Gate` only, `require_code_owner_review: true`, zero required approvals, and no bypass actors. A PR off those paths needs no review; a PR on them shows "Review required from code owner" and lands on the owner's approval.
3. **Risk Gate is informational.** `risk.yml` keeps its job name `Risk Gate` (so the PR that introduces this still passes the old ruleset), labels `risk:low|medium|high` and `risk:above-brief`, writes a summary, and always passes. The red-until-approved logic, the refresh job and the review trigger are removed. `.github/risk-paths` stays 1:1 with CODEOWNERS and still feeds the agent hooks and Deploy's high-risk provenance check.
4. **The protected set is:** `.github/`, `infra/`, `apps/sts/`, the Worker's `access`, `env`, `security`, `csrf`, `app`, `guard/`, `migrations/`, `wrangler.jsonc`, `docs/trust.md`, `AGENTS.md`, `CLAUDE.md`, `.claude/settings.json`, `.claude/hooks/`, `.agents/hooks.json`, `.agents/hooks/`. Everything else, including dependency files, auto-merges on `CI Gate`, which already runs the lockfile check, `pnpm audit`, typecheck, tests and WebKit E2E.
5. **Agent PR opens ready and arms squash auto-merge immediately** (`draft` input for work in progress). The Auto-merge workflow remains a fallback sweep. The guard refuses turning auto-merge on by hand unless `main` requires `CI Gate` and a code owner's review.
6. **Release deploys only runtime changes.** Deploy and Conformance run when a merge touches `apps/`, `packages/`, the dependency files, or `infra/`; docs, `.agents/`, `.claude/`, `.github/` and `widget/` merges skip them. The release range logic (`since`) still runs on every push.

## Consequences

- (+) Docs, skills, tests, UI and ordinary Worker work reach `main` with no human click; protected paths need exactly one approval and then merge themselves.
- (+) No fake-red check, no re-run hack, no stacked-PR state.
- (−) An owner-authored PR on a protected path cannot merge (no one approves their own PR and there is no bypass). It must be opened through Agent PR. Documented in `change-control.md`.
- (−) Rollout is ruleset first, then merge. A PR runs its own always-passing `risk.yml`, and the old ruleset requires no code-owner review, so merging first would let this PR and any `.github/` PR land on green CI alone. Applying the ruleset first makes the old `* @yaaf-some` CODEOWNERS gate every PR, this one included, until it merges. Order is in `change-control.md` Setup.
- Nested instruction files (`apps/web/CLAUDE.md` is a one-line `@CONTEXT.md` import) are intentionally not protected: only the root `AGENTS.md` and `CLAUDE.md` define agent rules.
- (−) Auto-merge on non-protected paths trusts `CI Gate`. A weak test is now a weak gate; the owner reads the weekly agent-metrics issue and reverts a bad merge.
- The patch-id carry-over (`approved-diff.sh`) is no longer used by Risk; Deploy still uses it.

## Verify

Open two canary PRs through Agent PR after the ruleset is applied: a docs-only PR merges with no click once `CI Gate` is green; a PR touching `.github/CODEOWNERS` shows "Review required from code owner" and merges right after approval. If the second merges unapproved, the ruleset or CODEOWNERS is not live.

**Rollback:** PUT the previous `.github/rulesets/main.json` (from git) to ruleset `28168874`, and revert this PR.
