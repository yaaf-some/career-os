# ADR-006: In-process Rust scanner

**Status:** Accepted (2026-11-30, EVO-7). The module is built but not wired in. EVO-8 switches scans to it, and EVO-9 removes the sidecar. Until then [ADR-001](ADR-001-architecture.md) describes what runs.

## Context

ADR-001 put scanning in a separate Node container, so that parsing untrusted job-board content happens away from the database and the OAuth secrets. Live use is 56 boards on four providers: Greenhouse, Ashby, Lever and Paylocity. A second runtime, image and HTTP contract is a lot to keep up for that.

## Decision

- **A module, `crates/api/src/scanner/`, in the API process.** It shares `ScannedJob`, the posting URL key and the board link rules with the rest of the API. It has no second user, so it isn't a crate.
- **Four providers and one generic reader:** Greenhouse, Ashby, Lever, Paylocity (the `window.pageData` script on its board page), and schema.org `JobPosting` ld+json for any other page. Add a provider when a board needs it. No JavaScript rendering, no headless browser.
- **One guarded way out (`scanner/http.rs`):** GET only; https on the default port; no URL credentials, proxy or redirects; only public addresses, checked on the addresses that get dialled and on IP literals; a 30 s timeout; a body cap enforced while reading (32 MiB for board APIs, 64 MiB for Greenhouse's `/offices`, 5 MiB for pages); one retry on 429 or 503, waiting at most 30 s; 4 boards at once.
- **One new dependency:** `html5gum`, an HTML tokenizer with no dependencies of its own.
- **A failed read is never an empty board.** A changed response shape, or a page with no `JobPosting`, is an error for that board.

## Consequences

- **Untrusted input is parsed in the process that holds the database and the OAuth tokens.** The container boundary around the parsers goes away at EVO-9. What replaces it: memory-safe Rust parsers (`serde_json`, `html5gum`) with size caps, no script execution, the network guard, and the existing container hardening (distroless, non-root, read-only filesystem, no capabilities).
- **The posting guard has to move before the switch.** The sidecar's guard sanitizes and flags posting text. The Rust scanner's output has none, so nothing may save it until EVO-8 adds one.
- One runtime and one image fewer after EVO-9.
- Boards on the six providers that weren't ported are read only as generic pages, or reported as unsupported.

## Why not a line-by-line port

A first port followed the Node scanner line by line: about 8,000 lines for three providers. Most of it covered providers, options and fallbacks no saved source uses.
