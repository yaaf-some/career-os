#!/usr/bin/env bash
# Compares the credential inventory (.github/credentials.json) with what Cloudflare reports
# and prints one Markdown line per finding. Exit 0: nothing to report. Exit 2: findings.
# Exit 1: the inputs could not be read (fail closed: the caller treats that as a failure).
#
#   credential-check.sh <inventory.json> <facts.json>
#
# facts.json is gathered by the Credentials workflow:
#   {"self_expires": "2027-03-01T00:00:00Z" | null,
#    "service_tokens": [{"name": "career-os-widget", "expires_at": "2027-12-10T..."}]}
# TODAY (YYYY-MM-DD) can be set for tests; it defaults to the UTC date.
set -uo pipefail

inventory="${1:?inventory path}"
facts="${2:?facts path}"
today="${TODAY:-$(date -u +%F)}"

jq -e . "$inventory" > /dev/null 2>&1 || { echo "cannot read $inventory"; exit 1; }
jq -e . "$facts" > /dev/null 2>&1 || { echo "cannot read $facts"; exit 1; }

findings="$(jq -r --arg today "$today" --slurpfile facts "$facts" '
  def day: if . == null then null else .[0:10] end;
  def days_until($d): (($d + "T00:00:00Z" | fromdateiso8601) - ($today + "T00:00:00Z" | fromdateiso8601)) / 86400 | floor;
  ($facts[0]) as $f
  | .warn_days as $warn
  | .credentials[]
  | . as $c
  | (if $c.verify == "self" then ($f.self_expires | day)
     elif $c.verify == "access" then
       ([$f.service_tokens[]? | select(.name == $c.match)] | if length == 0 then "missing" else (.[0].expires_at | day) end)
     else ($c.expires | if . == "never" then "never" else day end) end) as $actual
  | if $actual == "never" then empty
    elif $actual == "missing" then "- **\($c.name)**: not found in Cloudflare. Was it deleted or renamed?"
    elif $actual == null then "- **\($c.name)**: no expiry is set. Give it one when you next rotate it, so a missed rotation fails closed."
    else
      days_until($actual) as $left
      | (if $left < 0 then "- **\($c.name)**: expired on \($actual)."
         elif $left <= $warn then "- **\($c.name)**: expires on \($actual), in \($left) days. Rotate it (docs/runbooks/secrets.md)."
         else empty end),
        (if ($c.verify == "self" or $c.verify == "access") and ($c.expires | day) != $actual
         then "- **\($c.name)**: the inventory says \($c.expires // "no expiry"), Cloudflare says \($actual). Update .github/credentials.json."
         else empty end),
        (if $c.max_days != null and $left > $c.max_days
         then "- **\($c.name)**: lasts another \($left) days; the limit for it is \($c.max_days). Refresh it with a shorter duration."
         else empty end)
    end
' "$inventory")" || { echo "the inventory check itself failed"; exit 1; }

if [ -z "$findings" ]; then
  exit 0
fi
printf '%s\n' "$findings"
exit 2
