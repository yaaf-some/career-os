# Glossary

- **Access (Cloudflare Access):** Zero-trust gate in front of the app hostname. It authenticates the owner and attaches a signed JWT to each request.
- **AUD:** The "audience" tag of the Access application. The Worker only accepts assertions issued for it.
- **Access assertion:** The `Cf-Access-Jwt-Assertion` header: an RS256-signed JWT with issuer, audience, expiry and the user's email.
- **ATS (Applicant Tracking System):** External recruiting platform (Greenhouse, Lever, Ashby) queried for open roles.
- **canonical_key:** A job's identity for deduplication, normally derived from its posting URL.
- **CI Gate:** The single required GitHub check that aggregates every CI job.
- **D1:** Cloudflare's serverless SQLite database; the system of record.
- **Fail closed:** If authentication configuration is missing or invalid, deny (HTTP 503/401/403) rather than allow.
- **Fit:** A job's 0–100 match score (Role, Level, Company, Logistics).
- **Fact ID:** A stable ID for one claim in the owner's own source material. Tailored documents may cite only these.
- **OpenTofu:** Open-source Terraform fork; manages Access and WAF in `infra/`.
- **Posting guard:** Screening applied to fetched posting text before it is stored or shown to a model.
- **Stage:** Where a saved job is in the pipeline: shortlisted, applied, recruiter, interviewing, offer, closed.
- **Worker:** The Hono TypeScript service in `apps/worker/`, serving the API and the static web app.

## People

- **Owner:** The one person whose job search this is. They may sign in with more than one of their own email addresses and always see the same data. _Avoid:_ user.
- **Visitor:** Someone trying the Demo. They see only made-up data and never anything of the Owner's. _Avoid:_ user, guest.
- **Demo:** The public version of the World, filled with made-up jobs.

## The World

- **World:** The app as one place you move through, not a set of screens.
- **Place:** One screen-wide scene of the World. There are four (the Boat, the Harbour, Open water and Below), with the Seabed deeper under Below.
- **Boat:** The Owner's home in the World. Aboard is warm and safe.
- **Harbour:** The Place for what the Owner brings and what comes back. It has three landmarks.
- **Lighthouse:** The Harbour landmark for finding jobs.
- **Boathouse:** The Harbour landmark for the Owner's materials: facts, CV and cover note.
- **Harbour office:** The Harbour landmark for replies and milestones.
- **Open water:** The Place for jobs already sent, waiting or gone quiet.
- **Below:** The Place for weaker matches and missing skills.
- **Seabed:** Where let-go jobs rest, under Below.
- **Sea:** All the water of the World, where jobs are. _Avoid:_ using it for Open water.
- **Tag:** A job floating as a small paper label, in the Sea by the Boat or Below.
- **Wet note:** The caught job held in the Owner's hands, to keep, let go or hang back.
- **Bottle:** A sent job drifting in Open water; the longer the silence, the farther out.
- **Stone:** The one requirement a near-miss job is short of, shown under its Tag.
- **Weight:** A missing skill that holds several weaker jobs down.
- **Lantern:** The Boat's warm light, in the lamp colour the Owner chose.
- **Chart:** The map aboard that shows where the Owner is and holds the quiet settings.
- **Lit window:** A landmark's sign that something there wants the Owner.
- **Aboard:** The Boat and its lantern light: cosy and safe.
- **Beyond:** Deep water, far shores and night: strange and uneasy, never a fright.
- **Catch:** Reeling a job up from the Sea to read it and choose whether to keep it.
- **Logbook:** The record of the jobs the Owner kept or sent.
