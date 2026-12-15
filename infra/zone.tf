# Zone hardening for the owner's zone, as code so it is reviewed and applied only
# through infra.yml (docs/runbooks/infra.md). The zone is the owner's and may
# serve other hostnames, so every setting here is zone-wide on purpose small.

# TLS 1.2 is the floor; 1.0 and 1.1 are deprecated.
resource "cloudflare_zone_setting" "min_tls_version" {
  zone_id    = var.zone_id
  setting_id = "min_tls_version"
  value      = "1.2"
}

# TLS 1.3 on, 0-RTT off. 0-RTT data can be replayed, and this app has writes.
# Writing tls_1_3 = "on" also sets 0-RTT off, so no separate 0rtt resource
# (two resources for the pair never settle; see the provider docs).
resource "cloudflare_zone_setting" "tls_1_3" {
  zone_id    = var.zone_id
  setting_id = "tls_1_3"
  value      = "on"
}

# Redirect any plain-HTTP request to HTTPS at the edge.
resource "cloudflare_zone_setting" "always_use_https" {
  zone_id    = var.zone_id
  setting_id = "always_use_https"
  value      = "on"
}

# HSTS at the zone, in addition to the Worker's own header. Subdomains and
# preload stay off: other hostnames on this zone are not part of this project.
resource "cloudflare_zone_setting" "security_header" {
  zone_id    = var.zone_id
  setting_id = "security_header"
  value = {
    strict_transport_security = {
      enabled            = true
      include_subdomains = false
      max_age            = 15552000 # 180 days
      nosniff            = true
      preload            = false
    }
  }
}

# DNSSEC signing. Signing alone is not protection: the DS record in the output
# `dnssec_ds` must also be added at the registrar by hand (bootstrap.md).
resource "cloudflare_zone_dnssec" "zone" {
  zone_id = var.zone_id
  status  = "active"
}

# This domain sends and receives no mail. A null SPF record and a reject DMARC policy
# say so, so nobody can spoof it. (Email Routing for job alerts was removed on
# 2026-12-15, so the apex SPF record is ours again.)
resource "cloudflare_dns_record" "spf_null" {
  zone_id = var.zone_id
  name    = data.cloudflare_zone.this.name
  type    = "TXT"
  ttl     = 3600
  content = "\"v=spf1 -all\""
  comment = "career-os: apex sends no mail"
}

resource "cloudflare_dns_record" "dmarc_reject" {
  zone_id = var.zone_id
  name    = "_dmarc"
  type    = "TXT"
  ttl     = 3600
  content = "\"v=DMARC1; p=reject; adkim=s; aspf=s\""
  comment = "career-os: apex sends no mail"
}
