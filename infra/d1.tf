# The system-of-record database. Replacing a D1 database destroys its data, so
# Terraform may never destroy it; remove this guard by hand, deliberately, if ever needed.
resource "cloudflare_d1_database" "career_os" {
  account_id = var.account_id
  name       = "career-os"

  lifecycle {
    prevent_destroy = true
    # Computed by Cloudflare and different on every read (size grows with data,
    # table count with migrations). Without this every plan shows an in-place
    # update, which would make drift detection report drift on every run.
    ignore_changes = [file_size, num_tables, version]
  }
}
