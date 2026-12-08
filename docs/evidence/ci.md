# Evidence — what CI actually cost

Measured from the GitHub Actions run history before the pipeline was replaced (2026-12-02), and after
(2026-12-05). This is the data behind ADR-014.

## Before

Across the last 30 runs: median ~1 minute, p90 ~7 minutes. The tail was not the checks — it was three
structural costs.

| Job | Warm | Cold |
|---|---|---|
| `ai-bridge` (macOS runner, 10× minutes) | 47–56 s | **838 s** |
| Container app (hadolint, build, Trivy) | 250 s | 408 s |
| Rust (fmt, clippy, test, OpenAPI, audit) | 152 s | 180 s |
| Web (typecheck, test, build) | 26–44 s | — |
| Security (gitleaks, actionlint, zizmor) | 23–27 s | — |

1. **The macOS job** built a crate that is being deleted (hybrid AI backend, cut). One cold run set the wall clock for the
   whole PR, at ten times the per-minute rate.
2. **The container build ran on every Rust or web change**, recompiling what `rust-test` and `web` had
   already compiled.
3. **`cache-to: type=gha,mode=max` on every run.** `mode=max` exports every intermediate layer of a
   cargo-chef build. The repo cache budget is 10 GB, so those exports evicted the Rust and npm caches —
   the next run started cold. The cold starts fed themselves.

Two smaller faults: `CI Gate` counted `cancelled` as failure, so one slow job turned green PRs red, and
`push: main` re-ran everything the PR had just proved.

## After

| Job | Time |
|---|---|
| Detect stack changes | 5–7 s |
| Rust lint (fmt, clippy) | 90–124 s |
| Rust test (unit, OpenAPI, audit) | 231 s |
| Web | 26 s |
| Scanner | 6 s |
| Containers (only when image inputs change) | 300–334 s |
| Third-party images (Trivy) | 51 s |
| Security | 26–31 s |
| **CI Gate** | **2–3 s** |
| **Docs-only PR, end to end** | **45 s** |
| **Full matrix, end to end** | **~354 s** |

What changed:

- Jobs are selected by changed path; a docs PR skips every stack job.
- `rust-lint` is split from `rust-test`, so a formatting failure returns in ~90 s instead of 4 minutes.
- The container job runs only when the image inputs change (Dockerfiles, lockfiles, compose, trivy
  ignores), and writes cache only from `main`. `mode=max` on a PR is banned.
- The Rust cache saves only on `main`: PR caches are scoped to their PR and cannot be read by anyone else,
  so saving there spends the budget for nothing.
- `CI Gate` treats `skipped` and `success` as pass, and only `failure`/`cancelled` as fail.
- `merge_group` is supported, so the merge queue can replace "update the branch and re-gate".
- No job runs on the deploy host. A PR cannot execute code on the machine that serves the app.

## Why this is written down

The first version of this pipeline was replaced because it felt slow. The measurement showed the feeling was
right and the diagnosis was wrong: the checks were cheap, the structure was expensive. Keeping the numbers
means the next person — or the next version of me — does not repeat the guess.
