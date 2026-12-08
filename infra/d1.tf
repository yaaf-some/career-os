# The system-of-record database. Replacing a D1 database destroys its data, so
# Terraform may never destroy it; remove this guard by hand, deliberately, if ever needed.
resource "cloudflare_d1_database" "career_os" {
  account_id = var.account_id
  name       = "career-os"

  lifecycle {
    prevent_destroy = true
  }
}
