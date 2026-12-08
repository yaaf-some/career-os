# Contract — ai-settings

## Inputs

- `project/tasks/ai-settings/TASK.md`
- `crates/api/AGENTS.md`, `web/AGENTS.md`
- `crates/api/src/ai/mod.rs` (the seam), `crates/api/src/integrations/live.rs` (the live-swap pattern this follows), `crates/api/src/routes/integrations.rs` (owner and unlock pattern)

## May touch

- `crates/api/migrations/0019_ai_local_settings.sql` (new), `crates/api/src/ai/{live,settings}.rs` (new), `crates/api/src/ai/mod.rs`, `crates/api/src/state.rs`, `crates/api/src/main.rs`, `crates/api/src/routes/{ai,ai_settings,mod}.rs`, and the AI call sites that now read `state.ai.provider()`
- `web/src/api/types.ts`, `web/src/api/client.ts`, `web/src/lib/ai.ts`, `web/src/components/AlertBanner.tsx`, `web/src/features/ai/*`, `web/src/features/settings/connections/*`, `web/src/__tests__/aiServer.test.tsx`
- `project/tasks/ai-settings/`, `project/queue.json`

## Decisions

- **Storage:** a single-row table, not the generic `settings` key/value table. The generic PUT there takes any JSON with no checks, so the AI server could be written around validation.
- **Precedence:** saved row over `.env`. Context size, timeouts and slots stay on env values. Demo mode wins over both, and saving while in demo mode is refused with 400.
- **Live swap:** `AppState.ai` is a `LiveAi` holder (`RwLock` around `ActiveAi`). Each call takes `state.ai.provider()` once and keeps it for that call. No restart.
- **Access:** reads for the owner. Save, forget and test need `Unlocked`, the same as integrations. The Tailscale identity check still applies to every `/api` route.
- **Test:** `GET /health` then the model list (`/v1/models` for llama.cpp, `/api/tags` for Ollama). It sends nothing else and never echoes the response body.
- **Model default:** not changed. The owner's LFM3-1.7B default is entered on the Settings page, not written into code or `.env`.

## Check

Run the `Verify` command from `TASK.md`, then write `check.md`.
