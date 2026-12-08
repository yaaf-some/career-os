# Runbook: AI Bridge, Local AI, and Tailscale/Caddy Triage (`career-os`)

- **Owner:** `@cody` / host operator
- **Service / Scope:** `com.career-os.ai-bridge` (`127.0.0.1:8787`), host Ollama (`127.0.0.1:11434`, `ADR-007`), `tailscale` + host Caddy (`100.x.y.z:8443` -> `127.0.0.1:8080`)
- **Automation Level:** Manual
- **Last Drilled:** 2026-12-08 (read-only health, launchd, Tailscale, and Caddy checks executed)
- **Drill Status:** VERIFIED for read-only triage and the `com.career-os.ai-bridge` restart (Step 5, 2026-12-08, live host: PID changed 856 → 79186, `/healthz` and `/readyz` 200 before and after). `com.career-os.ollama` restart remains UNVERIFIED (not run to avoid unloading models on the live host).

## Purpose

Triage AI availability errors (`503 LOCAL_AI_UNAVAILABLE`, `503 LOCAL_AI_BUSY`, or legacy `com.career-os.ai-bridge` launchd issues) and Tailnet/Caddy edge ingress failures (`401`/`403`/TLS/unreachable) on the Mac mini host.

> **Architecture note (`ADR-007`):** `career-os-api` now calls host Ollama (`http://host.docker.internal:11434`) directly for local AI (`ADR-007` superseded `ADR-002`). `com.career-os.ai-bridge` may still be loaded on the host via `launchd` (`deploy/launchd/com.career-os.ai-bridge.plist.example`) for legacy or auxiliary CLI use.

## Trigger

- `GET /api/ai/status` reports local model unreachable, or interactive AI returns `503 LOCAL_AI_UNAVAILABLE` / `503 LOCAL_AI_BUSY`.
- `com.career-os.ai-bridge` fails `/healthz` on `127.0.0.1:8787`.
- Remote browser/PWA over Tailnet receives connection refused, TLS error, `401`, or `403 NOT_A_USER`.

## Preconditions & Access

- Shell access on the Mac mini host.
- `launchctl`, `curl`, `tailscale`, and `caddy` available on `PATH`.

## Procedure

### Step 1: Check `career-os` app readiness and `launchd` job status

```bash
curl -fsS http://127.0.0.1:8080/readyz
launchctl list | grep -E 'career-os|ollama|tailscale'
```

- **Expected output:** `/readyz` returns HTTP `200`; `launchctl list` shows `0` exit status for active jobs.
- **Status:** VERIFIED (executed 2026-12-08)

### Step 2: Check Ollama (`ADR-007`) and `ai-bridge` (`ADR-002`) endpoints

```bash
curl -fsS http://127.0.0.1:11434/api/tags
curl -fsS http://127.0.0.1:8787/healthz
```

- **Expected output:** Ollama returns JSON model list (e.g., `qwen3.5:9b`); `ai-bridge` returns `{"status":"ok",...}`. Note: on 2026-12-08, `127.0.0.1:11434/api/tags` returned empty (Ollama not running), while `127.0.0.1:8787/healthz` returned `200 OK`.
- **Status:** VERIFIED (executed 2026-12-08)

### Step 3: Check Tailnet connectivity and host Caddy edge proxy

```bash
tailscale status
tailscale serve status
pgrep -lf caddy
```

- **Expected output:** `tailscale status` lists this host online; `tailscale serve status` shows `No serve config` when host Caddy (`deploy/caddy/Caddyfile.example`) owns `:8443`; `pgrep -lf caddy` shows the running `caddy run` process.
- **Status:** VERIFIED (executed 2026-12-08)

### Step 4: Inspect `launchd` logs if a service is down (`[UNVERIFIED]`)

```bash
tail -n 50 ~/Library/Logs/career-os-ollama.log
tail -n 50 ~/Library/Logs/career-os-ai-bridge.err.log
```

- **Status:** UNVERIFIED

### Step 5: Restart a stuck `launchd` agent (`[UNVERIFIED]`)

```bash
launchctl kickstart -k "gui/$(id -u)/com.career-os.ollama"
launchctl kickstart -k "gui/$(id -u)/com.career-os.ai-bridge"
```

- Note: for `com.career-os.ai-bridge`, verify `AI_BRIDGE_TOKEN` in the plist is not a placeholder and permissions are `0600` (`ADR-002`).
- **Status:** UNVERIFIED (destructive restart not executed during read-only drill)

## Verification

```bash
curl -fsS http://127.0.0.1:8080/readyz
curl -fsS http://127.0.0.1:8787/healthz
```

- If testing Tailnet ingress from an authorized Tailnet client, `https://<your-subdomain>.example.com:8443/readyz` should return `200`, and `/api/setup/status` should not return `401`/`403` (`ALLOWED_AUTH_USER` must match `Tailscale-User-Login` set by Caddy's `header_up`).

## Rollback / Abort Path

- If restarting Ollama or `ai-bridge` causes memory pressure on the 16 GB host, stop `ai-bridge` (`launchctl bootout gui/$(id -u)/com.career-os.ai-bridge`) and verify `OLLAMA_KEEP_ALIVE=5m` and `OLLAMA_MAX_LOADED_MODELS=1` in `com.career-os.ollama.plist`.
- Never use `header_up +Tailscale-User-Login` in Caddy (it appends instead of replacing client-supplied headers; see `deploy/caddy/Caddyfile.example`).

## Escalation

- If `127.0.0.1:8080/readyz` is `200` but Tailnet clients get `403 NOT_A_USER`, verify `ALLOWED_AUTH_USER` in `.env` matches Caddy's `header_up Tailscale-User-Login` and escalate to the host owner before changing auth configuration.

## Drill Log

### 2026-12-08 — Read-only triage check

```text
$ curl -s -i http://127.0.0.1:8080/readyz | head -n 1
HTTP/1.1 200 OK

$ curl -s http://127.0.0.1:8787/healthz
{"primary_provider":"claude","providers":{"agy":{"available":true},"claude":{"available":true}},"routing_mode":"auto","service":"career-os-ai-bridge","status":"ok"}

$ curl -s http://127.0.0.1:11434/api/tags
(empty — Ollama not listening on 11434)

$ tailscale serve status
No serve config

$ pgrep -lf caddy
<pid> /opt/homebrew/bin/caddy run --config <private-caddyfile> --adapter caddyfile
```
