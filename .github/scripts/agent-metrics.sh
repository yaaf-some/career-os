#!/usr/bin/env bash
# Weekly numbers on the work agents ship (docs/agent-metrics.md).
#
#   agent-metrics.sh collect <since> <until>   -> JSON on stdout (needs gh, GH_TOKEN, REPO)
#   agent-metrics.sh report  <data.json>       -> Markdown on stdout (no network)
#
# <since> and <until> are ISO 8601 UTC times. collect reads the PRs merged in the window,
# the files each touched, the PRs merged after it (to see fixes and reverts), the CI runs of
# those PRs and the briefs they link. report only counts; it never names a person and never
# copies a PR's body, so the output is safe on a public issue.
#
# Definitions (kept in step with docs/agent-metrics.md):
#   agent PR   opened by the agent App (AGENT_LOGIN, default career-os-agent-ys[bot]; ADR-030),
#              or not a bot, and its branch starts with claude/, a commit in it was written by
#              Claude, or its body has the Claude Code footer or a "- Agent:" line (the PR
#              template's Made by section)
#   bot PR     any other author whose login ends in [bot] (Dependabot)
#   fixed      a later PR, merged within 7 days, whose title starts with fix or revert and
#              that touches a file the PR touched (Markdown files aside) or names it (#n)
#   revert     a PR whose title starts with Revert
#   CI failure a failed run of the CI workflow for the PR (or, when GitHub did not link the
#              run, on the PR's branch while it was open), before it merged
#   brief      an issue the PR links with Closes, Fixes, Resolves, Refs or Brief: #n
set -euo pipefail

