# ADR-035: Check the new version at its own address before it serves anyone

- **Status:** accepted, 2026-12-11 (the owner: build the check Cloudflare recommends; Bot Fight Mode stays on).
- **Amends:** the smoke test in `deploy.yml` (signed-in check moves from after promotion to before it).

## Context

Deploy's signed-in health check called the site's own hostname from a GitHub runner after promotion. Cloudflare's Bot Fight Mode (Free plan, on for the zone) challenged every runner request first: a 403 with `cf-mitigated: challenge`, logged as `bot_fight_mode` in Security Events, with nothing in the Access logs. So the check never reached Access or the Worker, and a broken release could only be caught by a visitor.

Free Bot Fight Mode cannot be skipped for one client; Cloudflare's answer for legitimate automation is to turn it off or move to Pro (Super Bot Fight Mode takes skip rules). The owner keeps it on.

Cloudflare's own documentation names Version URLs as the way to inspect one uploaded version before a production deployment: `wrangler versions upload --preview-alias <alias>` serves it at `<alias>-<worker>.<subdomain>.workers.dev`. That hostname is on Cloudflare's `workers.dev` zone, so the site zone's Bot Fight Mode does not apply there. Version URLs are public unless Access protects them.

## Decision

1. Deploy turns Version URLs on (workers.dev itself stays off) and uploads each version with the alias `release`.
2. Before promotion, Deploy checks `release-career-os.<subdomain>.workers.dev/healthz`: without a token it must be refused, and with Deploy's health token (`career-os-deploy-token`) it must answer 200 with the commit being shipped. A wrong answer from the new version fails the job and nothing is promoted. A refusal before the Worker (Access, a Cloudflare check), or a missing token or Access app, is a warning, because it says nothing about the new code.
3. An Access app, `career-os-release` (OpenTofu, `infra/access.tf`), guards that one hostname with a policy that lets in Deploy's token only. The account's `workers.dev` subdomain is a default in `infra/variables.tf`, since it is not a secret (it is in every `workers.dev` address and Deploy's log shows it). The Infra plan reads the live value instead when its token can (`infra/scripts/lookups.sh`, shared with Drift); the plan token today cannot, and needs no new permission for this. If the subdomain ever changes, Deploy sees that the app covers another hostname and warns instead of checking.
4. The Worker accepts an assertion for the release app's audience (`ACCESS_AUD_RELEASE`) only from a service token mapped to `health`, and that role reads `/healthz` only. Every other identity there is refused, and the real app's behaviour is unchanged.
5. After promotion, Deploy still checks that the live site refuses a visitor without Access, and rolls back if it does not.

## Consequences

- A broken build is stopped before any visitor gets it, instead of rolled back after.
- The live hostname is no longer signed-in-checked after promotion; promotion of a version that passed the check is a Cloudflare routing change, and the unauthenticated check still proves the site answers and the door is closed.
- Version URLs exist for every upload (`<version>-career-os…workers.dev`). Only the `release` alias has an Access app; the others reach the Worker, which refuses any request without a valid Access assertion, so they serve nothing.
- If the release app is missing (first run before Infra applies it), the check warns and the release goes on as before.
- Larger checks (journeys, canaries, live-signal rollback) stay out of Career-OS and belong to Protect Stator.
