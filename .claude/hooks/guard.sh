#!/usr/bin/env bash
# PreToolUse guard for Bash (see .claude/settings.json). Reads the hook JSON on stdin.
# Blocks by printing a deny decision on stdout and exiting 0; silent exit 0 = allow.
# Needs only python3 (no jq).
#
# This hook is a seatbelt, not the gate (docs/trust.md §6): GitHub's ruleset (CI Gate and
# code-owner review, ADR-041) is what actually stops a change. The
# rules below stop the obvious ways an agent could reach production, the live database,
# secrets or the repository's own controls without going through them.
set -uo pipefail

payload="$(cat)"

python3 - "$payload" <<'PY'
import json, os, re, subprocess, sys

raw = sys.argv[1]
try:
    data = json.loads(raw)
except Exception:
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "deny",
        "permissionDecisionReason": "guard.sh could not parse hook JSON; failing closed.",
    }}))
    sys.exit(0)

if data.get("tool_name") != "Bash":
    sys.exit(0)
cmd = (data.get("tool_input") or {}).get("command", "") or ""

# One shell command segment: no ; & | or newline in between.
SEG = r"[^\n;&|]*"
# "git" with any options before the subcommand, e.g. git -C . push, git -c x=y push.
GIT = r"\bgit\b(?:\s+-{1,2}[^\s]+(?:\s+[^\s-][^\s]*)?)*\s+"
WRITE = r"(-X\s*|--method\s+)(POST|PUT|PATCH|DELETE)\b"
# The `cf` CLI as a word of its own anywhere in a segment (so `pnpm --filter x exec cf ...`,
# `pnpm dlx cf ...` and `VAR=1 cf ...` all count), or a node_modules/.bin path. A quoted word
# such as 'cloudflare deploy notes' in a commit message is not a command word and passes.
CF = r"(?:(?:^|[\s;&|(])(?:cf|cloudflare)(?=\s)|/\.bin/(?:cf|cloudflare)\b)"
CONTROLS = r"/(rulesets|environments|branches/[^\s/]+/protection|collaborators|keys|hooks)\b"

