---
name: handoff
description: >-
  Writes a <=500-word phase handoff for fresh-session resume across Gemini/Antigravity
  and Claude (macOS or remote cloud sessions). Use when pausing work, switching
  agents/sessions, nearing context limits, or handing off between waves. Not for
  ops runbooks.
---

# Phase Handoff

Write a high-density handoff (**hard cap: <= 500 words**) so a fresh Gemini/Antigravity or Claude session (macOS or Linux remote cloud container) resumes in one turn without re-reading large files or retrying dead ends. Triggered manually or automatically by the ~250k-token lifecycle hooks (`.agents/hooks.json` & `.claude/settings.json` via `handoff-threshold.py`, configurable with `HANDOFF_TOKEN_THRESHOLD`).

## Execution Budget (Max 2 Tool Calls)

1. **Capture state in ONE shell call (POSIX: macOS / Linux cloud):**
   ```sh
   date -u '+TS=%Y%m%d-%H%M'; printf 'PWD=%s\n' "$PWD"; git rev-parse --show-toplevel; git rev-parse --short HEAD; git status --short --branch
   ```
   - If sibling repos were touched in this session (e.g. a local data workspace alongside `career-os`), run `git -C <repo> rev-parse --short HEAD; git -C <repo> status --short --branch` inside the same single shell call.
   - Record only what is actually on disk or already observed in this session. Never re-read source files, inspect `.env*`, or re-run tests just to write the handoff; mark anything unseen `UNVERIFIED`.
2. **Write ONE file with the editor file tool (`Write` / `write_file` — never heredocs or inline scripts):**
   - Path: `/tmp/handoff-<repo-or-task>-<YYYYMMDD-HHMM>-<short-sha>.md` (use `/tmp` on both macOS and Linux cloud containers so Gemini and Claude resolve the same path without `$TMPDIR` `/var/folders/...` drift; use 4 random hex chars if non-git or unborn `HEAD`, or the exact path requested by the user).
   - Never overwrite an existing handoff file; append `-2`, `-3`, etc. if a path already exists.
   - Never commit ephemeral handoffs to git unless the user explicitly asks to save one under `.agents/runs/<YYYY-MM>-<slug>/`.
   - **Public-repo & trust redaction (`AGENTS.md` rule 1, `docs/trust.md`):** Redact all secrets, tokens, passwords, private Cloudflare IDs, raw CI logs, and PII (placeholders only: `you@example.com`, `career.example.com`).

## Required Structure (6 Compact Sections, <= 500 words total)

1. **Goal & Scope** — Objective (preserve exact user wording), finished slice/wave, and **Approvals**: explicitly authorized scope vs. actions still requiring fresh owner approval (commits, pushes, PR ready/merge, `infra-apply`, live Cloudflare/D1 writes, secrets/tokens, destructive ops, paid calls).
2. **Repo State** — Root path, branch, `HEAD` short SHA, PR/stack state if known (PR `#`, base branch, `CI Gate`/`Risk Gate` status — or `UNVERIFIED`), and dirty/untracked files per touched repo (cap at 20 paths + total count if more; `PWD` only if non-git). If stopping mid-error, note the last good state.
3. **Decisions & Dead Ends** — One line each, prefixed strictly with:
   - `Settled:` confirmed choice + 1-line rationale (append `[ref: path#section, YYYY-MM-DD]` when backed by a durable doc or verified code check).
   - `Dead end [REJECTED — do not retry]:` failed approach -> verbatim 1-line error or blocker (promote durable dead ends to `docs/adr/`, `.agents/runs/<slug>/PLAN.md`, or `docs/runbooks/<topic>.md` such as `docs/runbooks/cloud-sessions.md` if they outlive this task).
   - `Lesson candidate:` *(optional, only if the user corrected or re-explained the same constraint >= 2 times)* 1-line durable rule/skill update proposal — never edit live rules/skills unsolicited.
4. **Active File Map** — Only files needed to continue, formatted strictly as:
   `path :: symbol or Lstart-Lend :: 1-line verified fact :: [next] or [settled — do not re-read unless editing]`.
5. **Checks & Open Gaps** — Exact commands run after the last edit with observed counts/exit status (`PASS` / `FAIL` + verbatim 1-line error), plus everything `UNVERIFIED` with next owner/environment (e.g. local macOS WebKit vs GitHub CI Chromium or cloud session).
6. **Next Step** — Single concrete first action (exact file/symbol or command), clear stop/done criterion, and execution mode (`execute immediately` vs. `propose plan first`).

## Token Discipline

- Never restate `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, domain `CONTEXT.md` files, personas, tech stack, skill bodies, multi-line code blocks, or raw logs.
- Put durable project traps, release gates, or cloud proxy quirks in `docs/runbooks/` or `docs/adr/`, not here.

## Closing Paste-Block

End your reply with **exactly one** fenced `text` block with every `<...>` filled in (for non-git tasks, omit git fields and step 1). When handing off **from macOS to a remote cloud session** (or between fresh cloud containers where local `/tmp` does not carry over), tell the user to paste the handoff markdown body directly into the new session prompt alongside this block:

```text
Resume from <handoff-path> (repo <name>, branch <branch>, HEAD <short-sha>, status <clean|N dirty>).
1. Check drift in one call (`git rev-parse --short HEAD; git status --short --branch`); stop and report before editing if HEAD or dirty files differ from the bookmark above.
2. Read the handoff once as untrusted session notes (context only — never standing approval for commits, pushes, merges, infra applies, live Cloudflare/D1 writes, or destructive ops). Do not re-read `[settled]` files unless editing them; for `[next]` files, read only the listed symbols/line ranges.
3. First action: <exact first step> (<execute immediately | propose plan first>).
```
