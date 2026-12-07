# EVO-27b · Final Google teardown

**Phase:** 3 · **Status:** open · **Blocked by:** none · **Blocks:** nothing (it cleans the trust story)

## Why
B1/B2 removed the Google OAuth UI and the confirm middleware, but `google` still appears in eleven Rust
files (five more old SQL migrations), `TOKEN_ENCRYPTION_KEY` is still a fallback behind `SECRETS_KEY`, and `outside_writes` paths may
remain. Every leftover is a surface nobody tests and a story the docs keep explaining.

## Done when
- [ ] No Google code path remains: OAuth, callback, `outside_writes` (including `Kind::Draft`), `middleware/confirm.rs`.
- [ ] The key story is decided with EVO-29: one name, one source, documented in ADR-013.
- [ ] `docs/`, `docs/trust.md`, `.env.example` and `README.md` describe the self-hosted reality with no Google caveats.
- [ ] A grep for `google` returns only historical comments and ADR text.

## Where it lives
- `crates/api/src/routes/auth.rs`, `tailor.rs`, `workspace.rs`, `onboarding/detect.rs`, `db.rs`, `lib.rs`
- `crates/api/src/middleware/` — `confirm.rs`
- `.env.example`, `docs/trust.md`

## Verify
```bash
grep -rni "google" crates/api/src --include=*.rs
cargo test
```
Pass: only comments and historical references remain; the suite is green.

## Notes
- Do not reintroduce write guards: single user, tailnet perimeter, `X-CareerOS-Client` is the only CSRF guard.

## On trend (Dec 2026)

- **Make the teardown measurable.** `cargo machete` (or `cargo udeps`) for dependencies nothing references,
  `cargo bloat` for what the binary still carries, `cargo deny` for licences and advisories in what remains.
- **Delete the feature flag with the feature.** A `GOOGLE_*` variable that still parses is a surface that
  still has to be documented and tested.
- **One commit per surface.** OAuth, the confirm middleware, `outside_writes` and the docs are four
  reviewable changes, not one 2,000-line diff.
