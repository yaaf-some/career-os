# EVO-10c · ai-bench and per-task model routing

**Phase:** 2 · **Status:** open · **Blocked by:** none · **Blocks:** EVO-11 quality, EVO-20
**Part of:** EVO-10 (10a shipped; 10b moves to EVO-28)

## Why
The harness shipped: schema-forced output, a reasoning field, verbatim quotes, versioned prompts. What is
missing is the part that decides *which* model does *which* task. Models are picked by hand today, so
"is qwen3.5:9b good enough for extraction?" has no answer and every swap is a guess.

## Done when
- [ ] A frozen golden set of ~30 postings lives in `DATA_DIR` (never committed), stratified by board and role family.
- [ ] `ai-bench` runs every task against every candidate and prints a per-task table: grounding hold rate, schema failures, latency, tokens.
- [ ] The table is published as project evidence, numbers only.
- [ ] A task→model table in config drives routing, defaulting to one model per task; background work batches by model.
- [ ] Choosing a model is a config change, not a code change.

## Where it lives
- `crates/api/src/ai/` — engine, tasks, prompts, grounding, quotes
- `crates/api/src/config.rs` — the routing table
- new: `crates/ai-bench/` (or `crates/api/src/bin/ai-bench.rs`)

## Verify
```bash
cargo run -p ai-bench -- --golden "$DATA_DIR/bench" --tasks all
cargo test -p career-os-api ai
```
Pass: the table prints for every task, and config routing selects the winner.

## Notes
- Candidates: `qwen3.5:9b`, `gemma4:12b-nvfp4`, Granite 4.1 8B, HalluGuard-4B as a checker.
- 16 GB host: one model loaded at a time unless the bench shows two fit.
- 10b (delete `ai-bridge` and its launchd job) is folded into EVO-28, where the hybrid decision lands.
- `spec.md`, `plan.md` and `followup-grounding.md` in this folder are the original EVO-10 proposal; read them as background.
