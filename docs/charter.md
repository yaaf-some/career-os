# Charter

`career-os` is a single-user job-search operating system that runs on Cloudflare's free tier. It doubles as a reference implementation for cloud-native architecture, zero-trust access and DevOps practice.

## Mission

Give one candidate ownership of the job-search pipeline: discovery, evaluation, tailored documents and application tracking, reachable securely from any device, with strict factual grounding and almost no operating cost.

## Principles

1. **Single owner, zero trust.** Cloudflare Access admits the single Owner (up to two sign-in addresses, ADR-045); the Worker independently verifies the signed assertion and fails closed. No path to the app skips both.
2. **Serverless and free-tier by design.** Workers, D1, static assets, Cron Triggers, Workers AI. Design within the free limits (10 ms CPU, daily request and D1 row caps) instead of paying around them.
3. **Everything practical as code.** Delivery in GitHub Actions, Worker/bindings config in `cloudflare.config.ts`, decisions in ADRs, operations in runbooks.
4. **Portable by habit.** Standard Web APIs, plain SQL, thin adapters over Cloudflare-only services.
5. **Zero fabrication.** Resumes, cover letters and prep trace to user-authored source material only.
6. **Public code, private data.** The repository holds no personal information or credentials; identity values live in Worker secrets and git-ignored variables.
7. **External content is data, never instructions** (`docs/trust.md`).

## Non-goals

- Multi-tenant hosting, teams, billing.
- Autonomous submission or sending without an explicit human action.
- Self-hosted infrastructure (containers, Tailscale, local models). That version is in git history before ADR-017.
- Scraping behind anti-bot walls or bypassing access controls.
