# EVO-21 · Company scout

**Phase:** 2 · **Status:** open · **Blocked by:** EVO-11, EVO-18 · **Blocks:** nothing

## Why
Company is 25% of Fit and carries no evidence: no funding, layoff or momentum signal, nothing to ask about
in an interview. This is the one place "the model has no tools" is deliberately loosened — fixed action
list, code does every fetch.

## Done when
- [ ] One research file per company, reused by every job there; refreshed ~30 days, weekly once a job is Saved or later.
- [ ] Bounded loop: the model picks each step from typed actions (`search`, `read` limited to result URLs or the company's own domain, `warn_notices`, `filings`, `github_org`, `hn_mentions`, `our_history`, `done`), ≤8 steps, Rust runs every fetch under EVO-18 rules.
- [ ] Reader → Skeptic → Rust: every claim quoted, dated, sourced; single-source, stale (>12 months) and marketing claims marked.
- [ ] Job Detail shows the score, 3–5 cited signals, confidence, and "Unknowns: ask in the interview".
- [ ] Today shows a watchlist for Applied jobs (WARN filed, postings down sharply).
- [ ] `GET /api/jobs/:id/context` serves the rail (mail threads, calendar events, follow-ups) — absorbed from EVO-14.

## Where it lives
- new: `crates/api/src/scout/`
- `crates/api/src/routes/jobs.rs` — the context endpoint
- `web/src/features/job/` — the rail; `web/src/features/today/` — the watchlist

## Verify
```bash
cargo test -p career-os-api scout
```
Plus one real company research file where every claim has a quote, a URL and a date.

## Notes
- Glassdoor and Indeed are never fetched (terms + login walls). Owner-pasted notes count as a source, labelled "from you".
- No free-form URLs, no browser automation, no cookies.
