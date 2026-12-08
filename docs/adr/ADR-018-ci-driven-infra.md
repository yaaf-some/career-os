# ADR-018: Infrastructure through CI with a gated apply (cloud-session workflow)

- **Status:** accepted, 2026-12-08
- **Amends:** ADR-017 (apply was "owner, from a laptop")

## Context
The project is built and operated from Claude cloud sessions, not a local machine. A laptop-run `tofu apply` with local state does not fit: the session is ephemeral, and local state is a single point of loss. We still want a human in the loop for anything that changes access control.

## Decision
- Infra changes run only in GitHub Actions (`infra.yml`).
- **PRs get a real plan** with a **read-only** token (environment `infra-plan`), shown in the job summary.
- **Apply** runs only from `main`, in environment `infra-apply`, which has a **required reviewer** (the owner) and the only write token. The apply job applies the plan saved by the plan job, not a fresh one.
- **State** lives in a private R2 bucket (S3 backend, native locking) and is **encrypted client-side** with OpenTofu state encryption (AES-GCM); saved plans are encrypted too; both are `enforced`.
- The Worker's auth config is not hand-copied: `deploy.yml` reads the Access AUD and team domain from the Cloudflare API and sets them as Worker secrets, then smoke-tests that an unauthenticated request is refused.
- Credentials are split by privilege: plan (read), apply (write, gated), deploy (Workers/D1/routes, Access read), R2 (one bucket).
- D1 is `prevent_destroy`.

## Consequences
- (+) Works from any cloud session or phone; reproducible; auditable in Actions history; least privilege per stage; human gate on the one thing that matters.
- (+) No state or secrets on a personal machine.
- (−) Needs R2 enabled and about nine one-time secrets created by hand (a human step by design: agents do not mint credentials).
- (−) OpenTofu cannot be run locally by agents in the sandbox; validation relies on CI.
- Revisit when Cloudflare supports OIDC federation from GitHub Actions, which would remove the long-lived tokens.
