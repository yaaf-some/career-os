# Contract — EVO-11

## Inputs
- `project/tickets/EVO-11-fit-gates-rubric/TICKET.md` — current status and scope
- `project/tickets/EVO-11-fit-gates-rubric/plan.md` — done items ticked, live items open
- `docs/adr/ADR-015-gates-before-scores.md` — the decision, with its rejected alternatives
- `docs/system/ai-and-fit.md`, `docs/system/discovery.md`
- `crates/api/src/fit/` — the engine; start with `mod.rs` (`assess()`), then `gates.rs`, `rubric.rs`, `config.rs`
- `crates/api/src/ai/{extract,support}.rs` — quote-backed extraction
- `crates/api/src/targets/classify.rs` — shared classifiers

## May touch
- `crates/api/src/fit/**`, `crates/api/src/targets/**`
- `crates/api/src/ai/{extract,support,posting,prompts,local,mock,tasks}.rs`
- `crates/api/src/{config,scheduler,db}.rs`, `crates/api/src/profile/{mod,rules}.rs`
- `crates/api/migrations/**` (additive only: `ALTER TABLE … ADD COLUMN` and `CREATE TABLE`)
- `crates/api/bench/**`, `crates/api/tests/local_smoke.rs`
- `docs/adr/`, `docs/system/ai-and-fit.md`, `docs/trust.md`
- `project/tickets/EVO-11-fit-gates-rubric/evidence/`
- **Not** `web/**` or `e2e/**` — the client is out of scope under the engine-only re-cut.

## Check
```bash
cd crates/api
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --locked
```
`pass` = all three green (517 tests at the last merge), the pinned fit snapshot green, the additive
migration green on a database seeded at the previous version, and the numbers recorded in `evidence/check.md`.

Heavy host checks need the owner and an idle machine: plan 2.9 (seeded local extraction) and plan 4.4
(golden-set replay with `--repeat 5`). The golden folder is read-only; compare checksums before and after.
