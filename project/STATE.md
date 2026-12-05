# Project State

**How to use this file.** It records what does not change from day to day: the current phase, the scope
boundary, and the gotchas. It deliberately does **not** record branch names, commit hashes, test counts, PR
numbers, or which slice is in flight — those go stale the moment somebody merges, which is how this file
failed before. Read live state from the tools:

```bash
git status --short && git log --oneline -3   # what is checked out and what landed
gh pr list --state open                       # work in flight and its CI
gh run list --limit 5                         # what actually passed
```

**Rule: if a command above can answer it, do not put it here.** For the live ticket's progress see
`project/tickets/EVO-11-fit-gates-rubric/plan.md` and its `evidence/check.md`; for the catalog and what was
cut see `project/ROADMAP.md`.

## Current phase

**The engine, and only the engine.** Six live tickets: discovery, scanner cut-over, gates and rubric, bench,
edge, teardown. The client is deprioritised; research, tailoring and tracking live in Hermes. Six tickets were
archived with the re-cut (see `ROADMAP.md`).

## Scope boundary

**In:** scanning, extraction with evidence, hard gates, scoring, discovery, bench, the tailnet edge, teardown
of the old paths.

**Out:** the web client and its detail tests; all Hermes-side job-search work (that lives in the Job Search
Discord server and the iCloud `career/` folder, not in this repo).

## What remains, in order

1. **Shadow pipeline wiring** — extract if needed, assess, store, move the pointer, one transaction per job.
   The tests proving shadow changes no status, that a mid-call edit keeps no pointer, and that a config-hash
   change rescores without a model call ship **in the same slice**.
2. **Routes, picks and source quality.**
3. **Bench** — replay the golden set and publish the numbers. Two steps need the owner and an idle machine.
4. **Readers** — move every score reader to the shared expression so a flip to `on` is safe.
5. **Teardown** — remove the old scoring path once the readers are moved.

## Standing gotchas

- **A slice is not done until the test that constrains it ships with it.** Gates merged without the shuffle
  test; that test then found three order-dependent quote picks. Do not split a slice at a seam the design
  does not have.
- **Pull `main` after every merge.** A stale local `main` has already cost two wasted subagent runs.
- **Gate and merge:** CI is GitHub Actions (`CI Gate`), required on `main`. `gh pr merge <N> --squash`.
  Strict up-to-date is off; if `main` moved, re-run before merging.
- **Deploy:** only `bash scripts/deploy.sh --slug <x>` from clean `main` (`pull_policy: never`).
- **Heavy local runs:** `scripts/queue.sh <command>` — one at a time, so builds don't fight a deploy.
- **OrbStack:** if `docker build` stalls on `load metadata`, `orbctl stop && orbctl start`.
- **Local checks:** `source scripts/lib/docker-env.sh; career_os_docker_env`; localhost needs
  `Tailscale-User-Login`.
- **Owner-only:** live `.env`, keys, spend, personal data, the live deploy.
- **Delegation:** `careful` (MiniMax M4) has no eligible OpenRouter endpoint under this account's privacy
  settings; credits can also be exhausted mid-task. Check before planning a delegated slice, and do not
  re-dispatch the same task into the same billing error.
