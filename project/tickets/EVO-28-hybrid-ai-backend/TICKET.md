# EVO-28 · Hybrid AI backend

**Phase:** 2 · **Status:** open · **Blocked by:** EVO-10c (routing table) · **Blocks:** nothing
**Absorbs:** EVO-10b

## Why
`/ai` already has Providers, Routing, Tuning and Local tabs — and no backend behind them. Meanwhile the app
still ships the old `ai-bridge` crate and its launchd job, so the tree holds two AI stories and neither is
the one the owner chose: subscriptions for the hard tasks, local models for the rest.

## Done when
- [ ] Connected subscriptions (Claude, ChatGPT/Codex, Antigravity) and local runtimes (`llama.cpp`, Ollama, MLX: start/stop, models folder) are wired to the tabs that already exist.
- [ ] Per-task routing from EVO-10c is stored, editable and used; switching a task's provider changes what actually runs.
- [ ] Boundary rules written and enforced: what may go to a subscription, what stays local, what is never sent.
- [ ] `ai-bridge` crate, its launchd plist and its settings are deleted (EVO-10b).
- [ ] An ADR supersedes ADR-002 and ADR-007.

## Where it lives
- `crates/api/src/routes/ai.rs`, `crates/api/src/ai/`
- `web/src/features/ai/` — ProvidersTab, RoutingTab, TuningTab, LocalAiSection
- `deploy/launchd/` — the bridge plist to delete
- `crates/ai-bridge/` — delete

## Verify
```bash
cargo test -p career-os-api ai
npm test
```
Manual: switch one task to a different provider and observe it used; stop the local runtime and watch the queue.

## Notes
- Owner-only: keys, subscriptions, spend.
- Local-only-forever (ADR-007) is superseded here, not amended.
