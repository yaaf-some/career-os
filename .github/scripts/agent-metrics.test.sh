#!/usr/bin/env bash
# Tests the report half of agent-metrics.sh with a made-up week. No network, no secrets.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
metrics="$here/agent-metrics.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
pass=0
fail=0

has() {
  local name="$1" want="$2"
  if printf '%s' "$out" | grep -qF -- "$want"; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (no line with: $want)"
  fi
}
lacks() {
  local name="$1" unwanted="$2"
  if printf '%s' "$out" | grep -qF -- "$unwanted"; then
    fail=$((fail + 1)); echo "FAIL $name (found: $unwanted)"
  else
    pass=$((pass + 1)); echo "ok   $name"
  fi
}

# The week of 2026-12-01. PRs 1-3 by agents (a branch, a footer, a Made by line), 4 by a
# person, 5 by a bot, 6 an agent fix of 1 (same file), 7 a revert of 3 (names it), 8 merged
# before the week (not counted, but its fix 9 is). 2 links brief #50.
cat > "$work/week.json" <<'EOF'
{
  "since": "2026-12-01T00:00:00Z",
  "until": "2026-12-08T00:00:00Z",
  "briefs": { "50": "2026-11-30T12:00:00Z" },
  "prs": [
    { "number": 1, "title": "Add the board", "body": "", "head_ref": "claude/board", "author": "owner",
      "created_at": "2026-12-01T10:00:00Z", "merged_at": "2026-12-01T12:00:00Z", "files": ["web/a.tsx", "web/b.tsx"] },
    { "number": 2, "title": "Add scoring", "body": "Closes #50\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)", "head_ref": "feature/scoring", "author": "owner",
      "created_at": "2026-12-02T00:00:00Z", "merged_at": "2026-12-02T12:00:00Z", "files": ["worker/s.ts"] },
    { "number": 3, "title": "Add the guard", "body": "## Made by\n\n- Agent: Claude Code", "head_ref": "guard", "author": "owner",
      "created_at": "2026-12-03T00:00:00Z", "merged_at": "2026-12-03T04:00:00Z", "files": ["worker/g.ts"] },
    { "number": 4, "title": "Tweak the README", "body": "by hand", "head_ref": "readme", "author": "owner",
      "created_at": "2026-12-04T00:00:00Z", "merged_at": "2026-12-04T01:00:00Z", "files": ["README.md"] },
    { "number": 5, "title": "Bump hono", "body": "Generated with [Claude Code]", "head_ref": "dependabot/npm/hono", "author": "dependabot[bot]",
      "created_at": "2026-12-04T00:00:00Z", "merged_at": "2026-12-04T02:00:00Z", "files": ["package.json"] },
    { "number": 6, "title": "fix: the board sort", "body": "", "head_ref": "claude/board-fix", "author": "owner",
      "created_at": "2026-12-05T00:00:00Z", "merged_at": "2026-12-05T01:00:00Z", "files": ["web/b.tsx"] },
    { "number": 7, "title": "Revert \"Add the guard\"", "body": "This reverts #3.", "head_ref": "revert-3", "author": "owner",
      "created_at": "2026-12-06T00:00:00Z", "merged_at": "2026-12-06T01:00:00Z", "files": ["worker/other.ts"] },
    { "number": 8, "title": "Old work", "body": "", "head_ref": "claude/old", "author": "owner",
      "created_at": "2026-11-20T00:00:00Z", "merged_at": "2026-11-28T00:00:00Z", "files": ["web/old.tsx"] },
    { "number": 9, "title": "Fix old work", "body": "", "head_ref": "claude/old-fix", "author": "owner",
      "created_at": "2026-12-07T00:00:00Z", "merged_at": "2026-12-07T01:00:00Z", "files": ["web/old.tsx"] }
  ],
  "runs": [
    { "name": "CI", "conclusion": "failure", "created_at": "2026-12-01T10:30:00Z", "prs": [1] },
    { "name": "CI", "conclusion": "failure", "created_at": "2026-12-01T11:00:00Z", "prs": [1] },
    { "name": "CI", "conclusion": "success", "created_at": "2026-12-01T11:30:00Z", "prs": [1] },
    { "name": "Infra", "conclusion": "failure", "created_at": "2026-12-02T01:00:00Z", "prs": [2] },
    { "name": "CI", "conclusion": "failure", "created_at": "2026-12-03T05:00:00Z", "prs": [3] },
    { "name": "CI", "conclusion": "failure", "created_at": "2026-12-04T00:30:00Z", "prs": [4] }
  ]
}
EOF

out="$(bash "$metrics" report "$work/week.json")"

