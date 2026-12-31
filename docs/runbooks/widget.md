# Home and lock-screen widget (Scriptable)

**Status: UNVERIFIED on a device.** The script is checked for syntax only. Run the steps below once on an iPhone and record what you see before relying on it.

## When
You want the Today briefing on the home screen or lock screen of your iPhone, read from the same API as the web app.

## Preconditions
- The Access service token `career-os-widget` exists and its client ID and secret are in your hands. The owner creates it in the steps in [secrets.md](secrets.md), "Service tokens". Never create or print a token here.
- The app is live at your host (the placeholder below is `career.example.com`).
- Scriptable is installed from the App Store.

It is the widget role: it may only `GET /api/today` (and `/healthz`). It cannot read jobs, facts or anything else.

## Steps

### 1. Paste the script
1. Open Scriptable and tap **+** to make a script. Name it `Waterline`. If you already have the script named `Career OS`, keep that name and update the script contents in place.
2. Delete the default text. Paste the whole content of `widget/today.js` from the repository.
3. Tap **Done**.

### 2. Set the three Keychain values
Run the script once inside the app (play button). It will say which value is missing. Add each one with a small helper script, or set them in a second script:

```js
// Run once, then delete this script. Replace the placeholders with your own values.
Keychain.set("careeros.host", "career.example.com");
Keychain.set("careeros.clientId", "<client ID from the token file>");
Keychain.set("careeros.clientSecret", "<client secret from the token file>");
```

- `careeros.host` is the hostname only, with no `https://` and no trailing slash.
- The client ID and secret come from the token file the owner made (secrets.md, step 4). Paste them, then delete that file. Do not put them in notes, messages or a screenshot.
- **Delete this helper script afterwards**, so the values are not sitting in plain text in a script.

### 3. Add the widget
1. Long-press the home screen, tap **+**, search **Scriptable**.
2. Pick a size: **Small** or **Medium**. Tap **Add Widget**.
3. Long-press the new widget, **Edit Widget**, and set **Script** to `Waterline` (or the existing `Career OS` script). Leave **When Interacting** as **Run Script**.
4. For the lock screen: long-press the lock screen, **Customize**, the widget area, and add Scriptable. Circular, rectangular and inline sizes are supported.

Tapping the widget opens the web app at your host.

### 4. Check it
Open the script in the app and tap play. You should see counts that match `GET /api/today` (the web app no longer has a Today screen).

## Verify
- The widget shows **N openings waiting** and **N follow-ups due**, with the time it was updated. Compare with the web app.
- Turn on airplane mode and refresh: the widget shows `Offline or cannot reach the server.`, not stale numbers. Turn it off again.

## What the widget shows
Only what `GET /api/today` returns (`apps/worker/src/routes/today.ts`):
- The count of openings waiting for a decision (`openingsTotal`).
- The count of follow-ups due within a day, and how many are overdue.
- Medium size: up to two follow-ups and two openings, by company and title.
- When the daily key check has lines (`credentials`, [secrets.md](secrets.md)): the medium size shows the first one, the small and rectangular sizes show how many keys need you. An older Worker without that field still works.

Nothing else is invented. If the briefing is empty, the medium widget says so.

## Troubleshooting

Each failure shows one line in the widget. Find the line and do what it says.

| The widget says | Cause | Fix |
|---|---|---|
| `Keychain has no careeros.host.` (or `…clientId`, `…clientSecret`) | A value was never set, or was deleted | Repeat step 2 for the named key |
| `Token refused (HTTP 401).` or `(HTTP 403).` | Access did not accept the token: wrong client ID or secret, the token was revoked, or it expired (one year) | Check the two values against the token file. If they match, the owner rotates the token (`refresh`, secrets.md) and you paste the new secret. Revoked tokens cannot be restored |
| `Server not configured (HTTP 503).` | The Worker has no Access settings or service-client map. This is the owner's deploy, not your device | Tell the owner. Runbook: [access-troubleshooting.md](access-troubleshooting.md) |
| `Offline or cannot reach the server.` | No network, a wrong host, or the request timed out (15 seconds) | Check the connection, then check `careeros.host` has no `https://` and no typo |
| `Server error (HTTP nnn).` | The Worker answered with an unexpected status | Open the web app. If it fails there too, see [deploy.md](deploy.md) |
| `Unexpected response from the server.` | The body is not the Today shape (not JSON, or fields missing). Often a login page or a proxy page | Check the host is the app, not another site. If the app is right, the API changed: update `widget/today.js` with the route |
| `Widget failed to draw. Open the script to see why.` | A script error on the device | Open the script in the app, run it, and read the message |

The widget refreshes on iOS's schedule, not on demand. To refresh now, open the script in Scriptable and run it.

## Rollback
- Remove the widget from the home or lock screen.
- To cut the widget off completely, delete the `career-os-widget` token in Cloudflare. Access refuses it at once (secrets.md). Only the owner can do this.
- Deleting the three Keychain values in the helper script stops the widget without touching the server.
