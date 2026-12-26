#!/usr/bin/env python3
"""Decide only the immediate main push; anchor provenance at a real successful deploy."""
import json
import os
import re
import subprocess

SHA = re.compile(r"[a-f0-9]{40}\Z")
TEST_SUFFIX = re.compile(r"\.(?:test|spec)\.(?:[cm]?[jt]sx?)\Z")
TEST_PATH = re.compile(r"^(?:apps/web/e2e(?:-[^/]+)?/|apps/web/src/__tests__/|apps/worker/test/|packages/[^/]+/test/)")
ROOT_RUNTIME = {"package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc"}
NON_RUNTIME_DIRS = {".agents", ".claude", ".codex", ".githooks", ".github", "docs", "experiments",
                    "gate", "godot", "widget"}
NON_RUNTIME_FILES = {".gitignore", ".gitleaks.toml", "LICENSE", "biome.json",
                     "scripts/check.sh", "scripts/loop.sh", "scripts/phone-timing.mjs",
                     "scripts/roadmap.mjs", "scripts/roadmap.test.mjs", "scripts/gate.test.mjs",
                     "scripts/assets/build.sh", "scripts/cloud/setup.sh", "scripts/cloud/blender-bpy"}


def run(*argv):
    return subprocess.run(argv, check=True, stdout=subprocess.PIPE).stdout


def require(condition, message):
    if not condition:
        raise ValueError(message)


def exact_sha(value):
    require(isinstance(value, str) and SHA.fullmatch(value), "Invalid commit SHA.")
    return value


def ancestor(base, head):
    exact_sha(base)
    exact_sha(head)
    run("git", "merge-base", "--is-ancestor", base, head)


def runtime_path(path):
    require(path and not any(ord(c) < 32 or ord(c) == 127 for c in path), "Invalid change path.")
    if path in ROOT_RUNTIME:
        return True
    root = path.split("/", 1)[0]
    if root in ("apps", "packages"):
        # Public assets are runtime regardless of naming. Tests are isolated by convention.
        if "/public/" in path or "/migrations/" in path:
            return True
        if path.endswith(".md") or TEST_PATH.match(path) or TEST_SUFFIX.search(path):
            return False
        if re.fullmatch(r"apps/(?:web|worker)/(?:vitest|playwright)(?:\.[A-Za-z0-9_-]+)?\.config\.[cm]?[jt]s", path):
            return False
        return True
    if path.endswith(".md") or root in NON_RUNTIME_DIRS or path in NON_RUNTIME_FILES:
        return False
    raise ValueError("Unclassified changed path; review and dispatch manually.")


def classify(before, head):
    require(before != head, "Empty push range.")
    ancestor(before, head)
    # No rename detection: both old and new paths are classified; removals matter.
    raw = run("git", "diff", "--no-renames", "--name-only", "-z", before, head, "--")
    require(raw.endswith(b"\0"), "Empty or unreadable push diff.")
    paths = [p.decode("utf-8", errors="strict") for p in raw[:-1].split(b"\0")]
    flags = [runtime_path(path) for path in paths]  # validate ALL, even after a runtime match
    return any(flags)


def api(path):
    return json.loads(run("gh", "api", path))


def anchor(repo, head):
    require(re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo), "Invalid repository.")
    # Direct manual Deploy can also have shipped. Successful Release workflow
    # alone is not evidence of a successful Deploy; skipped jobs never qualify.
    candidates = []
    for workflow, job_name in (("release.yml", "Deploy / Deploy to Cloudflare"),
                               ("deploy.yml", "Deploy to Cloudflare")):
        result = api(f"repos/{repo}/actions/workflows/{workflow}/runs?branch=main&status=completed&per_page=30")
        runs = result["workflow_runs"]
        require(isinstance(runs, list) and len(runs) <= 30, "Invalid release history.")
        for item in runs:
            require(item["head_branch"] == "main" and item["status"] == "completed"
                    and type(item["id"]) is int and item["id"] > 0, "Invalid release history.")
            sha = exact_sha(item["head_sha"])
            candidates.append((item["updated_at"], item["id"], sha, job_name))
    best = None
    for updated, run_id, sha, job_name in sorted(candidates, reverse=True):
        require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", updated), "Invalid release timestamp.")
        if best and updated < best[0]:
            break
        response = api(f"repos/{repo}/actions/runs/{run_id}/jobs?filter=all&per_page=100")
        jobs = response["jobs"]
        require(isinstance(jobs, list) and response["total_count"] == len(jobs) <= 100,
                "Incomplete release job history.")
        for job in jobs:
            if job["name"] != job_name or job["conclusion"] != "success":
                continue
            at = job["completed_at"]
            require(job["status"] == "completed" and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", at)
                    and at <= updated, "Invalid deploy completion.")
            if best and at == best[0]:
                require(sha == best[1], "Ambiguous latest deployment.")
            if not best or at > best[0]:
                best = (at, sha)
    require(best is not None, "No successful Deploy job found in bounded history; use owner-approved manual release.")
    since = best[1]
    require(since != head, "Commit already deployed; use owner-approved manual release if needed.")
    ancestor(since, head)  # do not silently choose an older ancestor
    return since


def main():
    event, ref, head = (os.environ.get(k, "") for k in ("EVENT", "REF", "SHA"))
    require(ref == "refs/heads/main" and exact_sha(head) == run("git", "rev-parse", "HEAD").decode().strip(),
            "Release must use its exact main commit.")
    if event == "workflow_dispatch":
        runtime, since = True, ""  # existing approval gate applies
    else:
        require(event == "push", "Unknown release event.")
        runtime = classify(os.environ.get("BEFORE", ""), head)
        since = anchor(os.environ["REPO"], head) if runtime else ""
    print(f"runtime={str(runtime).lower()}\nsince={since}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, KeyError, OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Release range refused: {error}") from None
