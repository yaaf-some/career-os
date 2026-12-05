# Roadmap — the engine

**What this repo is for now:** the engine. Scanning, gating, scoring, and the platform it runs on. The
things built on top of it — company research, tailoring, tracking, the conversation — live in Hermes, not
here. The web client is a convenience and is deliberately the last priority.

**v1.0 means:** the engine runs its loop unattended and you trust the output. It sees the boards it is told
to see, it drops what should be dropped for stated reasons, it scores what survives against quoted
evidence, it proves itself with tests and a bench, and it holds its own edge.

## Phases

**Phase 1 — The engine decides.**
- `EVO-11-fit-gates-rubric` — open. The rubric weights exist in `profile/mod.rs`; the extracted facts, the
  hard gates and the shortlist cap that should feed them do not. Everything downstream depends on this.

**Phase 2 — The engine sees.**
- `EVO-08-rust-scanner-cutover` — open, blocked by EVO-11. One scanner, in-process; the Node sidecar, its
  container, its CI job and `SCANNER_URL` all go.
- `EVO-18-discovery` — open, blocked by EVO-08 for the guard and hits. ATS probing, Common Crawl index,
  aggregators, HN — all through one guarded client with a recorded policy per host.

**Phase 3 — The engine proves itself.**
- `EVO-10c-ai-bench-routing` — open. A frozen golden set, four metrics per task, a measured winner per task.

**Phase 4 — The engine holds the door.**
- `EVO-04-tailnet-edge` — open. Tailnet-native TLS, loopback-only port, headers over HTTPS, the trust
  assumption written down. No Caddy.
- `EVO-27b-google-teardown` — open. The last Google paths, and the dead dependencies around them.

## Order

The chain that unblocks the most: `EVO-11` → `EVO-08` → `EVO-18`. `EVO-10c`, `EVO-04` and `EVO-27b` are
independent and can slot in whenever.

## Cut, and why

**Archived with the engine re-cut** (`project/archive/tickets/`):

- **EVO-15** Application Studio — a UI for comparing requirements and drafts. The client is not the product.
- **EVO-32** iPhone polish — same reason. If the client returns, this comes back with it.
- **EVO-20** Candidate interview flow — content, not engine; the interview is now a conversation in Hermes.
- **EVO-21** Company scout — engine-shaped, but it re-implements what Hermes does natively with a browser and
  memory. Building it would duplicate the thing we chose.
- **EVO-28** Hybrid AI backend — the AI layer is Hermes now. A second provider abstraction inside the app is
  dead weight.
- **EVO-19** Suggestions loop — deferred. It needs the labels EVO-11 produces, and the learning loop lives in
  the weekly Hermes review.

**Shipped** — closed, folders in `project/archive/changes/`: EVO-1, EVO-2, EVO-3, EVO-6, EVO-7, EVO-12,
EVO-16, EVO-22, EVO-24, EVO-25, EVO-26, EVO-27a, EVO-29, EVO-30, EVO-31.

**EVO-17** — closed 2026-12-05 by right-sizing rather than migrating: 34 browser tests at 254 s with 17
failing became 13 tests at 22 s, green. The detail specs asserted layout, which the design keeps moving;
the two contract specs were kept (`project/archive/tickets/EVO-17-test-pyramid/`).

**Superseded** — EVO-5 (dropped with Google writes), EVO-13/14 (UI replaced by EVO-22), EVO-10 (10a shipped,
10b folded into EVO-28 which is now cut, 10c survives), EVO-9 (folded into EVO-08), EVO-33 (folded into
EVO-32, both cut), JOB-12/13/15/16 (dead since the EVO reset).

## Decisions

Durable decisions live in `docs/adr/`. The 2026-11/12 roadmap that produced them is archived at
`docs/archive/evolution-2026-12.md` — history, not truth.

## How a ticket moves

1. Pick it up: read `TICKET.md`, then `CONTEXT.md`. Nothing else.
2. More than one session → write `plan.md` beside them and get owner approval.
3. Work on `feat/<id>-<slug>`, one branch, one PR.
4. Run the ticket's `Verify` command; write `evidence/check.md` with `pass` or `fail: why`.
5. Green and merged → `git mv project/tickets/<id>/ project/archive/tickets/<id>/`, tick it here, update `STATE.md`.
