# Roadmap — the engine

**What this repo is for now:** the engine. Scanning, gating, scoring, and the platform it runs on. The things built on top of it — company research, tailoring, tracking, the conversation — live in Hermes, not here. The web client is a convenience and is deliberately the last priority.

**v1.0 means:** the engine runs its loop unattended and you trust the output. It sees the boards it is told to see, it drops what should be dropped for stated reasons, it scores what survives against quoted evidence, it proves itself with tests and a bench, and it holds its own edge.

## Order

The chain that unblocks the most runs in this order: **EVO-11 → EVO-08 → EVO-18**. The other three live tickets have no dependency on it and can slot in whenever.

The `Phase:` line in each `TICKET.md` still carries older numbering. Use this order, not those numbers.

1. **EVO-11 — fit gates, rubric, deterministic score.** In progress. PRs 1–3b are merged: settings, facts and storage, the seven hard gates, the four-part rubric, the engine config hash, determinism tests (ADR-015). Code: `crates/api/src/fit/`. Still to do, per `project/tickets/EVO-11-fit-gates-rubric/plan.md`: PR 4 the bench (agreement and stability); PR 5 the shadow pipeline, backfill, daily picks, source counts and `routes/fit.rs`; PR 6 the readers, moved to one ranking expression; PR 7 cleanup after the switch. `fit::assess()` has no caller yet.
2. **EVO-08 — Rust scanner cut-over.** Open, blocked by EVO-11. One scanner, in-process: the Node sidecar (`scanner/`), its container, its CI job and `SCANNER_URL` all go. It also provides the posting guard that EVO-18 needs.
3. **EVO-18 — AI-led discovery.** Open. PRs 1–5 are merged (ATS index, board probe, discovered-approval queue). PR 6 onward (stored fetched text, hits) is blocked by EVO-08.

Independent, any time:

- **EVO-10c — local AI bench and model routing.** Open. A frozen golden set (about 30 postings, kept in `DATA_DIR`, never committed), four metrics per task, a measured winner per task.
- **EVO-04 — tailnet edge.** Open. Tailnet-native TLS, a loopback-only port, headers over HTTPS, and the trust assumption written down. No Caddy.
- **EVO-27b — final Google teardown.** Open. The last Google paths and the dead dependencies around them. Eleven Rust files still mention `google`.

## Cut, and why

**Archived with the engine re-cut** (`project/archive/tickets/`):

- **EVO-15** Application Studio — a UI for comparing requirements and drafts. The client is not the product.
- **EVO-32** iPhone polish — same reason. If the client returns, this comes back with it.
- **EVO-20** Candidate interview flow — content, not engine; the interview is now a conversation in Hermes.
- **EVO-21** Company scout — engine-shaped, but it re-implements what Hermes does natively with a browser and memory. Building it would duplicate the thing we chose.
- **EVO-28** Hybrid AI backend — the AI layer is Hermes now. A second provider abstraction inside the app is dead weight.
- **EVO-19** Suggestions loop — deferred. It needs the labels EVO-11 produces, and the learning loop lives in the weekly Hermes review.

**Shipped** — closed, folders in `project/archive/changes/`: EVO-3, EVO-6, EVO-7, EVO-12, EVO-16, EVO-22, EVO-25, EVO-26, EVO-27a (in the `EVO-27-imap-apple-alerting` folder), EVO-29, EVO-30, EVO-31.

**Shipped with no folder** — closed without one; history is in git: EVO-1 (evolution roadmap and blueprints, #58), EVO-2 (Google write guard, #59), EVO-24 (Linear and Google Maps/Commute removed, #92; Household Users removed, #93).

**EVO-17** — closed 2026-12-05 by right-sizing rather than migrating: 34 browser tests at 254 s with 17 failing became 13 tests at 22 s, green. The detail specs asserted layout, which the design keeps moving; the two contract specs were kept (`project/archive/tickets/EVO-17-test-pyramid/`).

**Superseded** — EVO-5 (dropped with Google writes), EVO-13/14 (UI replaced by EVO-22), EVO-10 (10a shipped, 10b folded into EVO-28 which is now cut, 10c survives), EVO-9 (folded into EVO-08), EVO-33 (folded into EVO-32, both cut), JOB-12/13/15/16 (dead since the EVO reset).

## Decisions

Durable decisions live in `docs/adr/`. The 2026-11/12 roadmap that produced them is archived at `docs/archive/evolution-2026-12.md` — history, not truth.

## How a ticket moves

1. Pick it up: read `TICKET.md`, then `CONTEXT.md`. Nothing else.
2. More than one session → write `plan.md` beside them and get owner approval.
3. Work on `feat/<id>-<slug>`, one branch, one PR.
4. Run the ticket's `Verify` command; write `evidence/check.md` with `pass` or `fail: why`.
5. Green and merged → `git mv project/tickets/<id>-<slug> project/archive/tickets/<id>-<slug>` (see the `project-verify-archive` skill), remove it from the Order list above, and update the board.
