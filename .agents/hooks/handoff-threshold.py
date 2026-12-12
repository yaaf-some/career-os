#!/usr/bin/env python3
"""Shared ~250k-token auto-handoff hook for Antigravity/Gemini and Claude Code.

Reads hook JSON on stdin, checks the active transcript's latest context token count,
debounces per session/compaction cycle, and emits tool-native JSON on stdout when
context crosses HANDOFF_TOKEN_THRESHOLD (default: 250000). Always fails open (exit 0).
"""

from __future__ import annotations

import json
import os
import re
import sys
from typing import Any

DEFAULT_THRESHOLD = 250_000
TAIL_BYTES = 262_144


def parse_threshold() -> int:
    raw = os.environ.get("HANDOFF_TOKEN_THRESHOLD", "")
    try:
        val = int(raw) if raw else DEFAULT_THRESHOLD
        return val if val > 0 else DEFAULT_THRESHOLD
    except ValueError:
        return DEFAULT_THRESHOLD


def extract_tokens_from_record(rec: Any) -> int | None:
    if not isinstance(rec, dict):
        return None
    if rec.get("isSidechain") is True:
        return None

    # Antigravity / Gemini transcript format
    if rec.get("input_tokens") is not None or rec.get("cache_read_tokens") is not None:
        total = (
            int(rec.get("input_tokens") or 0)
            + int(rec.get("cache_read_tokens") or 0)
            + int(rec.get("output_tokens") or 0)
        )
        return total if total > 0 else None

    # Claude Code transcript format (.message.usage or .usage)
    msg = rec.get("message")
    usage = msg.get("usage") if isinstance(msg, dict) else rec.get("usage")
    if isinstance(usage, dict) and any(
        usage.get(k) is not None
        for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")
    ):
        total = (
            int(usage.get("input_tokens") or 0)
            + int(usage.get("cache_read_input_tokens") or 0)
            + int(usage.get("cache_creation_input_tokens") or 0)
            + int(usage.get("output_tokens") or 0)
        )
        return total if total > 0 else None

    return None


def latest_context_tokens(transcript_path: str) -> int | None:
    if not transcript_path:
        return None
    try:
        size = os.path.getsize(transcript_path)
        if size <= 0:
            return None
        with open(transcript_path, "rb") as f:
            offset = max(0, size - TAIL_BYTES)
            f.seek(offset)
            if offset > 0:
                f.readline()  # discard partial leading line
            lines = f.read().splitlines()
    except OSError:
        return None

    for raw in reversed(lines):
        if not raw.strip():
            continue
        try:
            rec = json.loads(raw.decode("utf-8", errors="replace"))
        except ValueError:
            continue
        tokens = extract_tokens_from_record(rec)
        if tokens is not None:
            return tokens
    return None


def state_file_path(session_id: str, artifact_dir: str) -> str:
    env_dir = os.environ.get("HANDOFF_HOOK_STATE_DIR", "").strip()
    if env_dir:
        base_dir = env_dir
    elif artifact_dir:
        base_dir = os.path.join(artifact_dir, "scratch")
    else:
        base_dir = "/tmp/career-os-handoff-hook"
    safe_id = re.sub(r"[^A-Za-z0-9._-]", "_", session_id or "default")[:80]
    return os.path.join(base_dir, f".handoff_hook_{safe_id}.json")


def read_state(path: str) -> dict[str, Any]:
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def write_state(path: str, state: dict[str, Any]) -> None:
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = f"{path}.{os.getpid()}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(state, f)
        os.replace(tmp, path)
    except OSError:
        pass


def build_notice(tokens: int, threshold: int, skill_path: str) -> str:
    approx_k = tokens // 1000
    thresh_k = threshold // 1000
    return (
        f"[AUTO-HANDOFF AT ~{approx_k}K TOKENS ({tokens:,} context tokens)] "
        f"Context crossed the ~{thresh_k}k-token handoff threshold. Finish only the immediate safe step (no new "
        f"feature work), read `{skill_path}`, run its single POSIX git check, write the "
        f"<=500-word handoff to `/tmp/handoff-...`, and end your reply with the Closing "
        f"Paste-Block for fresh-session resume."
    )


def emit(payload: dict[str, Any] | None) -> None:
    if payload is not None:
        print(json.dumps(payload))


def main() -> int:
    raw = sys.stdin.read()
    try:
        data = json.loads(raw) if raw.strip() else {}
    except ValueError:
        return 0
    if not isinstance(data, dict):
        return 0

    is_antigravity = "hookEventName" in data or "transcriptPath" in data
    event = data.get("hookEventName") or data.get("hook_event_name") or ""
    transcript = data.get("transcriptPath") or data.get("transcript_path") or ""
    session_id = data.get("conversationId") or data.get("session_id") or ""
    artifact_dir = data.get("artifactDirectoryPath") or ""

    threshold = parse_threshold()
    tokens = latest_context_tokens(transcript)
    state_path = state_file_path(session_id, artifact_dir if is_antigravity else "")
    state = read_state(state_path)

    if tokens is None:
        emit({} if is_antigravity else None)
        return 0

    # Reset debounce automatically after compaction/compression drops context well below threshold.
    if tokens < int(threshold * 0.75):
        if state.get("triggered"):
            write_state(state_path, {"triggered": False, "last_tokens": tokens})
        emit({} if is_antigravity else None)
        return 0

    if tokens < threshold or state.get("triggered"):
        emit({} if is_antigravity else None)
        return 0

    if is_antigravity:
        if event == "PreInvocation":
            write_state(state_path, {"triggered": True, "last_tokens": tokens})
            emit(
                {
                    "injectSteps": [
                        {
                            "systemMessage": {
                                "systemMessage": build_notice(
                                    tokens, threshold, ".agents/skills/handoff/SKILL.md"
                                )
                            }
                        }
                    ],
                    "terminationBehavior": "",
                }
            )
            return 0
        if event == "Stop":
            reason = data.get("terminationReason") or ""
            if not data.get("continuationActive") and reason in ("", "NO_TOOL_CALL"):
                write_state(state_path, {"triggered": True, "last_tokens": tokens})
                emit(
                    {
                        "decision": "continue",
                        "reason": build_notice(
                            tokens, threshold, ".agents/skills/handoff/SKILL.md"
                        ),
                    }
                )
                return 0
        emit({})
        return 0

    # Claude Code hooks
    if event in ("UserPromptSubmit", "PostToolUse"):
        write_state(state_path, {"triggered": True, "last_tokens": tokens})
        emit(
            {
                "hookSpecificOutput": {
                    "hookEventName": event,
                    "additionalContext": build_notice(
                        tokens, threshold, ".claude/skills/handoff/SKILL.md"
                    ),
                }
            }
        )
        return 0

    if event == "Stop" and not data.get("stop_hook_active"):
        write_state(state_path, {"triggered": True, "last_tokens": tokens})
        emit(
            {
                "decision": "block",
                "reason": build_notice(
                    tokens, threshold, ".claude/skills/handoff/SKILL.md"
                ),
            }
        )
        return 0

    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception:
        raise SystemExit(0)
