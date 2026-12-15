# ADR-045: One Owner may sign in with two addresses

- **Status:** accepted 2026-12-15; built in Worker & docs (live Cloudflare Access policy + `ALLOWED_EMAIL` secret updated by owner)
- **Builds on:** `docs/charter.md`, `docs/trust.md`

## Context
The charter says Access admits exactly one identity. The Owner uses two email accounts and could not
sign in with the second.

## Decision
Access and the Worker admit the Owner's two addresses, both as the same Owner over the same data. The
emailed code and passkey stay; no Google identity provider is added. Addresses remain secrets and are
never committed. Other people's accounts stay out of scope: there is still no user column.

## Consequences
- Replaces "exactly one identity" with "one person, at most these two addresses" in the charter,
  `trust.md` and the Conformance check.
- Access treats each address as its own user: each is expected to need its own passkey enrolment, and
  takes one of the free seats.
- A compromise of either mailbox is now a way to the first factor; the passkey still stands behind it.
