terraform {
  required_version = ">= 1.8"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }
}

# Auth: CLOUDFLARE_API_TOKEN from the environment (CI injects a per-environment,
# least-privilege token; see docs/runbooks/secrets.md). Never commit a token.
provider "cloudflare" {}
