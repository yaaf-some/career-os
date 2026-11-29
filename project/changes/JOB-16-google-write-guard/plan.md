# JOB-16 plan: Google write guard (evolution phase 0)

One PR, on a new branch from `main` (`feat/JOB-16-google-write-guard`). Rust checks on every Rust step: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test -p career-os-api`. Web checks: `cd web && npm run typecheck && npm test && npm run build`.

## Steps

1. [x] **Config** (`crates/api/src/config.rs`, `.env.example`; compose unchanged, see spec)
   - Add `GOOGLE_WRITES_ENABLED` (default `false`) and `OUTSIDE_WRITE_HOURLY_DOCS` (default `5`).
   - Verify: config unit tests for the defaults and for parsing.
2. [x] **Guard order** (`crates/api/src/outside_writes.rs`, `routes/onboarding.rs`)
   - In `begin`: the kill switch for Google kinds, then the hourly Doc window, then the daily window.
   - Add `ensure_google_writes` for onboarding's folder create.
   - Verify: unit tests showing the kill switch saves no row, the hourly cap, and that tailor with 1 hourly slot left is refused before either Doc.
3. [x] **Idempotency** (`crates/api/migrations/0010_write_idempotency.sql`, `outside_writes.rs`, `routes/tailor.rs`)
   - Add the key column and unique index. A repeated key returns the stored result.
   - Verify: a test where the same key sent twice gives one fake-Drive create.
4. [x] **Confirm extractor** (new `crates/api/src/middleware/confirm.rs`; handlers in `routes/tailor.rs`, `routes/profile_docs.rs`, `routes/onboarding.rs`, `routes/comms.rs`)
   - `Confirmed` requires `X-CareerOS-Confirm: true` and a JSON content type, and returns `428 CONFIRM_REQUIRED` otherwise.
   - Verify: TCP tests showing a missing header or a form content type gets `428` with zero upstream calls, and a non-Google write is unaffected.
5. [x] **Folder pinning and tagging** (`crates/api/src/integrations/drive.rs`, callers)
   - Make the Doc folder required and return `409 OUTPUT_FOLDER_REQUIRED` with no output folder.
   - Write `appProperties` on Docs and folders.
   - Verify: fake-Drive tests asserting `parents` and `appProperties` in every create body; `grep` shows no `Option` folder left in the create paths.
6. [x] **Read exclusion** (`integrations/drive.rs` `list_files_in_folder`, `state.rs` `sync_project_docs`)
   - Check the negated `appProperties has` query syntax against the Drive docs first.
   - Add the query clause, and drop `drive_artifacts` IDs as well.
   - Verify: a fake-Drive test asserting the `q` string, and a sync test where tagged and legacy app Docs aren't stored.
7. [x] **Web** (`web/src/features/jobs/ConfirmDialog.tsx`, the API client, `job/documents/DocumentsTab.tsx`, `files/profile-docs/dialogs.tsx`, `job/activity/ReminderCard.tsx`, onboarding steps)
   - Confirm actions send the header and a fresh `Idempotency-Key`.
   - Dialogs name the target folder. Google buttons are disabled without an output folder.
   - Add messages for the three new error codes.
   - Verify: the web checks; `e2e/specs/outside-writes.spec.ts` gains the header, kill-switch and hourly-cap cases (`e2e/run-local.sh` sets `GOOGLE_WRITES_ENABLED=true` by default); `cd e2e && npm test`.
8. [x] **EVO-2 rework**: client header on every write, folder name in dialogs (see the spec's EVO-2 section).
9. [ ] **Docs**
   - Update `docs/trust.md` and `docs/architecture.md`, and add the deploy note to the PR body.
   - Then PII-scan (including untracked files), commit with the noreply identity, and open the PR.

Implementation notes: steps 1–7 done on `feat/JOB-16-google-write-guard` (uncommitted, paused for owner review before commit/PR). See the spec's "Changes made during implementation".

## Verification (report exact output)

- `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --workspace`
- `cd web && npm run typecheck && npm test && npm run build`
- `cd e2e && npm test`
- `docker compose config -q`
- `trivy image`: only if the Dockerfile or base images change (not expected)

## Deploy (only when the owner says)

- Back up first. Set `GOOGLE_WRITES_ENABLED=true` in the live `.env`. Confirm the admin has an output folder.
- Smoke check: one tailor run shows the confirm dialog, the new Docs land in the output folder with tags, and `/api/outside-writes` shows the rows.

## Notes

- Done inline in this session, no subagents.
- The blueprint files under `docs/specs/` stay untracked and aren't part of this PR (they contain the personal domain).
