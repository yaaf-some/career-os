# The locked archive for the daily audit export (worker/src/audit/export.ts,
# docs/runbooks/audit-export.md). The Worker writes one file per closed UTC day
# under audit/; the lock refuses any overwrite or delete of those files for 400
# days, whoever asks, including the Worker and this configuration's own token.
#
# A bucket with lock rules cannot be emptied, and so cannot be destroyed, until
# the rules are removed: prevent_destroy says the same thing to OpenTofu.
resource "cloudflare_r2_bucket" "audit" {
  account_id = var.account_id
  name       = "career-os-audit"

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_bucket_lock" "audit" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.audit.name

  rules = [{
    id      = "audit-400-days"
    enabled = true
    prefix  = "audit/"
    condition = {
      type            = "Age"
      max_age_seconds = 400 * 24 * 60 * 60
    }
  }]
}
