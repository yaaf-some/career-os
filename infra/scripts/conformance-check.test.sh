#!/usr/bin/env bash
# Tests conformance-check.sh with fake bundles. No network, no secrets.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
check="$here/conformance-check.sh"
pass=0
fail=0

good='{
  "zone": {"min_tls_version":"1.2","tls_1_3":"on","always_use_https":"on",
           "hsts":{"enabled":true,"max_age":15552000},"dnssec":"active"},
  "access": {"app":{"policies":[{}]},
             "policy":{"decision":"allow","include":[{"email":{"email":"owner@example.com"}}],
                       "exclude":[],"mfa_config":{"mfa_disabled":false}}},
  "ratelimit": {"rules":[{"enabled":true,"action":"block","ratelimit":{"period":10}}]},
  "probe": {"code":"302","hsts_header_present":true}
}'

# expect <name> <expected exit> <bundle>
expect() {
  local name="$1" want="$2" bundle="$3" got
  echo "$bundle" | bash "$check" > /dev/null 2>&1
  got=$?
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (expected exit $want, got $got)"
  fi
}

# mutate <jq program>: the good bundle, changed
mutate() { jq -c "$1" <<< "$good"; }

expect "good bundle passes"               0 "$good"
expect "TLS 1.0 floor fails"              1 "$(mutate '.zone.min_tls_version = "1.0"')"
expect "TLS 1.3 off fails"                1 "$(mutate '.zone.tls_1_3 = "off"')"
expect "HSTS disabled fails"              1 "$(mutate '.zone.hsts.enabled = false')"
expect "short HSTS max-age fails"         1 "$(mutate '.zone.hsts.max_age = 3600')"
expect "DNSSEC pending only warns by default" 0 "$(mutate '.zone.dnssec = "pending"')"
if mutate '.zone.dnssec = "pending"' | DNSSEC_STRICT=true bash "$check" > /dev/null 2>&1; then
  fail=$((fail + 1)); echo "FAIL DNSSEC pending should fail when strict"
else
  pass=$((pass + 1)); echo "ok   DNSSEC pending fails when strict"
fi
if echo "$good" | DNSSEC_STRICT=true bash "$check" > /dev/null 2>&1; then
  pass=$((pass + 1)); echo "ok   DNSSEC active passes when strict"
else
  fail=$((fail + 1)); echo "FAIL DNSSEC active should pass when strict"
fi
warned="$(mutate '.zone.dnssec = "pending"' | bash "$check" 2>&1 || true)"
if grep -q '^WARN DNSSEC' <<< "$warned"; then pass=$((pass + 1)); echo "ok   the warning is printed"; else fail=$((fail + 1)); echo "FAIL no WARN line"; fi
expect "missing Access app fails"         1 "$(mutate '.access.app = null')"
expect "two policies with no service-token policy fail" 1 "$(mutate '.access.app.policies = [{},{}]')"
svc='.access.app.policies = [{},{}] | .access.service_policy = {"decision":"non_identity","include":[{"kind":"service_token"},{"kind":"service_token"}],"exclude":[]}'
expect "owner plus named service tokens passes" 0 "$(mutate "$svc")"
tag='{"kind":"service_token_tag","tag":{"key":"app","value":"career-os"}}'
expect "the project's token tag passes"   0 "$(mutate "$svc | .access.service_policy.include = [$tag, {\"kind\":\"service_token\"}]")"
expect "another tag fails"                1 "$(mutate "$svc | .access.service_policy.include = [{\"kind\":\"service_token_tag\",\"tag\":{\"key\":\"app\",\"value\":\"other\"}}]")"
expect "a tag rule with no tag fails"     1 "$(mutate "$svc | .access.service_policy.include = [{\"kind\":\"service_token_tag\"}]")"
expect "three policies fail"              1 "$(mutate "$svc | .access.app.policies = [{},{},{}]")"
expect "a bypass service policy fails"    1 "$(mutate "$svc | .access.service_policy.decision = \"bypass\"")"
expect "an allow service policy fails"    1 "$(mutate "$svc | .access.service_policy.decision = \"allow\"")"
expect "any valid service token fails"    1 "$(mutate "$svc | .access.service_policy.include = [{\"kind\":\"any_valid_service_token\"}]")"
expect "everyone in the service policy fails" 1 "$(mutate "$svc | .access.service_policy.include += [{\"kind\":\"everyone\"}]")"
expect "an empty service policy fails"    1 "$(mutate "$svc | .access.service_policy.include = []")"
expect "a service policy exclude fails"   1 "$(mutate "$svc | .access.service_policy.exclude = [{}]")"
expect "bypass decision fails"            1 "$(mutate '.access.policy.decision = "bypass"')"
expect "two includes fail"                1 "$(mutate '.access.policy.include += [{"email":{"email":"x@example.com"}}]')"
expect "everyone include fails"           1 "$(mutate '.access.policy.include = [{"everyone":{}}]')"
expect "an exclude rule fails"            1 "$(mutate '.access.policy.exclude = [{"email":{"email":"x@example.com"}}]')"
expect "MFA disabled fails"               1 "$(mutate '.access.policy.mfa_config.mfa_disabled = true')"
expect "no rate-limit rule fails"         1 "$(mutate '.ratelimit.rules = []')"
expect "disabled rate-limit rule fails"   1 "$(mutate '.ratelimit.rules[0].enabled = false')"
expect "log-only rate limit fails"        1 "$(mutate '.ratelimit.rules[0].action = "log"')"
expect "open front door (200) fails"      1 "$(mutate '.probe.code = "200"')"
expect "no probe response (000) fails"    1 "$(mutate '.probe.code = "000"')"
expect "a 500 is not a refusal"           1 "$(mutate '.probe.code = "500"')"
expect "403 counts as refused"            0 "$(mutate '.probe.code = "403"')"
expect "missing HSTS header fails"        1 "$(mutate '.probe.hsts_header_present = false')"
expect "empty bundle fails"               1 "{}"
expect "free plan passes"                 0 "$(mutate '.plan = {"readable":true,"workers_paid":false}')"
expect "a paid Workers plan fails"        1 "$(mutate '.plan = {"readable":true,"workers_paid":true}')"
expect "an unreadable plan only warns"    0 "$(mutate '.plan = {"readable":false,"workers_paid":false}')"
warned="$(echo "$good" | bash "$check" 2>&1 || true)"
if grep -q '^WARN Plan not checked' <<< "$warned"; then pass=$((pass + 1)); echo "ok   no plan in the bundle warns"; else fail=$((fail + 1)); echo "FAIL no plan WARN line"; fi

printed="$(echo "$good" | bash "$check" 2>&1 || true)"
if grep -q 'owner@example.com' <<< "$printed"; then
  fail=$((fail + 1)); echo "FAIL the owner identity was printed"
else
  pass=$((pass + 1)); echo "ok   identities are not printed"
fi

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