deny_rules = [
    # Git
    (GIT + r"push\b" + SEG + r"(?<![\w/.-])(main|master)\b",
     "Pushing to main is not allowed. Open a branch and a PR."),
    (GIT + r"push\b" + SEG + r"(--force\b|--force-with-lease\b|\s-f\b|\s\+\S)",
     "Force-pushing is not allowed."),
    # Production: only Deploy ships the Worker (docs/runbooks/deploy.md).
    (r"\bwrangler\b(?!" + SEG + r"--dry-run)" + SEG + r"\bdeploy\b",
     "Deploying from a session is not allowed. Merge a PR and let Release deploy it."),
    (r"\bwrangler\b" + SEG + r"\bversions\s+(upload|deploy)\b",
     "Uploading or promoting Worker versions is Deploy's job, not a session's."),
    (r"\bwrangler\b" + SEG + r"\brollback\b",
     "Rolling back production is the owner's call (docs/runbooks/deploy.md)."),
    # The live database
    (r"\bwrangler\b" + SEG + r"\bd1\s+(execute|migrations\s+apply|import|time-travel\s+restore)\b" + SEG + r"--remote\b",
     "Writing to the live D1 database from a session is not allowed. Use a migration in a PR."),
    (r"\bwrangler\b" + SEG + r"\bd1\s+(delete|create)\b",
     "Creating or deleting D1 databases is the owner's call."),
    # The same three, for the `cf` CLI (ADR-042). `cf` talks to the live account unless
    # --local is given, so the D1 rules ask for --local rather than --remote.
    (CF + r"(?!" + SEG + r"--dry-run)" + SEG + r"\b(deploy|rollback|versions\s+(create|delete)|deployments\s+(create|delete))\b",
     "Deploying from a session is not allowed. Merge a PR and let Release deploy it."),
    (CF + r"(?!" + SEG + r"--local\b)" + SEG + r"\bd1\s+(query|raw|execute|import|migrations\s+apply|time-travel\s+restore)\b",
     "Writing to the live D1 database from a session is not allowed. Use a migration in a PR (add --local to work on a scratch copy)."),
    (CF + SEG + r"\bd1\s+(delete|create)\b",
     "Creating or deleting D1 databases is the owner's call."),
    # Secrets
    (r"\bwrangler\b" + SEG + r"\bsecret\s+(put|delete|bulk)\b",
     "Worker secrets are set by Deploy from GitHub secrets, never from a session."),
    (CF + SEG + r"\bsecrets\s+(update|delete|bulk|put)\b",
     "Worker secrets are set by Deploy from GitHub secrets, never from a session."),
    (r"\bgh\s+(secret|variable)\s+(set|delete|remove)\b",
     "Changing repository secrets or variables is the owner's job."),
    # Infrastructure: only the owner changes live Cloudflare infra.
    (r"\b(tofu|terraform)\b" + SEG + r"\b(apply|destroy|import|taint|untaint|force-unlock)\b",
     "Infra changes are the owner's call. No local apply."),
    (r"\b(tofu|terraform)\b" + SEG + r"\bstate\s+(rm|mv|push|replace-provider)\b",
     "Editing infra state is the owner's job."),
    # The repository's own controls (docs/runbooks/change-control.md)
    (r"\bgh\s+api\b" + SEG + r"\b(pending_deployments|deployment_protection_rules)\b",
     "Approving deployments is the owner's job."),
    (r"\bgh\s+api\b" + SEG + CONTROLS + SEG + WRITE,
     "Changing rulesets, environments, branch protection, collaborators, deploy keys or webhooks is the owner's job."),
    (r"\bgh\s+api\b" + SEG + WRITE + SEG + CONTROLS,
     "Changing rulesets, environments, branch protection, collaborators, deploy keys or webhooks is the owner's job."),
    # Merging: Agent PR arms auto-merge when it opens a PR, and GitHub merges once CI Gate
    # and, on a CODEOWNERS path, the owner's review are satisfied (ADR-041). A session never
    # merges, so there is nothing for it to get wrong. Turning auto-merge off stays allowed.
    (r"\bgh\s+pr\s+merge\b",
     "Sessions don't merge: Agent PR arms auto-merge and GitHub merges when the gates pass (ADR-041)."),
    (r"\bgh\s+api\b" + SEG + r"/pulls/[^/\s]+/merge\b",
     "Sessions don't merge: Agent PR arms auto-merge and GitHub merges when the gates pass (ADR-041)."),
    # Local damage
    (r"\brm\s+-[a-zA-Z]*[rR][a-zA-Z]*f?[a-zA-Z]*\s+(/|~|\$HOME|\.git\b)(\s|$|/)",
     "Recursive delete of a home, root or .git path is blocked."),
    # Reading .env* via a shell command. .env.example is allowed on purpose.
    (r"\b(cat|less|more|head|tail|grep|sed|awk|bat|source|xxd|strings)\b[^\n;&|]*"
     r"(^|[\s/'\"=])\.env(?!\.example)(\.[A-Za-z0-9_-]+)?(?![A-Za-z0-9_-])",
     "Reading .env (secrets) through the shell is blocked. Use .env.example for the shape."),
]


def deny(reason):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "deny",
        "permissionDecisionReason": reason,
    }}))
    sys.exit(0)


for pattern, reason in deny_rules:
    if re.search(pattern, cmd):
        deny(reason)

# Turning auto-merge on is Agent PR's job; turning it off (-X DELETE) is always allowed.
if re.search(r"\bgh\s+api\b" + SEG + r"/pulls/[^/\s]+/ccr/auto_merge\b", cmd) \
        and not re.search(r"(-X\s*|--method\s+)DELETE\b", cmd):
    deny("Agent PR arms auto-merge; a session doesn't (ADR-041).")
sys.exit(0)
PY
exit 0