collect() {
  local since="$1" until="$2" page batch
  : "${REPO:?REPO is required}"
  local tmp
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN

  # Closed PRs, newest update first, until the updates are older than the window.
  echo '[]' > "$tmp/prs"
  page=1
  while [ "$page" -le 10 ]; do
    gh api "repos/$REPO/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=$page" > "$tmp/batch"
    [ "$(jq 'length' "$tmp/batch")" -eq 0 ] && break
    jq -s --arg since "$since" '.[0] + [.[1][] | select(.merged_at != null and .merged_at >= $since)
      | {number, title, body: (.body // ""), head_ref: .head.ref, author: .user.login,
         created_at, merged_at}]' "$tmp/prs" "$tmp/batch" > "$tmp/next"
    mv "$tmp/next" "$tmp/prs"
    if [ "$(jq --arg since "$since" '[.[] | select(.updated_at >= $since)] | length' "$tmp/batch")" -eq 0 ]; then
      break
    fi
    page=$((page + 1))
  done

  # Files per PR (first 300; past that the overlap check sees a part), and whether any of its
  # first 100 commits was written by Claude (author noreply@anthropic.com, or a Claude
  # co-author or session trailer).
  echo '{}' > "$tmp/files"
  echo '{}' > "$tmp/claude"
  for n in $(jq -r '.[].number' "$tmp/prs"); do
    batch="$(gh api "repos/$REPO/pulls/$n/files?per_page=100" --paginate --jq '[.[].filename]' 2> /dev/null | jq -s 'add // [] | .[:300]' || echo '[]')"
    jq --arg n "$n" --argjson f "$batch" '. + {($n): $f}' "$tmp/files" > "$tmp/next"
    mv "$tmp/next" "$tmp/files"
    by_claude="$(gh api "repos/$REPO/pulls/$n/commits?per_page=100" \
      --jq 'any(.[]; (.commit.author.email // "") == "noreply@anthropic.com"
        or ((.commit.message // "") | test("(?im)^(co-authored-by: claude|claude-session:)")))' 2> /dev/null || echo false)"
    jq --arg n "$n" --argjson c "${by_claude:-false}" '. + {($n): $c}' "$tmp/claude" > "$tmp/next"
    mv "$tmp/next" "$tmp/claude"
  done

  # CI runs for pull requests from 14 days before the window (a PR merged in the window may
  # have been opened earlier).
  local runs_since
  runs_since="$(date -u -d "$since - 14 days" +%Y-%m-%d)"
  echo '[]' > "$tmp/runs"
  page=1
  while [ "$page" -le 10 ]; do
    gh api "repos/$REPO/actions/runs?event=pull_request&created=>=$runs_since&per_page=100&page=$page" \
      --jq '[.workflow_runs[] | {name, conclusion, created_at, head_branch, prs: [.pull_requests[].number]}]' > "$tmp/batch"
    [ "$(jq 'length' "$tmp/batch")" -eq 0 ] && break
    jq -s '.[0] + .[1]' "$tmp/runs" "$tmp/batch" > "$tmp/next"
    mv "$tmp/next" "$tmp/runs"
    page=$((page + 1))
  done

  # Briefs the PRs link: when each was opened.
  echo '{}' > "$tmp/briefs"
  for n in $(jq -r '[.[].body | [scan("(?i)(?:closes|fixes|resolves|refs|brief:)\\s+#([0-9]+)")[][]]] | add // [] | unique | .[]' "$tmp/prs"); do
    created="$(gh api "repos/$REPO/issues/$n" --jq 'if .pull_request then "" else .created_at end' 2> /dev/null || true)"
    [ -n "$created" ] || continue
    jq --arg n "$n" --arg c "$created" '. + {($n): $c}' "$tmp/briefs" > "$tmp/next"
    mv "$tmp/next" "$tmp/briefs"
  done

  jq -n --arg since "$since" --arg until "$until" \
    --slurpfile prs "$tmp/prs" --slurpfile files "$tmp/files" --slurpfile claude "$tmp/claude" \
    --slurpfile runs "$tmp/runs" --slurpfile briefs "$tmp/briefs" \
    '{since: $since, until: $until,
      prs: [$prs[0][] | . + {files: ($files[0][(.number | tostring)] // []),
                             claude_commits: ($claude[0][(.number | tostring)] // false)}],
      runs: $runs[0], briefs: $briefs[0]}'
}

report() {
  jq -r --arg agent_login "${AGENT_LOGIN:-career-os-agent-ys[bot]}" '
    def ts: sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601;
    def hours($a; $b): ((($b | ts) - ($a | ts)) / 3600);
    def median: sort | if length == 0 then null
      elif length % 2 == 1 then .[(length - 1) / 2]
      else (.[length / 2 - 1] + .[length / 2]) / 2 end;
    def h: if . == null then "none" elif . < 1 then "\(. * 60 | round) min"
      elif . < 48 then "\(. * 10 | round / 10) h" else "\(. / 24 * 10 | round / 10) days" end;
    def pct($a; $b): if $b == 0 then "none" else "\($a * 100 / $b | round)%" end;
    def is_agent_app: .author == $agent_login;
    def is_bot: (is_agent_app | not) and (.author | test("\\[bot\\]$"));
    def is_agent: is_agent_app or ((is_bot | not) and ((.head_ref | startswith("claude/"))
      or (.claude_commits == true)
      or (.body | test("Generated with \\[Claude Code\\]"))
      or (.body | test("(?m)^- Agent:"))));
    def code_files: [.files[] | select(endswith(".md") | not)];
    def briefs: [.body | scan("(?i)(?:closes|fixes|resolves|refs|brief:)\\s+#([0-9]+)")[]] ;

    . as $d
    | [$d.prs[] | select(.merged_at >= $d.since and .merged_at < $d.until)] as $in
    | [$in[] | select(is_agent)] as $agent
    | [$in[] | select(is_bot)] as $bots
    | (($in | length) - ($agent | length) - ($bots | length)) as $people
    | [$agent[] | . as $p
        | select(any($d.prs[];
            .number != $p.number and .merged_at > $p.merged_at
            and hours($p.merged_at; .merged_at) <= 168
            and (.title | test("^(fix|revert)"; "i"))
            and (((code_files) - ((code_files) - ($p | code_files)) | length > 0)
                 or ((.title + " " + .body) | test("#\($p.number)\\b")))))] as $fixed
    | [$in[] | select(.title | test("^Revert"))] as $reverts
    | [$agent[] | . as $p
        | [$d.runs[] | select(.name == "CI" and .conclusion == "failure"
            and .created_at <= $p.merged_at
            and ((.prs | index($p.number))
                 or ((.prs | length) == 0 and .head_branch == $p.head_ref
                     and .created_at >= $p.created_at)))] | length] as $fails
    | [$agent[] | hours(.created_at; .merged_at)] as $open
    | [$agent[] | . as $p | briefs[] | $d.briefs[.] // empty | hours(.; $p.merged_at)] as $brief

    | "## Agent work, \($d.since[0:10]) to \($d.until[0:10])",
      "",
      "| | |",
      "|---|---|",
      "| PRs merged | \($in | length): \($agent | length) by agents, \($people) by people, \($bots | length) by bots |",
      "| Agent PRs fixed or reverted within 7 days | \($fixed | length) (\(pct($fixed | length; $agent | length))) |",
      "| Reverts | \($reverts | length) |",
      "| Failed CI runs per agent PR | \(if ($fails | length) == 0 then "none" else "\(($fails | add) / ($fails | length) * 10 | round / 10) on average; \([$fails[] | select(. == 0)] | length) of \($fails | length) passed first time" end) |",
      "| Agent PR open to merge (median) | \($open | median | h) |",
      "| Brief opened to merge (median) | \(if ($brief | length) == 0 then "no agent PR linked a brief" else "\($brief | median | h), \($brief | length) PRs" end) |",
      "",
      (if ($fixed | length) > 0 then "Fixed or reverted: \([$fixed[] | "#\(.number)"] | join(", "))." else empty end),
      "Definitions: docs/agent-metrics.md."
  ' "$1"
}

case "${1:-}" in
  collect) [ "$#" -eq 3 ] || { echo "usage: $0 collect <since> <until>" >&2; exit 2; }; collect "$2" "$3" ;;
  report)  [ "$#" -eq 2 ] || { echo "usage: $0 report <data.json>" >&2; exit 2; }; report "$2" ;;
  *) echo "usage: $0 collect|report ..." >&2; exit 2 ;;
esac
