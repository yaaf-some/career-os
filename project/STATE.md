# State

Last updated 2026-12-08. Source of truth for pass/fail is `project/queue.json`; this file records context the queue does not.

## Shipped this week

- Runbooks drilled and merged: #193, #196. Sqlite restore is PARTIAL (destructive live-volume restore unverified).
- Archive sweep: `runbook-system` archived, #197 merged (`b7e9452`).

## Open blockers

- **Local model path mismatch.** The app's local AI client is written for Ollama (`/api/chat`, `.env` points at `:11434`). The host runs llama.cpp (`llama-server`, LFM3-1.7B) on `127.0.0.1:8098`, which also serves Hindsight extraction with `--parallel 1`. The model path needs a decision before `ai-bench-routing` or any model-backed discovery step can run.
- **Golden set location** for `ai-bench-routing` is not in the repo or `example-data/`; owner to point at it.
- **Caddy hop unverified.** `deploy/caddy/Caddyfile.example` and the live config in `~/.hermes/caddy/Caddyfile` need an end-to-end check; direct probes to the tailnet address returned no response.

## Decisions pending (owner)

- `ai-discovery`: which API sources are on by default; whether the ATS index stays off.
- Model path: fix the app for llama.cpp, or install Ollama.

## Housekeeping

- Old legacy ids are retired; see `project/archive/` (legacy id map).
- `docs/adr/` and migrations keep historical legacy-id references by design; do not rewrite them.
