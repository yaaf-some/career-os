#!/usr/bin/env bash
# Inputs OpenTofu cannot read for itself, looked up by name with the plan token and
# written to $GITHUB_ENV as TF_VAR_*. Shared by the Infra plan and the Drift check,
# so both plan against the same values.
#   TF_VAR_deploy_check_token_ids  Deploy's health-check token, career-os-deploy-token.
#                                  Its ID joins the service-token policy. Masked: the
#                                  plan is public on PRs.
#   TF_VAR_workers_subdomain       The account's workers.dev subdomain. The release
#                                  check's Access app sits on the new version's preview
#                                  address under it (ADR-035).
# A failed lookup warns and leaves the value empty; the resources that need it are
# then left out of the plan rather than half-made.
# Needs: CLOUDFLARE_API_TOKEN, TF_VAR_account_id, GITHUB_ENV.
set -uo pipefail

api="https://api.cloudflare.com/client/v4/accounts/${TF_VAR_account_id:?}"
get() { curl -fsS -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" "$api/$1"; }

ids='[]'
if resp="$(get 'access/service_tokens?per_page=1000')"; then
  ids="$(jq -c '[.result[] | select(.name == "career-os-deploy-token") | .id]' <<<"$resp")"
  echo "Service tokens this plan token can see: $(jq '.result | length' <<<"$resp")"
  if [ "$(jq '.result | length' <<<"$resp")" = 0 ]; then
    echo "::warning::This plan token sees no Access service tokens. It needs Access: Service Tokens Read."
  fi
else
  echo "::warning::Could not list Access service tokens: this token needs Access: Service Tokens Read."
fi
for id in $(jq -r '.[]' <<<"$ids"); do echo "::add-mask::$id"; done
echo "career-os-deploy-token found: $(jq 'length' <<<"$ids")"
echo "TF_VAR_deploy_check_token_ids=$ids" >> "$GITHUB_ENV"

sub=''
if resp="$(get 'workers/subdomain')"; then
  sub="$(jq -r '.result.subdomain // empty' <<<"$resp")"
else
  echo "::warning::Could not read the workers.dev subdomain: this token needs Workers Scripts Read."
fi
# Only a plain DNS label goes into the plan.
if [ -n "$sub" ] && ! [[ "$sub" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]]; then
  echo "::warning::The workers.dev subdomain is not a plain name; leaving the release check's Access app out."
  sub=''
fi
[ -n "$sub" ] && echo "::add-mask::$sub"
echo "workers.dev subdomain found: $([ -n "$sub" ] && echo yes || echo no)"
echo "TF_VAR_workers_subdomain=$sub" >> "$GITHUB_ENV"
