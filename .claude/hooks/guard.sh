#!/usr/bin/env bash
# PreToolUse guard for Bash (see .claude/settings.json). Reads the hook JSON on stdin.
# Blocks by printing a deny decision on stdout and exiting 0; silent exit 0 = allow.
# Needs only python3 (no jq).
#
# This hook is a seatbelt, not the gate (docs/trust.md §6): GitHub's ruleset, the Risk
# Gate and the production-approval environment are what actually stop a change. The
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
    sys.exit(0)  # not a payload we understand: do not guess, do not block

if data.get("tool_name") != "Bash":
    sys.exit(0)
cmd = (data.get("tool_input") or {}).get("command", "") or ""

# One shell command segment: no ; & | or newline in between.
SEG = r"[^\n;&|]*"
# "git" with any options before the subcommand, e.g. git -C . push, git -c x=y push.
GIT = r"\bgit\b(?:\s+-{1,2}[^\s]+(?:\s+[^\s-][^\s]*)?)*\s+"
WRITE = r"(-X\s*|--method\s+)(POST|PUT|PATCH|DELETE)\b"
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
     "Creating or deleting D1 databases is the owner's call, through infra/."),
    # Secrets
    (r"\bwrangler\b" + SEG + r"\bsecret\s+(put|delete|bulk)\b",
     "Worker secrets are set by Deploy from GitHub secrets, never from a session."),
    (r"\bgh\s+(secret|variable)\s+(set|delete|remove)\b",
     "Changing repository secrets or variables is the owner's job."),
    # Infrastructure: only CI applies, after the owner approves infra-apply.
    (r"\b(tofu|terraform)\b" + SEG + r"\b(apply|destroy|import|taint|untaint|force-unlock)\b",
     "Infra changes go through infra.yml and the owner's approval. No local apply."),
    (r"\b(tofu|terraform)\b" + SEG + r"\bstate\s+(rm|mv|push|replace-provider)\b",
     "Editing infra state is the owner's job."),
    # The repository's own controls (docs/runbooks/change-control.md)
    (r"\bgh\s+api\b" + SEG + r"\b(pending_deployments|deployment_protection_rules)\b",
     "Approving deployments is the owner's job."),
    (r"\bgh\s+api\b" + SEG + CONTROLS + SEG + WRITE,
     "Changing rulesets, environments, branch protection, collaborators, deploy keys or webhooks is the owner's job."),
    (r"\bgh\s+api\b" + SEG + WRITE + SEG + CONTROLS,
     "Changing rulesets, environments, branch protection, collaborators, deploy keys or webhooks is the owner's job."),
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

if re.search(r"\bgh\s+pr\s+merge\b", cmd):
    deny("Merge with REST (docs/runbooks/cloud-sessions.md) so the risk label can be checked.")

# Merging a PR: agents may merge risk:low and risk:medium only (AGENTS.md rule 4).
# Read the PR's labels; when they can't be read, refuse rather than guess.
m = re.search(r"\bgh\s+api\b" + SEG + r"repos/([\w.-]+/[\w.-]+|\$\{?REPO\}?)/pulls/([^/\s]+)/merge\b", cmd)
if m is None:
    sys.exit(0)

repo, number = m.group(1), m.group(2)
if repo.startswith("$"):
    repo = os.environ.get("REPO", "")
if not number.isdigit():
    deny("Name the PR number literally in the merge call so its risk label can be checked.")

labels = None
fake = os.environ.get("GUARD_FAKE_LABELS")  # tests only
if fake is not None:
    labels = [label for label in fake.split(",") if label]
elif repo:
    try:
        out = subprocess.run(
            ["gh", "api", f"repos/{repo}/pulls/{number}", "--jq", "[.labels[].name] | join(\",\")"],
            capture_output=True, text=True, timeout=6)
        if out.returncode == 0:
            labels = [label for label in out.stdout.strip().split(",") if label]
    except Exception:
        labels = None

if labels is None:
    deny("Couldn't read the PR's risk label, so the merge is refused. The owner can merge it.")
if "risk:high" in labels:
    deny("This PR is risk:high: the owner reviews and merges it (docs/runbooks/change-control.md).")
if not ({"risk:low", "risk:medium"} & set(labels)):
    deny("This PR has no risk label yet. Wait for the Risk Gate check, then merge.")
sys.exit(0)
PY
exit 0
