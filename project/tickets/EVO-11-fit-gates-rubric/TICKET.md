# EVO-11 · Extracted facts, hard gates, 4-part fit score

**Phase:** 1 · **Status:** in progress (slices 1, 2, 3a, 3b merged) · **Blocked by:** nothing · **Blocks:** EVO-08, EVO-19, EVO-20

## Why
Fit used to be one model call returning a number: unreproducible, unexplainable, and it put the model's
least stable output in charge. Now the model extracts facts with quotes and code decides: seven ordered hard
gates, then a four-part rubric (Stack 35 / Scope 25 / Growth 20 / Comp 20) in integer hundredths.

## Done when
- [x] `ExtractedJobFacts` stored per job, every field carrying a verbatim quote from the posting.
- [x] Hard gates before scoring: sponsorship, clearance, remote policy, location, dealbreakers, level by
  title, level by years — each with a machine-readable reason; unknown never drops.
- [x] The 4-part rubric scores surviving facts deterministically in Rust; the model never sets the number.
- [x] The engine's determinism is proven: 100 shuffles byte-identical, pinned snapshot tied to
  `ENGINE_VERSION`, and the decision record in `docs/adr/ADR-015-gates-before-scores.md`.
- [ ] Daily shortlist cap and per-source quality counts (`fit/picks.rs`, `fit/quality.rs`, plan 5.5).
- [ ] Shadow pipeline wiring and routes (plan 5a/5b); existing jobs backfilled and the golden set measured
  (plan 4). `tier1_score`/`rubric_score` stay read-only for history.
- [ ] ~~Fit Horizon shows the 4 parts in the UI~~ — **dropped** under the engine-only re-cut (plan 1.6, 6.5).

## Where it lives
- `crates/api/src/ai/{extract,support,claims,quotes,posting}.rs` — extraction and quote verification
- `crates/api/src/targets/classify.rs` — shared title, level and place matching
- `crates/api/src/fit/{settings,config,gates,rubric,mod}.rs` — the engine and `assess()`
- `crates/api/src/fit/{store,fixtures,determinism}.rs` — storage, invented fixtures, property tests
- `crates/api/migrations/0018_fit_facts.sql` — additive storage migration
- `docs/adr/ADR-015-gates-before-scores.md` — why the model is out of the scoring path

## Verify
```bash
cd crates/api && cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --locked          # 517 passed at the last merge
```
Then `evidence/check.md` in this folder. The host check (plan 2.9) needs the owner and an idle machine;
the golden-set replay (plan 4.4) additionally needs the owner's sign-off on the local fit config.

## Notes
- Targets and weights come from the `DATA_DIR` targets file, never the repo.
- Owner sets the weights; code does the arithmetic.
- `spec.md` and `plan.md` here are the original proposal; `plan.md` now tracks what is done, the spec is
  background. ADR-015 is the decision record.
- **Process rule learned here:** a slice is not done until the test that constrains it ships in the same PR.
  Gates merged in 3a without the shuffle test; that test then found three order-dependent quote picks.

## On trend (Dec 2026)

- **Schema-constrained decoding is now a first-class Ollama feature.** `format` accepts a JSON schema directly
  (confirmed in the current docs), so the extraction contract can be enforced by the runtime instead of
  parsed defensively afterwards. Derive that schema from the Rust type with `schemars` so there is one source
  of truth.
- **Store the quote with its offset.** A claim is only re-verifiable if you can point at the byte range in the
  posting. That turns "grounded" from a promise into a check anyone can re-run.
- **Evals before prompts.** A small frozen set of postings with expected gate outcomes (precision/recall on
  drop reasons) catches prompt drift; `insta` snapshots make the diff visible in review.
- **The model never does arithmetic.** Weights and thresholds stay in config, evaluated in Rust — which is
  also what makes the numbers comparable week to week.
- **Gate reasons are data.** Emit a structured reason per drop (`too_senior`, `location`, `dealbreaker`) and
  count them; the distribution is the most useful signal you will get about your own targeting.
