#!/usr/bin/env bash
# Builds the JSON bundle conformance-check.sh reads, from the Cloudflare API with
# a READ-ONLY token plus one unauthenticated probe. Prints the bundle on stdout;
# nothing else is written to stdout. Needs CLOUDFLARE_API_TOKEN, CF_ACCOUNT_ID and
# CF_ZONE_ID. The hostname is read from the Access app, never from the repo.
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?}" "${CF_ACCOUNT_ID:?}" "${CF_ZONE_ID:?}"
api="https://api.cloudflare.com/client/v4"
get() { curl -fsS -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" "$api/$1"; }

setting() { get "zones/${CF_ZONE_ID}/settings/$1" | jq -c '.result.value'; }

min_tls="$(setting min_tls_version)"
tls13="$(setting tls_1_3)"
https="$(setting always_use_https)"
hsts="$(setting security_header | jq -c '.strict_transport_security | {enabled, max_age}')"
dnssec="$(get "zones/${CF_ZONE_ID}/dnssec" | jq -c '.result.status')"

app="$(get "accounts/${CF_ACCOUNT_ID}/access/apps" | jq -c '[.result[] | select(.name == "career-os")][0] // null')"
policy=null
service_policy=null
host=""
if [ "$app" != "null" ]; then
  host="$(jq -r '.domain | split("/")[0]' <<< "$app")"
  # Precedence 1 is the owner's policy; precedence 2, when present, lets the named service tokens in.
  pid="$(jq -r '[.policies[]? | select(.precedence == 1)][0].id // .policies[0].id // empty' <<< "$app")"
  if [ -n "$pid" ]; then
    policy="$(get "accounts/${CF_ACCOUNT_ID}/access/policies/${pid}" | jq -c '.result')"
  fi
  sid="$(jq -r '[.policies[]? | select(.precedence == 2)][0].id // empty' <<< "$app")"
  if [ -n "$sid" ]; then
    # Keep the shape only: the decision, each include's kind, and whether there is any exclude.
    # A tag rule keeps its key and value too (they are in infra/access.tf, not secret); a
    # token rule never keeps its ID.
    service_policy="$(get "accounts/${CF_ACCOUNT_ID}/access/policies/${sid}" \
      | jq -c '.result | {decision, include: [.include[]? | {kind: (keys[0])} + (if .service_token_tag then {tag: (.service_token_tag | {key, value})} else {} end)], exclude: [.exclude[]? | {}]}')"
  fi
  # Keep only the count of policies, not their ids or contents, in the bundle's app entry.
  app="$(jq -c '{policies: [.policies[]? | {}]}' <<< "$app")"
fi

ratelimit="$(get "zones/${CF_ZONE_ID}/rulesets/phases/http_ratelimit/entrypoint" | jq -c '{rules: (.result.rules // [])}')"

code=000
hsts_header=false
if [ -n "$host" ]; then
  headers="$(curl -s -o /dev/null -D - --max-time 20 "https://${host}/healthz" || true)"
  code="$(awk 'toupper($1) ~ /^HTTP/ {c=$2} END {print c+0}' <<< "$headers")"
  if grep -qi '^strict-transport-security:' <<< "$headers"; then hsts_header=true; fi
fi

# The account's plan (docs/runbooks/free-plan.md): keep only whether a paid Workers plan is on it.
# Reading subscriptions needs Billing Read on this token; without it the check warns, it never guesses.
plan='{"readable":false,"workers_paid":false}'
if subs="$(get "accounts/${CF_ACCOUNT_ID}/subscriptions" 2> /dev/null)"; then
  plan="$(jq -c '{readable: true,
    workers_paid: ([.result[]? | (.rate_plan.id // "") | ascii_downcase | select(test("workers") and (test("free") | not))] | length > 0)}' <<< "$subs")"
fi

jq -n \
  --argjson min_tls "$min_tls" --argjson tls13 "$tls13" --argjson https "$https" \
  --argjson hsts "$hsts" --argjson dnssec "$dnssec" \
  --argjson app "$app" --argjson policy "$policy" --argjson service_policy "$service_policy" --argjson ratelimit "$ratelimit" \
  --arg code "$code" --argjson hsts_header "$hsts_header" --argjson plan "$plan" \
  '{
    zone: {min_tls_version: $min_tls, tls_1_3: $tls13, always_use_https: $https, hsts: $hsts, dnssec: $dnssec},
    access: {app: $app, policy: $policy, service_policy: $service_policy},
    ratelimit: $ratelimit,
    probe: {code: $code, hsts_header_present: $hsts_header},
    plan: $plan
  }'
