# EVO-25 Implementation Plan: Built-in Live Docs Editor & Writable Profile/Project Docs

- **Spec:** [`spec.md`](./spec.md) (`Status: Approved`)
- **Branch / PR Shape:** Single feature branch & PR (`feat/evo-25-live-docs-editor` from merged `main`; Sections 1–4 below execute sequentially as phases on that single branch).
- **Preconditions:**
  - `refactor/evo-25-27-seams` merged to `main` (provides `crates/api/src/sync/{gmail,calendar,drive_docs}.rs`, centralized `AppState::for_test`, multi-line `APP_CSP`, modular `ConnectionsSection.tsx`, and per-integration `config.rs`).
  - Migration slot `0013` and `ADR-009` reserved for EVO-25.
- **Build Slot & Ports:**
  - Rust build cache: `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a`
  - E2E server port: dedicated port `18100` (configured per `e2e/run-local.sh` / `e2e/playwright.config.ts`).

---

## PR 1: Database Migration `0013`, Writable `DATA_DIR/profile/` Store & Tailor Edit API

### Tasks
- [x] **1.1 Add additive migration `crates/api/migrations/0013_live_docs_editor.sql`**
  - Add columns to `tailor_runs`: `edited_resume_md TEXT`, `edited_cover_letter_md TEXT`, `updated_at TEXT`.
  - Create `project_doc_digests` (`slug TEXT PRIMARY KEY`, `title TEXT NOT NULL DEFAULT ''`, `source_sha256 TEXT NOT NULL`, `digest_md TEXT NOT NULL`, `triage_digest TEXT`, `updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))`).
  - Keep existing `tailor_runs.tier` `CHECK` constraint untouched (manual versions use `'local'`).

- [x] **1.2 Update OrbStack Compose volume mount (`docker-compose.yml`)**
  - Change `${DATA_DIR:-./example-data}:/data:ro` to `${DATA_DIR:-./example-data}:/data` so `/data/profile` is writable inside the container (UID `65532:65532`) without creating an untracked `profile/` subpath in `example-data/`.

- [x] **1.3 Implement confined disk profile/project store (`crates/api/src/profile/store.rs`, `crates/api/src/profile/mod.rs`)**
  - Map editable doc keys strictly to `identity.md`, `experience.md`, `psych-and-vibe.md`, and `projects/<slug>.md` (`^[a-z0-9][a-z0-9_-]{0,79}$`), rejecting `targeting.yml`, `skills.yml`, path traversal, and NUL bytes.
  - Check `symlink_metadata` across `DATA_DIR`, `DATA_DIR/profile`, `DATA_DIR/profile/projects`, and target file; reject symlinks (`SYMLINK_REJECTED`).
  - Probe real writeability of `DATA_DIR/profile` cleanly (`docs_writable: bool`) and fail writes with HTTP `409 DOCS_READ_ONLY` + actionable UID `65532` guidance when unwritable.
  - Preserve existing raw `---\n...\n---\n` YAML frontmatter on `body_markdown` updates; serialize safe YAML `title` frontmatter when creating a new project doc.
  - Compute SHA-256 content hashes, enforce `expected_hash` optimistic concurrency (`409 DOC_CONFLICT` with current disk content & hash), and write atomically via temp file + rename in the same directory.
  - Count `tbd` sections/lines stripped by `strip_tbd_sections` (`tbd_count`) for UI feedback.
  - Replace Drive-keyed `project_docs` / `drive_artifacts` lookups in `crates/api/src/profile/mod.rs`, `crates/api/src/ai/facts.rs`, and `crates/api/src/ai/tasks.rs` with local `project_doc_digests` lookup keyed by `slug` + `source_sha256`.

