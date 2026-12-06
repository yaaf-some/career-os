# System topology and components

Topology, components and network boundaries: what runs where and what can reach what.

> Code facts here were checked against `crates/api`, `web/` and `scanner/` when this file was split out of `docs/architecture.md`. Index: [README.md](README.md).

## System Topology

```mermaid
flowchart TB
    User["User Browser / Mobile PWA"] -->|HTTPS Tailnet| Tailscale["tailscale serve\nInjects Tailscale-User-Login"]
    Tailscale -->|127.0.0.1:8080| App["app container (distroless)\ncareer-os-api (Axum) + /app/static (React 19 PWA)"]
    App -->|Single SQLite WAL database| DB[("career_os_db volume\n/var/lib/career-os/career-os.db")]
    App -->|Confined writable bind mount| Data["${DATA_DIR}:/data\nEditable profile & project Markdown + secrets.key"]
    App -->|Internal Docker network\nhttp://scanner:8081| Scanner["scanner container (node:26-alpine)\nsrc/server.mjs"]
    App -->|host.docker.internal:11434\n/api/chat, JSON schema, no tools| Ollama["Host launchd Ollama\n127.0.0.1:11434, local model"]
    App -->|Internal Docker network\nhttp://rustical:4000| RustiCal["rustical container (0.20.1)\nCalDAV (interviews VEVENT + followups VTODO)"]
    Apple["Apple Calendar & Reminders\n(macOS / iOS)"] -->|HTTPS Tailnet :5232\ntailscale serve (app token)| RustiCal
```

## Components

| Component | Runtime | Responsibility |
| --- | --- | --- |
| `career-os-api` | Rust (`crates/`), `gcr.io/distroless/cc-debian13:nonroot` (digest-pinned, UID 65532, `--healthcheck` probe, SIGTERM-graceful) | HTTP API, static PWA serving, SQLite WAL state, Tailscale owner verification + passkey unlock, AES-GCM secret encryption (`SECRETS_KEY` / `TOKEN_ENCRYPTION_KEY` / `secrets.key`), live integration reload, scanner orchestration, and the local AI harness. |
| `web` | React 19 + Vite + TypeScript (`web/`) | Compiled into `/app/static` at image build time; a mobile-first, warm and colorful PWA built on `@base-ui/react` (`coss ui` copy-and-own primitives): Jobs (list and drag board), a workspace per job, triage deck, Today, Files, Sources and Settings, with a command palette, Quick add, light and dark themes and density. Styling uses one semantic token layer in `web/src/index.css` (Warm Paper light, Monochrome dark) exposed as Tailwind utilities; `uiContract.test.ts` and `tokenContrast.test.ts` enforce the UI contract in `docs/ui-contract.md` (EVO-12). |
| `scanner` | Node.js 26 LTS (`scanner/`, `node:26-alpine`) | Internal-only sidecar on port `8081` (no host port binding) handling ATS API polling and HTML job-board fetching. |
| `rustical` | RustiCal `0.20.1` (`ghcr.io/lennart-k/rustical`, digest-pinned, `FROM scratch`, `read_only`) | Self-hosted CalDAV server (`127.0.0.1:${RADICALE_HOST_PORT:-5232}:4000`, `rustical_data` volume) holding separate `interviews` (`VEVENT`) and `followups` (`VTODO`) collections for Apple Calendar & Reminders ([ADR-012](../adr/ADR-012-rustical-caldav.md), replaced Radicale from [ADR-010](../adr/ADR-010-radicale-caldav.md)). |
| Ollama | Host process (`launchd`, `deploy/launchd/com.career-os.ollama.plist.example`) | Serves the local model on `127.0.0.1:11434`: one call at a time, one model in memory, unloaded after 5 idle minutes. The only AI backend. See [ADR-007](../adr/ADR-007-local-only-ai.md). |

## Network & Storage Boundaries

- **Ingress:** Only `127.0.0.1:8080` (app) and `127.0.0.1:${RADICALE_HOST_PORT:-5232}` (RustiCal) are published on the host loopback. Remote access is mediated exclusively by `tailscale serve`.
- **Internal network:** `scanner` (`http://scanner:8081`) and `rustical` (`http://rustical:4000`) are reachable to `app` on the Compose bridge network, alongside `garage` (S3 on `3900`) and `litestream` (no ports), the backup services (EVO-6). `app` has no `depends_on` on `rustical`.
