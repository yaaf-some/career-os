# EVO-19 · Suggestions loop

**Phase:** 1 · **Status:** open · **Blocked by:** EVO-18, EVO-11 · **Blocks:** nothing

## Why
The scanner cannot learn. `discovery_suggestions` exists with dedupe keys and expiry, but nothing ever
writes a proposal into it, so the targets file only changes when a human remembers.

## Done when
- [ ] On a schedule, the local model reads structured triage outcomes (kept, dismissed, shortlisted, and why) — never raw pages.
- [ ] It proposes new search terms, companies to probe, and filter/weight tweaks, each with reasons and the examples behind them.
- [ ] Every proposal waits for owner approval; accepting one changes the targets file or board list visibly and reversibly.
- [ ] Rejected proposals do not return for N days (the expiry rule already in the store).

## Where it lives
- `crates/api/src/discovery/store.rs` — `discovery_suggestions`, expiry
- `crates/api/src/discovery/runner.rs` — where proposals get written
- `web/src/features/sources/` — the approval surface

## Verify
```bash
cargo test -p career-os-api discovery
```
Plus a seeded run over stored triage outcomes producing at least one proposal with reasons.

## Notes
- The model gets no tools here: structured outcomes in, proposals out.
- EVO-23 (learning loop, fine-tuning) is deferred past v1.0; it needs these labels first.