- [x] **1.4 Add disk editor & legacy draft endpoints (`crates/api/src/routes/profile_docs.rs`, `crates/api/src/routes/profile.rs`, `crates/api/src/routes/openapi.rs`)**
  - `GET /api/profile/docs`: List disk docs + `docs_writable` + `tbd_count` + `legacy_sqlite_override` status (without silently overwriting `DATA_DIR/profile/*.md`).
  - `GET /api/profile/docs/{key}`: Return `{ key, title, category, slug, filename, markdown, frontmatter_yaml, body_markdown, content_sha256, updated_at, editable, docs_writable, tbd_count, legacy_sqlite_override }`.
  - `PUT /api/profile/docs/{key}`: Write `body_markdown` (and optional `frontmatter_yaml`) to disk with `expected_hash`, returning `409 DOC_CONFLICT` or `409 DOCS_READ_ONLY` when applicable.
  - `POST /api/profile/projects` and `DELETE /api/profile/projects/{slug}`: Create/delete `projects/<slug>.md` with strict slug & symlink validation.
  - `POST /api/profile/projects/{slug}/digest`: Recompute/cache local AI project digest in `project_doc_digests` (with fallback to trimmed prose when no AI provider is configured).
  - `DELETE /api/profile/docs/{key}/legacy`: Dismiss pre-EVO-25 SQLite `profile_docs` override after user review/promotion.
  - Update `/api/profile/status` to include `docs_writable`.
  - Register request/response schemas in `crates/api/src/routes/openapi.rs`.

- [x] **1.5 Extend SQLite tailoring & manual version APIs (`crates/api/src/routes/{tailor,files,jobs}.rs`, `crates/api/src/routes/profile_docs/tests.rs`)**
  - `POST /api/jobs/{id}/versions`: Create a blank, duplicated, or profile-seeded version in `tailor_runs` (`tier = 'local'`, `provider = 'manual'`, `model = 'manual'`).
  - `PATCH /api/jobs/{id}/tailor/{run_id}`: Update `label`, `resume_title`, `cover_letter_title`, `edited_resume_md`, `edited_cover_letter_md`, or revert (`revert_resume`, `revert_cover_letter` clearing `edited_*` back to `NULL`).
  - `DELETE /api/jobs/{id}/tailor/{run_id}`: Delete a saved version.
  - Update `GET /api/jobs/{id}` and `GET /api/files` to resolve `effective_resume_md` / `effective_cover_letter_md` + `has_resume_edits` / `has_cover_letter_edits` + `updated_at` while retaining `grounding_flags_json`.
  - Add Rust integration tests covering symlink rejection, traversal rejection, read-only `409 DOCS_READ_ONLY`, `409 DOC_CONFLICT`, frontmatter preservation, legacy `profile_docs` detection, manual version creation, edit/revert persistence, and `grounding_flags_json` preservation.

### Verification (PR 1)
```zsh
PATH="/opt/homebrew/opt/rustup/bin:$PATH" CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a cargo fmt --check
PATH="/opt/homebrew/opt/rustup/bin:$PATH" CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a cargo clippy --all-targets -- -D warnings
PATH="/opt/homebrew/opt/rustup/bin:$PATH" CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a cargo test
```

---

## PR 2: Lexical Live Docs Editor, CSP/Trusted Types Policy & `@media print` PDF UI

### Pre-flight Design & Platform Check
- [x] **2.0 Query Modern Web Guidance (required by `AGENTS.md` Rule 9 & `project/evolution.md`)**
  ```zsh
  npx -y modern-web-guidance@latest search "lexical rich text markdown editor contenteditable ios safari print css trusted types"
  ```
  Record concrete findings in PR 2's `### Modern Web Guidance` section before finalizing editor/print implementation.

### Tasks
- [x] **2.1 Add pinned Lexical dependencies (`web/package.json`, `web/package-lock.json`)**
  - Install compatible pinned MIT versions of `lexical`, `@lexical/react`, `@lexical/rich-text`, `@lexical/list`, `@lexical/history`, `@lexical/markdown`, `@lexical/link`, `@lexical/selection`, `@lexical/utils`, and `@lexical/html`.
  - Run `cd web && npm audit` cleanly.

