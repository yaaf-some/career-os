use std::path::Path;

use utoipa::OpenApi;

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Career OS API",
        version = "0.1.0",
        description = "Self-hosted career operations API (SQLite + Tailscale auth + local AI)"
    ),
    // Types no route references directly.
    components(schemas(
        crate::ai::ProjectDocDigest
    )),
    tags(
        (name = "health", description = "Health check"),
        (name = "jobs", description = "Job ingestion and query"),
        (name = "triage", description = "Job triage actions"),
        (name = "tracker", description = "Application tracker and stats"),
        (name = "sources", description = "ATS and social job sources"),
        (name = "ai", description = "Local AI scoring, evaluation and status"),
        (name = "profile", description = "Disk-backed candidate profile and project docs"),
        (name = "auth", description = "Signed-in owner identity"),
        (name = "caldav", description = "Self-hosted Radicale CalDAV sync"),
        (name = "account", description = "Owner account, passkeys and the 15-minute unlock"),
        (name = "integrations", description = "Mail, digest, calendar and push connections, set up from the app"),
        (name = "alerts", description = "Web Push devices, alert preferences and the owner-only digest"),
        (name = "mail", description = "Apple Mail IMAP sync and status (no send)"),
        (name = "settings", description = "Settings and sync run logs")
    )
)]
struct ApiDoc;

/// The full spec: shared information plus each route module's own paths.
pub fn spec() -> utoipa::openapi::OpenApi {
    let mut spec = ApiDoc::openapi();
    crate::routes::merge_docs(&mut spec);
    spec
}

pub fn export_openapi_to_file(path: &Path) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            std::fs::create_dir_all(parent)?;
        }
    }
    let json = serde_json::to_string_pretty(&spec())?;
    std::fs::write(path, json)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn openapi_spec_serializes_with_expected_paths() {
        let doc = spec();
        let json = serde_json::to_string(&doc).expect("serialize openapi");
        assert!(json.contains("/healthz"));
        assert!(json.contains("/readyz"));
        assert!(json.contains("/api/jobs"));
        assert!(json.contains("/api/triage/{id}"));
        assert!(json.contains("/api/ai/evaluate/{job_id}"));
        assert!(json.contains("/api/jobs/{id}/tailor"));
        assert!(json.contains("/api/jobs/{id}/email-draft"));
        assert!(json.contains("/api/jobs/{id}/calendar-reminder"));
        assert!(json.contains("CalendarReminderRequest"));
        assert!(json.contains("/api/ai/status") && json.contains("AiStatusResponse"));
        assert!(!json.contains("/api/auth/google"));
        assert!(!json.contains("/api/sync/google"));
        assert!(!json.contains("/api/outside-writes"));
        assert!(!json.contains("gmail_draft_id"));
    }
}
