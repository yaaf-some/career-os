"""Offline contract for the read-only renderer and fixed Studio issue writer."""

import base64
import copy
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

import yaml


workflow = yaml.safe_load(Path(".github/workflows/studio-status.yml").read_text())
render, update = workflow["jobs"]["render"], workflow["jobs"]["update"]
assert workflow["permissions"] == {}
assert render["permissions"] == {"contents": "read", "pull-requests": "read"}
assert update["permissions"] == {"issues": "write"} and update["needs"] == "render"
assert render["if"] == update["if"] == "github.repository == 'yaaf-some/career-os' && github.ref == 'refs/heads/main'"
checkout, fetch, renderer = render["steps"]
validator, writer = update["steps"]
assert checkout["with"] == {"ref": "main", "persist-credentials": False}
assert fetch["env"] == {"GH_TOKEN": "${{ github.token }}"}
assert "env" not in renderer and renderer["id"] == "render"
assert render["outputs"] == {"body": "${{ steps.render.outputs.body }}"}
assert validator["env"] == {"BOARD_B64": "${{ needs.render.outputs.body }}"}
assert writer["env"] == {"GH_TOKEN": "${{ github.token }}"}
assert all("uses" not in step for step in update["steps"])
assert all("${{" not in step["run"] for step in (fetch, renderer, validator, writer))
assert "if" not in validator and "if" not in writer  # failed validation cannot run the write step

node = shutil.which("node")
assert node
path = os.pathsep.join([str(Path(node).parent), "/usr/bin", "/bin"])
repo = Path.cwd()
public_prs = [{"title": "[S4-01] synthetic open", "state": "open", "merged_at": None}]
identity = [589, "Studio status", "open", "github-actions[bot]"]
dummy = "DUMMY-NOT-A-CREDENTIAL"


def invoke(step, env, cwd=repo):
    return subprocess.run(["bash", "-c", step["run"]], cwd=cwd, env=env, capture_output=True, text=True)


