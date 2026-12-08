variable "account_id" {
  description = "Cloudflare account ID."
  type        = string
}

variable "zone_id" {
  description = "Zone ID of the apex domain (yaafsome.fyi)."
  type        = string
}

variable "hostname" {
  description = "Public hostname of the app; the Worker's custom domain."
  type        = string
  default     = "career.yaafsome.fyi"
}

variable "allowed_email" {
  description = "The single identity allowed through Access. Supplied as TF_VAR_allowed_email from a GitHub secret; never committed."
  type        = string
  sensitive   = true
}

variable "session_duration" {
  description = "How long an Access login lasts before re-authentication."
  type        = string
  default     = "12h"
}

variable "rate_limit_requests" {
  description = "Requests per 10 seconds, per client IP and colo, before the WAF blocks (Free plan: one rule, 10s window)."
  type        = number
  default     = 100
}
