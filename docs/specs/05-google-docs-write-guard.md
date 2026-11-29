# Career-OS — Google Docs Write-Protection & Feedback-Loop Fix Spec

**Problem:** Tailscale VPN is currently the only perimeter; stray clicks, retries, or cross-tab CSRF can fire unguarded Google Docs write calls into private Drive, and `career-os` reads Drive back in (creating a self-poisoning feedback loop).

## 1\. 5-Layer Defense-in-Depth Controls

1. **Least-Privilege OAuth Scope & Folder Pinning:**  
   - Downgrade Google OAuth scope from broad Drive/Docs scopes to non-sensitive [`https://www.googleapis.com/auth/drive.file`](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) ([Docs API scopes](https://developers.google.com/workspace/docs/api/auth)).  
   - Require `GOOGLE_EXPORT_FOLDER_ID` in `.env` and pass `parents: [GOOGLE_EXPORT_FOLDER_ID]` on every create call—never write to Drive root.  
2. **Break the Read/Write Feedback Loop:**  
   - Keep candidate source-of-truth read-only (local `DATA_DIR` `:ro` mount or separate read-only folder).  
   - Stamp every app-created doc with `appProperties: { "created_by": "career-os", "job_id": "<id>" }`, and explicitly exclude `appProperties has { key='created_by' and value='career-os' }` in every Drive read/search query.  
3. **Stop Accidental Clicks & Duplicate Spam:**  
   - **Two-step UI modal:** Clicking "Export to Google Docs" opens a `@base-ui/react` confirmation dialog showing doc title, target folder, and preview—requiring an explicit **"Confirm Export"** click.  
   - **SQLite idempotency:** Store `google_doc_id` per `(job_id, doc_type)` in SQLite; if present, open/update the existing doc instead of creating a duplicate.  
4. **Harden Axum Mutating Endpoints:**  
   - Never mutate on `GET`. Require `POST` \+ `Content-Type: application/json`, strict `Origin` header validation matching `https://career.example.com` (or configured `ts.net` origin), and custom header `X-CareerOS-Confirm: true` (forces CORS preflight, blocking simple CSRF).  
   - Add `GOOGLE_WRITES_ENABLED=false` (read-only default kill switch), an Axum rate limit (max **5 Google Doc creations/hour**), and an `external_writes_log` audit table in SQLite.  
5. **Step-Up Gate for External Mutations:**  
   - Require a short-lived (15-min) `HttpOnly; SameSite=Strict` Write-Unlock session cookie (passphrase/TOTP/Passkey) for Google Docs/Gmail mutations; default `READ_ONLY_DEMO=true` for non-owner sessions.

## 2\. Drop-In Agent Implementation Prompt

```
Read docs/specs/05-google-docs-write-guard.md.
1. Inspect existing Google OAuth, Drive/Docs client, Axum routes, SQLite schema, and React export triggers.
2. Propose a file-by-file plan before editing.
3. Implement:
   - GOOGLE_WRITES_ENABLED (default false) kill switch + 5/hour rate limit + Origin & X-CareerOS-Confirm: true Axum middleware on all Google write routes.
   - GOOGLE_EXPORT_FOLDER_ID folder pinning + appProperties.created_by="career-os" tagging + read-query exclusion filter.
   - SQLite google_doc_id idempotency per (job_id, doc_type) + external_writes_log audit table.
   - Base UI two-step confirmation preview modal before firing POST.
   - Update OAuth scope config docs to https://www.googleapis.com/auth/drive.file.
4. Run cargo test --workspace and web/ npm run typecheck && npm run build; report exact verification output.
```

