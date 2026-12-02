# ADR-009: Built-in Live Docs Editor & Writable Profile/Project Docs

- **Status:** Accepted (2026-12-02, EVO-25). Supersedes [ADR-004](ADR-004-app-and-drive-as-profile-source.md).
- **Related:** [architecture.md](../architecture.md), [trust.md](../trust.md)

## Context

Under [ADR-004](ADR-004-app-and-drive-as-profile-source.md), candidate profile documents and tailored resumes/cover letters depended on Google Drive OAuth (`drive.file` and `drive.readonly`) and external Google Docs sync/export loops:
1. Tailoring failed when Google OAuth expired (7-day Testing mode token expiry) or when Drive output folders were unconfigured.
2. Live editing required context-switching out of Career OS into Google Docs, with unidirectional export and fragile leftover-doc recovery.
3. `DATA_DIR` was mounted `:ro`, forcing edits to happen outside the app.

## Decision

1. **Writable confined disk store for profile & project documents:**
   - Mount `${DATA_DIR}:/data` read-write inside `docker-compose.yml` for UID `65532:65532`.
   - `crates/api/src/profile/store.rs` restricts edits strictly to `identity.md`, `experience.md`, `psych-and-vibe.md`, and `projects/<slug>.md` (`^[a-z0-9][a-z0-9_-]{0,79}$`), rejecting `targeting.yml`, `skills.yml`, path traversal, and any symlink path segment (`409 SYMLINK_REJECTED`).
   - Preserves existing YAML frontmatter verbatim unless explicitly updated, enforces SHA-256 optimistic concurrency (`409 DOC_CONFLICT` with current disk content & hash for interactive recovery against `claude`/`agy`/`git` edits), and probes actual writability (`409 DOCS_READ_ONLY` when read-only).
   - Stores local project AI digests in SQLite `project_doc_digests` (`0013_live_docs_editor.sql`) keyed by `slug` + `source_sha256` instead of Drive IDs.
   - Surfaces any non-matching pre-EVO-25 SQLite `profile_docs` row as `legacy_sqlite_override` for explicit user promotion or dismissal (`DELETE /api/profile/docs/{key}/legacy`).

2. **SQLite-persisted tailored & manual document versions (`tailor_runs`):**
   - Migration `0013_live_docs_editor.sql` adds `edited_resume_md`, `edited_cover_letter_md`, and `updated_at` to `tailor_runs`.
   - `resume_md` / `cover_letter_md` remain immutable AI-generated (or initial manual) snapshots; edits write to `edited_*`, preserving one-click **Revert to AI draft** and hallucination-check traceability (`grounding_flags_json` rendered in `ReviewCard`).
   - Adds `POST /api/jobs/{id}/versions` (blank, profile-seeded, or duplicated manual versions), `PATCH /api/jobs/{id}/tailor/{run_id}`, and `DELETE /api/jobs/{id}/tailor/{run_id}`.

3. **Built-in Lexical editor & zero-dependency `@media print` PDF export:**
   - Lazy-loads MIT-licensed Lexical (`0.53.0`) inside `web/src/components/ui/RichTextEditor.tsx` with instant switching between **Rich text** and **Markdown** (`TRANSFORMERS` minus `@lexical/code`), tactile `min-h-control-sm` toolbar buttons (44px touch floor under `pointer: coarse`), and `16px` mobile `[contenteditable="true"]` sizing.
   - Enforces CSP `require-trusted-types-for 'script'; trusted-types editor-paste` in `security_headers.rs`, sanitizing rich HTML clipboard paste via a named `'editor-paste'` Trusted Types policy + `DOMParser` DOM tree scrub + Lexical `$generateNodesFromDOM` without adding any `innerHTML` or `dangerouslySetInnerHTML` sinks (`no-html-sinks.test.ts` stays clean, and `UntrustedMarkdown` remains isolated for job postings and emails). Verified clean with zero `/api/csp-report` violations in Chromium E2E (`e2e/specs/unit-4-documents.spec.ts`).
   - `PrintDocument.tsx` portals structured React JSX synchronously into `#print-root` via `flushSync` before calling `window.print()` directly inside click handlers for macOS/iOS Safari PWA PDF export.

4. **Selective Google Drive removal:**
   - Removes Drive client, sync, routes, scopes (`drive.file`, `drive.readonly`), `Kind::Doc` quota enforcement, `DriveFoldersCard`, and `GoogleShortcuts`.
   - Updates `fetch_account_email` to use Google OIDC `userinfo`.
   - Retains shared Google OAuth, Gmail drafts (`Kind::Draft`), and Calendar events (`Kind::Event`) intact until EVO-27b.

## Consequences

- Candidate profiles, project write-ups, AI tailoring, live editing, and PDF printing work 100% locally offline without Google Drive.
- Disk edits remain immediately visible to host tools (`git diff`, `claude`, `agy`), while `DOC_CONFLICT` protects against silent overwrites.
- Because Lexical runs completely in-browser with clean Markdown storage, server containers need no Chromium or TeX PDF runtime.
