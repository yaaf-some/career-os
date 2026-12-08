# check — ai-settings

pass

Run on branch `ai-settings`, worktree `~/Code/career-os-ai-settings`, from the repo root (Rust) and `web/` (web). Every command below ran through `scripts/queue.sh` where it is heavy.

- `cargo fmt --all --check`: exit 0.
- `cargo clippy --all-targets --all-features --locked -- -D warnings`: exit 0.
- `cargo test --locked`: exit 0, every suite `0 failed`. The career-os-api lib suite is 641 passed. Of the 14 new Rust tests, the ones that matter most:
  - `ai::settings::tests::*`: URL validation (scheme, user info, query, link-local, unspecified refused), model validation (`:cloud` / `-cloud` refused, spaces refused, length), the provider allow-list, the saved-over-env merge that keeps env tuning.
  - `ai::live::tests::*`: saved settings win over env and fall back when cleared; a live swap changes the provider in every clone of the holder; no server means AI is off; demo mode wins.
  - `routes::ai_settings::tests::*`: the switch without a restart (`llamacpp` → `ollama` → cleared back to env); the database round-trip (one row, replaced on save); bad input refused with 400 and nothing saved or switched; demo mode refuses a saved server; the test endpoint against an in-process fake llama-server and Ollama; an unreachable server reports refusal without echoing a body; a test saves nothing.
- `npm run typecheck --prefix web`: exit 0.
- `npm test --prefix web`: 39 files, 366 tests passed. Includes `src/__tests__/aiServer.test.tsx` (banner text per state: llama.cpp offline and missing never say Ollama; Ollama wording only for Ollama; ready and off show nothing; the card tests with the typed values and saves the trimmed body). `src/__tests__/localAi.test.tsx` keeps its "AI is off" and "offline" expectations.
- `npm run build --prefix web`: exit 0.

Not verified here: no live llama-server was started (the owner's LFM3-1.7B instance on :8098 is not touched), no `.env` was edited, and the container was not redeployed. Those are the owner gate.
