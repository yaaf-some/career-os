# EVO-15 · Application Studio: requirements ↔ draft, with citations

**Phase:** 2 · **Status:** open · **Blocked by:** EVO-11 · **Blocks:** nothing

## Why
Tailoring exists (`routes/tailor.rs`) and the live docs editor replaced Google Docs, so the missing piece is
the one a human needs: the job's requirements next to your grounded facts, and the draft's claims next to
their sources. Without it, "grounded" is a promise in a README.

## Done when
- [ ] Side-by-side workbench for shortlisted jobs only (403 otherwise): requirements and grounded facts left, draft with citations right.
- [ ] Uncited claims flagged before export, not after.
- [ ] Every tailor run is a version in SQLite; export writes the docs folder and a PDF.
- [ ] Model + duration pill shows which model produced the draft.

## Where it lives
- `crates/api/src/routes/tailor.rs` — versions, citations, 403 gate
- `crates/api/src/ai/grounding.rs`, `quotes.rs` — citation checks
- `web/src/features/job/` — the workbench
- `DATA_DIR/docs` — export target

## Verify
```bash
cargo test -p career-os-api tailor
npm test
```
Manual: a non-shortlisted job returns 403; a draft with an invented claim is held back.

## Notes
- Mockup: `docs/archive/specs/mockups/05-mockup-mobile-pwa-swipe-and-studio.jpg`.
- The Google-era guards (confirm header, folder pin, caps) are gone with EVO-27b; do not reintroduce them.
