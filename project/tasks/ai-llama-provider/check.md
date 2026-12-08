# check — ai-llama-provider

pass

Run on branch `feat/ai-llama-provider`, worktree `~/Code/career-os-wt-llamacpp`, from the crate root:

- `cargo test --locked -p career-os-api ai`: 147 passed, 0 failed. Includes `ai::llamacpp::tests::*` (6 tests: request shape, schema order on the wire, truncation, error mapping incl. tool-call refusal, timeout, one-slot busy, status, and the shared `run_task` seam), `ai::tests::provider_selection`, and `config::tests::local_ai_provider_switch_defaults_to_ollama`, `config::tests::local_ai_unknown_provider_refuses_startup`.
- `cargo fmt --all --check`: exit 0.
- `cargo clippy --all-targets --all-features -- -D warnings`: exit 0.

No network: every provider test runs against an in-process axum mock. No llama-server was started and no `.env` was touched.