has   "the window is named"                     "## Agent work, 2026-12-01 to 2026-12-08"
# In the week: 1,2,3,6,7,9 agents? 6 and 9 are claude/ branches; 7 is a person's revert.
has   "agents, people and bots are counted"     "| PRs merged | 8: 5 by agents, 2 by people, 1 by bots |"
has   "a fix by file and a revert by number"    "| Agent PRs fixed or reverted within 7 days | 2 (40%) |"
has   "reverts are counted"                     "| Reverts | 1 |"
# Failed CI before merge: PR 1 has 2, PR 3's failure came after it merged, Infra is not CI.
has   "only CI failures before merge count"     "0.4 on average; 4 of 5 passed first time"
# Agent PRs 1, 2, 3, 6, 9 were open 2, 12, 4, 1 and 1 hours.
has   "the median time to merge"                "| Agent PR open to merge (median) | 2 h |"
has   "a linked brief is timed"                 "| Brief opened to merge (median) | 2 days, 1 PRs |"
has   "the fixed PRs are listed"                "Fixed or reverted: #1, #3."
lacks "a PR merged before the week is not one of its fixes" "#8"
lacks "no login is printed"                     "owner"
lacks "no PR body is copied"                    "by hand"

# Commits by Claude make an agent PR; a shared Markdown file is not a fix; a run GitHub did not
# link counts by branch while the PR was open; under an hour is shown in minutes.
cat > "$work/more.json" <<'EOF'
{
  "since": "2026-12-01T00:00:00Z",
  "until": "2026-12-08T00:00:00Z",
  "briefs": {},
  "prs": [
    { "number": 20, "title": "Add a page", "body": "", "head_ref": "feat/page", "author": "owner", "claude_commits": true,
      "created_at": "2026-12-01T10:00:00Z", "merged_at": "2026-12-01T10:30:00Z", "files": ["AGENTS.md", "web/p.tsx"] },
    { "number": 21, "title": "Fix the docs", "body": "", "head_ref": "docs/fix", "author": "owner", "claude_commits": false,
      "created_at": "2026-12-02T00:00:00Z", "merged_at": "2026-12-02T00:20:00Z", "files": ["AGENTS.md"] }
  ],
  "runs": [
    { "name": "CI", "conclusion": "failure", "created_at": "2026-12-01T10:10:00Z", "head_branch": "feat/page", "prs": [] },
    { "name": "CI", "conclusion": "failure", "created_at": "2026-12-01T09:00:00Z", "head_branch": "feat/page", "prs": [] }
  ]
}
EOF
out="$(bash "$metrics" report "$work/more.json")"
has   "commits by Claude make an agent PR"      "| PRs merged | 2: 1 by agents, 1 by people, 0 by bots |"
has   "a shared Markdown file is not a fix"     "| Agent PRs fixed or reverted within 7 days | 0 (0%) |"
has   "an unlinked run counts by branch"        "1 on average; 0 of 1 passed first time"
has   "under an hour is in minutes"             "| Agent PR open to merge (median) | 30 min |"

# The agent App (ADR-030) is a [bot] login but counts as an agent, whatever its branch;
# Dependabot stays a bot. AGENT_LOGIN names an App with another name.
app_pr='{ "number": 30, "title": "Add a list", "body": "", "head_ref": "feat/list", "author": "career-os-agent-ys[bot]", "created_at": "2026-12-01T10:00:00Z", "merged_at": "2026-12-01T11:00:00Z", "files": ["web/l.tsx"] }'
bot_pr='{ "number": 31, "title": "Bump vite", "body": "", "head_ref": "dependabot/npm/vite", "author": "dependabot[bot]", "created_at": "2026-12-01T10:00:00Z", "merged_at": "2026-12-01T11:00:00Z", "files": ["package.json"] }'
other_pr='{ "number": 32, "title": "Add a tab", "body": "", "head_ref": "feat/tab", "author": "my-agent[bot]", "created_at": "2026-12-01T10:00:00Z", "merged_at": "2026-12-01T11:00:00Z", "files": ["web/t.tsx"] }'
echo "{\"since\":\"2026-12-01T00:00:00Z\",\"until\":\"2026-12-08T00:00:00Z\",\"briefs\":{},\"prs\":[$app_pr,$bot_pr,$other_pr],\"runs\":[]}" > "$work/app.json"
out="$(bash "$metrics" report "$work/app.json")"
has   "the agent App counts as an agent"        "| PRs merged | 3: 1 by agents, 0 by people, 2 by bots |"
out="$(AGENT_LOGIN='my-agent[bot]' bash "$metrics" report "$work/app.json")"
has   "AGENT_LOGIN names another App"           "| PRs merged | 3: 1 by agents, 0 by people, 2 by bots |"
lacks "only one App counts as the agent"        "2 by agents"

echo '{"since":"2026-12-01T00:00:00Z","until":"2026-12-08T00:00:00Z","briefs":{},"prs":[],"runs":[]}' > "$work/empty.json"
out="$(bash "$metrics" report "$work/empty.json")"
has   "an empty week still reports"             "| PRs merged | 0: 0 by agents, 0 by people, 0 by bots |"
has   "no agent PRs means no share"             "| Agent PRs fixed or reverted within 7 days | 0 (none) |"
has   "no briefs says so"                       "no agent PR linked a brief"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
