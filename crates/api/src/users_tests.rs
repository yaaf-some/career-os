//! JOB-15: login checks and per-user isolation over real TCP, with real
//! SQLite files (one per user) in a throwaway folder.

use std::{net::SocketAddr, sync::Arc};

use reqwest::StatusCode;
use serde_json::{json, Value};
use tokio::net::TcpListener;

use super::*;
use crate::{
    ai::MockAiProvider, build_router, config::AppConfig, middleware::auth::TAILSCALE_USER_HEADER,
};

const ADMIN: &str = "admin@household.invalid";
const MEMBER: &str = "member@household.invalid";

struct TestApp {
    base: String,
    registry: Arc<Registry>,
    dir: PathBuf,
}

impl Drop for TestApp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("career-os-users-test-{}", new_id()));
    std::fs::create_dir_all(dir.join("profile")).unwrap();
    dir
}

fn config(dir: &std::path::Path, admin: Option<&str>, open: bool) -> AppConfig {
    AppConfig {
        database_url: format!("sqlite://{}/admin.db?mode=rwc", dir.display()),
        data_dir: dir.join("profile"),
        allowed_auth_user: admin.map(str::to_string),
        auth_open: open,
        scheduler_enabled: false,
        google_drive_output_folder_id: Some("admin-out".into()),
        home_location_area: Some("Admin Town".into()),
        profile_summary: Some("admin summary".into()),
        ..AppConfig::default()
    }
}

async fn registry_for(config: AppConfig) -> Arc<Registry> {
    let pool = init_pool(&config.database_url).await.unwrap();
    let template = AppState::for_test(pool, config, Arc::new(MockAiProvider));
    Registry::open(template).await.unwrap()
}

async fn start(admin: &str) -> TestApp {
    start_with(admin, |_| {}).await
}

async fn start_with(admin: &str, tweak: impl FnOnce(&mut AppConfig)) -> TestApp {
    let dir = temp_dir();
    let mut cfg = config(&dir, Some(admin), false);
    tweak(&mut cfg);
    let registry = registry_for(cfg.clone()).await;
    registry.bootstrap().await.unwrap();
    let pool = init_pool(&cfg.database_url).await.unwrap();
    let state = AppState {
        users: Some(registry.clone()),
        ..AppState::for_test(pool, cfg, Arc::new(MockAiProvider))
    };
    let app = build_router(state);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap();
    });
    TestApp {
        base: format!("http://{addr}"),
        registry,
        dir,
    }
}

async fn send(
    app: &TestApp,
    method: &str,
    path: &str,
    login: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let client = crate::test_client();
    let url = format!("{}{path}", app.base);
    let mut req = match method {
        "POST" => client.post(url),
        "PUT" => client.put(url),
        _ => client.get(url),
    };
    if let Some(login) = login {
        req = req.header(TAILSCALE_USER_HEADER, login);
    }
    if let Some(body) = body {
        req = req.json(&body);
    }
    let res = req.send().await.unwrap();
    let status = res.status();
    let text = res.text().await.unwrap();
    (status, serde_json::from_str(&text).unwrap_or(Value::Null))
}

fn job(url: &str, company: &str) -> Value {
    json!({ "jobs": [{
        "url": url,
        "company": company,
        "title": "Rust Engineer",
        "location": "Remote",
        "workplace_type": "remote",
        "jd_text": "Build services."
    }]})
}