- [x] **2.2 Update CSP for editor paste & inspect multi-line layout (`crates/api/src/middleware/security_headers.rs`)**
  - Update `trusted-types 'none';` line in `APP_CSP` to `trusted-types editor-paste;` while preserving `require-trusted-types-for 'script';`, `style-src 'self' 'report-sample';`, and existing directives.
  - Update unit tests in `security_headers.rs` / `csp_report.rs` verifying `APP_CSP` directives.

- [x] **2.3 Add Lexical tokens, iOS 16px `[contenteditable]` rule & `@media print` CSS (`web/src/index.css`, `web/index.html`, `web/src/main.tsx`, `web/src/routes/router.tsx`)**
  - Add `[contenteditable="true"]` alongside `input, select, textarea` inside `@media (max-width: 767px)` `font-size: max(1rem, 16px)` in `web/src/index.css`.
  - Define Lexical theme classes (`.editor-root`, `.editor-h1`, `.editor-h2`, `.editor-h3`, `.editor-p`, `.editor-ul`, `.editor-ol`, `.editor-li`, `.editor-link`, `.editor-bold`, `.editor-italic`, `.editor-code`, `.editor-quote`) using ONLY semantic CSS custom properties from `web/src/index.css` (zero hex/rgb/palette literals).
  - Add `#print-root` sibling container (`hidden print:block`) and mark `#root` `print:hidden` cleanly; define `@media print` rules (`@page { size: letter; margin: 0.55in 0.65in; }`, light-paper override tokens, `break-after: avoid` on headings, `break-inside: avoid` on list items/blocks).

- [x] **2.4 Build tactile editor & print primitives (`web/src/components/ui/RichTextEditor.tsx`, `web/src/components/ui/PrintDocument.tsx`, `web/src/components/ui/index.ts`)**
  - Implement lazy-loaded `RichTextEditor` with `Rich text` | `Markdown` `SegmentedControl` toggle (`$convertFromMarkdownString` / `$convertToMarkdownString` with `TRANSFORMERS`, syncing cleanly when toggled).
  - Implement compact toolbar (`Bold`, `Italic`, `H1/H2/H3`, `Bullet list`, `Numbered list`, `Link`, `Undo`, `Redo`) using `min-h-control-sm` (automatically 44px on coarse pointers), `aria-label`s, and zero nested bordered card violations (`uiContract.test.ts` compliant: `rounded-md bg-canvas` without `border` when nested inside `<PaperSheet>`).
  - Intercept rich paste in a single `PASTE_COMMAND` (`COMMAND_PRIORITY_HIGH`) handler using `window.trustedTypes?.createPolicy('editor-paste', ...)` -> `DOMParser.parseFromString` (strip `<script>`, `<style>`, `<iframe>`, `on*`, sanitize links with `safeHttpUrl`) -> `$generateNodesFromDOM`; keep `no-html-sinks.test.ts` 100% clean and never pass untrusted job/email HTML into Lexical (`UntrustedMarkdown` stays isolated).
  - Implement `PrintDocument` portal rendering structured Markdown synchronously into `#print-root`, temporarily swapping `document.title` for clean PDF naming, calling `window.print()` synchronously inside user click handlers (after `flushSync`), and restoring title on `afterprint`.
  - **Trusted Types fallback checkpoint:** Test typing, formatting, copy/paste, link insertion, undo/redo, and printing in real Safari (macOS + iOS PWA) and Chromium; if Safari/browser internals hit an uninterceptable sink error under `require-trusted-types-for 'script'`, apply the spec's approved fallback (drop `require-trusted-types-for 'script'` and `trusted-types ...` from `APP_CSP` without relaxing other directives or `no-html-sinks.test.ts`).

