# Remote state on Cloudflare R2 (S3-compatible), so plans and applies can run in
# CI, from any cloud session, with no state on a laptop. Everything environment
# specific comes from the OIDC broker (apps/sts), never from the repo:
#   AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_SESSION_TOKEN
#                                              15-minute R2 temp creds scoped to this bucket
#   AWS_ENDPOINT_URL_S3                        https://<account_id>.r2.cloudflarestorage.com
#   TF_ENCRYPTION                              OpenTofu state + plan encryption (see docs/runbooks/infra.md)
# State holds resource IDs and the allowed email, so it is encrypted client-side
# (AES-GCM) before it ever leaves the runner.
terraform {
  backend "s3" {
    bucket = "career-os-tfstate"
    key    = "infra/terraform.tfstate"
    region = "auto"

    use_lockfile                = true
    use_path_style              = true
    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
  }
}
