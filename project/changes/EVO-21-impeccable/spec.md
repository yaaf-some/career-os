# EVO-21: Adopt impeccable as the design tooling, then critique every screen

**Status:** Approved (2026-11-30; owner widened the scope to a full critique and a refine-or-redesign decision guide)
**Linear:** none yet (local id; add to the map in `project/evolution.md` when the issue exists)
**Track:** E (UX). Comes after EVO-12 (merged, #61) and before EVO-13/14/15.

## Problem

EVO-12 gave the web app tokens, `ui/` primitives, a written UI contract and tests that enforce it. What it does not give agents is a shared design vocabulary. Without one:

- Design requests get vague prompts ("make it nicer"), and the agent guesses.
- Nothing reviews UX as a whole: hierarchy, flow, empty and error states, copy. The contract tests only check tokens and spacing.
- The owner wants the app to reach a "correct and desired shape and style", but nobody has decided whether the EVO-12 look is that style or whether it should be replaced.

[impeccable](https://github.com/pbakaus/impeccable) (Apache-2.0, v4.12.0 released 2026-11-28) is a skill for coding agents. It has named commands (`shape`, `critique`, `audit`, `polish`, `layout`, `typeset`, `clarify`, …), two context files (`PRODUCT.md`, `DESIGN.md`) that every command reads, and a detector with 62 rules plus a hook that runs it after UI edits.

## Goals

1. Install impeccable 4.12.0 for this project only, pinned, for Claude Code and Antigravity, with the design hook on.
2. Write `PRODUCT.md` (who the app is for and what it must do) and `DESIGN.md` (the visual system). Keep one source of truth: `DESIGN.md` describes and links to `web/src/index.css` and the AGENTS.md UI contract, and does not copy token values.
3. Make the AGENTS.md contract win over impeccable's general taste: write it into `DESIGN.md` as the brief. Where a detector rule fights the contract, waive it in impeccable's config with a reason rather than changing code.
4. **Inventory everything the app has:** every route, tab, dialog, drawer, palette, toast, empty, loading and error state, onboarding and household flow, and the PWA chrome (icons, theme colour, install).
5. **Critique all of it.** Run a read-only `critique` and `audit` per surface against a local throwaway instance with synthetic data, and write one report.
6. **Write a decision guide** that weighs **refine** (keep EVO-12's world) against **redesign** (a new visual world, which reopens EVO-12), with enough evidence that the owner can choose. Redesign gets real candidate directions, not a strawman.
7. Record how impeccable is used in EVO-13/14/15: `shape` before building, `critique` and `polish` before the PR, one screen per PR.

## Non-goals

- No UI code changes in this change. Fixes from the critique go into EVO-13/14/15, or into a redesign change if the owner chooses that.
- No live mode (`/impeccable live`). Its Apply step runs `claude` with permission checks bypassed, and its overlay would fight the strict CSP (EVO-16). `IMPECCABLE_LIVE_COPY_AGENT=off` is documented.
- No CI detector job yet (`npx impeccable detect --sarif`). Revisit once the critique settles which rules we waive.
- No impeccable subagents. Critique runs inline (owner preference: no subagent delegation).
- No Playwright. Screenshots use impeccable's `shot`, which drives the installed Chrome.

## Design

### Install

- Run `npx impeccable@4.12.0 install --scope=project --providers=claude,antigravity`. Check which folder Antigravity reads in this repo (`.agents/skills/` is where the repo mirrors skills) and make sure the skill lands there and in `.claude/skills/impeccable/`.
- **Hook:** the installer merges SessionStart, PostToolUse (`Edit|Write`) and Stop hooks into `.claude/settings.json`. They run `.claude/skills/impeccable/scripts/impeccable hook`, guarded by a file-exists check. The repo has no `.claude/settings.json` today, so the file is new.
- **Agents:** if the installer adds `.claude/agents/*` for impeccable, remove them and note it in the PR. Critique falls back to running in context when no sub-agent tool is used.
- **Engine binary:** the launcher downloads a self-contained binary once into `~/.impeccable/bin/` and checks it against the SHA-256 sums in `engine-checksums.txt` for the pinned version. No Node is needed at run time.
- **`.gitignore`:** add impeccable's `impeccable-ignore-start/end` block. Commit only `config.json`, `design.json`, `surfaces/*.md` and `critique/ignore.md` from `.impeccable/`. Screenshots and critique reports stay local (`reports.commit` stays false).

### Library check (AGENTS.md rule 6)

| Check | Result |
|---|---|
| Licence | Apache-2.0 |
| Maintenance | v4.12.0 on 2026-11-28; last push 2026-11-29; widely used (about 119k stars) |
| Maintainers | One on npm. The PR names this as the main risk |
| Size / deps | A skill (Markdown and scripts) plus one pinned, checksummed binary. No npm dependency is added to `web/` or `scanner/` |
| Supply chain | `npm audit` is unaffected (nothing goes into a `package.json`). Version pinned via the skill's `VERSION` file and checksums |
| Replaces | Hand-written design prompts, and the one-off `unslop` pass used in EVO-12 |

### Context files

- **`PRODUCT.md`** (repo root): a self-hosted, single-user job-search OS. Covers who uses it (one owner, plus optional household users), the jobs to be done (triage, track, tailor, schedule), the surfaces (Today, Triage, Tracker/Jobs, Job page, Files, Sources, Settings), platforms (desktop browser and an installed iOS PWA), and constraints (local-only AI, untrusted postings, zero fabrication). Mode: **Operate** for every screen. It is generic: nothing from the owner's career profile, no names, no tailnet hosts.
- **`DESIGN.md`** (repo root), generated with `/impeccable document` and then edited:
  - It names `web/src/index.css` as the token source and the AGENTS.md "UI Design Contract" as binding, and quotes the contract's rules by number rather than copying values.
  - It describes the world: Refined Warm Paper (light), Linear Monochrome with a terracotta accent (dark), a serif only for titles, flat sheets, one primary action per viewport.
  - AGENTS.md gets one line pointing to `PRODUCT.md` and `DESIGN.md`.

### Inventory

`inventory.md` lists every surface by walking `web/src/routes/router.tsx`, `web/src/features/*`, `web/src/components/*` and the dialogs, with what each one is for and how often it's used (daily, weekly, setup only). It also covers the states each surface can be in.

### Critique (read-only)

- **Target:** a throwaway instance from `e2e/run-local.sh 18100` seeded with `e2e/seed.sh` (synthetic jobs, mock AI). Never port 8080 (the live app, which holds real jobs, contacts and email).
- **Surfaces:** everything in the inventory. At minimum: Today, Triage, Tracker (`/tracker`), the Job page (every tab), Files, Sources, Settings (every section), onboarding, the household and access gate, the command palette, quick add, the app shell and navigation, the status footer, and dialogs, toasts and empty, loading and error states. Each is captured in light and dark, at desktop and phone widths, with `impeccable shot`. Each also gets `npx impeccable detect http://127.0.0.1:18100/<route>`.
- **Report:** `project/changes/EVO-21-impeccable/critique.md`. It has a short score table per screen and the top issues ranked P0–P3. Each issue is tagged *refine* (fixable inside the EVO-12 world) or *world* (only a new look would fix it). It also scores the whole app on cross-cutting themes: information architecture, consistency, density, mobile, accessibility, copy and identity. No screenshots or PII are committed: text only, synthetic data only.

### Decision guide

`decision.md` covers:

- **What "right" means here.** Criteria drawn from `PRODUCT.md`: daily-use speed, scanability, trust (sources and zero fabrication), mobile one-handed triage, calm, and a character of its own. Each criterion gets a weight.
- **Option A, refine.** Keep the EVO-12 world. List what changes, mapped to critique issues tagged *refine*, plus the effort and what happens to EVO-13/14/15.
- **Option B, redesign.** Two or three candidate visual worlds from impeccable's new-work flow. Each has a one-paragraph concept, type, colour strategy, density and motion, and one key screen (Triage or Today) as a static HTML comp. Comps use synthetic data only and are kept out of the repo. Each option lists its cost: what EVO-12 rework it needs (tokens, contract text, the contrast and contract tests), its risk, and its effort.
- **Option C, restructure inside the current world**, if the critique finds the problems are information architecture or flow rather than look.
- **A scored comparison** against the criteria, the open questions for the owner, and a recommendation. The owner decides; no option is implemented here.
- The guide and comps are also published as one private page so the owner can compare them side by side.

## Acceptance criteria

1. `.claude/skills/impeccable/` (and the Antigravity mirror) is present at 4.12.0, and `scripts/impeccable context` runs from the repo root.
2. `.claude/settings.json` holds only the impeccable hooks. A UI edit in a session triggers the PostToolUse check, which finishes within its 5s timeout.
3. No `.claude/agents/impeccable*` files are committed.
4. `.gitignore` has the impeccable block. `git status` shows no screenshots or reports after a critique run.
5. `PRODUCT.md` and `DESIGN.md` exist. `DESIGN.md` contains no hex values; it links to `index.css` and AGENTS.md. A PII grep over both files and all new files is clean (emails, phone numbers, tailnet host, real names, private repo names).
6. Any detector rules waived because the contract conflicts are listed in `.impeccable/config.json` with reasons, and in the PR.
7. `inventory.md` lists every route, tab, dialog and state. `critique.md` covers each one in both themes and both widths, each issue tagged refine or world, plus cross-cutting scores.
7a. `decision.md` has weighted criteria, options A and B (2–3 directions, each with a comp of one key screen), C where it applies, a scored comparison, open questions and a recommendation.
8. Web checks still pass (`npm run typecheck`, `npm test`, `npm run build`), even though no web code changes.
9. The PR has the library-check table and a `### Modern Web Guidance` section.

## Docs impact

- `AGENTS.md`: a line under Session Startup or the UI contract naming `PRODUCT.md`, `DESIGN.md` and the impeccable workflow (`shape` → build → `critique`/`polish`), and stating that live mode is off.
- `project/evolution.md`: add EVO-21 to Track E and to the id map.
- `project/STATE.md`: note the install, the critique outcome and the owner's refine or redesign decision.
