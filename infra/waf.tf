# Edge rate limit in front of Access and the Worker. Free-plan constraints: one
# rule, 10s counting window, 10s mitigation, characteristics limited to colo + IP.

# Cloudflare creates an empty entrypoint ruleset for this phase on every zone,
# and a zone can hold only one. Look it up and adopt it into state instead of
# creating a second. Once the first apply has imported it, this block is a no-op.
data "cloudflare_rulesets" "zone" {
  zone_id = var.zone_id
}

import {
  to = cloudflare_ruleset.rate_limit
  id = "zones/${var.zone_id}/${one([for r in data.cloudflare_rulesets.zone.result : r.id if r.phase == "http_ratelimit" && r.kind == "zone"])}"
}

resource "cloudflare_ruleset" "rate_limit" {
  zone_id     = var.zone_id
  name        = "default" # the zone's entrypoint ruleset keeps its name; renaming forces a destroy and recreate
  description = "Throttle bursts against the app hostname"
  kind        = "zone"
  phase       = "http_ratelimit"

  rules = [{
    ref         = "career_os_burst"
    description = "Block bursts from one client"
    action      = "block"
    expression  = "(http.host eq \"${local.hostname}\")"
    enabled     = true
    ratelimit = {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = 10
      requests_per_period = var.rate_limit_requests
      mitigation_timeout  = 10
    }
  }]
}
