# Project State

**Last updated:** 2026-12-06 · **Branch:** `main` at `94d5a00` · **Tests:** 517 in `career-os-api`

## Current phase

**The engine, and only the engine.** Six live tickets: discovery, scanner cut-over, gates and rubric, bench,
edge, teardown. The client is deprioritised; research, tailoring and tracking live in Hermes. Six tickets were
archived with the re-cut (see `ROADMAP.md`).

## In flight

**EVO-11 — slices 1, 2, 3a and 3b are merged.** Facts v2 with a verbatim quote per field, the seven hard
gates in spec order, the four-part rubric in integer hundredths, and `assess()` with `ENGINE_VERSION = 1`.
ADR-015 records the decision (the model extracts, code decides). 517 tests, including byte-identical output
over 100 shuffles and a pinned snapshot that fails without a version bump.

**Slice 5a is not started.** `FIT_MODE` / `FIT_BATCH_SIZE`, `fit/run.rs` and the scheduler wiring exist as a
brief, and the worktree `career-os-evo11e` (`feat/evo11-pr5a-run`) is cut and clean. It is blocked on
OpenRouter credits for delegation, not on design.

## Next

1. **5a** — shadow pipeline wiring: extract if needed, assess, store, move the pointer, one transaction per
   job; config-hash rescore with no model call. Prove shadow changes no status, in the same PR.
2. **5b** — `routes/fit.rs`, picks and source quality, `fit_id` on triage events.
3. **PR 4 — bench.** Replay the golden set and put the numbers in `evidence/`. Step 4.4 needs the owner and
   an idle machine.
4. **6.1–6.2 — readers** so a flip to `on` is safe. The web half of PR 6 is out of scope.

## Standing gotchas

- **A slice is not done until its acceptance test ships with it.** Gates merged in 3a without the shuffle
  test; that test then found three order-dependent quote picks. Do not split a slice at a seam the design
  does not have, and never defer the test that constrains the code.
- **Pull `main` after every merge.** A stale local `main` has already cost a subagent round trip twice.
- **Gate and merge:** CI is GitHub Actions (`CI Gate`), required on `main`. `gh pr merge <N> --squash`.
  Strict up-to-date is off; if `main` moved, re-run before merging.
- **Deploy:** only `bash scripts/deploy.sh --slug <x>` from clean `main` (`pull_policy: never`).
- **Heavy local runs:** `scripts/queue.sh <command>` — one at a time, so builds don't fight a deploy.
- **OrbStack:** if `docker build` stalls on `load metadata`, `orbctl stop && orbctl start`.
- **Local checks:** `source scripts/lib/docker-env.sh; career_os_docker_env`; localhost needs
  `Tailscale-User-Login`.
- **Owner-only:** live `.env`, keys, spend, personal data, the live deploy.
- **Delegation tiers:** `careful` (MiniMax M4) has no eligible OpenRouter endpoint under the account's
  privacy settings, and `standard` and `fast` both returned 402 on 2026-12-05. Check credits before
  planning a delegated slice.
