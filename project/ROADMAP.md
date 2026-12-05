# Roadmap to v1.0

**v1.0 means one thing:** the nightly loop closes without a human in it, and every artifact it emits is
either **cited** or **gated**. Not "all tickets closed" — the loop runs, and you trust what comes out.

| # | The loop | Owner ticket |
|---|---|---|
| 1 | **Discover** — jobs arrive nightly from boards, ATS probing, aggregators and HN | EVO-18 |
| 2 | **Filter** — dedupe, Unicode guard, targets filter, deterministic relevance gates | EVO-08, EVO-11 |
| 3 | **Score** — a 4-part rubric over quoted facts, not vibes | EVO-11 |
| 4 | **Triage** — Today / New / Saved | *shipped* |
| 5 | **Tailor** — grounded drafts with citations and a review surface | EVO-15, EVO-10c |
| 6 | **Track** — replies, follow-ups, alerts; company context | *shipped*, EVO-21 |
| 7 | **Learn** — weekly owner-approved proposals from triage outcomes | EVO-19 |

## Phases

**Phase 1 — Make discovery real.** Nothing downstream matters until jobs arrive legally, cheaply and
without the Node sidecar.

- `EVO-18-discovery` — open. PRs 1–5 landed (ATS index, probe, runner, sources, policy, store). PR 6+ waits on EVO-08.
- `EVO-11-fit-gates-rubric` — open. Weights exist in `profile/mod.rs`; no facts, gates or shortlist cap feed them.
- `EVO-08-rust-scanner-cutover` — open, blocked by EVO-11. Absorbs EVO-9 (delete the Node scanner).
- `EVO-19-suggestions-loop` — open, blocked by EVO-18.

**Phase 2 — Make the AI honest.** Every claim traceable, every model choice measured, no dead bridge.

- `EVO-10c-ai-bench-routing` — open. Harness shipped (10a); no bench, no per-task model table.
- `EVO-28-hybrid-ai-backend` — open. The `/ai` UI exists with no backend; absorbs EVO-10b (bridge removal).
- `EVO-15-application-studio` — open. Tailoring exists; there is no review surface with citations.
- `EVO-21-company-scout` — open. Company is 25% of Fit and has no evidence behind it.
- `EVO-20-candidate-interview` — open, blocked by EVO-11 + EVO-18.

**Phase 3 — Make it hold up.** The edges: the door, the tests, the iPhone.

- `EVO-17-test-pyramid` — open, **in flight and uncommitted**. First ticket to execute under this structure.
- `EVO-27b-google-teardown` — open. Google paths remain in 9 Rust files; `TOKEN_ENCRYPTION_KEY` is still a fallback.
- `EVO-04-caddy-edge` — open, not started. No trace of Caddy in compose or `deploy/`.
- `EVO-32-mobile-polish` — open. Absorbs EVO-33. Owner-reported iPhone defects from 2026-12-02.

## Cut, and why

Shipped and verified — closed, folders in `project/archive/changes/`:
EVO-1, EVO-2, EVO-3, EVO-6, EVO-7, EVO-12, EVO-16, EVO-22, EVO-24, EVO-25, EVO-26, EVO-27a, EVO-29,
EVO-30, EVO-31.

Superseded — closed, not rebuilt:
- **EVO-5** passkey step-up — dropped with Google writes (owner, 2026-12-01).
- **EVO-13** triage inbox, **EVO-14** pipeline hub — UI replaced by EVO-22. EVO-14's `context` endpoint
  survives inside EVO-21.
- **EVO-10** "local-only forever" — replaced by the hybrid direction in EVO-28. 10a shipped; 10b moves to
  EVO-28; 10c stays.
- **EVO-9** — folded into EVO-08. **EVO-33** — folded into EVO-32.
- **JOB-12/13/15/16** — JOB-era proposals, dead since the EVO reset.

Deferred past v1.0:
- **EVO-23** continuous learning loop (LoRA challengers, nightly shadow comparison). It is the right idea
  and the wrong order: it needs EVO-11 and EVO-19 to produce labels first. Revisit once the loop runs.

## Decisions

Durable decisions live in `docs/adr/`. The 2026-11/12 roadmap that produced them is archived at
`docs/archive/evolution-2026-12.md` — it is history, not truth. If a decision still binds, it is in an ADR
or in `docs/charter.md`.

## How a ticket moves

1. Pick it up: read `TICKET.md`, then `CONTEXT.md`. Nothing else.
2. If it needs more than one session, write `plan.md` beside them and get owner approval.
3. Work on `feat/<id>-<slug>`, one branch, one PR.
4. Run the ticket's `Verify` command; write `evidence/check.md` with `pass` or `fail: why`.
5. On green and merged: `git mv project/tickets/<id>/ project/archive/tickets/<id>/`, tick it here, update `STATE.md`.
