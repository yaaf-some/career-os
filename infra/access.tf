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
}

resource "cloudflare_zero_trust_access_application" "career_os" {
  account_id = var.account_id
  name       = "career-os"
  type       = "self_hosted"
  domain     = var.hostname

  destinations = [{
    type = "public"
    uri  = var.hostname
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
  tags                       = ["career-os"]
}
