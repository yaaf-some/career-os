#!/usr/bin/env bash
# Conformance check: reads a JSON bundle of live state on stdin (built by
# conformance-fetch.sh) and prints one line per check, PASS or FAIL. Exits 1 if
# any check fails. It reads shapes and counts only; it never prints the owner
# email, ids or any other value from the bundle.
set -euo pipefail

bundle="$(cat)"
fail=0

# check <name> <jq filter that must yield true>
check() {
  local name="$1" filter="$2" ok
  ok="$(jq -r "$filter" <<< "$bundle" 2> /dev/null || echo false)"
  if [ "$ok" = "true" ]; then
    echo "PASS $name"
  else
    echo "FAIL $name"
    fail=1
  fi
}

check "TLS minimum version is 1.2"            '.zone.min_tls_version == "1.2"'
check "TLS 1.3 is on"                         '.zone.tls_1_3 == "on"'
check "Always Use HTTPS is on"                '.zone.always_use_https == "on"'
check "HSTS enabled, max-age at least 180 days" '(.zone.hsts.enabled == true) and (.zone.hsts.max_age >= 15552000)'
# DNSSEC is active only once the parent zone has the DS record; Cloudflare Registrar
# publishes it itself within one to two days (docs/runbooks/bootstrap.md). Until the owner sets the repository variable
# DNSSEC_STRICT=true, a not-yet-active DNSSEC is a WARN (visible, run stays green).
# Once it has been active, set the variable so a regression fails the run.
if [ "$(jq -r '.zone.dnssec == "active"' <<< "$bundle" 2> /dev/null || echo false)" = "true" ]; then
  echo "PASS DNSSEC is active"
elif [ "${DNSSEC_STRICT:-}" = "true" ]; then
  echo "FAIL DNSSEC is active"
  fail=1
else
  echo "WARN DNSSEC is not active yet (the registrar publishes the DS record; once active, set DNSSEC_STRICT=true)"
fi

check "Access app exists"                     '.access.app != null'
check "Access app has the owner policy, plus at most the service-token one" \
  '((.access.app.policies | length) == 1 and .access.service_policy == null) or ((.access.app.policies | length) == 2 and .access.service_policy != null)'
# The second policy may only let named service tokens in: never everyone, an email,
# "any valid service token", or a bypass that drops the assertion the Worker checks.
if [ "$(jq -r '.access.service_policy != null' <<< "$bundle" 2> /dev/null || echo false)" = "true" ]; then
  check "Service-token policy is non_identity"  '.access.service_policy.decision == "non_identity"'
  # Named tokens, or the one tag the project sets on its own tokens (ADR-047).
  check "Service-token policy names tokens only" \
    '((.access.service_policy.include | length) >= 1) and all(.access.service_policy.include[]; .kind == "service_token" or (.kind == "service_token_tag" and .tag == {"key": "app", "value": "career-os"}))'
  check "Service-token policy has no exclude rules" '((.access.service_policy.exclude // []) | length) == 0'
fi
check "Access policy is allow"                '.access.policy.decision == "allow"'
check "Access policy includes exactly one identity" \
  '((.access.policy.include | length) == 1) and (.access.policy.include[0] | has("email"))'
check "Access policy has no exclude rules"    '((.access.policy.exclude // []) | length) == 0'
check "Access policy requires a second factor" '(.access.policy.mfa_config.mfa_disabled == false)'

check "Rate-limit rule is present, enabled and blocking" \
  '[.ratelimit.rules[]? | select(.enabled == true and .action == "block" and .ratelimit.period == 10)] | length >= 1'

# Access answers 302 (login) or 401/403. A 2xx means the door is open; 000 means the probe got no answer.
check "Unauthenticated request is refused (3xx or 4xx)" '.probe.code | tostring | test("^[34][0-9][0-9]$")'
check "HSTS header is served"                 '.probe.hsts_header_present == true'

# The app is built to cost nothing: on the free plan, a day past an allowance is refused, not billed.
# A paid Workers plan would turn the same overrun into a charge (docs/runbooks/free-plan.md).
if [ "$(jq -r '.plan.readable == true' <<< "$bundle" 2> /dev/null || echo false)" = "true" ]; then
  check "Account is on the Workers free plan" '.plan.workers_paid == false'
else
  echo "WARN Plan not checked: the read-only token cannot read the account's subscriptions (Billing Read)"
fi

exit "$fail"
