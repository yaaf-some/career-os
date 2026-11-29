//! JOB-15 PR C: the Household routes and onboarding, over real TCP with the
//! login middleware, one SQLite file per user and a fake Drive.

use std::{
    net::SocketAddr,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use axum::{extract::State, routing::post, Json, Router};
use reqwest::StatusCode;
use serde_json::{json, Value};
use tokio::net::TcpListener;

use crate::{
    ai::MockAiProvider,
    build_router,
    config::AppConfig,
    crypto::TokenCipher,
    db::{init_pool, new_id},
    integrations::{
        drive::DriveClient,
        google_auth::{store_google_tokens, GoogleTokenResponse},
    },
    middleware::auth::TAILSCALE_USER_HEADER,
    state::AppState,
    users::{Registry, STATUS_ACTIVE, STATUS_DISABLED, STATUS_INVITED},
};

const ADMIN: &str = "admin@household.invalid";
const MEMBER: &str = "member@household.invalid";

/// Every create call's body, folders and Docs alike.
type Uploads = Arc<Mutex<Vec<String>>>;

struct TestApp {
    base: String,
    registry: Arc<Registry>,
    cipher: TokenCipher,
    uploads: Uploads,
    dir: PathBuf,
}

impl Drop for TestApp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

async fn fake_create(State(uploads): State<Uploads>, body: String) -> Json<Value> {
    let mut uploads = uploads.lock().unwrap();
    let id = if body.contains("application/vnd.google-apps.folder") {
        format!("folder-{:06}-fake", uploads.len() + 1)
    } else {
        format!("doc-{:06}-fake", uploads.len() + 1)
    };
    uploads.push(body);
    Json(json!({ "id": id, "name": id }))
}

async fn start() -> TestApp {
    let uploads = Uploads::default();
    let drive = Router::new()
        .route("/files", post(fake_create))
        .with_state(uploads.clone());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let drive_base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, drive).await.unwrap() });

    let dir = std::env::temp_dir().join(format!("career-os-onboarding-test-{}", new_id()));
    std::fs::create_dir_all(dir.join("profile")).unwrap();
    let cfg = AppConfig {
        database_url: format!("sqlite://{}/admin.db?mode=rwc", dir.display()),
        data_dir: dir.join("profile"),
        allowed_tailscale_user: Some(ADMIN.into()),
        auth_open: false,
        scheduler_enabled: false,
        ..AppConfig::default()
    };
    let cipher = TokenCipher::from_encoded_key(&TokenCipher::generate_random_key_b64()).unwrap();
    let pool = init_pool(&cfg.database_url).await.unwrap();
    let mut template = AppState::for_test(pool.clone(), cfg.clone(), Arc::new(MockAiProvider));
    template.cipher = Some(cipher.clone());
    template.drive = DriveClient::new().with_bases(drive_base.clone(), drive_base);
    let registry = Registry::open(template.clone()).await.unwrap();
    registry.bootstrap().await.unwrap();

    let app = build_router(AppState {
        users: Some(registry.clone()),
        ..template
    });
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
        cipher,
        uploads,
        dir,
    }
}

async fn send(
    app: &TestApp,
    method: &str,
    path: &str,
    login: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let client = crate::test_client();
    let url = format!("{}{path}", app.base);
    let mut req = match method {
        "POST" => client.post(url),
        "PUT" => client.put(url),
        _ => client.get(url),
    }
    .header(TAILSCALE_USER_HEADER, login)
    .header(crate::middleware::confirm::CONFIRM_HEADER, "true");
    if let Some(body) = body {
        req = req.json(&body);
    }
    let res = req.send().await.unwrap();
    let status = res.status();
    let text = res.text().await.unwrap();
    (status, serde_json::from_str(&text).unwrap_or(Value::Null))
}

async fn connect_google(app: &TestApp, login: &str) {
    let user = app.registry.find_by_login(login).await.unwrap().unwrap();
    let state = app.registry.state_for(&user).await.unwrap();
    let tokens = GoogleTokenResponse {
        access_token: "tok".into(),
        refresh_token: None,
        expires_in: Some(3600),
        token_type: Some("Bearer".into()),
        scope: None,
    };
    store_google_tokens(
        &state.pool,
        &app.cipher,
        Some("member@example.com"),
        &tokens,
    )
    .await
    .unwrap();
}

#[tokio::test]
async fn the_admin_adds_disables_and_enables_household_users() {
    let app = start().await;

    let (status, body) = send(&app, "GET", "/api/household/users", ADMIN, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["users"].as_array().unwrap().len(), 1);
    assert!(
        body["users"][0].get("db_url").is_none(),
        "paths stay private"
    );

    let add = json!({
        "tailscale_login": "Member@Household.invalid",
        "display_name": "Member",
        "google_email": "member@example.com"
    });
    let (status, member) = send(
        &app,
        "POST",
        "/api/household/users",
        ADMIN,
        Some(add.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{member}");
    assert_eq!(member["status"], STATUS_INVITED);
    assert_eq!(member["tailscale_login"], MEMBER);
    let id = member["id"].as_str().unwrap().to_string();
    assert!(app.dir.join("users").join(&id).join("data.db").exists());

    let (status, body) = send(&app, "POST", "/api/household/users", ADMIN, Some(add)).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "USER_EXISTS");
    for bad in [
        json!({ "tailscale_login": "no-at-sign", "display_name": "X" }),
        json!({ "tailscale_login": "x@household.invalid", "display_name": "" }),
        json!({ "tailscale_login": "x@household.invalid", "display_name": "X", "google_email": "nope" }),
    ] {
        let (status, _) = send(
            &app,
            "POST",
            "/api/household/users",
            ADMIN,
            Some(bad.clone()),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    }

    // An invited member can't reach the Household routes either.
    let (status, _) = send(&app, "GET", "/api/household/users", MEMBER, None).await;
    assert_eq!(status, StatusCode::CONFLICT);

    let admin = app.registry.admin().await.unwrap().unwrap();
    let (status, _) = send(
        &app,
        "POST",
        &format!("/api/household/users/{}/disable", admin.id),
        ADMIN,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/household/users/{id}/disable"),
        ADMIN,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], STATUS_DISABLED);
    let (status, body) = send(&app, "GET", "/api/me", MEMBER, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "USER_DISABLED");

    // Never onboarded, so enabling puts them back to invited.
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/household/users/{id}/enable"),
        ADMIN,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], STATUS_INVITED);

    let (status, _) = send(
        &app,
        "POST",
        "/api/household/users/missing/enable",
        ADMIN,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Once active, a member gets ADMIN_ONLY.
    app.registry.set_status(&id, STATUS_ACTIVE).await.unwrap();
    let (status, body) = send(&app, "GET", "/api/household/users", MEMBER, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "ADMIN_ONLY");
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/household/users/{id}/disable"),
        ADMIN,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, body2) = send(
        &app,
        "POST",
        &format!("/api/household/users/{id}/enable"),
        ADMIN,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], STATUS_DISABLED);
    assert_eq!(
        body2["status"], STATUS_ACTIVE,
        "onboarded users come back active"
    );
}

