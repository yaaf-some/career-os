# EVO-11 — evidence, merged slices 1–3b

**Last updated:** 2026-12-06 · **State:** in progress; no host check or golden replay yet.

## Checks on `main` at `94d5a00`

```
cargo fmt --check                                       pass
cargo clippy --all-targets --all-features -- -D warnings pass
cargo test --locked                                     517 passed, 0 failed
```

Progression: 418 → 437 (PR 1) → 464 (PR 2) → 504 (3a) → 517 (3b).
The `e2e` suite separately: 13 tests, 22 s, green (EVO-17, right-sized from 34 tests / 254 s / 17 failing).

## Merged slices

| Slice | PR | What it proved |
|---|---|---|
| 1 — classifiers and settings | #149 | Shared title/level/place matching; `role_families` and `fit` blocks; validation. +19 tests. |
| 2 — facts v2 and storage | #150 | Verbatim quote per field, per-field support checks, uncacheable `jd-extract`; four new tables and an additive migration with a test that seeds the previous schema and keeps every row. +27 tests. |
| 3a — config, gates, rubric | #151 | Stable SHA-256 config hash over canonical JSON with no floats in it; seven gates in spec order; four rubric parts in integer hundredths. +40 tests. |
| 3b — assess and proof | #153 | `assess()` with `ENGINE_VERSION = 1`; 39 hand-written fixtures; byte-identical output over 100 shuffles; pinned snapshot that fails on an unnoticed result change. +13 tests. |
| ADR-015 | #152 | The model extracts; code decides; why. |

## Defect found and fixed

The 100-shuffle test found three gate picks that used whichever item came first in the input list — the
authorization quote, the outside-area location, and the dealbreaker signal quote. The verdicts were unaffected
(the candidates were filtered by the gate condition before the quote was chosen), but the **recorded evidence**
was order-dependent. All three now pick by lowest value and quote, with a reversed-order test added. This is
why the shuffle test ships with the code it constrains.

## Not yet recorded

- Plan 2.9 — host extraction check with a seed, on an idle machine, with the owner's go-ahead.
- Plan 4.4 — golden-set replay, `--repeat 5`, with the owner's sign-off on the local fit config; checksums of
  the read-only golden folder before and after; counts only in the PR body.
- Plan 5a/5b — shadow pipeline wiring and routes, then backfill over existing jobs.
