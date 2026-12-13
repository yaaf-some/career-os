#!/usr/bin/env bash
# Pure checks on the live rules of main, so workflows can fail safe and detect drift
# (ADR-041). No network: the workflow pipes in the JSON from the GitHub API.
#
#   ruleset.sh ready                       < GET repos/{r}/rules/branches/main
#       exit 0 only if main requires CI Gate and a code owner's review. Agent PR and the
#       Auto-merge sweep arm auto-merge only when this passes, so a ruleset that was never
#       applied, or was loosened, cannot let a protected path merge on a green CI alone.
#   ruleset.sh drift <ruleset.json>        < GET repos/{r}/rules/branches/main
#       exit 1, listing the differences, if the live rules are not what the committed
#       ruleset file says. Fields GitHub adds on its own are ignored; extra rules are not.
#   ruleset.sh settings <settings.json>    < GET repos/{r}
#       exit 1 if a repository setting in the file differs from the live one.
set -euo pipefail

# shellcheck disable=SC2016  # the $ names are jq variables, not shell
# Is every field of $want present with the same value in $have? Arrays must match in length
# and order (callers sort the ones where order does not matter).
subset='def sub($want; $have):
  if ($want | type) == "object" then
    ($have | type) == "object" and all($want | keys[]; . as $k | sub($want[$k]; $have[$k]))
  elif ($want | type) == "array" then
    ($have | type) == "array" and ($want | length) == ($have | length)
      and all(range(0; $want | length); sub($want[.]; $have[.]))
  else $want == $have end;'

cmd="${1:-}"
case "$cmd" in
  ready)
    jq -e '
      ([.[] | select(.type == "required_status_checks") | .parameters.required_status_checks[]?.context] | index("CI Gate") != null)
      and ([.[] | select(.type == "pull_request") | .parameters.require_code_owner_review] | any(. == true))' > /dev/null
    ;;
  drift)
    want="${2:?committed ruleset json}"
    live="$(cat)"
    # Order never matters for rules or required checks, so sort both before comparing.
    norm='def norm: map(if .type == "required_status_checks"
        then .parameters.required_status_checks |= sort_by(.context) else . end) | sort_by(.type);'
    out="$(jq -n --slurpfile want "$want" --argjson live "$live" "$subset $norm"'
      ($want[0].rules | norm) as $w
      | ($live | norm) as $l
      | [ $w[] as $r
          | ($l | map(select(.type == $r.type)) | first) as $found
          | if $found == null then "missing rule: \($r.type)"
            elif ($r.parameters // null) == null then empty
            elif sub($r.parameters; $found.parameters) then empty
            else "differs: \($r.type)" end ]
        + [ $l[] | select(.type as $t | $w | map(.type) | index($t) == null) | "unexpected rule: \(.type)" ]
      | .[]' -r)"
    if [ -n "$out" ]; then
      printf '%s\n' "$out"
      exit 1
    fi
    ;;
  settings)
    want="${2:?committed settings json}"
    live="$(cat)"
    out="$(jq -n --slurpfile want "$want" --argjson live "$live" '
      $want[0] | to_entries[] | select($live[.key] != null and $live[.key] != .value)
      | "setting \(.key): wanted \(.value), live \($live[.key])"' -r)"
    # A field the token cannot read comes back absent, which is not drift; the apply
    # workflow, which holds the admin token, checks every field.
    if [ -n "$out" ]; then
      printf '%s\n' "$out"
      exit 1
    fi
    ;;
  verdict)
    # What a canary PR proves, from its mergeable_state once CI Gate is green on it:
    # a PR on a protected path must be blocked (waiting for the code owner review); a PR
    # off those paths must be clean (nothing waits on anyone).
    kind="${2:?protected|open}"
    state="${3:?mergeable_state}"
    case "$kind:$state" in
      protected:blocked) echo "ok: the protected-path canary is held for review" ;;
      # unstable: only a check that is not required is still running or red; nothing waits on anyone.
      open:clean|open:unstable|open:has_hooks) echo "ok: the other canary is free to merge ($state)" ;;
      protected:*) echo "FAIL: the protected-path canary is '$state', not 'blocked': code owner review is not being enforced"; exit 1 ;;
      open:*) echo "FAIL: the other canary is '$state', not 'clean': something blocks ordinary PRs"; exit 1 ;;
      *) echo "usage: ruleset.sh verdict <protected|open> <mergeable_state>" >&2; exit 2 ;;
    esac
    ;;
  *)
    echo "usage: ruleset.sh ready | drift <ruleset.json> | settings <settings.json> | verdict <kind> <state>" >&2
    exit 2
    ;;
esac