#[tokio::test]
async fn an_invited_user_onboards_step_by_step() {
    let app = start().await;
    app.registry
        .create_user(MEMBER, "Member", Some("member@example.com"))
        .await
        .unwrap();

    let (status, body) = send(&app, "GET", "/api/onboarding", MEMBER, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], "invited");
    assert_eq!(body["google_connected"], false);
    assert_eq!(body["can_finish"], false);
    assert!(body["output_folder_id"].is_null(), "no admin env folder");

    let (status, body) = send(&app, "POST", "/api/onboarding/finish", MEMBER, None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "GOOGLE_NOT_CONNECTED");
    let (status, _) = send(&app, "POST", "/api/onboarding/folder", MEMBER, None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(app.uploads.lock().unwrap().is_empty());

    // Reused routes are open during onboarding; the rest of the app isn't.
    for path in [
        "/api/rules",
        "/api/sources",
        "/api/search-presets",
        "/api/profile/docs",
        "/api/outside-writes",
    ] {
        let (status, body) = send(&app, "GET", path, MEMBER, None).await;
        assert_eq!(status, StatusCode::OK, "{path}: {body}");
    }
    let (status, _) = send(&app, "GET", "/api/jobs", MEMBER, None).await;
    assert_eq!(status, StatusCode::CONFLICT);

    connect_google(&app, MEMBER).await;

    let (status, folder) = send(&app, "POST", "/api/onboarding/folder", MEMBER, None).await;
    assert_eq!(status, StatusCode::OK, "{folder}");
    let folder_id = folder["output_folder_id"].as_str().unwrap().to_string();
    assert!(folder_id.starts_with("folder-"));
    let (status, body) = send(&app, "POST", "/api/onboarding/folder", MEMBER, None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "FOLDER_ALREADY_SET");
    assert_eq!(app.uploads.lock().unwrap().len(), 1, "one folder only");

    let (_, folders) = send(&app, "GET", "/api/settings/drive-folders", MEMBER, None).await;
    assert_eq!(folders["output_folder_id"], folder_id.as_str());
    let (status, _) = send(
        &app,
        "PUT",
        "/api/settings/drive-folders",
        MEMBER,
        Some(json!({ "projects_folder": folder_id })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "identical folders are refused"
    );

    let (status, templates) = send(
        &app,
        "POST",
        "/api/onboarding/profile-templates",
        MEMBER,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let keys = templates["keys"].clone();
    assert_eq!(keys, json!(["identity", "experience", "psych-and-vibe"]));

    let (status, moved) = send(
        &app,
        "POST",
        "/api/profile/docs/move",
        MEMBER,
        Some(json!({ "keys": keys })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert!(moved["results"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["outcome"] == "created"));
    {
        let uploads = app.uploads.lock().unwrap();
        assert_eq!(uploads.len(), 4);
        assert!(
            uploads[1..].iter().all(|u| u.contains(&folder_id)),
            "Docs go in the new folder"
        );
        assert!(uploads[1].contains("Who I am"), "headings only");
    }
    let (_, writes) = send(&app, "GET", "/api/outside-writes", MEMBER, None).await;
    assert_eq!(writes["writes"].as_array().unwrap().len(), 3);

    // Nothing left to create, and the files aren't overwritten.
    let (_, again) = send(
        &app,
        "POST",
        "/api/onboarding/profile-templates",
        MEMBER,
        None,
    )
    .await;
    assert_eq!(again["keys"], json!([]));

    let (status, done) = send(&app, "POST", "/api/onboarding/finish", MEMBER, None).await;
    assert_eq!(status, StatusCode::OK, "{done}");
    assert_eq!(done["status"], "active");
    assert_eq!(done["profile_docs"], 3);
    let (status, _) = send(&app, "GET", "/api/jobs", MEMBER, None).await;
    assert_eq!(status, StatusCode::OK);

    // The admin's database and profile folder were never touched.
    let (_, admin_docs) = send(&app, "GET", "/api/profile/docs", ADMIN, None).await;
    assert_eq!(admin_docs["documents"], json!([]));
    assert!(!app.dir.join("profile/profile/identity.md").exists());
    let (status, _) = send(
        &app,
        "POST",
        "/api/onboarding/profile-templates",
        ADMIN,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = send(&app, "POST", "/api/onboarding/finish", ADMIN, None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}
