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
  # a security key. Access enrolls the device at first login. Needs MFA methods
  # allowed in the account's Access settings once (bootstrap.md).
  mfa_config = {
    allowed_authenticators = var.mfa_authenticators
    mfa_disabled           = false
    session_duration       = var.session_duration
  }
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

  policies = [{
    id         = cloudflare_zero_trust_access_policy.owner_only.id
    precedence = 1
  }]

  session_duration           = var.session_duration
  app_launcher_visible       = false
  http_only_cookie_attribute = true
  same_site_cookie_attribute = "lax"
  enable_binding_cookie      = true
  auto_redirect_to_identity  = false
  tags                       = [cloudflare_zero_trust_access_tag.career_os.name]
}