- [x] **2.5 Wire live editing & PDF print into Profile Docs & Job Documents (`web/src/features/profile/...`, `web/src/features/job/documents/...`, `web/src/api/...`)**
  - Update `web/src/features/profile/profile-docs/{api.ts,ProfileDocsPanel.tsx,DocumentCard.tsx,ProjectReports.tsx,dialogs.tsx,format.ts}` and `web/src/features/profile/{FilesView.tsx,api.ts}`:
    - Split desktop / stack mobile editor workspace for `Identity`, `Experience`, `Communication & Style` (no banned labels like `Files` or `Vibe` — verify against `uiCopy.test.ts`), and `Projects` (`+ New project doc` + delete confirm).
    - Display `TBD` section counter badge, save status (`Saved` / `Unsaved` / `Saving...`), `409 DOC_CONFLICT` diff/recovery banner (`Reload disk` | `Overwrite disk`), `409 DOCS_READ_ONLY` UID `65532` guidance banner, and pre-EVO-25 legacy SQLite draft banner (`Copy to file` | `Discard`).
    - Wire `Copy Markdown` + `Print / Save PDF`.
  - Update `web/src/features/job/documents/{api.ts,DocumentsTab.tsx,VersionList.tsx,VersionPanel.tsx,ReviewCard.tsx}` and `web/src/features/profile/generated/GeneratedDocsPanel.tsx`:
    - Live-edit tailored Resume & Cover Letter via `RichTextEditor` with debounced `PATCH /api/jobs/{id}/tailor/{run_id}` auto-save, `AI draft` / `Edited` indicator, `Revert to AI draft` per document, `+ New blank version` (`POST /api/jobs/{id}/versions`), `Delete version`, `Copy Markdown`, and `Print / Save PDF`.
    - Retain `ReviewCard` grounding flags cleanly without blocking edits or printing.
  - Add/update Vitest suites: `profileDocs.test.tsx`, `tailor.test.tsx`, `profilePanel.test.tsx`, `profileMobile.test.tsx`, plus assert `uiContract.test.ts`, `tokenContrast.test.ts`, `uiCopy.test.ts`, and `no-html-sinks.test.ts` pass.

### Verification (PR 2)
```zsh
cd web && npm audit && npm run typecheck && npm test && npm run build
PATH="/opt/homebrew/opt/rustup/bin:$PATH" CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a cargo test -p career-os-api security_headers
```

---

## PR 3: Scoped Google Drive / Docs Removal (Preserving Shared OAuth, Gmail & Calendar)

### Tasks
- [x] **3.1 Remove Rust Drive client, Drive sync & Drive routes**
  - Delete `crates/api/src/integrations/drive.rs` (remove `pub mod drive;` from `crates/api/src/integrations/mod.rs`).
  - Delete `crates/api/src/profile/drive_docs.rs` (clean exports/helpers in `crates/api/src/profile/mod.rs`).
  - Delete `crates/api/src/sync/drive_docs.rs` and its invocation in `crates/api/src/sync/mod.rs` + `crates/api/src/state.rs::sync_google_workspace`.
  - Remove `drive: Arc<DriveClient>` (the `drive` field on `AppState`), `crates/api/src/main.rs`, and `AppState::for_test`.
  - Remove Drive config fields mapped to `GOOGLE_DRIVE_PROJECTS_FOLDER_ID`, `GOOGLE_DRIVE_OUTPUT_FOLDER_ID`, `OUTSIDE_WRITE_LIMIT_DOCS`, and `OUTSIDE_WRITE_HOURLY_DOCS` from `crates/api/src/config.rs` and `.env.example`.
  - Remove Drive scopes (`drive.file` and `drive.readonly`) from `DEFAULT_GOOGLE_SCOPES` in `crates/api/src/integrations/google_auth.rs` (keep `userinfo.email`, Gmail, and Calendar scopes!).
  - Update `crates/api/src/routes/auth.rs::fetch_account_email` to read the account email via Google OIDC `userinfo` instead of `state.drive.account_email(&token)`.
  - Remove `/api/settings/drive-folders` and `require_output_folder` from `crates/api/src/routes/settings.rs` and `crates/api/src/routes/mod.rs`.
  - Remove Drive sync/export routes (`sync_drive_docs`, `sync_project_docs`, `Kind::Doc` + `Confirm` calls, and Drive artifact fields) from `crates/api/src/routes/{profile_docs,profile,tailor,files,jobs,openapi}.rs`.
  - In `crates/api/src/outside_writes.rs`, remove `Kind::Doc` writes/quota enforcement while gracefully tolerating historical `kind = 'doc'` rows in audit queries, and keeping `Kind::Draft`, `Kind::Event`, and `Confirm` (`crates/api/src/middleware/confirm.rs`) untouched for Gmail/Calendar until EVO-27b.

