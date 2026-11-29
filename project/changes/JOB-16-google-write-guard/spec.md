# JOB-16: Google write guard (evolution phase 0)

**Status:** Approved (2026-11-29; owner accepted the proposed answers: keep `drive.readonly`, per-request idempotency key, no step-up unlock in phase 0)
**Linear:** none yet (local id; Linear's `JOB` team ends at `JOB-7`)
**Source blueprint:** `docs/specs/05-google-docs-write-guard.md` (untracked; see Hygiene)

## Problem

The blueprint asks for five layers of protection around Google writes. JOB-12 and JOB-15 already built most of them. These gaps remain:

1. **No kill switch.** Nothing turns off every Google write at once. The per-kind daily limits (`OUTSIDE_WRITE_LIMIT_*=0`) can, but only one kind at a time and not for onboarding's folder create.
2. **No hourly cap.** Docs are limited to 12 a day. A burst of retries can still make 12 Docs in a minute.
3. **Non-browser clients skip the cross-site check.** `middleware/csrf.rs` allows any write that has no `Origin` and no `Sec-Fetch-Site`, so a plain `curl` from the Mac (or anything that can reach the port with the login header) can create a Doc. Google write routes don't require a confirm header or a JSON body.
4. **Docs can land in the Drive root.** `DriveClient::create_google_doc_from_html` takes `Option<&str>` for the folder, and `None` writes to the top of My Drive. Tailor and Move to Google Docs both pass `None` when no output folder is set. The tailor dialog says so.
5. **App-made files aren't tagged.** Created files carry no `appProperties`, and the projects-folder sync (`state.rs` `sync_project_docs`) excludes only linked profile Docs. If someone moves a tailored Doc into the projects folder, it's read back into prompts as the owner's own report. That's the feedback loop.
6. **Double-click and retry duplicates.** A tailor request that is retried, or a confirm that fires twice, creates a second pair of Docs.

## Already covered (no work)

| Blueprint item | Where it already is |
|---|---|
| `drive.file` scope for creating files | `integrations/google_auth.rs` (JOB-12) |
| Candidate source read-only | `DATA_DIR` mounted `:ro` |
| Confirm dialog before Docs and events | Tailor, Move to Google Docs, onboarding Docs, Calendar (JOB-15 PR B) |
| `external_writes_log` audit table | `outside_writes` table, one per user database, listed in Settings (JOB-15). No new table. |
| No mutation on `GET` | Checked: no `GET` route writes outside. The OAuth callback is the accepted exception, gated by a one-time state. |
| Origin validation | `middleware/csrf.rs` checks `Origin` against `CAREER_OS_CORS_ORIGIN` or the host, and prefers `Sec-Fetch-Site` |
| Output folder never equals projects folder | `users.rs` overlay drops it; folder settings refuse it (JOB-15) |

## Goals

- **Kill switch:** `GOOGLE_WRITES_ENABLED`, default `false`. While it is off, every Google write (Docs, Gmail drafts, Calendar events, onboarding's folder create) is refused with `403 GOOGLE_WRITES_DISABLED`. The refusal happens before a row is reserved, so no limit is used up and no Google call is made. Linear is not Google and isn't covered.
- **Hourly cap:** at most `OUTSIDE_WRITE_HOURLY_DOCS` (default `5`) Docs per user per rolling hour, in addition to the daily limit. It lives in the existing reservation, with the same `429 OUTSIDE_WRITE_LIMIT` and a message saying when it frees up.
- **Confirm header:** Google write routes require `X-CareerOS-Confirm: true` and `Content-Type: application/json`. Otherwise they return `428 CONFIRM_REQUIRED` with zero upstream calls. A custom header forces a CORS preflight, so a cross-site form can't send it. The web app sends it only from a dialog's confirm action. The rest of the API is unchanged.
- **Folder pinning:** the Doc create function takes a required folder. With no output folder set, Doc writes return `409 OUTPUT_FOLDER_REQUIRED` and point to Settings → Connections. Nothing is written to the Drive root.
- **Tagging:** every file the app creates (Docs and the onboarding folder) gets `appProperties: { created_by: "career-os", doc_type: "<resume|cover|profile|folder>", job_id: "<id>" }` (no `job_id` when there isn't one).
- **Read exclusion:** the projects-folder listing adds a Drive query clause that drops files tagged `created_by=career-os`. Older untagged tailored Docs are also dropped by ID (`drive_artifacts`). Profile Docs are already dropped by ID. Nothing is backfilled in Drive.
- **Idempotency:** a write request may carry `Idempotency-Key` (a UUID the web makes once per confirm). The same key inside 24 hours returns the first result instead of writing again. A retried or double-fired confirm makes no second Doc. See Question 2.

## Non-Goals

- **Step-up write unlock (blueprint layer 5):** a passphrase, TOTP or passkey cookie, and `READ_ONLY_DEMO` for non-owners. It isn't in the blueprint's own implementation list, and it conflicts with JOB-15, where household users write to their own Google. See Question 3.
- **Dropping `drive.readonly`.** The blueprint says `drive.file` only, but projects-folder sync needs `drive.readonly`. Dropping it would break project reports and force re-consent, which goes against JOB-12 ("zero re-consent") and JOB-15 ("no new scopes"). The scope list stays as it is, and `docs/trust.md` says why. See Question 1.
- **A hardcoded production origin.** The blueprint names a public domain, which belongs to phase 1 (edge). This change uses the configured `CAREER_OS_CORS_ORIGIN`.
- **One Doc per `(job_id, doc_type)` that gets updated in place.** Tailor runs are versions, and each run is meant to make new Docs. See Question 2.
- Linear writes, Gmail sending, any refactor outside the Google write paths.

## Owner questions

1. **Scope:** keep `drive.readonly` for projects-folder sync? (Proposed: yes.)
2. **Duplicates:** use a per-request idempotency key, so retries and double clicks make nothing new but a deliberate re-tailor still makes a new version? Or reuse one Doc per job and type, which replaces tailor versions? (Proposed: the key.)
3. **Step-up unlock:** leave it out of phase 0? (Proposed: yes. Revisit with the phase 1 edge work, when the app gets a public hostname.)

## Design

- **Config** (`config.rs`): `google_writes_enabled: bool` from `GOOGLE_WRITES_ENABLED` (only `true` turns it on), and `outside_write_limits.docs_hourly` from `OUTSIDE_WRITE_HOURLY_DOCS`.
- **Guard** (`outside_writes.rs`): `begin` checks the kill switch for Google kinds first, then the hourly window for `Doc`, then the daily window. Onboarding's `create_folder` calls a small `ensure_google_writes(state)` because folders aren't counted.
- **Confirm extractor** (new `middleware/confirm.rs`): an Axum extractor `Confirmed`, added to the handlers that write to Google: tailor, profile Docs move, onboarding folder and profile-template Docs, comms draft and event. A missing header or wrong content type returns `428 CONFIRM_REQUIRED`. It goes on the handlers rather than on a router layer, so the list of guarded routes stays in the code next to each write.
- **Idempotency:** a new migration `0010_write_idempotency.sql` adds `idempotency_key TEXT` plus a unique index on `(kind, idempotency_key)` to `outside_writes`. A repeated key returns the stored `target_id`/`target_url` (tailor returns the stored run).
- **Drive client** (`integrations/drive.rs`): `create_google_doc_from_html(token, title, folder: &str, html, tags: &AppTags)` and `create_folder(..., tags)` write `appProperties`. `list_files_in_folder` gains the exclusion clause. The exact negated `appProperties has { ... }` syntax is checked against the Drive query docs and asserted in a fake-Drive test.
- **Web:** `ConfirmDialog` confirm actions send `X-CareerOS-Confirm: true` and a fresh `Idempotency-Key`. Dialogs show the target folder by name or link instead of "or the top of My Drive". A missing output folder disables the Google buttons and links to Settings. New messages for `GOOGLE_WRITES_DISABLED`, `CONFIRM_REQUIRED` and `OUTPUT_FOLDER_REQUIRED`.

## Acceptance Criteria

- [x] With `GOOGLE_WRITES_ENABLED` unset or `false`, each Google write returns `403 GOOGLE_WRITES_DISABLED`, saves no `outside_writes` row and makes zero calls to fake Google.
- [x] A sixth Doc inside an hour returns `429` with zero upstream calls. Tailor with one hourly Doc left is refused before either Doc is made.
- [x] A Google write without `X-CareerOS-Confirm: true`, or without a JSON content type, returns `428` with zero upstream calls. Non-Google writes are unaffected.
- [x] With no output folder, Doc writes return `409 OUTPUT_FOLDER_REQUIRED`. No code path can create a Doc without `parents`.
- [x] Every create body sent to fake Drive has `parents` and `appProperties.created_by = "career-os"`.
- [x] The projects-folder sync asks Drive for `appProperties` and drops tagged files, and a tagged or `drive_artifacts` Doc placed in the projects folder isn't stored in `project_docs`.
- [x] The same `Idempotency-Key` sent twice creates one write; the second request gets `409 ALREADY_WRITTEN` naming the first write's links.
- [x] Playwright: cancelling sends nothing; a write without the header gets `428`; confirming sends the header and a key. (Kill switch and hourly cap: Rust tests only; see below.)
- [ ] Full Rust, web, scanner (if touched) and e2e checks pass, and `CI Gate` is green. (Local checks: see the plan. CI not run: no PR yet.)

## Changes made during implementation (2026-11-29)

- **Read exclusion is done after listing, not in the Drive query.** The Drive docs show `not` and `appProperties has { ... }` separately, but never together. So the listing asks for `appProperties` and the app drops tagged files itself. This works whatever the query grammar accepts.
- **A repeated key is refused, not replayed.** It gets `409 ALREADY_WRITTEN`, and the message names the first write's links (or says it is still running). Nothing new is created.
- **The confirm header is checked per handler.** Handlers call `Confirm::require()` before their Google step, because a Gmail draft saved only locally needs no confirm. Any body must be JSON; an empty body is allowed (the onboarding folder create has none).
- **The web makes one key per confirm dialog** (tailor, Calendar), when the dialog opens. A failed write can be retried with the same key; only running or done writes block it.
- **A confirmed Gmail draft is saved locally before the guard**, as JOB-15 intended, so the kill switch or a missing header never loses the text.
- **`docker-compose.yml` is unchanged.** `GOOGLE_WRITES_ENABLED` reaches the app through `env_file` like the limits do. An `environment:` default would override the live `.env`.
- **Profile Docs moves don't use a key.** A repeat finds each file already linked, under the existing write lock.
- **Dialogs don't name the folder.** They say Docs go to the output folder and never to the top of My Drive. A missing folder is refused by the server with a message that says where to set it, and the onboarding Docs button is disabled until a folder is chosen.
- **The folder check runs right after the Google token check.** Google is the first setup step, so someone with neither is told to connect Google first. Both checks still come before any AI or Drive call.
- **What e2e covers:** the confirm header (`428` without it; the tailor confirm sends the header and a key). The missing-folder refusal is covered by Rust tests, because e2e has no Google connection and stops at that check first. The kill switch, hourly cap, repeat key and tagging are covered by Rust tests, because e2e has no Google connection.

## EVO-2 rework (2026-11-29, owner-approved)

JOB-16 became `EVO-2` in the evolution roadmap (`project/evolution.md`). Two additions before shipping:

- **Client header on every write.** `middleware/csrf.rs` refuses any non-`GET` request without `X-CareerOS-Client`. The web client sends it on every request; Rust tests use `crate::test_client()`; Playwright sends it through `extraHTTPHeaders`. This closes the gap where a request with no `Origin` and no `Sec-Fetch-Site` passed. `X-CareerOS-Confirm` stays on Google writes only: it says the user confirmed, the client header says the request came from the app.
- **Folder name in dialogs.** `GET /api/settings/drive-folders` returns `output_folder_name` (Drive lookup, cached in `settings` by folder id; any failure leaves it out). The tailor dialog and the profile Docs move dialog name the folder.
- Moved to later tickets: content preview and one Doc per (job, doc type) go to the Application Studio (EVO-15); step-up unlock becomes a passkey after the domain move (EVO-5).

## Docs Impact

- `docs/trust.md`: kill switch, hourly cap, confirm header, folder pinning, tagging and read exclusion, and why `drive.readonly` stays.
- `docs/architecture.md`: the guard order (kill switch → hourly → daily → write) and the new error codes.
- `.env.example`: `GOOGLE_WRITES_ENABLED=false`, `OUTSIDE_WRITE_HOURLY_DOCS=5` (compose passes them through `env_file`).
- **Deploy note:** the live `.env` must set `GOOGLE_WRITES_ENABLED=true`, or the owner's Google writes stop after deploy. An output folder must be set for the admin, or Docs are refused.

## Hygiene (blocks any commit of the blueprint files)

- `docs/specs/*.md`, the mockup file names and `.agents/skills/career-os-evolution/SKILL.md` contain the owner's personal domain. They are untracked and must be scrubbed to placeholders before they are committed.
- The stray file `0` at the repo root holds `tailscale status` output. Never commit it. Delete it only with the owner's OK.