fn companies(list: &Value) -> Vec<String> {
    list["jobs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|j| j["company"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn bootstrap_creates_one_admin_and_refuses_a_different_login() {
    let dir = temp_dir();
    let registry = registry_for(config(&dir, Some("Admin@Household.invalid"), false)).await;
    let admin = registry.bootstrap().await.unwrap();
    assert!(admin.is_admin());
    assert_eq!(admin.tailscale_login, ADMIN);
    assert_eq!(admin.status, STATUS_ACTIVE);
    // Same login again: same admin.
    assert_eq!(registry.bootstrap().await.unwrap().id, admin.id);

    // A different env login can't take over the existing data.
    let other = registry_for(config(&dir, Some("someone@household.invalid"), false)).await;
    assert!(other.bootstrap().await.is_err());

    // Open mode keeps the existing admin.
    let open = registry_for(config(&dir, None, true)).await;
    assert_eq!(open.bootstrap().await.unwrap().id, admin.id);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn bootstrap_errors_name_the_variable_in_use() {
    let dir = temp_dir();
    let registry = registry_for(config(&dir, Some(ADMIN), false)).await;
    registry.bootstrap().await.unwrap();
    for var in [
        crate::config::ADMIN_LOGIN_VAR,
        crate::config::ADMIN_LOGIN_VAR_OLD,
    ] {
        let other = registry_for(AppConfig {
            allowed_auth_user_var: var,
            ..config(&dir, Some("someone@household.invalid"), false)
        })
        .await;
        let err = other.bootstrap().await.unwrap_err().to_string();
        assert!(err.starts_with(&format!("{var} does not match")), "{err}");
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn configured_auth_header_is_the_only_one_read() {
    let app = start_with(ADMIN, |c| {
        c.auth_user_header = crate::config::parse_auth_user_header(Some("Remote-User")).unwrap();
    })
    .await;
    let client = crate::test_client();
    let url = format!("{}/api/me", app.base);

    let res = client
        .get(&url)
        .header("Remote-User", ADMIN)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    let res = client
        .get(&url)
        .header(TAILSCALE_USER_HEADER, ADMIN)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    let body: Value = res.json().await.unwrap();
    let msg = body["error"].as_str().unwrap().to_ascii_lowercase();
    assert!(msg.contains("remote-user"), "{msg}");
}

#[tokio::test]
async fn readyz_needs_no_login_and_reports_writable_databases() {
    let app = start(ADMIN).await;
    let (status, body) = send(&app, "GET", "/readyz", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        json!({"status": "ready", "db": true, "control_db": true})
    );

    // Another writer holding the lock still counts as ready, and fast.
    let mut conn = app.registry.control().acquire().await.unwrap();
    sqlx::query("BEGIN IMMEDIATE")
        .execute(&mut *conn)
        .await
        .unwrap();
    let started = std::time::Instant::now();
    let (status, body) = send(&app, "GET", "/readyz", None, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(started.elapsed() < std::time::Duration::from_millis(1500));
    sqlx::query("ROLLBACK").execute(&mut *conn).await.unwrap();
    drop(conn);

    // A closed control database is not ready. The body has booleans only.
    app.registry.control().close().await;
    let (status, body) = send(&app, "GET", "/readyz", None, None).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(
        body,
        json!({"status": "not_ready", "db": true, "control_db": false})
    );
}

#[tokio::test]
async fn login_checks_fail_closed() {
    let app = start(ADMIN).await;

    let (status, _) = send(&app, "GET", "/healthz", None, None).await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = send(&app, "GET", "/api/jobs", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, body) = send(
        &app,
        "GET",
        "/api/jobs",
        Some("intruder@household.invalid"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "NOT_A_USER");

    // They may load the static app (no data) to see the not-set-up page.
    let (status, _) = send(&app, "GET", "/", Some("intruder@household.invalid"), None).await;
    assert_ne!(status, StatusCode::FORBIDDEN);
    let (status, _) = send(
        &app,
        "GET",
        "/api",
        Some("intruder@household.invalid"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Unknown logins can't reach the Google sign-in either.
    let (status, _) = send(
        &app,
        "GET",
        "/api/auth/google/url",
        Some("intruder@household.invalid"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, me) = send(
        &app,
        "GET",
        "/api/me",
        Some("ADMIN@household.invalid"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["role"], "admin");
    assert_eq!(me["status"], "active");
    assert_eq!(me["google_connected"], false);
}

#[tokio::test]
async fn invited_disabled_and_non_admin_users_are_limited() {
    let app = start(ADMIN).await;
    let member = app
        .registry
        .create_user(MEMBER, "Member", Some("member@gmail.invalid"))
        .await
        .unwrap();
    assert_eq!(member.status, STATUS_INVITED);

    let (status, body) = send(&app, "GET", "/api/jobs", Some(MEMBER), None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "ONBOARDING_REQUIRED");
    let (status, me) = send(&app, "GET", "/api/me", Some(MEMBER), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["status"], "invited");

    app.registry
        .set_status(&member.id, STATUS_ACTIVE)
        .await
        .unwrap();
    let (status, body) = send(&app, "GET", "/api/household/users", Some(MEMBER), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "ADMIN_ONLY");

    app.registry
        .set_status(&member.id, STATUS_DISABLED)
        .await
        .unwrap();
    let (status, body) = send(&app, "GET", "/api/me", Some(MEMBER), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "USER_DISABLED");

    let admin = app.registry.admin().await.unwrap().unwrap();
    assert!(app
        .registry
        .set_status(&admin.id, STATUS_DISABLED)
        .await
        .is_err());
    assert!(app
        .registry
        .create_user(MEMBER, "Again", None)
        .await
        .is_err());
}

#[tokio::test]
async fn each_user_sees_only_their_own_data() {
    let app = start(ADMIN).await;
    let member = app
        .registry
        .create_user(MEMBER, "Member", None)
        .await
        .unwrap();
    app.registry
        .set_status(&member.id, STATUS_ACTIVE)
        .await
        .unwrap();

    let (status, _) = send(
        &app,
        "POST",
        "/api/jobs/ingest",
        Some(ADMIN),
        Some(job("https://example.com/jobs/1", "Admin Co")),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = send(
        &app,
        "POST",
        "/api/jobs/ingest",
        Some(MEMBER),
        Some(job("https://example.com/jobs/2", "Member Co")),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    // The same posting can exist once per user.
    let (status, _) = send(
        &app,
        "POST",
        "/api/jobs/ingest",
        Some(MEMBER),
        Some(job("https://example.com/jobs/1", "Admin Co")),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, admin_jobs) = send(&app, "GET", "/api/jobs", Some(ADMIN), None).await;
    assert_eq!(companies(&admin_jobs), vec!["Admin Co"]);
    let (_, member_jobs) = send(&app, "GET", "/api/jobs", Some(MEMBER), None).await;
    let mut names = companies(&member_jobs);
    names.sort();
    assert_eq!(names, vec!["Admin Co", "Member Co"]);

    // A job id from one user is not found for the other.
    let admin_job_id = admin_jobs["jobs"][0]["id"].as_str().unwrap().to_string();
    let (status, _) = send(
        &app,
        "GET",
        &format!("/api/jobs/{admin_job_id}"),
        Some(MEMBER),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // The member's requests never touched the admin's file.
    let admin_pool = init_pool(&format!("sqlite://{}/admin.db", app.dir.display()))
        .await
        .unwrap();
    let admin_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM jobs")
        .fetch_one(&admin_pool)
        .await
        .unwrap();
    assert_eq!(admin_count, 1);

    // Personal env values stay with the admin.
    let member_state = app.registry.state_for(&member).await.unwrap();
    assert!(member_state.config.google_drive_output_folder_id.is_none());
    assert!(member_state.config.home_location_area.is_none());
    assert!(member_state.config.profile_summary.is_none());
    assert!(member_state.linear.is_none());
    assert_ne!(member_state.config.data_dir, app.dir.join("profile"));
    let admin = app.registry.admin().await.unwrap().unwrap();
    let admin_state = app.registry.state_for(&admin).await.unwrap();
    assert_eq!(
        admin_state.config.google_drive_output_folder_id.as_deref(),
        Some("admin-out")
    );

    // The scheduler runs once per active user.
    let base = AppState {
        users: Some(app.registry.clone()),
        ..admin_state.clone()
    };
    assert_eq!(crate::scheduler::scheduled_states(&base).await.len(), 2);

    // Backups cover the control database and both users.
    let targets = app.registry.backup_targets().await.unwrap();
    assert_eq!(targets.len(), 3);
    assert_eq!(targets[0].0, "control");
}

#[tokio::test]
async fn drive_folders_come_from_each_users_settings_and_never_match() {
    let app = start(ADMIN).await;
    let member = app
        .registry
        .create_user(MEMBER, "Member", None)
        .await
        .unwrap();
    let state = app.registry.state_for(&member).await.unwrap();
    for (key, value) in [
        (DRIVE_OUTPUT_FOLDER_KEY, "same"),
        (DRIVE_PROJECTS_FOLDER_KEY, "same"),
    ] {
        sqlx::query("INSERT INTO settings (key, value_json) VALUES (?1, ?2)")
            .bind(key)
            .bind(serde_json::to_string(value).unwrap())
            .execute(&state.pool)
            .await
            .unwrap();
    }
    app.registry.invalidate(&member.id).await;
    let state = app.registry.state_for(&member).await.unwrap();
    assert_eq!(
        state.config.google_drive_projects_folder_id.as_deref(),
        Some("same")
    );
    assert!(state.config.google_drive_output_folder_id.is_none());
}

#[tokio::test]
async fn oauth_states_belong_to_one_user_and_are_single_use() {
    let app = start(ADMIN).await;
    let member = app
        .registry
        .create_user(MEMBER, "Member", None)
        .await
        .unwrap();

    app.registry
        .save_oauth_state(&member.id, "state-1")
        .await
        .unwrap();
    let user = app
        .registry
        .take_oauth_state("state-1")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(user.id, member.id);
    assert!(app
        .registry
        .take_oauth_state("state-1")
        .await
        .unwrap()
        .is_none());
    assert!(app
        .registry
        .take_oauth_state("forged")
        .await
        .unwrap()
        .is_none());

    sqlx::query("INSERT INTO oauth_states (state, user_id, created_at) VALUES ('old', ?1, '2020-01-01T00:00:00.000Z')")
        .bind(&member.id)
        .execute(app.registry.control())
        .await
        .unwrap();
    assert!(app
        .registry
        .take_oauth_state("old")
        .await
        .unwrap()
        .is_none());

    // A callback with a forged state saves nothing and lands on the error page.
    let client = crate::test_client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap();
    let res = client
        .get(format!(
            "{}/api/auth/google/callback?state=forged&code=abc",
            app.base
        ))
        .header(TAILSCALE_USER_HEADER, ADMIN)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::SEE_OTHER);
    let location = res.headers()["location"].to_str().unwrap();
    assert!(location.contains("reason=invalid_state"), "{location}");
}

/// Handlers must use `UserState` (the caller's database). Only these may see
/// the router's base state: the health and readiness probes (no user; readiness
/// also checks the control database), the Google connect
/// URL (to tie its state to the caller) and the callback (finds the user from
/// the OAuth state).
#[test]
fn routes_use_the_callers_state() {
    fn walk(dir: &std::path::Path, out: &mut Vec<PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                out.push(path);
            }
        }
    }
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src/routes");
    let mut files = Vec::new();
    walk(&root, &mut files);
    let mut found = Vec::new();
    for file in files {
        let text = std::fs::read_to_string(&file).unwrap();
        // Only non-test code counts.
        let code = text.split("#[cfg(test)]").next().unwrap_or("");
        let name = file.strip_prefix(&root).unwrap().display().to_string();
        for _ in code.matches("State<AppState>") {
            found.push(name.clone());
        }
    }
    found.sort();
    assert_eq!(
        found,
        vec!["auth.rs", "auth.rs", "health.rs", "health.rs"],
        "a route reads the base state"
    );
}

#[tokio::test]
async fn drive_folder_settings_validate_and_take_effect() {
    let app = start(ADMIN).await;
    let member = app
        .registry
        .create_user(MEMBER, "Member", None)
        .await
        .unwrap();
    app.registry
        .set_status(&member.id, STATUS_ACTIVE)
        .await
        .unwrap();

    let (_, before) = send(
        &app,
        "GET",
        "/api/settings/drive-folders",
        Some(MEMBER),
        None,
    )
    .await;
    assert_eq!(before["output_source"], "none");
    let (_, admin) = send(
        &app,
        "GET",
        "/api/settings/drive-folders",
        Some(ADMIN),
        None,
    )
    .await;
    assert_eq!(admin["output_folder_id"], "admin-out");
    assert_eq!(admin["output_source"], "env");

    let link = "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=sharing";
    let (status, saved) = send(
        &app,
        "PUT",
        "/api/settings/drive-folders",
        Some(MEMBER),
        Some(json!({ "output_folder": link })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["output_folder_id"], "1AbCdEfGhIjKlMnOp");
    assert_eq!(saved["output_source"], "settings");
    // The cached state was rebuilt.
    let state = app.registry.state_for(&member).await.unwrap();
    assert_eq!(
        state.config.google_drive_output_folder_id.as_deref(),
        Some("1AbCdEfGhIjKlMnOp")
    );

    let (status, _) = send(
        &app,
        "PUT",
        "/api/settings/drive-folders",
        Some(MEMBER),
        Some(json!({ "projects_folder": "1AbCdEfGhIjKlMnOp" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = send(
        &app,
        "PUT",
        "/api/settings/drive-folders",
        Some(MEMBER),
        Some(json!({ "projects_folder": "not a folder!" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // The generic settings route can't bypass the check.
    let (status, _) = send(
        &app,
        "PUT",
        "/api/settings/drive_projects_folder_id",
        Some(MEMBER),
        Some(json!({ "value": "1AbCdEfGhIjKlMnOp" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Clearing works, and other users are untouched.
    let (_, cleared) = send(
        &app,
        "PUT",
        "/api/settings/drive-folders",
        Some(MEMBER),
        Some(json!({ "output_folder": "" })),
    )
    .await;
    assert_eq!(cleared["output_source"], "none");
    let (_, admin) = send(
        &app,
        "GET",
        "/api/settings/drive-folders",
        Some(ADMIN),
        None,
    )
    .await;
    assert_eq!(admin["output_folder_id"], "admin-out");
}