- [x] **3.2 Remove Frontend Drive Folders, Google Shortcuts & `Kind::Doc` Export UI**
  - Delete `web/src/features/settings/connections/DriveFoldersCard.tsx` and remove Drive folder state/wiring from `web/src/features/settings/{SettingsView.tsx,connections/{ConnectionsSection.tsx,OutsideWritesCard.tsx,outsideWrites.ts}}` (keep Google OAuth card, Gmail drafts, Calendar events).
  - Delete `web/src/features/profile/GoogleShortcuts.tsx`.
  - Clean residual Drive URLs/IDs/sync/export props from `web/src/api/{types,jobs,queries}.ts`, `web/src/components/{GoogleSyncPanel,CommandPalette,paletteTargets}.tsx`, `web/src/demoData.ts`, and `web/src/__tests__/{trackerSourcesSettings.test.tsx,jobPageHarness.tsx,fixtures/jobs.json}`.

- [x] **3.3 Update & run Playwright E2E suite on port `18100`**
  - Update `e2e/specs/{unit-4-documents,unit-7-profile-docs,unit-10-files-mobile,outside-writes}.spec.ts` to test live Docs editing, conflict/read-only handling, manual versions + revert, `@media print` DOM portal + print invocation without console/CSP errors, and Gmail/Calendar `outside-writes` minus Drive `Kind::Doc`.

### Verification (PR 3)
```zsh
PATH="/opt/homebrew/opt/rustup/bin:$PATH" CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a cargo fmt --check
PATH="/opt/homebrew/opt/rustup/bin:$PATH" CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a cargo clippy --all-targets -- -D warnings
PATH="/opt/homebrew/opt/rustup/bin:$PATH" CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a cargo test
cargo audit
cd web && npm run typecheck && npm test && npm run build && npm audit
# Run Playwright E2E suite on dedicated port 18100 per e2e/run-local.sh + e2e/playwright.config.ts
# using CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a
```

---

## PR 4 (or Final Docs & Verification Step): Architecture Docs, `ADR-009` & Visual QA Sign-Off

### Tasks
- [x] **4.1 Write `docs/adr/ADR-009-built-in-live-docs-editor.md` & mark `docs/adr/ADR-004-app-and-drive-as-profile-source.md` superseded**
- [x] **4.2 Update living docs & templates**
  - Update `docs/architecture.md`, `docs/trust.md`, `docs/glossary.md`, `README.md`, and `.env.example` with zero PII and placeholder strings only (`project/evolution.md` and `project/STATE.md` intentionally left for the Wave 1 coordinator after merge).
- [x] **4.3 Walk visual & print verification**
  - Automated Playwright Chromium desktop & mobile Light/Dark, Lexical Trusted Types paste, conflict/read-only recovery, manual versions + revert, `@media print` portal, and Drive removal verified cleanly on `E2E_PORT=18100` (`68 passed, 6 skipped, 0 failed`); macOS Safari, real iPhone PWA, and live `-p career-os` OrbStack recreate deferred to post-merge owner QA.

