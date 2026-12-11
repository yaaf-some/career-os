#!/usr/bin/env bash
# A workflow that calls another (uses: ./.github/workflows/x.yml) must grant every
# permission the called jobs ask for. If it grants less, GitHub refuses the whole run
# before it starts (startup_failure, no jobs, no log), as Release did on 2026-12-11 when
# Deploy began asking for issues: read. This checks every call in this repository.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
python3 - <<'PY'
import glob, sys, yaml

RANK = {"none": 0, "read": 1, "write": 2}

def perms(block, default):
    if block is None:
        return default
    if block == "read-all":
        return {"*": "read"}
    if block == "write-all":
        return {"*": "write"}
    return dict(block)

failed = 0
for caller in sorted(glob.glob(".github/workflows/*.yml")):
    wf = yaml.safe_load(open(caller))
    top = perms(wf.get("permissions"), {})
    for name, job in (wf.get("jobs") or {}).items():
        uses = job.get("uses", "")
        if not uses.startswith("./.github/workflows/"):
            continue
        granted = perms(job.get("permissions"), top)
        called = yaml.safe_load(open(uses[2:]))
        called_top = perms(called.get("permissions"), {})
        for cname, cjob in (called.get("jobs") or {}).items():
            for scope, level in perms(cjob.get("permissions"), called_top).items():
                have = granted.get(scope, granted.get("*", "none"))
                if RANK[level] > RANK[have]:
                    print(f"FAIL {caller} job {name} grants {scope}: {have}, "
                          f"but {uses[2:]} job {cname} asks for {scope}: {level}")
                    failed += 1
print("called-permissions:", "FAIL" if failed else "ok")
sys.exit(1 if failed else 0)
PY
