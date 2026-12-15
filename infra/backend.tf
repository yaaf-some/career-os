# Remote state on Cloudflare R2 (S3-compatible), so plans and applies can run in
# CI, from any cloud session, with no state on a laptop. Everything environment
# specific comes from the environment, never from the repo:
#   AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY   derived from the job's Cloudflare token
#                                                (infra/scripts/r2-creds.sh, ADR-047)
#   AWS_ENDPOINT_URL_S3                          https://<account_id>.r2.cloudflarestorage.com
# State holds resource IDs and the allowed email, and no secrets. It is stored
# unencrypted in this private bucket, which only the plan and apply tokens reach
# (ADR-047). While TF_ENCRYPTION is still set in the workflows, it only reads the
# old encrypted state as a fallback so the next apply can rewrite it.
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
