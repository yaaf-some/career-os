terraform {
  required_version = ">= 1.8"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }

  # Local state by default (infra/*.tfstate is git-ignored). To move state off the
  # laptop, add an R2 (S3-compatible) backend; see docs/runbooks/infra.md.
}

# Auth: export CLOUDFLARE_API_TOKEN (scoped: Access Apps and Policies Edit,
# Zone WAF Edit on this zone). Never commit a token.
provider "cloudflare" {}
