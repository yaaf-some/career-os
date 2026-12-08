# Charter

`career-os` is a self-hosted, single-user job-search operating system designed to run continuously on personal hardware (Apple Silicon Mac mini via Docker Compose on **OrbStack** and Tailscale).

## Mission

Give a single candidate full ownership of their job-search pipeline—discovery, evaluation, live-editable tailored documents, application tracking, reply monitoring, and Apple-native alerting—with mobile-first accessibility, zero cloud multi-tenancy, and strict factual grounding.

## Core Principles

1. **Single-user sovereignty:** All state lives in a single local SQLite WAL database and a user-owned data directory. No external SaaS database, no household multi-user complexity, and no shared tenant storage.
2. **Container-first on OrbStack:** Keep services containerized in Docker Compose on OrbStack (`career-os-app`, `garage`, `litestream`, `rustical`, `caddy`, `searxng`) wherever possible; run natively on macOS only when native execution is genuinely better (e.g., Apple Silicon GPU inference via `llama.cpp`/Ollama/MLX or host subscription bridges).
3. **Self-hosted & Apple-native workflow (2026-12-01 reset):** Replace Google Workspace, Google Maps, and Linear with lightweight self-hosted / Apple-native integrations—a built-in live rich-text/Markdown editor with PDF export, a self-hosted Radicale CalDAV container for Apple Calendar & Reminders, direct IMAP for Apple Mail (reading replies/alerts and saving drafts, never auto-sending), and tiered Apple-native alerting (CalDAV alarms + PWA Web Push + optional SMTP digest).
4. **Zero-trust tailnet ingress:** The application is reachable only on the user's tailnet via `tailscale serve` / Caddy identity headers (`AUTH_USER_HEADER`, single owner `ALLOWED_AUTH_USER`).
5. **Zero fabrication:** Candidate resumes, cover letters, and interview prep must trace strictly to verified user-authored source files.
6. **Public code, private data:** The repository contains zero personal information, candidate files, or credentials. Personal data lives outside the repo in `DATA_DIR` (with a writable profile/project docs folder for live editing once the live docs editor ships).

## Non-Goals

- Multi-tenant SaaS hosting, household multi-user management, team RBAC, or billing.
- Autonomous job submission or email sending without explicit human action.
- Maps / commute routing integrations or Linear issue tracking.
- Scraping behind anti-bot/CAPTCHA walls or bypassing platform access controls.
