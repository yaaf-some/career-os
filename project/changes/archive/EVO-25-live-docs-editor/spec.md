# EVO-25: Built-in Live Docs Editor & Writable Profile/Project Docs

- **Status:** `Verified`
- **Branch / Base Assumptions:** Designed against `main` after EVO-24 and after the behavior-preserving seams refactor PR (`refactor/evo-25-27-seams`), which splits `sync_google_workspace` into `crates/api/src/sync/{gmail,calendar,drive_docs}.rs`, centralizes `AppState::for_test`, formats `APP_CSP` one directive per line, modularizes `web/src/features/settings/connections/ConnectionsSection.tsx`, and groups `crates/api/src/config.rs` per integration.
- **Reserved Migration:** `crates/api/migrations/0013_live_docs_editor.sql` (`ADD COLUMN` only on shared tables; new `project_doc_digests` table).
- **Reserved ADR:** `docs/adr/ADR-009-built-in-live-docs-editor.md` (replaces `docs/adr/ADR-004-app-and-drive-as-profile-source.md`).

---

## Problem

Career OS currently depends on Google Drive and Google Docs for editing profile/project Markdown files (`DATA_DIR/profile/` synced from Drive or staged in SQLite `profile_docs`) and for reviewing/printing tailored resumes and cover letters (`tailor.rs` exporting to Google Docs via `Kind::Doc` + `Confirm`). That design has three concrete flaws:

1. **External round-trip friction:** Reviewing, editing, or printing a resume or updating `identity.md` / `experience.md` / `psych-and-vibe.md` / `projects/*.md` requires leaving Career OS for Google Docs, maintaining Drive folder IDs, and triggering two-step confirmed Drive writes.
2. **Broken local/git parity:** `docker-compose.yml` mounts `${DATA_DIR:-./example-data}:/data:ro`, preventing the UI from persisting direct Markdown edits back to `DATA_DIR/profile/`, even though host coding agents (`claude` / `agy`) work directly against those Markdown files in git.
3. **Unnecessary Google Drive coupling:** Google Drive client code (`integrations/drive.rs`), Drive OAuth scopes (`drive.file`, `drive.readonly`), Drive folder settings (`DriveFoldersCard`, `/api/settings/drive-folders`), and Drive sync paths (`profile/drive_docs.rs`, `sync/drive_docs.rs`) remain embedded across backend routes, state, and Profile/Settings UI.

---

## Goals

1. **Built-in Live Docs Editor (Lexical):** Embed a responsive, accessible live rich-text + Markdown editor (`Rich text` | `Markdown` segmented mode toggle) inside Career OS matching the EVO-22 tactile UI contract (`web/src/index.css` semantic tokens, Base UI primitives in `web/src/components/ui/`, no nested bordered cards, full keyboard & iOS Safari PWA usability).
2. **Writable `DATA_DIR/profile/` Markdown Files:** Mount `DATA_DIR` writable in `docker-compose.yml` so UI edits to `identity.md`, `experience.md`, `psych-and-vibe.md`, and `projects/<slug>.md` write atomically to disk with strict path/symlink confinement, YAML frontmatter preservation, optimistic hash conflict detection (`409 DOC_CONFLICT`), and clear read-only detection (`409 DOCS_READ_ONLY`) so host workflows (`claude` / `agy`) stay git-friendly.
3. **SQLite Tailoring Editor & Versioning:** Persist live human edits to tailored resumes and cover letters in SQLite (`tailor_runs`), create blank/manual versions without requiring an AI call or Drive export, keep original AI drafts immutable for grounding review (`ReviewCard`) and one-click revert, and remove Drive export blockers.
4. **Zero-Dependency PDF Export (`@media print`):** Print clean, light-paper, paginated resumes, cover letters, and profile/project docs directly from macOS/iOS Safari (installed PWA) and desktop browsers using `@media print` stylesheets and a clean `#print-root` portal—zero backend headless browser or PDF crate dependencies.
5. **Scoped Google Drive / Docs Removal:** Remove all Google Drive and Google Docs code paths, API endpoints, OAuth Drive scopes, and UI surfaces while keeping shared Google OAuth (`google_auth.rs`), Gmail/Calendar sync (`sync/gmail.rs`, `sync/calendar.rs`), `outside_writes.rs` (`Kind::Draft`, `Kind::Event`), `confirm.rs`, and `GOOGLE_CLIENT_*` environment variables intact for EVO-27b.

