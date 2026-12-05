# EVO-27b · Final Google teardown

**Phase:** 3 · **Status:** open · **Blocked by:** none · **Blocks:** nothing (it cleans the trust story)

## Why
B1/B2 removed the Google OAuth UI and the confirm middleware, but `google` still appears in nine Rust
files, `TOKEN_ENCRYPTION_KEY` is still a fallback behind `SECRETS_KEY`, and `outside_writes` paths may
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
