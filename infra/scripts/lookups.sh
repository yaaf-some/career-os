#!/usr/bin/env bash
# Inputs OpenTofu cannot read for itself, looked up by name with the plan token and
# written to $GITHUB_ENV as TF_VAR_*. Shared by the Infra plan and the Drift check,
# so both plan against the same values.
#   TF_VAR_service_token_ids       Widget and operator service tokens (career-os-widget,
#                                  career-os-operator), found by name and masked.
#   TF_VAR_deploy_check_token_ids  Deploy's health-check token, career-os-deploy-token.
#                                  Its ID joins the service-token policy. Masked: the
#                                  plan is public on PRs.
#   TF_VAR_workers_subdomain       The account's workers.dev subdomain, for the release
#                                  check's Access app (ADR-035). Read only if this token
#                                  has Workers Scripts Read; otherwise the default in
#                                  infra/variables.tf stands (it is not a secret).
# A failed token lookup warns and leaves the value empty; the resources that need it are
# then left out of the plan rather than half-made.
# Needs: CLOUDFLARE_API_TOKEN, TF_VAR_account_id, GITHUB_ENV.
set -uo pipefail

api="https://api.cloudflare.com/client/v4/accounts/${TF_VAR_account_id:?}"
get() { curl -fsS -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" "$api/$1"; }

ids='[]'
svc_ids='[]'
if resp="$(get 'access/service_tokens?per_page=1000')"; then
  ids="$(jq -c '[.result[] | select(.name == "career-os-deploy-token") | .id]' <<<"$resp")"
  svc_ids="$(jq -c '[.result[] | select(.name == "career-os-widget" or .name == "career-os-operator") | .id]' <<<"$resp")"
  echo "Service tokens this plan token can see: $(jq '.result | length' <<<"$resp")"
  if [ "$(jq '.result | length' <<<"$resp")" = 0 ]; then
    echo "::warning::This plan token sees no Access service tokens. It needs Access: Service Tokens Read."
  fi
else
  echo "::warning::Could not list Access service tokens: this token needs Access: Service Tokens Read."
fi
for id in $(jq -r '.[]' <<<"$ids") $(jq -r '.[]' <<<"$svc_ids"); do echo "::add-mask::$id"; done
echo "career-os-deploy-token found: $(jq 'length' <<<"$ids")"
echo "TF_VAR_deploy_check_token_ids=$ids" >> "$GITHUB_ENV"
echo "career-os widget/operator tokens found: $(jq 'length' <<<"$svc_ids")"
echo "TF_VAR_service_token_ids=$svc_ids" >> "$GITHUB_ENV"

sub=''
if resp="$(get 'workers/subdomain' 2> /dev/null)"; then
  sub="$(jq -r '.result.subdomain // empty' <<<"$resp")"
fi
# Only a plain DNS label replaces the default.
if [ -n "$sub" ] && [[ "$sub" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]]; then
  echo "workers.dev subdomain read from Cloudflare: $sub"
  echo "TF_VAR_workers_subdomain=$sub" >> "$GITHUB_ENV"
else
  echo "workers.dev subdomain: using the default in infra/variables.tf (this token cannot read it)."
fi
