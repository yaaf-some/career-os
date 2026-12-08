# Legacy EVO and JOB ids

Read-only history. Live work is named by **slug** only (see `project/INDEX.md` and `project/queue.json`). Do not create new EVO or JOB ids. Do not load this file into active task context.

Each row is the archived folder that holds the old ticket, plan or change record. Open the folder for detail; this table does not restate it.

## Tickets (`project/archive/tickets/`)

| Legacy id | Archived folder | Slug it became (if any) |
|---|---|---|
| EVO-04 | `tickets/EVO-04-tailnet-edge` | `tailnet-edge` (done, `project/archive/tasks/tailnet-edge`) |
| EVO-08 | `tickets/EVO-08-rust-scanner-cutover` | `rust-scanner-cutover` (done) |
| EVO-10c | `tickets/EVO-10c-ai-bench-routing` | `ai-bench-routing` (ready) |
| EVO-11 | `tickets/EVO-11-fit-gates-rubric` | `fit-*` tasks (done) |
| EVO-15 | `tickets/EVO-15-application-studio` | cut |
| EVO-17 | `tickets/EVO-17-test-pyramid` | closed by right-sizing, not migrated |
| EVO-18 | `tickets/EVO-18-discovery` | `ai-discovery` (ready) |
| EVO-19 | `tickets/EVO-19-suggestions-loop` | deferred |
| EVO-20 | `tickets/EVO-20-candidate-interview` | cut |
| EVO-21 | `tickets/EVO-21-company-scout` | cut |
| EVO-27b | `tickets/EVO-27b-google-teardown` | `google-teardown` (done) |
| EVO-28 | `tickets/EVO-28-hybrid-ai-backend` | cut |
| EVO-32 | `tickets/EVO-32-mobile-polish` | cut |

## Changes (`project/archive/changes/`)

| Legacy id | Archived folder |
|---|---|
| EVO-3 | `changes/EVO-3-auth-header` |
| EVO-6 | `changes/EVO-6-litestream-garage` |
| EVO-7 | `changes/EVO-7-lean-scanner` |
| EVO-12 | `changes/EVO-12-design-tokens` |
| EVO-16 | `changes/EVO-16-csp-trusted-types` |
| EVO-22 | `changes/EVO-22-tactile-redesign` |
| EVO-25 | `changes/EVO-25-live-docs-editor` |
| EVO-26 | `changes/EVO-26-radicale-caldav` |
| EVO-27 | `changes/EVO-27-imap-apple-alerting` |
| EVO-29 | `changes/EVO-29-onboarding` |
| EVO-30 | `changes/EVO-30-local-ci` |
| EVO-31 | `changes/EVO-31-rustical-caldav` |
| JOB-5 | `changes/JOB-5-ai-bridge` |
| JOB-6 | `changes/JOB-6-live-google-sync` |
| JOB-7 | `changes/JOB-7-mac-mini-cutover` |
| JOB-8 | `changes/JOB-8-profile-scoring-drive-sync` |
| JOB-9 | `changes/JOB-9-auto-ai-routing` |
| JOB-10 | `changes/JOB-10-calm-native-ui` |
| JOB-11 | `changes/JOB-11-hardening-followups` |
| JOB-12 | `changes/JOB-12-tailor-google-docs` (dead since the EVO reset) |
| JOB-13 | `changes/JOB-13-fix-basics` (dead since the EVO reset) |
| JOB-14 | `changes/JOB-14-job-workspace` |
| JOB-15 | `changes/JOB-15-access-guard` (dead since the EVO reset) |
| JOB-16 | `changes/JOB-16-google-write-guard` (dead since the EVO reset) |

## Ids with no folder

Named in the archived roadmap but never given their own folder: EVO-1, EVO-2, EVO-5, EVO-9, EVO-10 (split into 10a and 10c), EVO-13, EVO-14, EVO-19 (see its ticket), EVO-33. Treat them as closed.
