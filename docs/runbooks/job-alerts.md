# Job-alert emails: LinkedIn, Indeed and Glassdoor alerts into the search

The owner's job-alert emails become jobs in the search, read by code (owner decision 2026-12-10). It is the clean way to get LinkedIn's jobs in: the app never fetches LinkedIn, it reads the alert the owner already receives.

## How it works

1. The owner's mail forwards alert emails to `jobs@<zone>` (the app's domain; the real one is never in this repo).
2. Cloudflare Email Routing hands each message to the career-os Worker (`infra/email.tf`, rule `career-os: job alerts to the Worker`).
3. The Worker's `email` handler (`worker/src/mail/inbound.ts`, `receiveMail`) checks the `From` domain:
   - `linkedin.com`, `indeed.com` or `glassdoor.com`: the message is stored in `inbound_mail` (migration 0017), as it is.
   - anything else (Gmail's forwarding confirmation, a reply, spam): forwarded to the owner's own inbox, the verified Email Routing destination, and not stored.
4. A Cron of its own, `7,22,37,52 * * * *` (`MAIL_CRON`), takes one step a tick, so it never shares the discovery tick's D1 query budget:
   - a stored message is parsed (`worker/src/mail/alerts.ts`): every job link is matched by its id (LinkedIn `/jobs/view/<id>`, Indeed `jk=`, Glassdoor `jobListingId=`/`jl=`, through tracking redirects), and the title, company and place are read from the text around it. The raw message is then deleted; only the finds are kept.
   - the next three finds go through the same intake as Add a job (`worker/src/intake/intake.ts`, `sourceType = 'discovery'`): dedupe by link, board posting and company + title + place, a look at the company's scanned board for the full posting, the location rule, and a `via:linkedin` (or indeed, glassdoor) tag. An alert's jobs have no posting text unless the company's board has it; paste it on the job to have it read and scored.

No model reads the email. Its content is data, never instructions (`docs/trust.md`).

## Owner steps (once)

1. **Approve the Infra run** for the PR that added `infra/email.tf` (the `infra-apply` environment). It turns on Email Routing for the zone, replaces the apex null SPF record with Email Routing's own (a domain can have only one SPF record), adds the owner's inbox as a destination and the `jobs@` rule. The deploy token needs the Email Routing permissions (zone: Email Routing Rules edit, DNS edit; account: Email Routing Addresses edit); if the apply refuses, add them to the `infra-apply` token. The read-only plan token (`infra-plan`) also needs Email Routing Rules Read (zone) and Email Routing Addresses Read (account): without them every Infra plan stops with "Authentication error" while refreshing these resources.
2. **Verify the destination:** Cloudflare emails the owner's inbox once, "Verify your email address"; click the link. Until then, mail that is not an alert cannot be forwarded and is dropped.
3. **Forward the alerts.** In Gmail: Settings → Forwarding and POP/IMAP → Add a forwarding address → `jobs@<zone>`. Gmail sends a confirmation code there; the Worker forwards it back to the inbox, so it arrives within a minute. Enter it. Then add a filter: From `jobalerts-noreply@linkedin.com OR alert@indeed.com OR noreply@glassdoor.com` → Forward to `jobs@<zone>` (keep the inbox copy if wanted). Do not turn on forwarding of all mail.

## Check it

- `SELECT site, status, found, added, received_at FROM inbound_mail ORDER BY received_at DESC LIMIT 10` shows each alert: `new` (waiting), `parsed` (finds being taken in), `done`, `failed` (would not parse).
- Worker logs: `mail_stored`, `mail_parsed` with the count found, `mail_intake` with the count added. No addresses, subjects or posting text are logged.
- An alert that parses to `found = 0` means the site changed its email: look at a fresh one and adjust `parseAlert`. Unknown formats are the later, model-assisted step, within the shared daily Workers AI budget.

## Turn it off

Disable the rule in Cloudflare (or remove `infra/email.tf` through a PR). Stored rows stay; delete them with `DELETE FROM inbound_mail` if wanted.
