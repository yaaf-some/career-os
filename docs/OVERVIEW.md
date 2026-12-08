# career-os — overview

A self-hosted job-search **engine** with a small web client, designed, hardened and operated on a single
Apple Silicon Mac mini. The engine is the point: multi-service container isolation, a deterministic
scoring pipeline over quoted evidence, and a supply chain that can be audited. The web client is a
convenience; the platform is the artefact.

Everything below is measured on the live system, not projected. Commands and outputs are in
[`evidence/`](evidence/).

## The shape

```
        tailnet (Tailscale identity header, fail-closed 401/403)
                              │
                        ┌─────▼──────┐        ┌──────────────┐
                        │  app       │        │  scanner     │   internal only,
                        │  Rust/Axum │◄──────►│  Node 26     │   no host port
                        │  SQLite WAL│        │  posting guard│
                        └──┬───┬─────┘        └──────────────┘
                           │   │
        ┌──────────────────┘   └────────────────────┐
        │                                           │
   ┌────▼─────┐   ┌──────────────┐   ┌──────────────▼─────┐
   │ Garage   │◄──│  Litestream  │   │  RustiCal (CalDAV) │
   │ S3 store │   │  replication │   │  Apple Calendar    │
   └──────────┘   └──────────────┘   └────────────────────┘

   Ollama on the host (Metal) ── local inference, schema-forced, quote-grounded
```

Five containers, one SQLite database, one volume for the data, and a local model on the host. No cloud
database, no SaaS dependency in the request path.

## Six decisions worth reading

1. **Split plane.** The API and the scanner are separate containers with separate blast radii. The scanner
   parses hostile input and has no host port, no data volume and no route to the outside except a guarded
   HTTP client. → `docs/trust.md`
2. **Nothing listens on a host port.** Ingress is a tailnet identity header; a request without it gets 401,
   a request from the wrong identity gets 403. → ADR-013
3. **Images are distroless and read-only.** `read_only: true`, `cap_drop: ALL`, `no-new-privileges`,
   digest-pinned bases, non-root UID 65532, graceful SIGTERM. → `docs/evidence/platform.md`
4. **AI is local and cannot invent.** Ollama on the host, output forced into a JSON schema, every extracted
   fact carries a verbatim quote from the posting, and a tailoring claim without a citation is held back.
   The model gets no tools. → ADR-007, `docs/trust.md` §4
5. **Backups are drilled, not just taken.** Litestream replicates to a self-hosted S3 (Garage); nightly
   snapshots are integrity-checked; a weekly drill restores every database into a scratch volume and runs
   `PRAGMA integrity_check`. → `docs/evidence/platform.md`
6. **CI was measured before it was changed.** The old pipeline's real cost was a macOS job (838 s cold) and
   a container rebuild on every PR, not the checks themselves. → `docs/evidence/ci.md`, ADR-014

## Receipts

| What | Number |
|---|---|
| Merged pull requests | 132 |
| Architecture decision records | 14 |
| Containers in the live stack | 5, all healthy |
| App image | 88.1 MB, distroless `arm64` |
| Nightly snapshot | 9.25 MB, 196 jobs, 14-day retention |
| A full board scan | ~11,000 postings in 31 s (Rust) vs 83 s (Node) |
| CI, docs-only PR | 45 s end to end |
| CI, full matrix | ~6 min (rust test 231 s, containers 334 s) |

## What I would change next

- **The edge.** There is no TLS terminator of its own yet; the app trusts the identity header it is given.
  A Caddy node on the tailnet with a real certificate closes that (see tailnet-edge).
- **The gates.** The rubric weights exist; the deterministic gates that should feed them do not (see the fit engine).
- **Discovery.** ATS probing and the guarded fetchers work; the model-driven search does not (see AI-led discovery).
- **The client.** It is a single-user PWA and it shows. It is deliberately the last priority.

## Non-goals

Multi-tenant hosting, team RBAC, billing, autonomous job submission, autonomous email sending, scraping
behind anti-bot walls or with copied session cookies.

## Where to read more

- `docs/charter.md` — why it exists and what it refuses to be.
- `docs/trust.md` — the trust boundary: what is data, what is instruction, what may be written where.
- `docs/system/README.md` — subsystem detail, one file per subsystem.
- `docs/adr/` — every durable decision, with the alternative that lost.
- `project/ROADMAP.md` — what is left, and what was deliberately cut.
