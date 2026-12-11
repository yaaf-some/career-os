# Zero-trust front door: Cloudflare Access in front of the Worker's custom domain.
# Default-deny. One allow policy, one identity. The Worker re-verifies the signed
# Access JWT (worker/src/access.ts), so a mis-scoped app cannot expose it.

resource "cloudflare_zero_trust_access_policy" "owner_only" {
  account_id       = var.account_id
  name             = "career-os: owner only"
  decision         = "allow"
  session_duration = var.session_duration

  include = [{
    email = { email = var.allowed_email }
  }]

  # Second factor on top of the emailed one-time PIN: a passkey (biometrics) or
  # a security key. The device is enrolled in the App Launcher (below), not at
  # the app's login. Needs MFA methods allowed in the account's Access settings
  # once (bootstrap.md).
  mfa_config = {
    allowed_authenticators = var.mfa_authenticators
    mfa_disabled           = false
    session_duration       = var.session_duration
  }
}

# Deploy's health check signs in with its own token, found by name, so adding
# it needs no change to ACCESS_SERVICE_TOKEN_IDS. The Worker lets it read
# /healthz only (role "health", worker/src/access.ts). Missing token, no entry.
# The API filters by exact name; the list's items may come back without their
# name, so they are not filtered again here (that dropped the token, 2026-12-11).
data "cloudflare_zero_trust_access_service_tokens" "deploy_check" {
  account_id = var.account_id
  name       = "career-os-deploy-token"
  max_items  = 5
}

locals {
  deploy_check_token_ids = [
    for t in data.cloudflare_zero_trust_access_service_tokens.deploy_check.result : t.id
  ]
  service_token_ids = concat(var.service_token_ids, local.deploy_check_token_ids)
}

# Named service tokens (the home-screen widget, the Claude operator, Deploy's health check) pass
# without a login. "non_identity", not "bypass": Access still signs an
# assertion, so the Worker re-verifies it and maps the token's client ID to
# what it may do (worker/src/access.ts). Only the listed tokens match, never
# "any valid service token". No list, no policy.
resource "cloudflare_zero_trust_access_policy" "service_tokens" {
  # How many tokens is not secret; which ones is (the plan is public on PRs).
  count      = nonsensitive(length(local.service_token_ids)) > 0 ? 1 : 0
  account_id = var.account_id
  name       = "career-os: named service tokens"
  decision   = "non_identity"

  include = [for id in local.service_token_ids : {
    service_token = { token_id = id }
  }]
}

# The App Launcher at the team domain is where Access enrolls a passkey or
# security key. Without it, a login that needs a second factor lands on
# "contact your administrator to enable the Access App Launcher" and never
# reaches the app. Same single identity, and no second factor here, or the
# first enrollment could never happen. Once a device is enrolled, Access asks
# for it before another can be added. The career-os app stays hidden from it.
resource "cloudflare_zero_trust_access_policy" "launcher_owner_only" {
  account_id       = var.account_id
  name             = "career-os: launcher, owner only"
  decision         = "allow"
  session_duration = var.session_duration

  include = [{
    email = { email = var.allowed_email }
  }]

  mfa_config = {
    mfa_disabled = true
  }
}

resource "cloudflare_zero_trust_access_application" "app_launcher" {
  account_id       = var.account_id
  type             = "app_launcher"
  session_duration = var.session_duration

  policies = [{
    id         = cloudflare_zero_trust_access_policy.launcher_owner_only.id
    precedence = 1
  }]
}

# Access rejects an application tag that does not exist yet, so create it first.
resource "cloudflare_zero_trust_access_tag" "career_os" {
  account_id = var.account_id
  name       = "career-os"
}

resource "cloudflare_zero_trust_access_application" "career_os" {
  account_id = var.account_id
  name       = "career-os"
  type       = "self_hosted"
  domain     = local.hostname

  destinations = [{
    type = "public"
    uri  = local.hostname
  }]

  policies = concat(
    [{
      id         = cloudflare_zero_trust_access_policy.owner_only.id
      precedence = 1
    }],
    [for p in cloudflare_zero_trust_access_policy.service_tokens[*] : {
      id         = p.id
      precedence = 2
    }],
  )

  session_duration           = var.session_duration
  app_launcher_visible       = false
  http_only_cookie_attribute = true
  same_site_cookie_attribute = "lax"
  enable_binding_cookie      = true
  auto_redirect_to_identity  = false
  tags                       = [cloudflare_zero_trust_access_tag.career_os.name]
}
