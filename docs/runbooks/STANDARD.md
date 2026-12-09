# Operational Runbook Standard

This standard governs all operational runbooks in `career-os` (restored from the earlier version of this repository and adapted; the `scripts/` it mentions belonged to that version and are replaced by the Worker, Deploy and Infra workflows). It separates **runbooks** (deterministic, step-by-step procedures for a single task or failure mode) from **system documentation** (`docs/system/`, which explains how subsystems work).

## 1. Required Sections

Every runbook MUST include these sections in order:

1. **Metadata Block:** `Owner`, `Service / Scope`, `Last Drilled`, `Drill Status` (`VERIFIED`, `PARTIAL`, or `UNVERIFIED`), and `Automation Level` (`Manual`, `Semi-automated`, or `Automated`).
2. **Purpose:** What specific operational task or failure this runbook handles, and what is explicitly out of scope.
3. **Trigger:** Exact alert name, HTTP status, log error, symptom, or schedule (e.g., a Cron Trigger expression) that invokes this runbook.
4. **Preconditions & Access:** Required host, working directory, CLI tools, credentials/env files, locks, and safety checks before running step 1.
5. **Procedure (Numbered Steps):** Copy-pasteable commands with exact flags, clear placeholders (never real PII, tokens, or private tailnet hostnames), and expected output or exit code for each step. Any step not executed during the most recent drill MUST be tagged `[UNVERIFIED]`.
6. **Verification:** Concrete post-execution checks (exit codes, HTTP `/readyz` or `/healthz`, `PRAGMA integrity_check;`, container image ID match) that prove the system is healthy.
7. **Rollback / Abort Path:** Exact steps to revert changes or stop safely if a step fails or produces unexpected output.
8. **Escalation:** When to abort and who/how to notify or escalate (including when to declare an incident or write a postmortem).
9. **Drill Log:** Dated record of real drill executions with captured, sanitized command output.

## 2. Drill Status & Verification Rules

- **`VERIFIED`:** Every step in the runbook was executed in a real or isolated scratch environment, and sanitized output is recorded in the Drill Log.
- **`PARTIAL`:** Read-only triage, backup, or scratch restore steps were executed and recorded, while destructive/live-cutover steps were not executed and are explicitly marked `[UNVERIFIED]`.
- **`UNVERIFIED`:** Written from code/config inspection only; no live or scratch drill has been run yet.
- **Never fabricate output:** Never claim a drill passed unless it was actually executed and its output was captured.
- **No secrets or PII:** Use placeholders (`you@example.com`, `career.example.com`) and scan new files for personal data before committing (AGENTS.md rule 1).

## 3. Review Checklist

Before merging or closing a post-incident update, verify:

- [ ] **3 a.m. test:** Could a qualified engineer unfamiliar with recent changes run this end-to-end without guessing flags or paths?
- [ ] **Code accuracy:** Every script path, flag, compose service name, and env var matches the current repository (`scripts/`, `docker-compose.yml`, `deploy/`).
- [ ] **Honest status:** Unexecuted steps are tagged `[UNVERIFIED]`; the Drill Log contains real, dated output.
- [ ] **Safe boundaries:** Destructive steps have explicit preconditions and rollback/abort instructions.
- [ ] **Hygiene:** No real emails, hostnames, account IDs, tokens, or `.env` values appear anywhere in the document.

## 4. Standard Template

```markdown
# Runbook: <Short Action Title>

- **Owner:** <role or profile, e.g. @cody / host-operator>
- **Service / Scope:** <service or subsystem>
- **Automation Level:** Manual | Semi-automated | Automated
- **Last Drilled:** YYYY-MM-DD (or `Never`)
- **Drill Status:** VERIFIED | PARTIAL | UNVERIFIED

## Purpose

<One or two sentences on what this runbook accomplishes and what it does not cover.>

## Trigger

- <Alert name, HTTP code, symptom, or Cron schedule>

## Preconditions & Access

- <Host, repo path, CLI tools, env vars, locks>

## Procedure

### Step 1: <Action>

```bash
<exact command>
```

- **Expected output:** `<exact output or exit 0>`
- **Status:** VERIFIED | UNVERIFIED

## Verification

```bash
<verification command>
```

## Rollback / Abort Path

- <When to abort and exact rollback commands>

## Escalation

- <Who to notify and when to open a postmortem>

## Drill Log

### YYYY-MM-DD — <Summary>

```text
<sanitized command output>
```
```