### Manual Visual & Browser Checklist (Required Before Archiving EVO-25)

1. **Desktop Chromium (Playwright automated, Light + Dark, Cobalt) green; macOS Safari & additional presets for post-merge owner QA:**
   - [x] `Profile -> Docs`: open `Identity`, `Experience`, `Communication & Style`, and a project doc; verify semantic tokens, zero nested bordered cards (`PaperSheet` + `bg-canvas` well), readable serif/sans/mono typography, crisp contrast in both light and dark modes (verified in Chromium Light/Dark + `uiContract` / `tokenContrast`).
   - [x] Switch `Rich text` <-> `Markdown` tabs repeatedly; verify headings, bullet/numbered lists, links, bold/italic, and `tbd:` lines round-trip accurately without HTML artifacts or CSP violation reports in DevTools console / `/api/csp-report` (Chromium E2E verified; zero CSP errors).
   - [x] Paste formatted text (`<p><strong>...</strong><img onerror=...><script>...</script></p>`) and check no `<script>`/inline `style` leaks and no Trusted Types error in console (`trusted-types editor-paste` Chromium E2E verified).
   - [x] Modify a file on disk externally (`touch` / edit body) and hit Save in UI -> verify `409 DOC_CONFLICT` recovery UI appears and `Reload disk` / `Overwrite disk` work accurately without losing frontmatter (Chromium E2E verified).
   - [x] Create `+ New project doc`, verify file appears on disk under `DATA_DIR/profile/projects/<slug>.md` with valid frontmatter, then delete it via UI (Chromium E2E verified).
   - [x] `Jobs -> Documents`: run or open a tailored version, live-edit Resume & Cover Letter, reload page to verify persistence, test `Revert to AI draft`, create a manual blank version without AI, confirm `ReviewCard` grounding flags still show (Chromium E2E verified).
   - [x] Click `Print / Save PDF` on both a Resume and a Profile doc: confirm `#print-root` renders cleanly with `window.print()` invoked synchronously (`unit-4-documents`, `unit-7-profile-docs`, `unit-10-files-mobile` E2E verified; visual PDF sheet preview in macOS Safari deferred to post-merge owner QA).
   - [x] `Settings`: verify `DriveFoldersCard` and Drive quotas are gone while Google OAuth status, email display (`userinfo`), Gmail draft/sync, and Calendar event/sync remain intact (Chromium E2E verified).
2. **Real iPhone (iOS Safari + Installed Home-Screen PWA, Light + Dark — deferred to post-merge owner QA; CSS/mobile viewport verified in Playwright mobile project):**
   - [ ] *(post-merge owner QA)* Tap inside Lexical editor in both `Profile -> Docs` and `Jobs -> Documents` on a real iPhone: confirm `>= 16px` (`[contenteditable="true"]` rule in `web/src/index.css`) prevents iOS Safari viewport zoom on focus.
   - [ ] *(post-merge owner QA)* Verify all editor toolbar buttons (`min-h-control-sm` -> 44px coarse floor) are easily tappable on physical touch hardware, and keyboard dismissal/accessory bar behaves cleanly.
   - [ ] *(post-merge owner QA)* Tap `Print / Save PDF` inside installed iPhone PWA & iOS Safari: confirm synchronous `window.print()` opens the native iOS Print sheet cleanly -> Save PDF to Files produces multi-page crisp black-on-white PDF.
3. **Host OrbStack Integration Check (deferred to post-merge owner QA per Wave 1 `-p career-os` safety rule):**
   - [ ] *(post-merge owner QA)* Recreate `career-os` container via `docker compose up -d` with writable `/data` owned/writable by `65532:65532`; confirm `/api/profile/status` reports `docs_writable: true` and UI edits reflect immediately in host git status (`git diff` on `DATA_DIR/profile`).
