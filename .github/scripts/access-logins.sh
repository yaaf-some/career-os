#!/usr/bin/env bash
# Reads a day of Cloudflare Access login events and says whether anything looks unusual.
#
#   access-logins.sh <events.json>
#
# <events.json> is the `result` array of GET accounts/<id>/access/logs/access_requests.
# Prints findings as Markdown, counts only: this repository is public, so no address,
# email, IP or ray ID is ever printed (docs/runbooks/audit-export.md, "Login alerts").
#
# Exit 0: nothing unusual. 2: something to look at. 1: the input could not be read.
#
# Thresholds, from the environment (repository variables in the workflow):
#   ACCESS_ALERT_DENIED        owner logins refused in the window        (default 3)
#   ACCESS_ALERT_IPS           distinct addresses the owner logged in from (default 3)
#   ACCESS_ALERT_TOKEN_DENIED  service-token requests refused            (default 5)
#   ACCESS_IDPS                identity providers the owner uses, comma-separated
#                              (default "onetimepin"); a login through any other is reported
set -euo pipefail

file="${1:?usage: access-logins.sh <events.json>}"
denied_max="${ACCESS_ALERT_DENIED:-3}"
ips_max="${ACCESS_ALERT_IPS:-3}"
token_denied_max="${ACCESS_ALERT_TOKEN_DENIED:-5}"
idps="${ACCESS_IDPS:-onetimepin}"

for n in "$denied_max" "$ips_max" "$token_denied_max"; do
  [[ "$n" =~ ^[0-9]+$ ]] || { echo "threshold is not a whole number" >&2; exit 1; }
done

# Read once, so a pipe or a process substitution works as well as a file.
events="$(cat "$file")"
if ! jq -e 'type == "array"' <<< "$events" > /dev/null 2>&1; then
  echo "events file is not a JSON array" >&2
  exit 1
fi

summary="$(jq -c --arg idps "$idps" '
  ($idps | split(",") | map(select(length > 0))) as $known
  | map(select(type == "object"))
  | {
      owner_allowed: map(select(.connection != "nonidentity" and .allowed == true)) | length,
      owner_denied: map(select(.connection != "nonidentity" and .allowed != true)) | length,
      owner_ips: map(select(.connection != "nonidentity" and .allowed == true) | .ip_address) | unique | length,
      other_idp: map(select(.connection != "nonidentity" and (.connection as $c | $known | index($c) | not))) | length,
      token_allowed: map(select(.connection == "nonidentity" and .allowed == true)) | length,
      token_denied: map(select(.connection == "nonidentity" and .allowed != true)) | length
    }' <<< "$events")"

get() { jq -r ".$1" <<< "$summary"; }

findings=()
(( $(get owner_denied) >= denied_max )) && findings+=("- **Refused owner logins:** $(get owner_denied) (alert at $denied_max). Someone may be trying the login page.")
(( $(get owner_ips) > ips_max )) && findings+=("- **Owner logins from many addresses:** $(get owner_ips) different addresses (alert above $ips_max). Check the Access logs for a session that isn't yours.")
(( $(get other_idp) > 0 )) && findings+=("- **Login through another identity provider:** $(get other_idp). The app only expects: $idps.")
(( $(get token_denied) >= token_denied_max )) && findings+=("- **Refused service-token requests:** $(get token_denied) (alert at $token_denied_max). A token may be expired, revoked or being guessed.")

echo "| | Allowed | Refused |"
echo "|---|---|---|"
echo "| Owner logins | $(get owner_allowed) | $(get owner_denied) |"
echo "| Service tokens | $(get token_allowed) | $(get token_denied) |"
echo

if (( ${#findings[@]} == 0 )); then
  echo "Nothing unusual."
  exit 0
fi
printf '%s\n' "${findings[@]}"
exit 2
