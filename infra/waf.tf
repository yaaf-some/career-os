# Edge rate limit in front of Access and the Worker. Free-plan constraints: one
# rule, 10s counting window, 10s mitigation, characteristics limited to colo + IP.

resource "cloudflare_ruleset" "rate_limit" {
  zone_id     = var.zone_id
  name        = "career-os rate limit"
  description = "Throttle bursts against the app hostname"
  kind        = "zone"
  phase       = "http_ratelimit"

  rules = [{
    ref         = "career_os_burst"
    description = "Block bursts from one client"
    action      = "block"
    expression  = "(http.host eq \"${var.hostname}\")"
    enabled     = true
    ratelimit = {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = 10
      requests_per_period = var.rate_limit_requests
      mitigation_timeout  = 10
    }
  }]
}
