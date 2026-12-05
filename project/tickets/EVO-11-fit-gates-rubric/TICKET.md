# EVO-11 · Extracted facts, hard gates, 4-part fit score

**Phase:** 1 · **Status:** open · **Blocked by:** EVO-10c (extraction quality) · **Blocks:** EVO-08, EVO-19, EVO-20

## Why
The rubric weights exist (`profile/mod.rs`: role 35 / level 25 / company 25 / logistics 15) and nothing
feeds them. There are no extracted facts with quotes, no hard gates, no shortlist cap — so a score is still
a number with no evidence behind it, and discovery volume will drown it.

## Done when
- [ ] `ExtractedJobFacts` stored per job, every field carrying a verbatim quote from the posting.
- [ ] Hard gates before scoring: seniority and stated years vs the owner's level (small tolerance), location and work authorization, dealbreakers.
- [ ] The 4-part rubric scores surviving facts deterministically in Rust; the model never sets the number.
- [ ] Daily shortlist cap and per-source quality counts.
- [ ] Existing jobs migrated; `tier1_score`/`rubric_score` stay read-only for history.
- [ ] Fit Horizon shows the 4 parts in the UI.

## Where it lives
- `crates/api/src/ai/facts.rs`, `claims.rs` — extraction
- `crates/api/src/profile/` — rubric, targets file, gates
- `crates/api/src/routes/jobs.rs` — score exposure
- `web/src/features/job/` — Fit Horizon

## Verify
```bash
cargo test -p career-os-api profile
cargo test -p career-os-api ai::facts
```
Plus a rerun over ~50 stored postings, reporting gate drop rates and score spread as evidence.

## Notes
- Targets and weights come from the `DATA_DIR` targets file, never the repo.
- Owner sets the weights; code does the arithmetic.
- `spec.md` and `plan.md` here are the original proposal (31 KB); treat them as background, not gospel.
