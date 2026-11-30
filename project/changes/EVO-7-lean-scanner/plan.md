# EVO-7 plan: lean Rust static scanner

One PR from a branch off `main`. Do not start until `spec.md` is approved, with its owner questions answered.

**Checks after each step:** `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`. Loopback tests need an unsandboxed run. `cargo` is in `/opt/homebrew/opt/rustup/bin`.

**Rules:** synthetic "Acme" fixtures only, inline in each module's tests. Read the discarded port for ideas only; copy none of its machinery. Paths below are under `crates/api/src/scanner/`.

## Line budget (including tests)

| File | Lines | File | Lines |
|---|---|---|---|
| `mod.rs` | 220 | `lever.rs` | 140 |
| `http.rs` | 300 | `paylocity.rs` | 100 |
| `html.rs` | 110 | `jsonld.rs` | 160 |
| `greenhouse.rs` | 150 | **Module total** | **1,320** |
| `ashby.rs` | 140 | `shadow.rs` (until EVO-9) | 160 |

Above 1,500 lines without `shadow.rs`, stop and ask.

## Steps

1. [x] **Guarded client** (`http.rs`, `lib.rs` module line)
   - `is_public(IpAddr)`, URL check (https, port, credentials, IP literal), `Resolve` impl, no redirects, no proxy, timeout, `chunk()` loop for the cap, one retry.
   - Errors keep the status and `Location`. A `#[cfg(test)]` constructor allows loopback http; release builds have no way to turn the guard off.
   - Verify: table tests for each blocked and allowed address; the resolver rule on a mixed public and private list; mock-server tests for redirect, size cap with and without `Content-Length`, retry once, `Retry-After` limit. The real constructor refuses `https://127.0.0.1/` and `https://localhost/`.
2. [x] **HTML helpers** (`html.rs`, root `Cargo.toml`, `crates/api/Cargo.toml`)
   - Add `html5gum`, always with `naively_switch_states(true)`. `to_text` (breaks for block tags and list items, skips script and style, 20,000-character cap), `ld_json_blocks`, and the double decode for Greenhouse.
   - Verify: tests for double-encoded markup, `<10 engineers`, entities, upper-case tags, unclosed script, and `script` and `style` bodies containing `>` and `</b>` staying whole. `cargo tree` shows no new transitive crates.
3. [x] **Types and three ATS providers** (`mod.rs`, `greenhouse.rs`, `ashby.rs`, `lever.rs`)
   - `Posting`, workplace and date helpers. Each provider is serde structs, one pure parse function and a short fetch.
   - Move `scan_greenhouse`, `scan_ashby`, `scan_lever`, `scan_ats_board`, `with_bases`, their base fields and their test out of `integrations/scanner.rs`.
   - Verify: one fixture per field-table row, a wrong response shape (error) and an empty board (empty list).
4. [ ] **JSON-LD and Paylocity** (`jsonld.rs`, `paylocity.rs`)
   - Paylocity: find `window.pageData =`, then let `serde_json`'s stream deserializer read one value (no brace scanner). A 302 to `JobNotFound` means gone.
   - Verify: JSON-LD object, array, `@graph`, array `@type`, bad block beside a good one, unsafe `url`, no posting. Paylocity internal and hidden-location rows, `};` inside a title, no `pageData`.
   - Check one live Paylocity detail page for `JobPosting` ld+json. Record only yes or no in the PR, and save nothing from the page.
5. [x] **Orchestration and detail fetch** (`mod.rs`; `routes/sources.rs` only for visibility)
   - Resolve targets through `board_link`; `scan_boards` with 4 permits, one result or error per source; `fetch_postings` with posting-reference parsing and the per-call Ashby map.
   - Verify: one board failing leaves the others; reference parsing refuses bad names and ids; `ok`, `gone`, `empty`, `unsupported`, `error`; one Ashby board is fetched once per batch.
6. [ ] **Shadow command** (`shadow.rs`, `main.rs`)
   - `--scan-shadow`, as in the spec: read-only database, `portalsConfig: {}`, `accepted` plus `rejected`, one key function, 600 s sidecar timeout.
   - Verify: a mock sidecar and mock boards give the expected counts; default output contains no company name, title or URL.
   - Smoke test: run the branch sidecar locally against an Acme database. Never use the live database or ports 8080 and 8787.
7. [ ] **Docs** (`docs/adr/ADR-006-in-process-scanner.md`, `docs/architecture.md`, `docs/trust.md`)
   - ADR-006: in-process module; replaces ADR-001's scanner plane at EVO-9; parsing untrusted input moves into the API process.
   - Architecture and trust: say the module exists and is not wired in, and list its guard. The posting-fetch trust rule changes at EVO-8.
8. [ ] **Finish** (`project-verify-archive`)
   - All checks plus `cargo audit`; the OpenAPI export is unchanged; count lines against the budget; PII scan of tracked and untracked files.
   - Update `project/STATE.md`, open the PR, keep `CI Gate` green. No auto-merge.

## After merge (owner approval needed)

9. [ ] Deploy as usual (database backup first), then `docker compose -p career-os exec app /app/career-os-api --scan-shadow`.
10. [ ] Post provider totals only on the PR. Explain each difference or fix it in a follow-up PR. Meeting the parity bar unblocks EVO-8.

## Execution Notes / Deviations

- **Stopped on the line cap.** After the code for steps 1–5, `wc -l` gives 2,230 lines (about 1,450 code, 780 tests) against a cap of about 1,500; `shadow.rs` is not written. The total should have been checked after step 3. Waiting for the owner's decision.
- Step 4 is unticked: the code and tests are done, the optional live Paylocity detail-page check is not.
- `workplace_type` is `unknown` when nothing says otherwise, and "hybrid" wins over "remote", because saved rows follow the Node filter.
- Posting-detail fetch is in `detail.rs`, not `mod.rs`. It reads items one at a time.
- The module returns `ScanError`, not `AppError`: the detail statuses need the HTTP status and `Location`.
- User-Agent: `Mozilla/5.0 (compatible; career-os-scanner/0.1)`.

## Hand-off to EVO-8

Add the posting guard before any ingest; carry over the 45-day age cutoff and filters; use `Posting.ats_id` for dedupe; wire `scan_boards` and `fetch_postings`; update `docs/trust.md`.
