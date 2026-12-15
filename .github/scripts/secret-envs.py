#!/usr/bin/env python3
"""No Cloudflare secret in GitHub; every secret-holding or privileged environment is main-only (ADR-046, ADR-047).

With the OIDC broker (apps/sts), GitHub holds only AGENT_APP_PR_KEY in `agent-pr`.
Every Cloudflare token, R2 credential, passphrase, and ALLOWED_EMAIL lives in Cloudflare.

  secret-envs.py list
      Print the main-only environments checked by Ruleset conformance, one per line.
  secret-envs.py check [workflow.yml ...]
      Exit 1, naming each one, if a job reads a secret other than GITHUB_TOKEN without
      running in SECRET_ENVIRONMENTS, or a workflow-level `env` reads a secret.
      With no files, checks .github/workflows/*.yml.
  secret-envs.py main-only <name>
      Reads {"environment": <GET environments/{name}>, "branch_policies":
      <GET environments/{name}/deployment-branch-policies, or null>} on stdin.
      Exit 1, printing one line, unless that environment admits branch `main` and nothing else.

Names only: nothing here reads or prints a secret's value.
"""
import glob
import json
import re
import sys

import yaml

# Environments checked by Ruleset conformance to admit branch `main` only.
MAIN_ONLY_ENVIRONMENTS = ("infra-plan", "infra-apply", "production", "agent-pr")

# Only `agent-pr` may read a GitHub secret (AGENT_APP_PR_KEY). All Cloudflare/R2/ToFu secrets live in apps/sts.
SECRET_ENVIRONMENTS = ("agent-pr",)

# GitHub Actions expression block, and secrets.NAME / secrets['NAME'] inside it.
EXPR_BLOCK = re.compile(r"""\$\{\{([\s\S]*?)\}\}""")
SECRET_REF = re.compile(r"""\bsecrets\s*(?:\.\s*([A-Za-z_][A-Za-z0-9_-]*)|\[\s*['"]([^'"]+)['"]\s*\])""")


def secrets_read(node):
    """Names of the secrets an expression anywhere in node reads, GITHUB_TOKEN left out."""
    text = json.dumps(node)
    names = set()
    for expr in EXPR_BLOCK.findall(text):
        for a, b in SECRET_REF.findall(expr):
            names.add(a or b)
    names.discard("GITHUB_TOKEN")
    return sorted(names)


def environment_name(job):
    env = job.get("environment")
    if isinstance(env, dict):
        env = env.get("name")
    return env if isinstance(env, str) else None


def check(files):
    problems = []
    for path in files:
        with open(path, encoding="utf-8") as f:
            wf = yaml.safe_load(f) or {}
        top = secrets_read(wf.get("env") or {})
        if top:
            problems.append(f"{path}: the workflow-level env reads {', '.join(top)}; read secrets in a job "
                            f"that runs in a main-only environment")
        for name, job in (wf.get("jobs") or {}).items():
            if not isinstance(job, dict):
                continue
            read = secrets_read(job)
            if not read:
                continue
            env = environment_name(job)
            if env not in SECRET_ENVIRONMENTS:
                where = f"environment {env!r}" if env else "no environment"
                problems.append(f"{path}: job {name} reads {', '.join(read)} with {where}; only "
                                f"{', '.join(SECRET_ENVIRONMENTS)} may hold a GitHub secret (ADR-047)")
    for p in problems:
        print(f"FAIL {p}")
    return 1 if problems else 0


def main_only(name, data):
    env = (data or {}).get("environment") or {}
    policy = env.get("deployment_branch_policy")
    if not policy:
        return f"{name} admits every branch (no deployment branch policy)"
    if policy.get("protected_branches"):
        return f"{name} admits every protected branch, not only main"
    if not policy.get("custom_branch_policies"):
        return f"{name} has no branch list, so it does not limit itself to main"
    listed = (data.get("branch_policies") or {}).get("branch_policies") or []
    admitted = sorted(f"{p.get('type', 'branch')} {p.get('name')}" for p in listed)
    if admitted != ["branch main"]:
        shown = ", ".join(admitted) if admitted else "nothing"
        return f"{name} admits {shown}, not only branch main"
    return None


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "list":
        print("\n".join(MAIN_ONLY_ENVIRONMENTS))
        return 0
    if cmd == "check":
        files = argv[2:] or sorted(glob.glob(".github/workflows/*.yml"))
        return check(files)
    if cmd == "main-only" and len(argv) == 3:
        problem = main_only(argv[2], json.load(sys.stdin))
        if problem:
            print(problem)
            return 1
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