---

## Non-Goals

- Deleting shared Google OAuth, Gmail/Calendar sync, `outside_writes.rs`, `confirm.rs`, or `GOOGLE_CLIENT_*` env vars (deferred to EVO-27b after EVO-25, EVO-26, and EVO-27a merge).
- Replacing SQLite `profile_rules` or making `targeting.yml` / `skills.yml` editable via the prose Docs editor (`targeting.yml` and `skills.yml` remain structured config on disk + SQLite `profile_rules` overlay).
- Collaborative real-time CRDT multi-user editing (Career OS is single-user self-hosted; SHA-256 optimistic concurrency `expected_hash` suffices to guard against concurrent `claude`/`agy` or multi-tab edits).
- Server-side Chromium/LaTeX/Typst PDF generation.
- Redesigning navigation, Stage labels, or non-Docs tabs beyond removing Google Drive/Docs controls and adopting the new editor primitives.

---

## Chosen Editor Library & Rationale

### Selection: **Lexical** (`lexical`, `@lexical/react`, `@lexical/rich-text`, `@lexical/list`, `@lexical/history`, `@lexical/markdown`, `@lexical/link`, `@lexical/selection`, `@lexical/utils`, `@lexical/html`)

Pin exact compatible versions in `web/package.json` during implementation (all MIT-licensed, actively maintained by Meta, ~65–85 kB gzipped for the editor chunk when lazy-loaded via `React.lazy`).

**Why Lexical fits Career OS better than alternatives:**

| Option | Decision | Reason |
| --- | --- | --- |
| **Lexical** | **Chosen** | Injects **zero** runtime `<style>` tags and emits **zero** inline `style="..."` HTML attributes, preserving strict `style-src 'self' 'report-sample'` CSP. `@lexical/markdown` (`$convertFromMarkdownString` / `$convertToMarkdownString` with `TRANSFORMERS`) converts Markdown <-> editor state directly in JS without an HTML intermediary or `innerHTML`, cleanly preserving headings and `tbd:` lines. Theme classes bind directly to `web/src/index.css` semantic tokens. HTML paste can be isolated in a single `PASTE_COMMAND` handler via `DOMParser` + `$generateNodesFromDOM` and optional named Trusted Types policy. |
| **Tiptap / ProseMirror** | Rejected | `@tiptap/core` injects `<style>` elements unless disabled, and `prosemirror-view` uses internal `innerHTML` writes during DOM serialization/clipboard handling, colliding directly with Trusted Types and `no-html-sinks.test.ts` expectations unless `'default'` TT policy or broad sink exemptions are added. |
| **CodeMirror 6** | Rejected | Source-first plain-text/syntax view rather than live rich-text WYSIWYG Docs editing, and `@codemirror/view` dynamically injects inline `<style>` stylesheets via `style-mod` that fail `style-src 'self'` CSP without hashes/nonces. |
| **MDXEditor** | Rejected | Wraps Lexical in opinionated Radix popovers, inline styles, and heavy bundles that fight EVO-22 Base UI primitives, `uiContract.test.ts`, and strict CSP. |

---

## Design

### 1. Writable `DATA_DIR/profile/` Store & Container Permissions

#### 1.1 Docker Compose & Container Ownership
- In `docker-compose.yml`, change the `career-os` volume mount from `${DATA_DIR:-./example-data}:/data:ro` to `${DATA_DIR:-./example-data}:/data` (mount `/data` itself rather than a `/data/profile` subpath so Docker does not auto-create an untracked `example-data/profile/` directory inside the git repo).
- `Dockerfile` runs `career-os` as nonroot `USER 65532:65532`. Because host bind mounts preserve host ownership on Linux/OrbStack:
  - Backend probes actual writeability on `DATA_DIR/profile/` (and `DATA_DIR/profile/projects/`) cleanly without polluting git files—e.g. creating + removing a hidden probe temp file (`.careeros-write-check.<pid>`) or reporting `docs_writable: bool` + actionable diagnostic reason (`"Mount /data writable by UID 65532"`) in `/api/profile/status` and `GET /api/profile/docs`.
  - Write endpoints (`PUT /api/profile/docs/{key}`, `POST /api/profile/projects`, `DELETE /api/profile/projects/{slug}`) MUST fail explicitly with HTTP `409` (`code: "DOCS_READ_ONLY"`) when `DATA_DIR/profile/` is unwritable rather than silently staging edits back into SQLite `profile_docs`.
  - Document the UID `65532` mount permission requirement in `README.md`, `.env.example`, and `docs/architecture.md`.

