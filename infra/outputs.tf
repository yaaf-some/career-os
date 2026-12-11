output "access_aud" {
  description = "Audience tag of the Access app (deploy.yml reads it from the API; shown here for reference)."
  value       = cloudflare_zero_trust_access_application.career_os.aud
}

output "dnssec_ds" {
  description = "DS record to add at the registrar so DNSSEC takes effect (a manual, one-time step)."
  value       = cloudflare_zone_dnssec.zone.ds
}

output "hostname" {
  value = local.hostname
}

output "d1_database_id" {
  description = "ID of the D1 database (deploy.yml resolves it by name)."
  value       = cloudflare_d1_database.career_os.id
}

output "deploy_check_token_found" {
  description = "Whether Access lets Deploy's health-check token (career-os-deploy-token) through. Shown in every plan, so a missing token is visible before Deploy's signed-in check fails."
  value       = nonsensitive(length(var.deploy_check_token_ids)) > 0
}

output "release_check_app" {
  description = "Whether the release check's Access app is planned (ADR-035): it needs the workers.dev subdomain and Deploy's token. Without it, Deploy checks the new version but cannot sign in there, and says so."
  value       = local.release_check
}
