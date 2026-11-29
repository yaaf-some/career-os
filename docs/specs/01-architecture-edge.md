# Career-OS — Architecture & Self-Hosted Upgrade Spec

**Repo:** [yaaf-some/career-os](https://github.com/yaaf-some/career-os) \| **Target Domain:** `career.example.com` (Cloudflare DNS) \| **Host:** 16 GB Mac mini M2 (portable to headless Linux)

## 1\. Current Baseline (Keep vs. Replace)

- **Keep:** Rust/Axum API \+ SQLite WAL \+ React 19 PWA (`@base-ui/react`, `@tanstack/react-table`), encrypted Google OAuth2 tokens (`TOKEN_ENCRYPTION_KEY`), `.gitleaks.toml`.  
- **Replace / Decouple:** Node.js `scanner` sidecar (`scanner:8081`), macOS-only `launchd` `ai-bridge`, hardcoded `ALLOWED_TAILSCALE_USER` / `*.ts.net` ingress, `arm64`\-only container builds.

*Reference diagrams:* `mockups/01-career-os-upgraded-architecture.jpg`, `mockups/07-edge-single-to-multi-user.jpg`

## 2\. Target Component Upgrades (Decision Table)

| Layer | Current | Target Upgrade | Why / How It Helps | Key Requirement / Link |
| :---- | :---- | :---- | :---- | :---- |
| **Ingress & DNS** | `tailscale serve` (`*.ts.net`) | `career.example.com` (grey-cloud A record \-\> Tailscale IP) \+ [Caddy](https://caddyserver.com/) ([`dns.providers.cloudflare`](https://caddyserver.com/docs/modules/dns.providers.cloudflare)) | Replaces non-portable `*.ts.net` URLs and removes managed-VPN lock-in; real HTTPS certs with zero open router ports. | ACME DNS-01 private HTTPS; optional [Headscale](https://headscale.net/stable/ref/oidc/) or [Pangolin](https://github.com/fosrl/pangolin) \+ [CrowdSec](https://www.crowdsec.net/) for public demos. |
| **Auth** | Hardcoded `Tailscale-User-Login` | Configurable `AUTH_USER_HEADER` | Decouples app logic from one vendor's proxy; same binary works behind Tailscale, Caddy+Authentik, or Pangolin. | Support `Tailscale-User-Login`, `Remote-User`, or [Authentik](https://goauthentik.io/) `X-Authentik-Username`. |
| **ATS Scanner** | Node.js container (`scanner:8081`) | Tier A: Rust `reqwest`\+`scraper` (JSON/JSON-LD); Tier B: [Lightpanda](https://lightpanda.io/) ([GitHub](https://github.com/lightpanda-io/browser)) Zig CDP fallback | Removes Node.js/`node_modules` supply-chain and RAM liability; eliminates an always-on container for \~80% of portals and cuts browser RAM \~9x–16x ([ScrapeOps](https://scrapeops.io/web-scraping-tools/lightpanda/)). | Run any browser sidecar ephemeral, non-root, `read_only: true`, `cap_drop: [ALL]`, optional [gVisor](https://gvisor.dev/). |
| **Database DR** | Local SQLite WAL only | SQLite WAL \+ [Litestream](https://litestream.io/) \-\> Cloudflare R2 | Avoids Postgres RAM/ops overhead while adding continuous offsite point-in-time recovery. | Continuous \~1s–10s WAL replication ([OpenRun](https://openrun.dev/docs/applications/litestream/)); verify with restore drill. |
| **Containers & CI** | `arm64` Docker Compose | Multi-arch (`arm64`\+`amd64`) musl Rust `scratch`/distroless image \+ [Trivy](https://trivy.dev/) CVE/SBOM gate | Cuts image size to \~15–25 MB with zero shell; enables Linux/VPS deploys and automated CVE/SBOM gates. | On Linux hosts, migrate to rootless [Podman Quadlets](https://docs.podman.io/en/latest/markdown/podman-quadlet-basic-usage.7.html). |
| **AI Layer** | macOS `launchd` `ai-bridge` | OpenAI-compatible `AI_GATEWAY_URL` \-\> [LiteLLM](https://www.litellm.ai/) | Removes macOS lock-in, enables \$0 local MLX routing, and directly mirrors `stator` Lab 07\. | See `02-hybrid-ai-litellm.md`. |

## 3\. Phased Rollout & Acceptance Criteria

1. **Phase 0 (Security Priority):** Apply `05-google-docs-write-guard.md` (kill switch, CSRF/Origin guard, `drive.file` scope, folder pinning).  
2. **Phase 1 (Edge & Auth):** Configurable `AUTH_USER_HEADER`, Cloudflare DNS-01 `Caddyfile` for `career.example.com`, updated Google OAuth redirect URIs.  
3. **Phase 2 (Supply Chain & DR):** Multi-arch `scratch` Dockerfile, Trivy CI gate, Litestream replication to Cloudflare R2 \+ restore test.  
4. **Phase 3 (Scanner Kill):** Native Rust ATS/JSON-LD extractors \+ ephemeral Lightpanda fallback; remove Node.js container.  
5. **Phase 4 (Hybrid AI):** Wire `AI_GATEWAY_URL` to LiteLLM (`02-hybrid-ai-litellm.md`).

## 4\. Agent Execution Contracts, Config Skeletons & Verification

### A. New Environment Variable Contract (`.env.example`)

- `AUTH_USER_HEADER=Tailscale-User-Login` (supports `Remote-User` or `X-Authentik-Username`)  
- `ALLOWED_AUTH_USER=you@example.com`  
- `CLOUDFLARE_API_TOKEN=` (scoped strictly to `Zone:DNS:Edit` on `example.com`)  
- `AI_GATEWAY_URL=http://litellm:4000/v1`  
- `LITESTREAM_ACCESS_KEY_ID=` / `LITESTREAM_SECRET_ACCESS_KEY=` / `R2_ENDPOINT=` / `R2_BUCKET=career-os-backups`

### B. Target Config Skeletons

**`Caddyfile` (`career.example.com`):**

```
career.example.com {
    tls {
        dns cloudflare {env.CLOUDFLARE_API_TOKEN}
    }
    reverse_proxy career-os:8080 {
        header_up X-Forwarded-Proto https
    }
}
```

**`litestream.yml` (SQLite WAL \-\> Cloudflare R2):**

```
dbs:
  - path: /var/lib/career-os/career-os.db
    replicas:
      - type: s3
        bucket: ${R2_BUCKET}
        path: career-os.db
        endpoint: ${R2_ENDPOINT}
        sync-interval: 10s
```

### C. Failure Modes, Break-Glass & Non-Goals

- **Healthchecks:** Expose `/healthz` (process liveness) and `/readyz` (SQLite WAL writable).  
- **Break-glass access:** Keep `127.0.0.1:8080` bound on the Mac mini so local SSH/tailnet port-forwarding works if Caddy or Cloudflare DNS fails.  
- **Non-Goals (Do Not Touch):** Do NOT migrate SQLite to Postgres; do NOT modify private candidate files under `DATA_DIR`; do NOT expose ports 80/443 on the home router; default to single-user allowlist today (`ALLOWED_AUTH_USER`), but thread a `user_id` context through auth middleware, DB access, and `DATA_DIR` paths so multi-user expansion is additive, not a rewrite.

### D. Verification & Portfolio Benchmark Commands

- `docker compose config -q`  
- `cargo test --workspace`  
- `trivy image --severity HIGH,CRITICAL ghcr.io/yaaf-some/career-os:latest`  
- `docker stats --no-stream` (capture before/after idle MiB RAM receipt for portfolio)

### E. Multi-User Expansion Path (Zero-Bloat Readiness)

- **Identity:** Upgrade `AUTH_USER_HEADER` from single-user Tailscale to [Authentik](https://goauthentik.io/) OIDC / ForwardAuth behind [Pangolin](https://github.com/fosrl/pangolin) \+ [CrowdSec](https://www.crowdsec.net/) on `career.example.com`.  
- **Tenant Isolation:** Keep SQLite WAL via per-user SQLite files (`/var/lib/career-os/users/<user_id>.db` \+ Litestream) or mandatory `user_id` scoping on every table \+ per-user `DATA_DIR/<user_id>`.  
- **OAuth & Secrets:** Store Google Workspace OAuth2 tokens keyed by `user_id` (encrypted with `TOKEN_ENCRYPTION_KEY`).