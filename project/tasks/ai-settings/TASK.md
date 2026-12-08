# ai-settings — change the local model server in the web app, no `.env` edits

## Why

The local model server was set only in `.env`, so moving from Ollama to llama.cpp, or pointing at another machine, needed a container edit and a restart. The owner wants a settings page: provider, server address and model, saved in the app database and applied with no restart. `.env` becomes the fallback default only.

## Done when

- [ ] Saved settings (provider `llamacpp|ollama`, server address, model) live in `ai_local_settings` (migration `0019`). With no row, the `AI_LOCAL_*` env values apply.
- [ ] `GET|PUT|DELETE /api/ai/settings` and `POST /api/ai/settings/test`. Reads are open to the signed-in owner. Save, forget and test need the passkey unlock, as the connection settings do.
- [ ] A bad provider, address (scheme, user info, query, link-local) or cloud model name (`:cloud`, `-cloud`) is refused with 400 and nothing is saved (`ai/settings.rs`).
- [ ] A save rebuilds the AI provider in place (`LiveAi`), so the next call uses the new server with no restart (`ai/live.rs`).
- [ ] The status response names the configured `server`. The banner names it too, and says Ollama only when Ollama is the provider (`web/src/lib/ai.ts`, `AlertBanner.tsx`).
- [ ] The Settings page has an AI server card: provider, address, model, Test connection, Save, Forget (`AiServerCard.tsx`).
- [ ] Tests cover the settings round-trip, URL and model validation, the provider switch without restart, the connection test against an in-process fake server, and the banner text for each state.
- [ ] `cargo fmt --all --check`, `cargo clippy --all-targets --all-features -- -D warnings` and `cargo test --locked` pass. `npm run typecheck` and `npm test` in `web/` pass. CI Gate is green before merge.

## Out of scope

- The Anthropic provider. It is opt-in only and needs the ADR-007 amendment first, as its own PR.
- Changing the default model (`qwen3.5:9b`) or any env default.
- Deploying to the live container (owner gate). The owner saves the llama.cpp server with LFM3-1.7B at `http://host.docker.internal:8098` from the Settings page; no `.env` edit.

## Verify

```bash
cargo fmt --all --check && cargo clippy --all-targets --all-features -- -D warnings && cargo test --locked && npm run typecheck --prefix web && npm test --prefix web
```
