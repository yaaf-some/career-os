output "access_aud" {
  description = "Audience tag of the Access app (deploy.yml reads it from the API; shown here for reference)."
  value       = cloudflare_zero_trust_access_application.career_os.aud
}

output "hostname" {
  value = var.hostname
}

output "d1_database_id" {
  description = "ID of the D1 database (deploy.yml resolves it by name)."
  value       = cloudflare_d1_database.career_os.id
}
