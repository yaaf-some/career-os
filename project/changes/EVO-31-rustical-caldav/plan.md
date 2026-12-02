# EVO-31 plan

Rust env: `PATH=/opt/homebrew/opt/rustup/bin:$PATH`, `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b`. Run heavy checks through `scripts/queue.sh`. Docker: `source scripts/lib/docker-env.sh`.

- [x] **R1. Client and sync, no compose.** `integrations/caldav/mod.rs` keeps the base URL's path prefix in `collection_path`/hrefs; server fingerprint and the no-prune reset in `sync/caldav.rs`; `--set-caldav` stdin mode in `main.rs` (seals user + token); default URL and wording; drop the htpasswd/bcrypt code and the provision route in `onboarding/caldav.rs` and `routes/integrations.rs`; profile uses the compat path and the token. Verify: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.
- [x] **R2. Wizard and Settings copy.** Calendar step shows `scripts/rustical-init.sh` and the Mac `tailscale serve` command with Copy, then the profile download; Settings card text. Verify: `npm run typecheck`, `npm test`, `npm run build`.
- [ ] **R3. Compose, scripts, scans (owner review).** `docker-compose.yml` service and volume, `scripts/rustical-init.sh`, delete `deploy/radicale/` and `radicale-init.sh`, `deploy/trivy/` ignore file (new image, empty unless a finding), `scripts/ci-local.sh` and its test (`docker-thirdparty` scans the RustiCal image), Dockerfile cleanup. Verify: `scripts/ci-local.test.sh`, local gate, `docker compose config`.
- [ ] **R4. Real-image check.** Throwaway compose project (not the live stack): run `rustical-init.sh`, then an ignored Rust test or script that drives our client against it (create collections, PUT/GET/DELETE, 412, etag list, a second client's change pulled). Record the output here.
- [ ] **R5. Docs.** ADR-012, trust.md, architecture.md, README, `.env.example`, STATE.md.
- [ ] **R6. Owner checklist and live deploy.** Backup first. Deploy with the new compose, run `scripts/rustical-init.sh`, `tailscale serve`, install the profile on iPhone and Mac, check Calendar and Reminders both ways. Keep `radicale_data` until the owner confirms, then remove it.

## Execution notes / deviations

* 2026-12-02: the first draft (embed a CalDAV server) was withdrawn after reading `dav-server` and `mailrs-dav` source; see spec Problem.
* R1+R2 shipped together (one PR): the provision route is gone, so the wizard step had to change with it. The running app picks up a login saved by `--set-caldav` because the Integrations list and each scheduled CalDAV sync reload the saved settings first. The profile's address comes from the saved public address, or from the host the profile is downloaded from.
