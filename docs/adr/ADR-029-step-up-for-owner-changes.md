# ADR-029: A strict style CSP now, and a passkey step-up for owner changes (proposed)

- **Status:** part 1 accepted with its PR; part 2 accepted by the owner 2026-12-15, option A (Access does it). Sealing a letter approves documents, so it asks for the passkey too. Part 2 stage 1, the test path, built in #459's first PR; stage 2, the owner-change routes, waits for the test to pass in the installed iPhone app
- **Builds on:** `docs/trust.md` (Access, then the Worker re-verifies), `infra/access.tf` (passkey as a second factor at login)

## Context
The login is already strong: Access asks for the emailed one-time PIN and then a passkey or security key (`mfa_config` in `infra/access.tf`). What follows the login is long. `session_duration` is 12 hours for the app, its passkey session and the App Launcher. For those 12 hours, anyone holding the unlocked phone or the session cookie has every owner right, the ones that change what the app writes about the owner included.

Separately, the CSP allowed `style-src 'unsafe-inline'`. Injected markup that slipped past React could then restyle the page, for example to hide or fake a control.

## Decision

### Part 1, in this PR: no inline style
1. `style-src 'self'`, with no `'unsafe-inline'` (`worker/src/csp.ts`). The app's inline styles only set CSS custom properties from React, and React applies them through the CSSOM, which a CSP does not govern. `index.html` has no `style` attribute or `<style>` element, and `no-html-sinks.test.ts` keeps it that way.
2. The e2e suite runs under the production policy: `vite preview` sends the same header (`web/vite.config.ts`), and every e2e test fails on a console error, which is where a CSP violation shows. A new inline style that the policy would refuse fails CI, in WebKit and in Chromium.

### Part 2, proposed: ask for the passkey again before owner changes
Which actions: the ones that change what the app writes or sends for the owner, and the one that takes the owner's data out.

| Action | Route |
|---|---|
| Retire a fact | `POST /api/facts/:id/retire` |
| Change tailoring or CV templates and settings | `PUT /api/tailor/templates`, `PUT /api/tailor/settings`, `PUT /api/tailor/cv/templates`, `PUT /api/tailor/cv/settings` |
| Approve a draft or a CV | `POST /api/jobs/:id/draft/approve`, `POST /api/jobs/:id/cv/approve` |

A passkey confirmed in the last 5 minutes covers them all. Reading, deciding on jobs and the tracker stay as they are, because asking for a passkey on every tap would train the owner to tap through it.

Two ways to build it:

- **A. Access does it (recommended).** A second Access application on the same hostname, scoped to those paths, with a 5-minute session and the same passkey policy. When its session has lapsed, Access asks for the passkey before the request reaches the Worker. The Worker gains nothing new to keep secret and the repo gains no dependency. The Worker would also refuse those routes unless the assertion's audience is the step-up application's, so a mis-scoped path cannot skip it.
  - Costs: an Access change (`infra/access.tf`, the owner's call). The SPA has to handle the lapsed case: a `fetch` to a path whose Access session has lapsed gets a redirect to the login instead of JSON, so the SPA catches it and opens a small step-up page under the scoped path in a top-level navigation, then returns.
  - To check first, on one test path: how path-scoped applications match `/api/...` routes on this hostname, and that the passkey prompt and the return work inside the installed iPhone app (standalone mode), not only in Safari.
- **B. The Worker does it.** The Worker sends a WebAuthn challenge, the browser answers with `navigator.credentials.get`, and the Worker checks the signature against a public key it stores, then sets a 5-minute step-up cookie tied to the Access session.
  - Costs: a WebAuthn verification library (a new dependency; parsing CBOR and COSE keys by hand is not acceptable), a D1 table for credentials, a way to register the passkey and a way to recover when it is lost. More code that guards the owner's data lives in this repo.

Stage 1, the test path (#459):
- `infra/step_up.tf` adds the Access app `career-os-step-up` on `<hostname>/api/step-up` with the owner's passkey policy and a 5-minute session. Access gives a more specific path app precedence and it inherits nothing from the broader app, so it carries its own policy; `path_cookie_attribute` scopes its cookie to that path.
- The release reads the app's audience by name and gives it to the Worker as `ACCESS_AUD_STEPUP` (`deploy.yml`). Like the release app's audience it is not secret; it is masked only to keep it out of logs.
- `access.ts` accepts that audience for the owner alone (never a service token) and marks the request `stepUp`. `/api/step-up` is owner-only. A request without the step-up audience is never marked, so a missing or mis-scoped app reads as "not asked", never as a pass.
- `GET /api/step-up/check` changes nothing and redirects to `/?step-up=passed` or `/?step-up=not-asked`. Usage has a "Test the passkey check" button that opens it as a top-level navigation and shows the result.
- Stage 2 adds the routes in the table to the step-up app and has the Worker refuse them without `stepUp`, and only after the owner sees "passed" in the installed iPhone app.

Shorter sessions, also proposed, as an Access change: the App Launcher only enrolls devices, so its session can be 1 hour instead of 12. The app's own session can stay at 12 hours once step-up guards the changes above.

## Consequences
- (+) Part 1: injected markup can no longer restyle the page, and CI proves the policy holds on every PR.
- (+) Part 2: a found phone or a copied cookie can read, but cannot change what the app writes for the owner without the passkey.
- (−) Part 2 adds one passkey prompt to the first owner change in any 5 minutes.
- (−) Option A depends on how Access handles path-scoped applications in the installed app. That is why it starts with one test path.
- Not done here: the Access changes. They wait for the owner, as `AGENTS.md` requires for Access policy changes.
