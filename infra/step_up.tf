# Passkey step-up (ADR-029 part 2, option A; issue #459). A second Access application on the
# same hostname, scoped to a path, with a 5-minute session and a 5-minute MFA session: once the
# owner's last passkey check is older than that, Access asks for the passkey again before the
# request reaches the Worker. The more specific path takes precedence over the career-os app and
# inherits none of its rules (Cloudflare docs, Access "Application paths").
#
# First, one harmless test path, as the ADR asks: /api/step-up, whose only route redirects back
# to the app with the result (worker/src/routes/stepUp.ts). It proves on the real site that the
# path-scoped app matches /api/... and that the passkey prompt and the way back work in the
# installed iPhone app. The owner-change paths join this app only after that test passes.
#
# Owner only, no service token: the Worker also refuses every identity but the owner on this
# app's assertion (worker/src/access.ts, stepUpAudience).

locals {
  step_up_path     = "${local.hostname}/api/step-up"
  step_up_duration = "5m"
}

resource "cloudflare_zero_trust_access_policy" "step_up_owner" {
  account_id       = var.account_id
  name             = "career-os: step-up, owner only"
  decision         = "allow"
  session_duration = local.step_up_duration

  include = [{
    email = { email = var.allowed_email }
  }]

  # The passkey or security key again when the last check is older than 5 minutes. The MFA
  # session is separate from the login: the emailed PIN is not asked again while the login lasts.
  mfa_config = {
    allowed_authenticators = var.mfa_authenticators
    mfa_disabled           = false
    session_duration       = local.step_up_duration
  }
}

resource "cloudflare_zero_trust_access_application" "career_os_step_up" {
  account_id = var.account_id
  name       = "career-os-step-up"
  type       = "self_hosted"
  domain     = local.step_up_path

  destinations = [{
    type = "public"
    uri  = local.step_up_path
  }]

  policies = [{
    id         = cloudflare_zero_trust_access_policy.step_up_owner.id
    precedence = 1
  }]

  session_duration           = local.step_up_duration
  app_launcher_visible       = false
  http_only_cookie_attribute = true
  same_site_cookie_attribute = "lax"
  enable_binding_cookie      = true
  # Scope this app's token to its path, so it never replaces the career-os app's token for the
  # rest of the site (Cloudflare docs, Access "Cookie Path Attribute").
  path_cookie_attribute     = true
  auto_redirect_to_identity = false
  tags                      = [cloudflare_zero_trust_access_tag.career_os.name]
}
