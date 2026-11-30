# EVO-7 plan: lean Rust static scanner

One PR from a branch off `main`. Do not start until `spec.md` is approved, with its owner questions answered.

**Checks after each step:** `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`. Loopback tests need an unsandboxed run. `cargo` is in `/opt/homebrew/opt/rustup/bin`.

**Rules:** synthetic "Acme" fixtures only, inline in each module's tests. Read the discarded port for ideas only; copy none of its machinery. Paths below are under `crates/api/src/scanner/`.

## Line budget (including tests)

The estimate is below. Actual: `mod.rs` 520 and `detail.rs` 277 (797 against 220), `http.rs` 343, `html.rs` 156, `greenhouse.rs` 145, `ashby.rs` 177, `lever.rs` 141, `paylocity.rs` 204, `jsonld.rs` 209. **Module total 2,172** (1,364 code, 808 tests). `shadow.rs` is 400 (277 code).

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
4. [x] **JSON-LD and Paylocity** (`jsonld.rs`, `paylocity.rs`)
   - Paylocity: find `window.pageData =`, then let `serde_json`'s stream deserializer read one value (no brace scanner). A 302 to `JobNotFound` means gone.
   - Verify: JSON-LD object, array, `@graph`, array `@type`, bad block beside a good one, unsafe `url`, no posting. Paylocity internal and hidden-location rows, `};` inside a title, no `pageData`.
   - Check one live Paylocity detail page for `JobPosting` ld+json. Record only yes or no in the PR, and save nothing from the page.
5. [x] **Orchestration and detail fetch** (`mod.rs`; `routes/sources.rs` only for visibility)
   - Resolve targets through `board_link`; `scan_boards` with 4 permits, one result or error per source; `fetch_postings` with posting-reference parsing and the per-call Ashby map.
   - Verify: one board failing leaves the others; reference parsing refuses bad names and ids; `ok`, `gone`, `empty`, `unsupported`, `error`; one Ashby board is fetched once per batch.
6. [x] **Shadow command** (`shadow.rs`, `main.rs`)
   - `--scan-shadow`, as in the spec: read-only database, `portalsConfig: {}`, `accepted` plus `rejected`, one key function, 600 s sidecar timeout.
   - Verify: a mock sidecar and mock boards give the expected counts; default output contains no company name, title or URL.
   - Smoke test: run the branch sidecar locally against an Acme database. Never use the live database or ports 8080 and 8787.
7. [x] **Docs** (`docs/adr/ADR-006-in-process-scanner.md`, `docs/architecture.md`, `docs/trust.md`)
   - ADR-006: in-process module; replaces ADR-001's scanner plane at EVO-9; parsing untrusted input moves into the API process.
   - Architecture and trust: say the module exists and is not wired in, and list its guard. The posting-fetch trust rule changes at EVO-8.
8. [ ] **Finish** (`project-verify-archive`)
   - All checks plus `cargo audit`; the OpenAPI export is unchanged; count lines against the budget; PII scan of tracked and untracked files.
   - Update `project/STATE.md`, open the PR, keep `CI Gate` green. No auto-merge.

## After merge (owner approval needed)

9. [ ] Deploy as usual (database backup first), then `docker compose -p career-os exec app /app/career-os-api --scan-shadow`.
10. [ ] Post provider totals only on the PR. Explain each difference or fix it in a follow-up PR. Meeting the parity bar unblocks EVO-8.

## Execution Notes / Deviations

- **Line cap.** After steps 1–5 the module was 2,230 lines (1,447 code, 783 tests) against a cap of about 1,500. The total should have been checked after step 3. The coordinator chose to keep the scope, with one simplification pass on `mod.rs` and `detail.rs`. The pass took those two files from 840 to 797 lines and the module to 2,172. Providers now hand raw values to one set of row rules in `mod.rs`, so `mod.rs` shrank little and the provider files shrank instead.
- The pass removed the UTF-8 BOM strip before JSON parsing: no fixture used it. A board that sends a BOM would show as a Rust error in the shadow run.
- **Paylocity detail pages:** yes, a live public posting page carried one `JobPosting` ld+json block with a description (checked 2026-11-30; two other posting links had expired and redirected). Nothing from the page was saved.
- **Shadow command:** `--db` takes a household user id, as `--backup-stdout` does, not a path. Title and location are compared for every posting both sides found, not only accepted ones: the sidecar's default filters apply even with `portalsConfig: {}` and reject most postings, and rejected ones still carry both fields. It is 277 lines of code, not 160.
- **Smoke test:** the branch sidecar and a throwaway database with sources named Acme: made-up board names (both sides report HTTP 404), then the ATS vendors' own public Greenhouse, Lever and Ashby boards. 112 postings found by both, none by one side only, no title or location differences, database file unchanged. Of the 2 postings the sidecar accepted, both differ in date (next point).
- **Found in the sidecar, not changed here:** its Greenhouse, Lever and Ashby providers pass `postedAt` as epoch milliseconds, and `toIsoOrNull` in `pipeline.mjs` turns a number into `null`. So scans store no posting date for them, and the posting age cutoff never applies to them. Saved live rows weren't checked.
- `workplace_type` is `unknown` when nothing says otherwise, and "hybrid" wins over "remote", because saved rows follow the Node filter.
- Posting-detail fetch is in `detail.rs`, not `mod.rs`. It reads items one at a time.
- **Oversized Greenhouse boards (follow-up PR, owner-approved).** The shadow run showed two boards over 32 MiB, so spec question 5's "no fallback" was wrong. The scanner now ports the sidecar's fallback: the list without `content=true`, plus `/offices` (64 MiB cap).
- The module returns `ScanError`, not `AppError`: the detail statuses need the HTTP status and `Location`.
- User-Agent: `Mozilla/5.0 (compatible; career-os-scanner/0.1)`.

## Hand-off to EVO-8

Add the posting guard before any ingest; carry over the 45-day age cutoff and filters (it will start dropping old Greenhouse, Lever and Ashby postings, which the sidecar never dated); decide in `docs/trust.md` whether a posting link read from a page may be fetched; use `Posting.ats_id` for dedupe; wire `scan_boards` and `fetch_postings`; update `docs/trust.md`.
