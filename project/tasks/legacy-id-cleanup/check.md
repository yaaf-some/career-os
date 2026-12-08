# check: legacy-id-cleanup (Phase 0.1)

Branch `legacy-id-cleanup` (worktree off `main` at e238512). Run 2026-12-08.

## 1. Grep of the live tree

Command (from the worktree root):

    git grep -I -n EVO -- . ':(exclude)project/archive' ':(exclude)docs/adr' ':(exclude)docs/archive' ':(exclude)**/migrations/**'

Before: 141 tracked files, 303 hits.
After: 2 files, 10 hits. Both are `AGENTS.md` files, which are an owner gate (PLAN rule 5, and the repo rule to ask before editing `AGENTS.md`):

    crates/api/AGENTS.md:25,26,31,35,38,39,40,45,47
    web/AGENTS.md:31

So the done-when "grep returns 0" is NOT met yet. It needs one owner decision (see the hand-off).

## 2. Rust gates (CI parity)

    cargo fmt --all --check                                       -> exit 0
    cargo clippy --locked --all-targets --all-features -- -D warnings -> exit 0 (Finished)
    cargo test --locked                                           -> exit 0
        career-os-api unit tests: 610 passed, 0 failed
        other test binaries:      68 passed, 11 passed (0 failed)

## 3. Web

Not run in this task. The web diff is comments, JSDoc, and one `describe` title
(`DiscoveredSection (EVO-18 PR 5)` -> `DiscoveredSection (AI-led discovery, PR 5)`).
No node_modules in the worktree. CI runs `npm test` and `npm run typecheck`.

## 4. Scope of the change

    git diff --stat: 139 files changed, 271 insertions(+), 271 deletions(-)

Code-touching lines (checked with a grep for non-comment changes in .rs/.ts/.tsx/.sh/.yml/.toml/.mjs/.js):
- `crates/api/src/routes/profile_docs.rs`: utoipa OpenAPI description string only
- `web/src/__tests__/discoveredQueue.test.tsx`: `describe` title only
- `web/src/main.tsx`: JSX comment only

No logic, identifiers, env var names, routes, prompts or ADR text were changed.
`docs/adr/`, `docs/archive/`, `project/archive/` and `migrations/` were not touched.

## 5. Mapping used

Ids mapped per `project/archive/LEGACY-EVO.md`. Slugs used where the map gives one
(`tailnet-edge`, `rust-scanner-cutover`, `ai-bench-routing`, `google-teardown`).
Plain descriptions everywhere else (e.g. `EVO-29` -> onboarding / in-app account,
`EVO-6` -> Litestream/Garage backups). `EVO-27a` -> alerts / IMAP.
JOB-NN ids are unchanged. They are out of this task's scope and are a candidate for a follow-up.

## Hand-off

Owner decision needed: approve editing the 10 `AGENTS.md` lines (drop the id, keep the
description), or accept them as a documented exception so the grep gate reads
"0 outside AGENTS.md".