#### 1.2 Path Confinement, Symlink Defense & Atomic Writes
- Create a dedicated disk writer helper (e.g., `crates/api/src/profile/store.rs`):
  - Allowed profile doc keys map explicitly to fixed filenames under `{DATA_DIR}/profile/`:
    - `identity` -> `identity.md`
    - `experience` -> `experience.md`
    - `psych_and_vibe` (alias `psych-and-vibe`) -> `psych-and-vibe.md`
  - Allowed project doc keys (`project:<slug>` or `/api/profile/projects/{slug}`) require `<slug>` matching `^[a-z0-9][a-z0-9_-]{0,79}$` and resolve strictly to `{DATA_DIR}/profile/projects/<slug>.md`.
  - Reject `.`, `..`, `/`, `\`, NUL bytes, non-`.md` targets, `targeting.yml`, and `skills.yml`.
  - Before reading for edit or writing, check `symlink_metadata` on `{DATA_DIR}`, `{DATA_DIR}/profile`, `{DATA_DIR}/profile/projects` (when applicable), and the target file; refuse any symlink component with HTTP `400` / `409` (`SYMLINK_REJECTED`).
  - Atomic writes: create parent directory (`profile/` or `profile/projects/`) only when `{DATA_DIR}/profile` exists or `create_dir_all` succeeds under `{DATA_DIR}`, write `{filename}.tmp.<uuid>` in the same directory, flush/sync, and atomically `rename` onto target.

#### 1.3 Frontmatter Preservation, Optimistic Concurrency & Legacy SQLite Transition
- **Frontmatter preservation:** Existing `identity.md`, `experience.md`, `psych-and-vibe.md`, and `projects/<slug>.md` files may start with YAML frontmatter (`---\n...\n---\n`) parsed by `profile::parse_markdown_frontmatter`.
  - `GET /api/profile/docs/{key}` returns `{ key, title, category, slug, filename, markdown, frontmatter_yaml, body_markdown, content_sha256, updated_at, editable, docs_writable, tbd_count, legacy_sqlite_override }`.
  - `PUT /api/profile/docs/{key}` accepts `{ body_markdown, frontmatter_yaml?, expected_hash? }` (and optional `title` when creating a new project doc). If `frontmatter_yaml` is omitted on an edit, Rust preserves the current file's raw `---\n...\n---\n` prefix untouched and writes `raw_frontmatter + body_markdown`. Project doc creation generates minimal frontmatter (`---\ntitle: "<escaped>"\n---\n\n`) using valid YAML serialization.
- **Optimistic concurrency (`claude`/`agy` safety):** Every save sends `expected_hash` (SHA-256 of raw file bytes when loaded). If the file on disk was modified externally by `claude`, `agy`, `git`, or another browser tab (`actual_hash != expected_hash`), `PUT` returns HTTP `409` (`code: "DOC_CONFLICT"`, including `current_hash`, `body_markdown`, `frontmatter_yaml`, and `updated_at`) so the UI prompts the user (`Reload disk` | `Overwrite disk`) and never silently clobbers disk edits.
- **Profile cache / hot reload:** After every successful disk write, delete, or project creation, invalidate/reload in-memory profile views so `load_effective_profile(&state.db, &state.config.data_dir)` immediately uses the updated Markdown (`strip_tbd_sections`, AI grounding `prose_records`, `ai/facts.rs` and `ai/tasks.rs` immediately pick up the saved file).
- **Local Project Doc Digest Cache (`0013_live_docs_editor.sql`):**
  - Replace Drive-keyed `project_docs` / `drive_artifacts` lookups in `profile/mod.rs` with local SQLite table `project_doc_digests`:
    ```sql
    CREATE TABLE IF NOT EXISTS project_doc_digests (
      slug TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      source_sha256 TEXT NOT NULL,
      digest_md TEXT NOT NULL,
      triage_digest TEXT,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    ```
  - Regenerate a project doc's local digest asynchronously or via `POST /api/profile/projects/{slug}/digest` (or existing profile refresh hook using the configured AI provider) whenever `source_sha256` changes; `load_profile` / `load_effective_profile` attaches `digest_md` / `triage_digest` if `source_sha256` matches disk or falls back cleanly to raw trimmed prose.
- **Legacy SQLite `profile_docs` transition:** Do NOT silently overwrite `DATA_DIR/profile/*.md` on boot and do NOT silently drop existing `profile_docs` rows. Instead, `GET /api/profile/docs` checks if SQLite `profile_docs` has non-empty content differing from disk (`legacy_sqlite_override`); if present, the UI displays a clear banner on that document (`Copy SQLite draft to file` | `Discard SQLite draft`), letting the owner inspect and promote or dismiss it safely (`DELETE /api/profile/docs/{key}/legacy`).

---

### 2. SQLite Tailored Docs & Versioning (`tailor_runs`)

#### 2.1 Additive Schema Migration (`crates/api/migrations/0013_live_docs_editor.sql`)
Per reserved numbering and shared-table rules (`ADD COLUMN` only on existing tables):
```sql
-- 0013_live_docs_editor.sql
ALTER TABLE tailor_runs ADD COLUMN edited_resume_md TEXT;
ALTER TABLE tailor_runs ADD COLUMN edited_cover_letter_md TEXT;
ALTER TABLE tailor_runs ADD COLUMN updated_at TEXT;

CREATE TABLE IF NOT EXISTS project_doc_digests (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  source_sha256 TEXT NOT NULL,
  digest_md TEXT NOT NULL,
  triage_digest TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
```
- Notice `tailor_runs` keeps `tier CHECK (tier IN ('fast', 'balanced', 'deep', 'local'))` untouched (no table rebuild). Manual / blank user-created versions insert with `tier = 'local'`, `provider = 'manual'`, `model = 'manual'`.
- `resume_md` and `cover_letter_md` remain immutable snapshots of the AI-generated output (or initial manual template), while user edits write to `edited_resume_md`, `edited_cover_letter_md`, and `updated_at`.
  - Effective content helper: `effective_resume_md = edited_resume_md.as_deref().unwrap_or(&resume_md)` (and likewise for cover letter).
  - Keeping the original `resume_md` / `cover_letter_md` preserves AI-vs-human diff visibility for EVO-23 grounding metrics and supports one-click **Revert to AI draft** per document (`edited_resume_md = NULL` / `edited_cover_letter_md = NULL`).

#### 2.2 API Surface (`crates/api/src/routes/{tailor,files,jobs}.rs`)
- `POST /api/jobs/{id}/tailor`: Generates tailored resume + cover letter (retaining `grounded_bullets_json`, `grounding_flags_json`, `prompt_version` verification); immediately persists to `tailor_runs` with `edited_resume_md = NULL`, `edited_cover_letter_md = NULL`, returning updated `TailorRun` (without Drive `doc_id` / `doc_url` / `export` fields).
- `POST /api/jobs/{id}/versions`: Creates a new blank, duplicated-from-version, or profile-seeded manual `tailor_runs` entry (`tier = 'local'`, `provider = 'manual'`, `model = 'manual'`, optional `label`, `resume_title`, `cover_letter_title`, `resume_md`, `cover_letter_md`).
- `PATCH /api/jobs/{id}/tailor/{run_id}` (and `PATCH /api/tailor-runs/{run_id}` or keeping `/api/jobs/{id}/versions/{run_id}` alias clean — pick canonical REST paths under `/api/jobs/{id}/tailor/{run_id}`):
  - Updates any combination of `label`, `resume_title`, `cover_letter_title`, `edited_resume_md`, `edited_cover_letter_md`, `revert_resume: bool`, `revert_cover_letter: bool`.
  - Sets `updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`.
- `DELETE /api/jobs/{id}/tailor/{run_id}`: Deletes a version (`tailor_runs` row) if the user cleans up drafts (with confirmation dialog for irreversible deletion inside Career OS UI).
- `GET /api/files` (`crates/api/src/routes/files.rs`) & `GET /api/jobs/{id}` (`crates/api/src/routes/jobs.rs`):
  - Return effective Markdown (`edited_*` falling back to original), raw AI flag (`has_resume_edits`, `has_cover_letter_edits`), `updated_at`, and `grounding_flags_json` (without Drive URLs/IDs or leftover export artifacts).
- **Retain Grounding Checks:** `ReviewCard.tsx` continues rendering `grounding_flags_json` warnings alongside the live editor when AI flags ungrounded claims; removing Drive export must NOT weaken `trust.md` hallucination guardrails.

---

### 3. Google Drive / Docs Selective Teardown (EVO-25 Ownership Boundary)

#### 3.1 Remove in EVO-25
- **Backend modules & fields:**
  - Delete `crates/api/src/integrations/drive.rs` and its export from `crates/api/src/integrations/mod.rs`.
  - Delete `crates/api/src/profile/drive_docs.rs` and Drive helpers in `crates/api/src/profile/mod.rs`.
  - Delete `crates/api/src/sync/drive_docs.rs` (created by the seams refactor PR) and remove its call from `crates/api/src/sync/mod.rs` / `crates/api/src/state.rs::sync_google_workspace`.
  - Remove `drive: Arc<DriveClient>` from `AppState`, `crates/api/src/main.rs`, and `AppState::for_test`.
  - Remove Drive config fields mapped to `GOOGLE_DRIVE_PROJECTS_FOLDER_ID`, `GOOGLE_DRIVE_OUTPUT_FOLDER_ID`, `OUTSIDE_WRITE_LIMIT_DOCS`, and `OUTSIDE_WRITE_HOURLY_DOCS` from `crates/api/src/config.rs` and `.env.example`.
  - Remove Drive OAuth scopes (`drive.file`, `drive.readonly`) from `DEFAULT_GOOGLE_SCOPES` in `crates/api/src/integrations/google_auth.rs`.
  - Update `crates/api/src/routes/auth.rs::fetch_account_email` (currently calls `state.drive.account_email(&token)`) to fetch the email from Google's OIDC `userinfo` endpoint (covered by the retained `userinfo.email` scope) so Gmail/Calendar connection status remains unbroken until EVO-27b.
  - Delete `/api/settings/drive-folders` and `require_output_folder` from `crates/api/src/routes/settings.rs` and `crates/api/src/routes/mod.rs`.
  - Remove Drive sync/export routes and `sync_drive_docs` / `sync_project_docs` / `Kind::Doc` + `Confirm` calls from `crates/api/src/routes/profile_docs.rs`, `crates/api/src/routes/profile.rs`, and `crates/api/src/routes/tailor.rs`.
  - In `crates/api/src/outside_writes.rs`, stop writing new `Kind::Doc` entries and remove Drive Docs quota enforcement/counts, while keeping historical `outside_writes` SQLite rows (`kind = 'doc'`) safely readable/ignored rather than crashing deserialization. Keep `Kind::Draft`, `Kind::Event`, and `Confirm` fully functional for Gmail/Calendar.
  - Update `crates/api/src/routes/openapi.rs` schemas to remove Drive request/response structs and endpoints and register new Docs editor endpoints.
- **Frontend UI & API clients:**
  - Delete `web/src/features/settings/connections/DriveFoldersCard.tsx` and remove Drive folder wiring from `ConnectionsSection.tsx` / `SettingsView.tsx` / `OutsideWritesCard.tsx` (`Docs` quota row removed while keeping Gmail/Calendar).
  - Delete `web/src/features/profile/GoogleShortcuts.tsx`.
  - Remove Drive export/sync/folder checks from `ProfileDocsPanel.tsx`, `DocumentCard.tsx`, `ProjectReports.tsx`, `GeneratedDocsPanel.tsx`, `DocumentsTab.tsx`, `VersionList.tsx`, `VersionPanel.tsx`, and `ReviewCard.tsx`.
  - Remove Drive sync wording/actions from `GoogleSyncPanel.tsx`, `CommandPalette.tsx`, and `paletteTargets.ts` while preserving Gmail/Calendar sync actions until EVO-27b.
  - Regenerate/update `web/src/demoData.ts` and `web/src/__tests__/fixtures/jobs.json` to strip Drive URL/ID fixture fields while preserving `tailor_runs` versions for E2E & unit tests.

#### 3.2 Explicitly Retained Until EVO-27b
- `crates/api/src/integrations/google_auth.rs`, `crates/api/src/sync/{gmail,calendar}.rs`, Gmail/Calendar sync routes and UI (`GoogleCard.tsx`, `GoogleSyncPanel.tsx`), `crates/api/src/outside_writes.rs`, `crates/api/src/middleware/confirm.rs`, and `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` env vars.

---

### 4. Security: CSP, Trusted Types & Untrusted Content Isolation

1. **Maintain strict HTML sink separation (`trust.md` + `no-html-sinks.test.ts`):**
   - Untrusted job postings, discovery snippets, and emails MUST continue rendering strictly through `web/src/lib/untrusted/UntrustedMarkdown.tsx` (plain React JSX, never parsed into HTML or passed to Lexical).
   - `web/src/__tests__/no-html-sinks.test.ts` MUST remain untouched and green (zero `innerHTML`, `dangerouslySetInnerHTML`, `parseHTMLUnsafe`, `eval`, etc. in `web/src/`).
2. **CSP & Trusted Types Strategy (`crates/api/src/middleware/security_headers.rs`):**
   - **Primary design:** Update `APP_CSP` in `security_headers.rs` from `trusted-types 'none'` to `trusted-types editor-paste` while preserving `require-trusted-types-for 'script'` and `style-src 'self' 'report-sample'`.
   - Lexical does not assign `innerHTML` during rich-text typing, formatting, or `@lexical/markdown` import/export.
   - Rich HTML clipboard paste is intercepted once in `PASTE_COMMAND` (`COMMAND_PRIORITY_HIGH`): when `clipboardData.getData('text/html')` is non-empty, pass it through a named Trusted Types policy (`window.trustedTypes?.createPolicy('editor-paste', { createHTML: ... })`) -> `new DOMParser().parseFromString(trustedHtml, 'text/html')` (stripped of `<script>`, `<style>`, `<iframe>`, `object`, `embed`, inline `on*` attributes, and unsafe URLs via `safeHttpUrl`) -> Lexical's `$generateNodesFromDOM`. Plain-text paste falls back cleanly to `$convertFromMarkdownString` / plain text insertion.
   - **Explicit fallback (owner-approved):** If real-browser verification on macOS Safari, iOS Safari PWA, or Chromium triggers an uninterceptable browser/Lexical internal DOM sink under `require-trusted-types-for 'script'; trusted-types editor-paste` (e.g., native clipboard/drag-drop/ContentEditable reconciliation in a specific Safari release), drop `require-trusted-types-for 'script'` and `trusted-types ...` from `APP_CSP` (without weakening `script-src 'self'`, `style-src 'self'`, `object-src 'none'`, `base-uri 'none'`, or `UntrustedMarkdown` isolation) and document the exact browser trace in `docs/trust.md` and `ADR-009`.

---

### 5. Tactile UI Design & `@media print` PDF Export (EVO-22 Contract)

#### 5.1 Editor Primitives (`web/src/components/ui/`)
- Add `RichTextEditor.tsx` (lazy-loaded Lexical wrapper chunk) and `PrintDocument.tsx` inside `web/src/components/ui/`:
  - Built using Base UI / semantic tokens only (`bg-canvas`, `bg-surface`, `bg-raised`, `text-primary`, `text-secondary`, `text-muted`, `border-hairline`, `accent-strong`, `focus-ring`).
  - **No nested bordered cards (`uiContract.test.ts`):** When `RichTextEditor` sits inside a `<PaperSheet>`, the editor surface MUST use `rounded-md bg-canvas` (without `border`) or `divide-y divide-hairline` wells so no `border` + `rounded-*` element nests inside `PaperSheet`.
  - **Mode switcher & compact toolbar:** Uses `SegmentedControl` (`Rich text` | `Markdown`), icon/label toolbar controls sized with `min-h-control-sm` (automatic 44px touch target floor under `pointer: coarse`), full `aria-label`s, keyboard shortcuts (`Cmd/Ctrl+B`, `I`, `Z`, `Shift+Z`), and `active` state marked with semantic tokens.
  - **iOS Safari viewport zoom prevention:** Extend the `@media (max-width: 767px)` `16px` font-size rule in `web/src/index.css` to also match `[contenteditable="true"]` so tapping inside Lexical on iOS Safari never triggers viewport auto-zoom.
  - **Lexical prose classes in `web/src/index.css`:** Define `.editor-root`, `.editor-h1`, `.editor-h2`, `.editor-h3`, `.editor-p`, `.editor-ul`, `.editor-ol`, `.editor-li`, `.editor-link`, `.editor-bold`, `.editor-italic`, `.editor-code`, `.editor-quote` strictly using `--text-*`, `--font-serif`, `--font-sans`, `--font-mono`, and semantic spacing tokens—zero hex/palette colors and zero `@apply` magic outside tokens.

#### 5.2 Surfaces Updated
1. **Profile -> Docs (`ProfileDocsPanel.tsx` / `ProjectReports.tsx` / `FilesView.tsx`):**
   - Unified Docs list covering core profile docs (`Identity`, `Experience`, `Communication & Style` — keeping UI labels aligned with `uiCopy.test.ts`, zero `"Vibe"`/`"Files"` banned labels!) and `Projects` (`projects/<slug>.md`, plus `+ New project doc` dialog with slug preview and validation).
   - Split master-detail workspace on desktop (`>= md`) and stack-sheet flow on mobile (`< md`), showing:
     - Live `RichTextEditor` (`Rich text` | `Markdown` toggle, auto-save debounce or explicit Save + `Cmd/Ctrl+S` shortcut)
     - Non-intrusive `TBD` section counter (`N TBD sections skipped by AI`) + read-only / conflict banners when `DOCS_READ_ONLY` or `DOC_CONFLICT` occurs
     - Legacy SQLite `profile_docs` diff notice if pre-EVO-25 DB rows differ from disk
     - `Copy Markdown` and `Print / Save PDF` actions.
2. **Jobs -> Documents (`DocumentsTab.tsx` / `VersionList.tsx` / `VersionPanel.tsx` / `ReviewCard.tsx`):**
   - Replace static Markdown preview + Google Docs export workflow with live Resume & Cover Letter tabs/sections powered by `RichTextEditor`.
   - Version switcher (`VersionList`) shows all AI-generated and manual versions with status pill (`AI draft` vs `Edited`), `+ New blank version` / `Duplicate` / `Delete version`, `Revert to AI draft` per doc, debounced `PATCH /api/jobs/{id}/tailor/{run_id}` auto-save (`Saving...` / `Saved`), `Copy Markdown`, and `Print / Save PDF`.
   - `ReviewCard.tsx` stays intact for AI grounding flag inspection without blocking editing or printing.
3. **Profile -> Generated Docs (`GeneratedDocsPanel.tsx`):**
   - Lists tailored & edited job documents from `/api/files` with quick `Print / Save PDF`, `Copy Markdown`, and deep-link to `/jobs/{job_id}?tab=documents`.

#### 5.3 Print-to-PDF Architecture (`@media print`)
- Render clean print output via a sibling `#print-root` container (`ReactDOM.createPortal` or root portal mounted alongside `#root` in `web/index.html` / `web/src/main.tsx`):
  - Screen: `#print-root` has `hidden print:block`.
  - Print (`@media print` in `web/src/index.css`): hide `#root` (`display: none !important` via `print:hidden`), reset scroll/overflow clipping on `html, body`, force crisp black-on-white paper palette tokens regardless of dark mode / accent tint, set `@page { size: letter; margin: 0.55in 0.65in; }`, clean typographic hierarchy (`break-after: avoid` on headings, `break-inside: avoid` on paragraphs/list items).
- **Safari / iOS PWA constraints:**
  - Before invoking `window.print()`, wait for any pending auto-save only *before* user tap—never `await` across `window.print()`. The `Print / Save PDF` handler reads current live Markdown synchronously from editor state (or flushed state via `flushSync`), updates `#print-root` synchronously, temporarily sets `document.title` to a clean filename (`Resume - Company - Role` or `Profile - Identity`), calls `window.print()` synchronously inside the user gesture handler, and restores `document.title` on `afterprint` + microtask/cleanup.
  - Cover both normal Safari (`Cmd+P` -> Save as PDF) and iOS Safari / installed PWA Share -> Print -> Pinch/Save to Files PDF flow cleanly.

---

## Acceptance Criteria

1. **Live Profile & Project Docs Disk Editing:**
   - Editing `identity.md`, `experience.md`, `psych-and-vibe.md`, or `projects/<slug>.md` in the Career OS UI writes updated Markdown atomically to `{DATA_DIR}/profile/...`, preserves YAML frontmatter, updates SHA-256 hash cleanly, and makes edits immediately visible to both `git diff` on host and backend AI grounding (`load_effective_profile`).
   - Creating `+ New project doc` creates `{DATA_DIR}/profile/projects/<slug>.md` with valid frontmatter and rejects path traversal, invalid slugs, or symlinks (`400`/`409`).
   - External disk modification (e.g., by `claude`/`agy`) triggers `409 DOC_CONFLICT` cleanly in the UI without overwriting disk silently; read-only or UID-unwritable `DATA_DIR/profile` surfaces `docs_writable: false` and `409 DOCS_READ_ONLY` cleanly.
2. **Live Tailored Resume & Cover Letter Editing in SQLite:**
   - Editing a tailored resume or cover letter saves to `tailor_runs.edited_resume_md` / `edited_cover_letter_md` + `updated_at` while keeping AI `resume_md` / `cover_letter_md` untouched for `Revert to AI draft`.
   - Users can create blank/manual versions (`tier = 'local'`, `provider = 'manual'`, `model = 'manual'`) and print/export without any external API keys or Google account.
   - `ReviewCard` continues displaying AI `grounding_flags_json` checks.
3. **Zero-Dependency Print / PDF Export:**
   - Triggering `Print / Save PDF` on a tailored resume, cover letter, profile doc, or project doc renders clean black-on-white typography inside `@media print` with no app sidebar, dock, buttons, or dark-mode background bleeding through, and works synchronously from click handlers in macOS Safari and iOS Safari PWA.
4. **Scoped Google Drive/Docs Removal (No Collateral Breakage):**
   - All Drive client code, Drive routes (`/api/settings/drive-folders` plus Drive sync/export handlers in `profile_docs.rs`, `profile.rs`, `tailor.rs`), the `drive` field on `AppState`, `DriveClient`, Drive scopes in `DEFAULT_GOOGLE_SCOPES`, `DriveFoldersCard`, `GoogleShortcuts`, and `Kind::Doc` exports are removed cleanly.
   - Connected Google OAuth email lookup (`auth.rs::fetch_account_email`), Gmail/Calendar sync, `outside_writes.rs` (`Kind::Draft`, `Kind::Event`), and `confirm.rs` continue compiling and passing tests untouched until EVO-27b.
5. **Security & Design Contracts:**
   - `UntrustedMarkdown` remains the sole renderer for external job/email content; `no-html-sinks.test.ts` passes cleanly.
   - `APP_CSP` runs cleanly with `trusted-types editor-paste` (or documented fallback if Safari/Chromium surfaces an uninterceptable sink) without CSP violation reports during typing, formatting, pasting, or printing.
   - `uiContract.test.ts`, `tokenContrast.test.ts`, and `uiCopy.test.ts` pass across all 5 accent presets and light/dark schemes.
   - Rust (`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`), Web (`npm run typecheck`, `npm test`, `npm run build`), and E2E (`playwright`) pass on the modified scope.

---

## Docs Impact

Update in the final verification/docs step of EVO-25:
- Create `docs/adr/ADR-009-built-in-live-docs-editor.md` and mark `docs/adr/ADR-004-app-and-drive-as-profile-source.md` as **Superseded by ADR-009**.
- Update `docs/architecture.md` (remove Google Drive/Docs from architecture map, document writable `DATA_DIR/profile/` + SQLite `tailor_runs` edited docs + `@media print` PDF flow).
- Update `docs/trust.md` (update CSP/Trusted Types editor policy, symlink/path confinement & UID `65532` write rules for `DATA_DIR/profile/`, remove Google Docs write boundary while preserving Gmail/Calendar note until EVO-27b).
- Update `docs/glossary.md` (add `Project doc digest`, update `Profile docs` / `Tailored document` definitions).
- Update `.env.example`, `README.md`, `project/evolution.md`, and `project/STATE.md`.
