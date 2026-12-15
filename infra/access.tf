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

# Deploy's health check signs in with its own token, career-os-deploy-token.
# The Infra plan job finds its ID by name with the Cloudflare API and passes it
# in (TF_VAR_deploy_check_token_ids), so adding it needs no change to
# ACCESS_SERVICE_TOKEN_IDS. (The provider's list data source returned nothing
# for it, 2026-12-11.) The Worker lets it read /healthz only (role "health").
locals {
  service_token_ids = concat(var.service_token_ids, var.deploy_check_token_ids)
}

# Named service tokens (the home-screen widget, the Claude operator, Deploy's health check) pass
# without a login. "non_identity", not "bypass": Access still signs an
# assertion, so the Worker re-verifies it and maps the token's client ID to
# what it may do (worker/src/access.ts). Never "any valid service token".
# The widget and operator tokens are admitted by their tag app=career-os (ADR-047), set on
# each token in Zero Trust, so no token ID is stored anywhere: Access matches the tag
# exactly, case-sensitive, and a token made later with the tag passes too. The Worker still
# lets in only the client IDs Deploy found by name. Deploy's health token stays listed by ID
# (looked up by name in the plan). The stored IDs in var.service_token_ids are kept for the
# migration only; the next PR removes them.
locals {
  service_token_tag = { key = "app", value = "career-os" }
}

resource "cloudflare_zero_trust_access_policy" "service_tokens" {
  account_id = var.account_id
  name       = "career-os: named service tokens"
  decision   = "non_identity"

  include = concat(
    [{ service_token_tag = local.service_token_tag }],
    [for id in local.service_token_ids : {
      service_token = { token_id = id }
    }],
  )
}

# The policy always exists now (the tag rule is always there), so it is no longer counted.
moved {
  from = cloudflare_zero_trust_access_policy.service_tokens[0]
  to   = cloudflare_zero_trust_access_policy.service_tokens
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

  # Cloudflare stores "" for the MFA session length when MFA is off, and the provider reads
  # that back as a change from null on every plan. Stating "" matches the live value, so the
  # daily Drift job stops reporting this policy (issue #374) without ignoring MFA changes.
  mfa_config = {
    mfa_disabled     = true
    session_duration = ""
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
    [{
      id         = cloudflare_zero_trust_access_policy.service_tokens.id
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

# The release check (ADR-035). Deploy uploads each new version with the preview alias
# "release" and checks it at release-career-os.<subdomain>.workers.dev before any
# visitor gets it. That address is on Cloudflare's own workers.dev zone, so the zone's
# Bot Fight Mode (which stays on) never sees the runner. This app puts Access in front
# of it for Deploy's health token alone: no login, no other token. The Worker accepts
# an assertion made for this app only from that token, and only for /healthz
# (worker/src/access.ts). No subdomain or no token, no app.
locals {
  release_host  = "release-career-os.${var.workers_subdomain}.workers.dev"
  release_check = nonsensitive(var.workers_subdomain != "" && length(var.deploy_check_token_ids) > 0)
}

resource "cloudflare_zero_trust_access_policy" "deploy_check" {
  count      = local.release_check ? 1 : 0
  account_id = var.account_id
  name       = "career-os: deploy check"
  decision   = "non_identity"

  include = [for id in var.deploy_check_token_ids : {
    service_token = { token_id = id }
  }]
}

resource "cloudflare_zero_trust_access_application" "career_os_release" {
  count      = local.release_check ? 1 : 0
  account_id = var.account_id
  name       = "career-os-release"
  type       = "self_hosted"
  domain     = local.release_host

  destinations = [{
    type = "public"
    uri  = local.release_host
  }]

  policies = [{
    id         = cloudflare_zero_trust_access_policy.deploy_check[0].id
    precedence = 1
  }]

  session_duration          = "15m"
  app_launcher_visible      = false
  auto_redirect_to_identity = false
  tags                      = [cloudflare_zero_trust_access_tag.career_os.name]
}
