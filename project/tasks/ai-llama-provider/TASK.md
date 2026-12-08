# ai-llama-provider — llama.cpp OpenAI-compatible provider for the local AI seam

## Why

The local AI seam only speaks Ollama's native API. The owner chose option (a): add a llama.cpp `llama-server` provider next to it, so the bench can run its own instance on a separate port. The Hindsight slot on :8098 is never shared. Ollama stays the default, so existing setups do not change.

## Done when

- [ ] `AI_LOCAL_PROVIDER=llamacpp|ollama` selects the provider; unset or empty means `ollama`; an unknown value refuses startup (`config.rs`)
- [ ] The llama.cpp provider sends the OpenAI-style `/v1/chat/completions` request with the schema as `json_schema`, never sends tools, and maps errors the same way as Ollama (`ai/llamacpp.rs`)
- [ ] Mock-server tests cover request shape, error mapping, timeout, slot busy and the shared `run_task` seam, with no network
- [ ] `check.md` written with `pass`

## Out of scope

- Starting any `llama-server` on the host (owner gate). The bench gets its own instance on its own port.
- `.env` edits, deploys, `ai-bench-routing` itself.

## Verify

```bash
cargo test --locked -p career-os-api ai && cargo fmt --all --check && cargo clippy --all-targets --all-features -- -D warnings
```
