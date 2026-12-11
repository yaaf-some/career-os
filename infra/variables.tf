variable "account_id" {
  description = "Cloudflare account ID."
  type        = string
}

variable "zone_id" {
  description = "Zone ID of the apex domain. The app's hostname is derived from the zone (hostname.tf)."
  type        = string
}

variable "allowed_email" {
  description = "The single identity allowed through Access. Supplied as TF_VAR_allowed_email from a GitHub secret; never committed."
  type        = string
  sensitive   = true
}

variable "service_token_ids" {
  description = "IDs of the Access service tokens let through without a login (the widget and the Claude operator). Supplied as TF_VAR_service_token_ids from a GitHub secret. The tokens are made by the owner outside OpenTofu, so their secrets never enter state (docs/runbooks/secrets.md)."
  type        = list(string)
  sensitive   = true
  default     = []
}

variable "session_duration" {
  description = "How long an Access login lasts before re-authentication."
  type        = string
  default     = "12h"
}

variable "mfa_authenticators" {
  description = "Second factors Access accepts for the owner policy. Passkeys and security keys only: they resist phishing, TOTP codes do not."
  type        = list(string)
  default     = ["biometrics", "security_key"]
}

variable "rate_limit_requests" {
  description = "Requests per 10 seconds, per client IP and colo, before the WAF blocks (Free plan: one rule, 10s window)."
  type        = number
  default     = 100
}

variable "deploy_check_token_ids" {
  description = "ID of Deploy's health-check service token (career-os-deploy-token), found by name in the Infra plan job. Empty until the owner creates it (docs/runbooks/secrets.md)."
  type        = list(string)
  default     = []
  sensitive   = true
}

variable "workers_subdomain" {
  description = "The account's workers.dev subdomain. The release check's Access app sits on the new version's release address under it (ADR-035). Not a secret: it is part of every workers.dev address and shows in Deploy's log. The Infra plan replaces it with the live value when its token can read it (infra/scripts/lookups.sh). Empty leaves that app out."
  type        = string
  default     = "yaafsome"
}
