# ADR-005: Household users, one database each

**Status:** Accepted (2026-11-29, JOB-15). PR A adds users, roles and per-user databases; PRs B and C add outside-write limits, the Household page and onboarding.

## Context

The app was built for one person. The tailnet login check was its only defense, and it allowed everything when `ALLOWED_TAILSCALE_USER` was unset. The owner wants other people in the household to use the app, each with their own data and their own Google account, and nobody seeing anyone else's data.

## Decision

- **Identity:** a Tailscale login (the `Tailscale-User-Login` header that `tailscale serve` adds) listed in the control database's `users` table. Since EVO-3 the header name is configurable (`AUTH_USER_HEADER`, same default) and the admin env is `ALLOWED_AUTH_USER` (old name still accepted). Roles are `admin` (exactly one) and `user`. Statuses are `invited`, `active` and `disabled`.
- **One SQLite database per user.** The control database (`career-os-control.db`, next to the main database) lists users and pending Google sign-ins. The admin's data is the existing `DATABASE_URL` file and `CAREER_OS_DATA_DIR`, so nothing is migrated. Each new user gets `users/<id>/data.db` and an empty `users/<id>/profile` folder in the same volume.
- **Per-request state:** the login middleware looks up the caller and attaches a state that holds only that user's pool, profile folder, settings and Drive folders. Handlers read it through `UserState`; a guard test keeps routes from reading the base state.
- **Personal env values belong to the admin:** `GOOGLE_DRIVE_*_FOLDER_ID`, `HOME_LOCATION_AREA`, `CAREER_OS_PROFILE_SUMMARY` and Linear apply to the admin only. Other users set their folders in their own settings. *Superseded in part by EVO-24: the Linear integration was removed, so the Linear item no longer applies.*
- **Google:** one Google Cloud OAuth app for everyone. Each user's tokens are stored in their own database. The OAuth `state` is tied to the user who asked for the connect URL, and the callback saves the token to that user, whatever the browser's login.
- **Adding a user takes admin steps outside the app:** invite them to the tailnet, and add their Google address as a test user in Google Cloud. Then the admin adds them in the app, and they finish onboarding.

## Why not one shared database with a `user_id` column

- About 250 queries would each need a user filter. Missing one leaks another person's data. With separate files, other users' data isn't in the same database.
- The live database would need a rewrite: ~30 tables gain a column, and unique keys (job, Gmail thread, Drive file) change.
- Separate files make removing or exporting a user one file.
- The cost: no sharing between users (each scans job boards on their own), and backups and migrations cover several files. The owner chose fully separate data.

## Consequences

- The app refuses to start without a real admin login, with a placeholder login, or in open mode (`CAREER_OS_AUTH_OPEN`, e2e/dev only) on a non-loopback bind. The first start records the admin; changing `ALLOWED_TAILSCALE_USER` later can't hand the data to someone else.
- Unknown logins get `403 NOT_A_USER`, disabled users `403 USER_DISABLED`, and invited users `409 ONBOARDING_REQUIRED` outside onboarding.
- The scheduler runs each job once per active user. One user's failure is logged by id and doesn't stop the others.
- Backups write the control database and one file per user.
- Any process on the host can still send the header to `127.0.0.1:8080`. That's accepted: the host is the owner's own machine.
