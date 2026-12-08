# Contract — ai-llama-provider

## Inputs

- `project/tasks/ai-llama-provider/TASK.md`
- `crates/api/AGENTS.md`
- `crates/api/src/ai/local.rs` (the Ollama client this sits beside), `crates/api/src/ai/mod.rs`

## May touch

- `crates/api/src/ai/llamacpp.rs` (new), `crates/api/src/ai/mod.rs`, `crates/api/src/config.rs`
- `crates/api/AGENTS.md` (one line in the module map)
- `project/tasks/ai-llama-provider/`, `project/queue.json`

## Decisions

- The switch is `AI_LOCAL_PROVIDER` with `ollama` (default) and `llamacpp`. Unknown values fail validation, and the provider falls closed to disabled if one slips past.
- llama.cpp takes its context window at server start (`-c`), so `num_ctx` is not sent. `AI_LOCAL_MODEL` goes out as `model` and should match the server `--alias`.
- Thinking is sent as `chat_template_kwargs.enable_thinking`; templates that ignore it are fine.

## Check

Run `Verify` + `cargo fmt --all --check` + `cargo clippy --all-targets --all-features -- -D warnings`, then write `check.md`.
