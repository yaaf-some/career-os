# ADR-023: Documents live in the app; export is the way out

- **Status:** accepted, 2026-12-09
- **Builds on:** ADR-020 (D1 and R2 are the source of truth, personal data never in git), ADR-019 (cloud-session-first), ADR-022 (claims need cited facts)

## Context
The earlier system kept documents in a consumer cloud-drive folder. A drive folder has no server-side API a Worker or cloud session can use, so anything that lives only there is invisible to the cloud-first setup, and it pulls project work back to a desktop. The owner still needs to manage, edit and export documents.

## Decision
1. **Documents live in the app.** Prose (profile, drafts, case studies, notes) is Markdown in R2; structured facts, rules and metadata are rows in D1. Every save is a new append-only version; nothing is overwritten.
2. **Editing is in the PWA.** A Markdown editor that checks fact citations as the text changes (ADR-022). It works on a phone and offline for reading.
3. **Export is a feature, not a folder.** Each document exports as Markdown, PDF or DOCX, and one action exports everything as a zip, which is the portable backup. A scheduled backup copies R2 and a D1 export to a separate R2 prefix. Rendering PDF and DOCX is CPU-heavy, so do not render inside the request path. For PDF, call the Browser Run PDF action (free within its daily browser-time limit; Kitesurf or Chromium, chosen by testing on a real CV layout, see the verified limits digest). For DOCX, generate in the browser or as queued work, and verify the limits before choosing. **Amended 2026-12-10:** both formats render in the browser instead, PDF with pdfmake and DOCX with docx.js (both MIT, lazy-loaded), from one shared document model; Browser Run stays the fallback if print-CSS typography is ever needed. Evidence and the rejected options (Typst WASM, server tools, a document server): `docs/research/2026-12-document-export.md`.
4. **No external drive is a dependency.** A Google Drive "send to Drive" edge is deferred until a real need appears (sharing a draft, say). It would use the narrow `drive.file` scope, never be the source of truth, and needs an owner-created OAuth client, so it gets its own ADR then.
5. **Light Apple and Google touchpoints that need no file sync:** a read-only calendar feed (ICS) for interviews and follow-ups; a capture action (an Apple Shortcut, say) that posts a job URL to the API with an Access service token, once that token's free-plan status is verified. Email stays untouched.
6. **Migration:** the earlier folder stays the import source until the import endpoint exists. After the one-time import and a verified export round trip, it is archived and no longer used.

## Consequences
- (+) One home for documents that cloud sessions, the Worker and the owner can all reach, with history and checked citations.
- (+) No new credentials or third-party copies of personal data.
- (−) The editor and export are real work before the app can replace the folder.
- (−) Offline editing is out of scope for now; offline reading only.