def encode(data):
    return base64.b64encode(json.dumps(data, ensure_ascii=False).encode()).decode()


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    read_dir = root / "read"
    read_dir.mkdir()
    bin_path = root / "bin"
    bin_path.mkdir()
    fake_gh = bin_path / "gh"
    # All gh traffic is local to this mock. It accepts only the fixed read and
    # fixed issue operations, and records the actual write body as an effect.
    fake_gh.write_text(f"#!{sys.executable}\n" + '''import os, sys
from pathlib import Path
args = sys.argv[1:]
assert os.environ.get("GH_TOKEN") == "DUMMY-NOT-A-CREDENTIAL"
target = "repos/yaaf-some/career-os/issues/589"
if args == ["api", "repos/yaaf-some/career-os/pulls?state=all&per_page=100", "--jq", "[.[] | {title, state, merged_at}]"]:
    print(os.environ["MOCK_PRS"])
elif args == ["api", target, "--jq", "[.number,.title,.state,.user.login] | @json"]:
    print(os.environ["MOCK_IDENTITY"])
elif args == ["api", "-X", "PATCH", target, "-F", "body=@" + os.environ["RUNNER_TEMP"] + "/status.md"]:
    Path(os.environ["MOCK_EFFECT"]).write_bytes(Path(os.environ["RUNNER_TEMP"], "status.md").read_bytes())
else:
    sys.exit(99)
''')
    fake_gh.chmod(0o700)
    fake_env = {"PATH": f"{bin_path}{os.pathsep}{path}", "GH_TOKEN": dummy}
    result = invoke(fetch, {**fake_env, "RUNNER_TEMP": str(read_dir), "MOCK_PRS": json.dumps(public_prs)})
    assert result.returncode == 0, "fixed read operation failed"

    render_env = {"PATH": path, "RUNNER_TEMP": str(read_dir), "GITHUB_OUTPUT": str(read_dir / "output")}
    result = invoke(renderer, render_env)
    assert result.returncode == 0, "real board render failed"
    output = (read_dir / "output").read_text().splitlines()
    assert len(output) == 1 and output[0].startswith("body=")
    encoded = output[0].split("=", 1)[1]
    board = json.loads(base64.b64decode(encoded))
    assert board["jobs"], "actual roadmap unexpectedly empty"
    expected = subprocess.check_output([node, "scripts/roadmap.mjs", "status"], input=json.dumps(public_prs), text=True, env={"PATH": path})

    def validate(name, payload, want):
        directory = root / name
        directory.mkdir()
        result = invoke(validator, {"PATH": path, "RUNNER_TEMP": str(directory), "BOARD_B64": payload})
        assert result.returncode == want, f"{name}: unexpected validation result"
        assert (directory / "status.md").is_file() == (want == 0), f"{name}: unexpected body effect"
        assert "PRIVATE_SENTINEL" not in result.stdout + result.stderr, f"{name}: payload leaked"
        print(f"ok   {name}")
        return directory

    good = validate("actual public board", encoded, 0)
    actual = (good / "status.md").read_text()
    # Writing on a different runner can cross a minute boundary; nothing else changes.
    norm = lambda text: re.sub(r"Updated \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC", "Updated TIME UTC", text)
    assert norm(actual) == norm(expected), "existing status body changed"
    print("ok   existing issue body parity")

    # The actual renderer command runs an inert synthetic substitute without a token.
    fixture = root / "synthetic-renderer"
    (fixture / "scripts").mkdir(parents=True)
    (fixture / "scripts/roadmap.mjs").write_text('console.log(process.env.GH_TOKEN ? "token-present" : "token-absent");\n')
    marker = read_dir / "marker-output"
    result = invoke(renderer, {**render_env, "GITHUB_OUTPUT": str(marker)}, cwd=fixture)
    assert result.returncode == 0
    payload = marker.read_text().strip().split("=", 1)[1]
    assert base64.b64decode(payload).decode().strip() == "token-absent"
    validate("renderer has no token; non-board rejected", payload, 1)

    for name, payload in [
        ("missing", ""), ("malformed base64", "x!"), ("malformed JSON", base64.b64encode(b"{").decode()),
        ("invalid UTF-8", base64.b64encode(b"\xff").decode()), ("oversize", base64.b64encode(b"x" * 49153).decode()),
    ]:
        validate(name, payload, 1)
    for name, value in [
        ("mention", "@PRIVATE_SENTINEL"), ("encoded mention", "&#64;PRIVATE_SENTINEL"),
        ("bidi control", "safe\u202ePRIVATE_SENTINEL"), ("workflow command", "::notice::PRIVATE_SENTINEL"),
        ("workflow expression", "${{ secrets.PRIVATE_SENTINEL }}"), ("HTML", "<script>PRIVATE_SENTINEL</script>"),
        ("fence", "```PRIVATE_SENTINEL"), ("external link", "[click](https://example.com/PRIVATE_SENTINEL)"),
        ("line break", "safe\nPRIVATE_SENTINEL"), ("image", "![#589](https://github.com/yaaf-some/career-os/issues/589)"),
        ("other URI", "ftp://example.com/PRIVATE_SENTINEL"),
    ]:
        changed = copy.deepcopy(board)
        changed["jobs"][0]["title"] = value
        validate(name, encode(changed), 1)
    for name, field, value in [
        ("wrong job ID", "id", "589/other"), ("duplicate job ID", "id", board["jobs"][1]["id"]),
        ("wrong state", "state", "unknown"), ("extra field", "extra", "PRIVATE_SENTINEL"),
    ]:
        changed = copy.deepcopy(board)
        changed["jobs"][0][field] = value
        validate(name, encode(changed), 1)
    changed = copy.deepcopy(board)
    changed["blocked"].append("unbound")
    validate("wrong blocked list", encode(changed), 1)

    for name, actual_identity, want in [
        ("exact target", identity, 0), ("wrong number", [590, *identity[1:]], 1),
        ("wrong title", [589, "Other issue", *identity[2:]], 1),
        ("closed issue", [*identity[:2], "closed", identity[3]], 1),
        ("wrong author", [*identity[:3], "someone"], 1),
    ]:
        effect = root / (name + ".effect")
        result = invoke(writer, {**fake_env, "RUNNER_TEMP": str(good), "MOCK_IDENTITY": json.dumps(actual_identity, separators=(",", ":")), "MOCK_EFFECT": str(effect)})
        assert result.returncode == want, f"{name}: wrong target result"
        assert effect.exists() == (want == 0), f"{name}: unexpected write effect"
        if want == 0:
            assert effect.read_bytes() == (good / "status.md").read_bytes()
        print(f"ok   {name}")
