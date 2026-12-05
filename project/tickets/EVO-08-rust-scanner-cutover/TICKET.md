# EVO-08 · Rust scanner cut-over, and delete the Node scanner

**Phase:** 1 · **Status:** open · **Blocked by:** EVO-11 · **Blocks:** EVO-18 PR 6+
**Absorbs:** EVO-09

## Why
Two scanners are alive. The Rust scanner runs in-process (`crates/api/src/scanner/`) but descriptions still
go through the Node sidecar: `routes/descriptions.rs` refuses without `SCANNER_URL`, and compose still
starts `scanner`. The shadow run showed Rust matches Node on 10,970 postings and is 2.7× faster, so the
second scanner is pure cost.

## Done when
- [ ] Tier 0 in Rust: `canonicalize_url_key` + ATS posting id dedupe, a targets-file filter (~100–150 lines), a ~40-line Unicode guard (NFKC, invisible/bidi/tag characters), structural injection defence.
- [ ] Scans run in-process; `SCANNER_URL` and `integrations/scanner.rs` are gone.
- [ ] The 46 unexplained field differences from the 2026-11-30 shadow run are explained (one rerun allowed) or fixed.
- [ ] `scanner/`, its compose service, its CI and Trivy jobs, and the sidecar client are deleted.
- [ ] `docs/trust.md` and ADR-001 say the scanner is in-process; ADR-006 is superseded.

## Where it lives
- `crates/api/src/scanner/` — providers, jsonld, guarded HTTP client
- `crates/api/src/routes/descriptions.rs` — the sidecar dependency to remove
- `crates/api/src/integrations/scanner.rs` — delete
- `scanner/`, `scanner.Dockerfile`, `docker-compose.yml` — delete
- `.github/workflows/ci.yml` — the scanner job is already gone (ADR-014)

## Verify
```bash
cargo test -p career-os-api scanner
grep -rn "SCANNER_URL" crates/ docker-compose.yml scripts/   # must be empty
```
Then one full scan against the live boards, compared to the previous run's posting count.

## Notes
- EVO-11 first: what the filter must do depends on which facts and gates already decide.
- The 57 date differences are a known Node bug (the sidecar drops `posted_at`), not a Rust defect.
