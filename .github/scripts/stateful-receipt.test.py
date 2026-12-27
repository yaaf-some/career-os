"""Exercise the actual workflow command using Playwright 1.66.1 receipt shapes."""

import copy
import json
import os
from pathlib import Path
import subprocess
import tempfile


workflow = Path(".github/workflows/ci.yml").read_text()
step = workflow.split("      - name: Miss, retry, catch, stow, return and resolve the same occurrence\n", 1)[1]
lines = step.splitlines()
assert lines[0] == "        run: |"
body = []
for line in lines[1:]:
    if not line.startswith("          "):
        break
    body.append(line[10:])
command = "\n".join(body)
assert command

title = "moving physical voyage: real cast-off, miss/retry/catch, durable stow and return"
passed = {
    "errors": [],
    "stats": {"expected": 1, "skipped": 0, "unexpected": 0, "flaky": 0},
    "suites": [{"specs": [{
        "title": title,
        "ok": True,
        "tests": [{
            "projectName": "iPhone CI 402",
            "expectedStatus": "passed",
            "status": "expected",
            "results": [{"status": "passed", "errors": [], "retry": 0, "stdout": ["PRIVATE_SENTINEL"]}],
        }],
    }]}],
}


def changed(path, value):
    data = copy.deepcopy(passed)
    item = data
    for key in path[:-1]:
        item = item[key]
    item[path[-1]] = value
    return data


test_path = ("suites", 0, "specs", 0, "tests", 0)
result_path = (*test_path, "results", 0)
skipped = changed((*test_path, "expectedStatus"), "skipped")
skipped["stats"].update(expected=0, skipped=1)
skipped_test = skipped["suites"][0]["specs"][0]["tests"][0]
skipped_test["status"] = "skipped"
skipped_test["results"][0]["status"] = "skipped"
expected_fail = changed((*test_path, "expectedStatus"), "failed")
expected_fail["suites"][0]["specs"][0]["tests"][0]["results"][0]["status"] = "failed"

cases = [
    ("actual pass", passed, 0, 0),
    ("runner failure even with pass receipt", passed, 7, 7),
    ("missing receipt", None, 0, 1),
    ("malformed receipt", "{", 0, 1),
    ("no selected test", changed(("suites",), []), 0, 1),
    ("skipped test with exit zero", skipped, 0, 1),
    ("expected-failing test with exit zero", expected_fail, 0, 1),
    ("wrong title", changed(("suites", 0, "specs", 0, "title"), "other"), 0, 1),
    ("wrong project", changed((*test_path, "projectName"), "Desktop Chrome"), 0, 1),
    ("unexpected test status", changed((*test_path, "status"), "unexpected"), 0, 1),
    ("wrong expected status", changed((*test_path, "expectedStatus"), "failed"), 0, 1),
    ("wrong result status", changed((*result_path, "status"), "failed"), 0, 1),
    ("wrong retry index", changed((*result_path, "retry"), 1), 0, 1),
    ("multiple specs", changed(("suites", 0, "specs"), passed["suites"][0]["specs"] * 2), 0, 1),
    ("multiple tests", changed(test_path[:-1], passed["suites"][0]["specs"][0]["tests"] * 2), 0, 1),
    ("multiple results", changed(result_path[:-1], [{"status": "passed", "errors": [], "retry": 0}] * 2), 0, 1),
    ("report error", changed(("errors",), ["PRIVATE_SENTINEL"]), 0, 1),
    ("result error", changed((*result_path, "errors"), ["PRIVATE_SENTINEL"]), 0, 1),
]
for field in passed["stats"]:
    cases.append((f"wrong stats {field}", changed(("stats", field), 2), 0, 1))
cases.append(("boolean count", changed(("stats", "expected"), True), 0, 1))

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    runner = root / "runner"
    runner.mkdir()
    fake = root / "pnpm"
    fake.write_text(
        '#!/bin/sh\nset -eu\n'
        'case "$PLAYWRIGHT_JSON_OUTPUT_FILE" in "$RUNNER_TEMP"/stateful-voyage.*) ;; *) exit 90;; esac\n'
        'case " $* " in *" --reporter=list,json "*) ;; *) exit 91;; esac\n'
        'case " $* " in *" --trace off "*) ;; *) exit 92;; esac\n'
        '[ -f "$PLAYWRIGHT_JSON_OUTPUT_FILE" ] || exit 93\n'
        'printf "%s" "$PLAYWRIGHT_JSON_OUTPUT_FILE" > "$TRACE_PATH"\n'
        'if [ -f "$FIXTURE" ]; then cp "$FIXTURE" "$PLAYWRIGHT_JSON_OUTPUT_FILE"; fi\n'
        'exit "$RUNNER_EXIT"\n'
    )
    fake.chmod(0o700)
    fixture = root / "fixture.json"
    trace = root / "trace-path"
    previous_paths = set()
    for name, data, runner_exit, want in cases:
        fixture.unlink(missing_ok=True)
        trace.unlink(missing_ok=True)
        if data is not None:
            fixture.write_text(data if isinstance(data, str) else json.dumps(data))
        env = dict(os.environ, PATH=f"{root}{os.pathsep}{os.environ['PATH']}", RUNNER_TEMP=str(runner),
                   TRACE_PATH=str(trace), FIXTURE=str(fixture), RUNNER_EXIT=str(runner_exit))
        result = subprocess.run(["bash", "-c", command], env=env, capture_output=True, text=True)
        assert result.returncode == want, f"{name}: expected {want}, got {result.returncode}"
        assert "PRIVATE_SENTINEL" not in result.stdout + result.stderr, f"{name}: receipt leaked"
        path = trace.read_text()
        assert path not in previous_paths and not Path(path).exists(), f"{name}: stale receipt"
        previous_paths.add(path)
        print(f"ok   {name}")
