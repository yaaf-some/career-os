# Troubleshooting access

| Symptom | Cause | Fix |
|---|---|---|
| Redirect loop / Access login every time | Session duration or cookie settings; clock skew | Check `session_duration`; private window; confirm the app's hostname matches the destination |
| **401** `missing access assertion` | Request did not pass through Access (wrong hostname, or Access app missing) | Run **Infra**: does the plan show drift? Confirm the hostname |
| **401** `invalid access assertion` | Wrong `ACCESS_AUD`/`ACCESS_TEAM_DOMAIN`, expired token | Re-run **Deploy**: it re-reads the AUD and team domain from Cloudflare and re-sets the Worker config |
| Access asks for a passkey or security key and none works | No device registered yet, or MFA methods not allowed in Access settings | Register at the prompt; confirm Biometrics and Security key are allowed under Zero Trust → Settings → Authentication ([bootstrap.md](bootstrap.md) 2b). Last resort: revert the policy's `mfa_config` in a PR and approve the Infra apply |
| **403** `identity not allowed` | Logged in with another email | Use the allowed identity, or update both the policy and `ALLOWED_EMAIL` |
| **503** `access not configured` | A required secret is missing (by design: fail closed) | Re-run **Deploy** (it sets the config); check the job log for 'not found: run the Infra workflow first' |
| **429/blocked** for 10 s | WAF burst limit | Wait; raise `rate_limit_requests` if legitimate |

Logs: `npx wrangler tail career-os` (`cf` has no live tail yet) (look for `access_denied` events with `status` and `reason`).
