# Prompt files (EVO-10)

One folder per AI task. Each folder holds:

- `v<N>.md`: the system prompt, with front matter (`version`, `think`, `temperature`, `num_predict`).
- `v<N>.<model-family>.md` (optional): an override for one model family, e.g. `v1.gemma4.md`. Its front matter adds `family`.
- `schema.json`: the JSON schema sent as Ollama's `format`. `reasoning` is always the first property.

Rules:

- Never edit a released version in place. Copy it to `v<N+1>.md` and change the copy. The audit log records `task/vN` (plus the family for an override).
- Files are compiled into the binary (`include_str!` in `src/ai/prompts.rs`), so a new file must also be listed there.
- The user message (the posting, the facts) is assembled in Rust. Untrusted text always sits inside its delimiter block.

## Bench (EVO-10c)

`ai-bench` runs a golden set of labelled postings through the shipped harness (these prompts, fact selection, retries, quote check and grounding check; no cache, no audit rows) for each model, context size and thinking setting. Run it before changing a model, a default or a prompt.

```text
cargo build --release -p career-os-api --bin ai-bench   # first: never build while a run is going
ai-bench --golden <dir> --models qwen3.5:9b,gemma4:e4b \
  --tasks jd-extract,job-score,job-eval,tailor --num-ctx 8192,16384 --think auto
```

- **Reports** (Markdown and JSON, in `--out`, default `$DATA_DIR/bench/reports/`) hold numbers and case IDs only: valid rate (first try and after the retry), truncation, per-field accuracy, skill F1, quote-match rate, tailor flag, citation-only and fact-ID rates, score spread over `--trials`, pay judged with no pay stated, forbidden text, p50/p95 (nearest rank), output tokens a second over wall time, and peak memory (`/api/ps`, `ollama` RSS, swap).
- **`--save-replies`** keeps replies, drafts and flags beside the report. Read every `PASSED DRAFT` against the facts above it: the grounding check cannot count what it misses. This folder holds private text.
- **`--probe-concurrency`** starts two tailor calls at once, as two people would.
- **Safety:** only loopback Ollama, no `:cloud` models, and the run stops when swap passes `--max-swap-gb` (6).
- **Golden set:** `bench/golden-synthetic/` is invented and runs offline in `cargo test`. A real set holds private data: keep it in `DATA_DIR/bench/golden/` on the host, never in git. `ai-bench snapshot --db <backup.db> --data-dir <dir> --golden <dir>` renders its candidate inputs from a copy of a database backup. The file format is described in `src/bench/golden.rs`.
- Field accuracy, F1 and tailor rates count valid replies only; read them beside the valid rate.
