# Glossary

- **Access (Cloudflare Access):** Zero-trust gate in front of the app hostname. It authenticates the owner and attaches a signed JWT to each request.
- **AUD:** The "audience" tag of the Access application. The Worker only accepts assertions issued for it.
- **Access assertion:** The `Cf-Access-Jwt-Assertion` header: an RS256-signed JWT with issuer, audience, expiry and the user's email.
- **ATS (Applicant Tracking System):** External recruiting platform (Greenhouse, Lever, Ashby) queried for open roles.
- **canonical_key:** A job's identity for deduplication, normally derived from its posting URL.
- **CI Gate:** The single required GitHub check that aggregates every CI job.
- **D1:** Cloudflare's serverless SQLite database; the system of record.
- **Fail closed:** If authentication configuration is missing or invalid, deny (HTTP 503/401/403) rather than allow.
- **Fit:** A job's 0–100 match score (Role, Level, Company, Logistics). Computed in a later phase.
- **Fact ID:** A stable ID for one claim in the owner's own source material. Tailored documents may cite only these.
- **OpenTofu:** Open-source Terraform fork; manages Access and WAF in `infra/`.
- **Posting guard:** Screening applied to fetched posting text before it is stored or shown to a model.
- **Stage:** Where a saved job is in the pipeline: shortlisted, applied, recruiter, interviewing, offer, closed.
- **Worker:** The Hono TypeScript service in `worker/`, serving the API and the static web app.
