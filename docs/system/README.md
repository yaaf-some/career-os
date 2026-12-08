# System docs

One file per subsystem. Start with the file that owns the code you are touching, then read the code it names. Each file was split out of the old `docs/architecture.md`; the facts were checked against the code when split.

| File | What is in it |
|---|---|
| [topology.md](topology.md) | What runs where: the container and host topology, the components table, and network and storage boundaries. |
| [auth-and-secrets.md](auth-and-secrets.md) | Tailnet request path, passkey unlock, the setup wizard, and encrypted secrets (`secrets.rs`). |
| [web.md](web.md) | The React PWA: job workspace, triage, Today, tailoring, live docs editing, and the route table. |
| [scanner.md](scanner.md) | The Node scanner sidecar, the in-process Rust scanner (`crates/api/src/scanner/`), shadow comparison, and job scanning. |
| [discovery.md](discovery.md) | AI-led discovery: the nightly run, the suggestions queue, and dedupe. |
| [ai-and-fit.md](ai-and-fit.md) | The local model (Ollama) behind one seam, its tasks, and the fit engine (`crates/api/src/fit/`). |
| [mail-calendar-alerts.md](mail-calendar-alerts.md) | IMAP mail sync, RustiCal CalDAV, linking, alerts, and the owner digest. Linear is gone (single-user collapse). |
| [data-and-storage.md](data-and-storage.md) | SQLite, the `/data` volume, profile and project docs, and where private data is allowed to live. |
| [deploy-and-edge.md](deploy-and-edge.md) | OrbStack deploy, CI (`CI Gate`), backups and Litestream, restore steps, and `tailscale serve` access. |

Work in progress on a subsystem is tracked in `project/` (`queue.json`, `ROADMAP.md`, and one folder per active task under `project/tasks/<slug>/`), not in these files. See `docs/INDEX.md`.

Nested guides for code: `crates/api/AGENTS.md`, `web/AGENTS.md`, `scanner/AGENTS.md`. Decisions: `docs/adr/`. Rules for data versus instructions: `docs/trust.md`.
