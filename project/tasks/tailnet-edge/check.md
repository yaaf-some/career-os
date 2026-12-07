pass

Verify results (branch feat/tailnet-edge, from main deca918):

- `cargo fmt --all --check`: clean
- `cargo clippy --all-targets --all-features -- -D warnings`: clean
- `cargo test --locked`: full suite passed (68 + 565 + 11 tests, 0 failed) before the final test-fixture rename; after the rename, `cargo test --locked --lib middleware::auth`: 7 passed
- `docker compose config -q`: exit 0
- `scripts/pii-scan.sh HEAD`: clean

Done-when status:

- Forged-header check: passes. `middleware/auth.rs` refuses a request whose identity header appears more than once (401), and tests cover owner pass, case-insensitive match, missing/blank (401), other login (403), appended forged value (401), duplicate owner value (401), and a different header name (401).
- `docs/trust.md` updated: host Caddy subdomain, Cloudflare DNS-01, `header_up` (set, not append) trust assumption, and the static-login caveat (any request reaching the Caddy listener is the owner; gate = bind + tailnet ACL). Placeholders only.
- `deploy/caddy/Caddyfile.example` added with placeholders only.
- NOT verified: "Loopback bind + tailnet TLS setup verified without Caddy" was not exercised live. The compose file already publishes `127.0.0.1:8080`, which is a config check only. No live containers or `scripts/deploy.sh` were touched.
