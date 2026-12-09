# The app's public hostname is derived from the zone, so the real domain is never
# written in this repository (AGENTS.md rule 1). The zone is looked up by id, and
# the app lives at "career" under it.
data "cloudflare_zone" "this" {
  zone_id = var.zone_id
}

locals {
  hostname = "career.${data.cloudflare_zone.this.name}"
}
