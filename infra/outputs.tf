output "access_aud" {
  description = "Set as the ACCESS_AUD Worker secret."
  value       = cloudflare_zero_trust_access_application.career_os.aud
}

output "hostname" {
  value = var.hostname
}
