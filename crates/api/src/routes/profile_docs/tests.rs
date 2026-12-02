use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::Arc,
};

use axum::http::StatusCode;
use serde_json::{json, Value};
use tokio::net::TcpListener;

use crate::{
    ai::MockAiProvider,
    config::AppConfig,
    db::{init_pool, new_id},
    profile::load_effective_profile,
    state::AppState,
};

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("career-os-profile-docs-test-{}", new_id()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let profile_dir = self.0.join("profile");
        if profile_dir.exists() {
            let _ = fs::set_permissions(&profile_dir, fs::Permissions::from_mode(0o755));
        }
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct TestCtx {
    state: AppState,
    _tmp: TempDir,
}

async fn setup() -> TestCtx {
    let pool = init_pool("sqlite::memory:").await.unwrap();
    let tmp = TempDir::new();
    let profile_dir = tmp.path().join("profile");
    fs::create_dir_all(profile_dir.join("projects")).unwrap();
    fs::write(
        profile_dir.join("identity.md"),
        "---\nstatus: verified\n---\n# Candidate\nTarget roles: Staff Engineer.\n",
    )
    .unwrap();
    fs::write(
        profile_dir.join("experience.md"),
        "---\nstatus: verified\n---\n- Built distributed systems in Rust.\n- TBD: add exact metrics\n",
    )
    .unwrap();
    fs::write(
        profile_dir.join("psych-and-vibe.md"),
        "---\nstatus: verified\n---\nDirect, calm, evidence-based tone.\n",
    )
    .unwrap();

    let config = AppConfig {
        data_dir: tmp.path().to_path_buf(),
        ..AppConfig::default()
    };
    let state = AppState::for_test(pool, config, Arc::new(MockAiProvider));
    TestCtx { state, _tmp: tmp }
}

async fn call(
    state: &AppState,
    method: &str,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let app = super::router()
        .merge(crate::routes::profile::router())
        .with_state(state.clone());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let client = reqwest::Client::new();
    let mut req = client.request(method.parse().unwrap(), format!("{base}{uri}"));
    if let Some(payload) = body {
        req = req
            .header("content-type", "application/json")
            .body(payload.to_string());
    }
    let response = req.send().await.unwrap();
    let status = StatusCode::from_u16(response.status().as_u16()).unwrap();
    let text = response.text().await.unwrap();
    server.abort();
    (status, serde_json::from_str(&text).unwrap_or(Value::Null))
}

#[tokio::test]
async fn lists_disk_docs_tbd_counts_and_status() {
    let ctx = setup().await;
    let (status, docs) = call(&ctx.state, "GET", "/api/profile/docs", None).await;
    assert_eq!(status, StatusCode::OK, "{docs}");
    assert_eq!(docs["docs_writable"], json!(true));

    let list = docs["documents"].as_array().unwrap();
    assert_eq!(list.len(), 3);
    let exp = list.iter().find(|d| d["key"] == "experience").unwrap();
    assert_eq!(exp["tbd_count"], json!(1));
    assert_eq!(exp["exists_on_disk"], json!(true));
    assert_eq!(exp["never_in_resumes"], json!(false));

    let psych = list.iter().find(|d| d["key"] == "psych-and-vibe").unwrap();
    assert_eq!(psych["never_in_resumes"], json!(true));

    let (st_code, profile_status) = call(&ctx.state, "GET", "/api/profile/status", None).await;
    assert_eq!(st_code, StatusCode::OK, "{profile_status}");
    assert_eq!(profile_status["docs_writable"], json!(true));
    assert!(profile_status
        .get("driveProjectsFolderConfigured")
        .is_none());
}

#[tokio::test]
async fn put_preserves_frontmatter_updates_file_and_detects_conflicts() {
    let ctx = setup().await;
    let id_path = ctx._tmp.path().join("profile/identity.md");
    fs::write(
        &id_path,
        "---\ntitle: Identity Note\nstatus: verified\nteam_size: 14\ncustom_tags:\n  - rust\n---\nOriginal body\n",
    )
    .unwrap();

    let (code, doc) = call(&ctx.state, "GET", "/api/profile/docs/identity", None).await;
    assert_eq!(code, StatusCode::OK, "{doc}");
    let original_hash = doc["content_sha256"].as_str().unwrap().to_string();

    let (save_code, saved) = call(
        &ctx.state,
        "PUT",
        "/api/profile/docs/identity",
        Some(json!({
            "body_markdown": "Updated body paragraph",
            "status": "draft",
            "expected_hash": original_hash,
        })),
    )
    .await;
    assert_eq!(save_code, StatusCode::OK, "{saved}");
    assert_eq!(saved["status"], json!("draft"));
    assert_ne!(saved["content_sha256"], json!(original_hash));

    let disk_raw = fs::read_to_string(&id_path).unwrap();
    assert!(disk_raw.contains("title: Identity Note"));
    assert!(disk_raw.contains("team_size: 14"));
    assert!(disk_raw.contains("status: draft"));
    assert!(disk_raw.contains("Updated body paragraph"));

    // Saving again with the stale hash returns 409 DOC_CONFLICT with current disk content.
    let (conflict_code, conflict) = call(
        &ctx.state,
        "PUT",
        "/api/profile/docs/identity",
        Some(json!({
            "body_markdown": "Stale overwrite attempt",
            "expected_hash": original_hash,
        })),
    )
    .await;
    assert_eq!(conflict_code, StatusCode::CONFLICT, "{conflict}");
    assert_eq!(conflict["code"], json!("DOC_CONFLICT"));
    assert_eq!(conflict["current_hash"], saved["content_sha256"]);
    assert_eq!(conflict["body_markdown"], json!("Updated body paragraph\n"));

    // Passing updated current_hash succeeds.
    let (retry_code, retried) = call(
        &ctx.state,
        "PUT",
        "/api/profile/docs/identity",
        Some(json!({
            "body_markdown": "Resolved after reload",
            "expected_hash": saved["content_sha256"],
        })),
    )
    .await;
    assert_eq!(retry_code, StatusCode::OK, "{retried}");
    assert_eq!(retried["body_markdown"], json!("Resolved after reload\n"));
}

#[tokio::test]
async fn rejects_traversal_and_invalid_project_slugs() {
    let ctx = setup().await;
    for bad_key in [
        "../etc/passwd",
        "project:../escape",
        "project:BadSlug",
        "unknown",
    ] {
        let encoded = bad_key.replace('/', "%2F");
        let (code, body) = call(
            &ctx.state,
            "GET",
            &format!("/api/profile/docs/{encoded}"),
            None,
        )
        .await;
        assert_eq!(code, StatusCode::BAD_REQUEST, "key={bad_key}: {body}");
    }

    let (post_code, post_body) = call(
        &ctx.state,
        "POST",
        "/api/profile/projects",
        Some(json!({ "slug": "../bad" })),
    )
    .await;
    assert_eq!(post_code, StatusCode::BAD_REQUEST, "{post_body}");
}

#[tokio::test]
async fn rejects_symlinks_across_read_and_write() {
    let ctx = setup().await;
    let outside = ctx._tmp.path().join("outside-secret.md");
    fs::write(&outside, "# Secret\n").unwrap();

    let link_path = ctx._tmp.path().join("profile/projects/evil.md");
    std::os::unix::fs::symlink(&outside, &link_path).unwrap();

    let (get_code, get_body) =
        call(&ctx.state, "GET", "/api/profile/docs/project:evil", None).await;
    assert_eq!(get_code, StatusCode::CONFLICT, "{get_body}");
    assert_eq!(get_body["code"], json!("SYMLINK_REJECTED"));

    let (put_code, put_body) = call(
        &ctx.state,
        "PUT",
        "/api/profile/docs/project:evil",
        Some(json!({ "body_markdown": "overwrite" })),
    )
    .await;
    assert_eq!(put_code, StatusCode::CONFLICT, "{put_body}");
    assert_eq!(put_body["code"], json!("SYMLINK_REJECTED"));

    // Reading effective profile ignores symlinked files without crashing.
    let eff = load_effective_profile(&ctx.state.pool, &ctx.state.config.data_dir).await;
    assert!(eff
        .projects
        .iter()
        .all(|p| p.slug.as_deref() != Some("evil")));
    assert!(eff.warnings.iter().any(|w| w.contains("symlink")));
}

#[tokio::test]
async fn read_only_profile_dir_returns_docs_read_only() {
    let ctx = setup().await;
    let profile_dir = ctx._tmp.path().join("profile");
    fs::set_permissions(&profile_dir, fs::Permissions::from_mode(0o555)).unwrap();

    // Only enforce write failure if the OS actually blocks directory writes (e.g., non-root).
    let status = crate::profile::store::probe_writable(&ctx.state.config.data_dir);
    if !status.writable {
        let (list_code, list_body) = call(&ctx.state, "GET", "/api/profile/docs", None).await;
        assert_eq!(list_code, StatusCode::OK, "{list_body}");
        assert_eq!(list_body["docs_writable"], json!(false));

        let (put_code, put_body) = call(
            &ctx.state,
            "PUT",
            "/api/profile/docs/identity",
            Some(json!({ "body_markdown": "Blocked" })),
        )
        .await;
        assert_eq!(put_code, StatusCode::CONFLICT, "{put_body}");
        assert_eq!(put_body["code"], json!("DOCS_READ_ONLY"));
    }

    fs::set_permissions(&profile_dir, fs::Permissions::from_mode(0o755)).unwrap();
}

#[tokio::test]
async fn creates_digests_invalidates_and_deletes_project_docs() {
    let ctx = setup().await;

    let (create_code, created) = call(
        &ctx.state,
        "POST",
        "/api/profile/projects",
        Some(json!({
            "slug": "telemetry-engine",
            "title": "Telemetry Engine",
            "body_markdown": "Built a Rust ingestion pipeline processing 1M events/sec."
        })),
    )
    .await;
    assert_eq!(create_code, StatusCode::OK, "{created}");
    assert_eq!(created["key"], json!("project:telemetry-engine"));
    assert_eq!(created["title"], json!("Telemetry Engine"));

    let (dup_code, dup) = call(
        &ctx.state,
        "POST",
        "/api/profile/projects",
        Some(json!({ "slug": "telemetry-engine" })),
    )
    .await;
    assert_eq!(dup_code, StatusCode::CONFLICT, "{dup}");
    assert_eq!(dup["code"], json!("PROJECT_EXISTS"));

    let (digest_code, digested) = call(
        &ctx.state,
        "POST",
        "/api/profile/projects/telemetry-engine/digest",
        Some(json!({})),
    )
    .await;
    assert_eq!(digest_code, StatusCode::OK, "{digested}");
    assert_eq!(digested["source_sha256"], created["content_sha256"]);

    let eff = load_effective_profile(&ctx.state.pool, &ctx.state.config.data_dir).await;
    let proj = eff
        .projects
        .iter()
        .find(|p| p.slug.as_deref() == Some("telemetry-engine"))
        .unwrap();
    assert!(proj.digest_md.is_some());

    // Editing the project body invalidates the stale cached digest row.
    let (edit_code, edited) = call(
        &ctx.state,
        "PUT",
        "/api/profile/docs/project:telemetry-engine",
        Some(json!({
            "body_markdown": "Updated throughput metrics: 2M events/sec.",
            "expected_hash": created["content_sha256"],
        })),
    )
    .await;
    assert_eq!(edit_code, StatusCode::OK, "{edited}");

    let eff_after_edit = load_effective_profile(&ctx.state.pool, &ctx.state.config.data_dir).await;
    let proj_after = eff_after_edit
        .projects
        .iter()
        .find(|p| p.slug.as_deref() == Some("telemetry-engine"))
        .unwrap();
    assert!(proj_after.digest_md.is_none());

    let (del_code, del) = call(
        &ctx.state,
        "DELETE",
        "/api/profile/projects/telemetry-engine",
        None,
    )
    .await;
    assert_eq!(del_code, StatusCode::OK, "{del}");
    assert_eq!(del["deleted"], json!(true));
    assert!(!ctx
        ._tmp
        .path()
        .join("profile/projects/telemetry-engine.md")
        .exists());
}

#[tokio::test]
async fn legacy_sqlite_override_surfaces_diff_and_can_be_dismissed() {
    let ctx = setup().await;
    sqlx::query(
        r#"
        INSERT INTO profile_docs (file_key, drive_file_id, drive_url, title, status, markdown, synced_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        "#,
    )
    .bind("experience")
    .bind("legacy-df-exp")
    .bind("https://docs.example.com/exp")
    .bind("Experience")
    .bind("verified")
    .bind("Legacy SQLite bullet not yet copied to disk")
    .bind("2026-01-01T00:00:00Z")
    .execute(&ctx.state.pool)
    .await
    .unwrap();

    // Legacy project doc that only ever existed in SQLite.
    sqlx::query(
        r#"
        INSERT INTO profile_docs (file_key, drive_file_id, drive_url, title, status, markdown, synced_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        "#,
    )
    .bind("projects/legacy-proj")
    .bind("legacy-df-proj")
    .bind("https://docs.example.com/proj")
    .bind("Legacy Proj")
    .bind("verified")
    .bind("Draft from legacy table")
    .bind("2026-01-01T00:00:00Z")
    .execute(&ctx.state.pool)
    .await
    .unwrap();

    let (code, docs) = call(&ctx.state, "GET", "/api/profile/docs", None).await;
    assert_eq!(code, StatusCode::OK, "{docs}");
    let list = docs["documents"].as_array().unwrap();

    let exp = list.iter().find(|d| d["key"] == "experience").unwrap();
    assert_eq!(
        exp["legacy_sqlite_override"]["markdown"],
        json!("Legacy SQLite bullet not yet copied to disk")
    );

    let legacy_proj = list
        .iter()
        .find(|d| d["key"] == "project:legacy-proj")
        .unwrap();
    assert_eq!(legacy_proj["exists_on_disk"], json!(false));
    assert_eq!(
        legacy_proj["legacy_sqlite_override"]["markdown"],
        json!("Draft from legacy table")
    );

    // Dismissing deletes the legacy SQLite row without altering disk files.
    let (dis_code, dismissed) = call(
        &ctx.state,
        "DELETE",
        "/api/profile/docs/experience/legacy",
        None,
    )
    .await;
    assert_eq!(dis_code, StatusCode::OK, "{dismissed}");
    assert!(dismissed["legacy_sqlite_override"].is_null());
}
