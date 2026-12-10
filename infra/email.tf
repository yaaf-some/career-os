# Job-alert emails (owner decision 2026-12-10, docs/runbooks/job-alerts.md). The owner forwards
# LinkedIn, Indeed and Glassdoor alerts to jobs@<zone>; Email Routing hands each message to the
# career-os Worker's `email` handler, which reads the alert by code and forwards anything else to
# the owner's own inbox.
#
# Email Routing manages its own MX, SPF and DKIM records on the apex, which is why the apex null
# SPF record (zone.tf) is gone: a second SPF record would break both. The domain still sends no
# mail of its own, and the reject DMARC policy in zone.tf stays.

resource "cloudflare_email_routing_dns" "zone" {
  zone_id = var.zone_id
}

# The owner's inbox, where the Worker forwards mail that is not an alert (for example Gmail's
# forwarding confirmation code). Cloudflare emails the owner once to verify it.
resource "cloudflare_email_routing_address" "owner" {
  account_id = var.account_id
  email      = var.allowed_email
}

resource "cloudflare_email_routing_rule" "job_alerts" {
  zone_id = var.zone_id
  name    = "career-os: job alerts to the Worker"
  enabled = true

  matchers = [{
    type  = "literal"
    field = "to"
    value = "jobs@${data.cloudflare_zone.this.name}"
  }]

  actions = [{
    type  = "worker"
    value = ["career-os"]
  }]

  depends_on = [cloudflare_email_routing_dns.zone]
}
