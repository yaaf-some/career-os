//! Against a fake Drive: nothing here talks to Google.

use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use tokio::net::TcpListener;

use crate::{
    ai::MockAiProvider,
    config::AppConfig,
    crypto::TokenCipher,
    db::{init_pool, new_id},
    integrations::{
        calendar::CalendarClient,
        drive::DriveClient,
        gmail::GmailClient,
        google_auth::{store_google_tokens, GoogleTokenResponse},
    },
    profile::{drive_docs::HELD_BACK_PREFIX, load_effective_profile},
    state::AppState,
};

#[derive(Default)]
struct FakeDoc {
    export: String,
    modified: u32,
    trashed: bool,
    export_fails: bool,
}

#[derive(Default)]
struct FakeDrive {
    /// Multipart bodies of every create call.
    uploads: Vec<String>,
    docs: HashMap<String, FakeDoc>,
    /// Creating fails once this many Docs exist.
    fail_create_after: Option<usize>,
    /// `(id, mimeType)` in the projects folder.
    folder: Vec<String>,
    list_fails: bool,
}

type Fake = Arc<Mutex<FakeDrive>>;

async fn create(State(fake): State<Fake>, body: String) -> axum::response::Response {
    let mut fake = fake.lock().unwrap();
    if fake
        .fail_create_after
        .is_some_and(|n| fake.uploads.len() >= n)
    {
        return (StatusCode::INTERNAL_SERVER_ERROR, "quota").into_response();
    }
    fake.uploads.push(body);
    let id = format!("doc-{}", fake.uploads.len());
    fake.docs.insert(id.clone(), FakeDoc::default());
    Json(json!({
        "id": id,
        "name": id,
        "webViewLink": format!("https://docs.google.com/document/d/{id}/edit")
    }))
    .into_response()
}

async fn list(State(fake): State<Fake>) -> axum::response::Response {
    let fake = fake.lock().unwrap();
    if fake.list_fails {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let files: Vec<Value> = fake
        .folder
        .iter()
        .map(|id| {
            let mut file = json!({
                "id": id,
                "name": id,
                "mimeType": "application/vnd.google-apps.document",
                "modifiedTime": "2026-11-28T00:00:00Z"
            });
            // JOB-16: files whose id starts with `tagged-` carry the app's tag.
            if id.starts_with("tagged-") {
                file["appProperties"] = json!({ "created_by": "career-os", "doc_type": "resume" });
            }
            file
        })
        .collect();
    Json(json!({ "files": files })).into_response()
}

async fn metadata(State(fake): State<Fake>, Path(id): Path<String>) -> axum::response::Response {
    match fake.lock().unwrap().docs.get(&id) {
        Some(doc) => Json(json!({
            "modifiedTime": format!("2026-11-28T00:00:{:02}Z", doc.modified),
            "trashed": doc.trashed
        }))
        .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn export(
    State(fake): State<Fake>,
    Path(id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> axum::response::Response {
    assert_eq!(query["mimeType"], "text/markdown");
    match fake.lock().unwrap().docs.get(&id) {
        Some(doc) if !doc.export_fails => doc.export.clone().into_response(),
        _ => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

fn edit(fake: &Fake, id: &str, export: &str) {
    let mut fake = fake.lock().unwrap();
    let doc = fake.docs.get_mut(id).unwrap();
    doc.export = export.to_string();
    doc.modified += 1;
    doc.export_fails = false;
}

fn data_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("career-os-profile-docs-test-{}", new_id()));
    let profile = dir.join("profile");
    fs::create_dir_all(profile.join("projects")).unwrap();
    for (name, content) in [
        (
            "identity.md",
            "---\nstatus: draft\n---\n\n# Identity\n\nBuilder of platforms.\ntbd: undecided headline\n",
        ),
        (
            "experience.md",
            "---\nstatus: verified\n---\n\n## Example Co\n- Ran a made-up cluster.\n",
        ),
        (
            "psych-and-vibe.md",
            "---\nstatus: verified\nnever_paste_verbatim_into_cv: true\n---\n\n## Likes\n- Quiet mornings.\n",
        ),
        (
            "projects/alpha.md",
            "---\nname: Project Alpha\nstatus: verified\nwip: true\n---\n\n## One-Liner\nPreview deploys.\n",
        ),
    ] {
        fs::write(profile.join(name), content).unwrap();
    }
    dir
}

async fn setup(connected: bool, config: AppConfig) -> (AppState, Fake) {
    let fake = Fake::default();
    let app = Router::new()
        .route("/files", get(list).post(create))
        .route("/files/{id}", get(metadata))
        .route("/files/{id}/export", get(export))
        .route("/users/me/threads", get(|| async { Json(json!({})) }))
        .route(
            "/calendars/primary/events",
            get(|| async { Json(json!({ "items": [] })) }),
        )
        .with_state(fake.clone());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    let pool = init_pool("sqlite::memory:").await.unwrap();
    let cipher = TokenCipher::from_encoded_key(&TokenCipher::generate_random_key_b64()).unwrap();
    if connected {
        let tokens = GoogleTokenResponse {
            access_token: "tok".into(),
            refresh_token: None,
            expires_in: Some(3600),
            token_type: Some("Bearer".into()),
            scope: None,
        };
        store_google_tokens(&pool, &cipher, Some("you@example.com"), &tokens)
            .await
            .unwrap();
    }
    let config = AppConfig {
        data_dir: data_dir(),
        // JOB-16: Docs always need an output folder.
        google_drive_output_folder_id: config
            .google_drive_output_folder_id
            .clone()
            .or_else(|| Some("out-folder".into())),
        ..config
    };
    let mut state = AppState::for_test(pool, config, Arc::new(MockAiProvider));
    state.cipher = Some(cipher);
    state.drive = DriveClient::new().with_bases(base.clone(), base.clone());
    state.gmail = GmailClient::new().with_base_url(base.clone());
    state.calendar = CalendarClient::new().with_base_url(base);
    (state, fake)
}

/// Calls the profile routes over loopback, confirmed like the web app's
/// dialogs.
async fn call(state: &AppState, method: &str, uri: &str, body: Value) -> (StatusCode, Value) {
    call_with(state, method, uri, body, true).await
}

async fn call_with(
    state: &AppState,
    method: &str,
    uri: &str,
    body: Value,
    confirmed: bool,
) -> (StatusCode, Value) {
    let app = super::router()
        .merge(crate::routes::profile::router())
        .with_state(state.clone());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let response = reqwest::Client::new()
        .request(method.parse().unwrap(), format!("{base}{uri}"))
        .header("content-type", "application/json")
        .header(
            crate::middleware::confirm::CONFIRM_HEADER,
            if confirmed { "true" } else { "false" },
        )
        .body(body.to_string())
        .send()
        .await
        .unwrap();
    let status = StatusCode::from_u16(response.status().as_u16()).unwrap();
    let text = response.text().await.unwrap();
    server.abort();
    (status, serde_json::from_str(&text).unwrap_or(Value::Null))
}

async fn move_keys(state: &AppState, keys: &[&str]) -> Vec<Value> {
    let (status, body) = call(
        state,
        "POST",
        "/api/profile/docs/move",
        json!({ "keys": keys }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["results"].as_array().unwrap().clone()
}

async fn sync(state: &AppState, body: Value) -> Value {
    let (status, body) = call(state, "POST", "/api/profile/docs/sync", body).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

async fn doc(state: &AppState, key: &str) -> Value {
    let (_, body) = call(state, "GET", "/api/profile/docs", json!({})).await;
    body["documents"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["key"] == key)
        .cloned()
        .unwrap_or(Value::Null)
}

async fn tailoring(state: &AppState) -> String {
    let docs = state.load_project_docs_raw().await;
    load_effective_profile(&state.pool, &state.config.data_dir)
        .await
        .build_tailoring_dossier(&docs, 50_000)
        .unwrap()
}

#[tokio::test]
async fn listing_creates_nothing_and_shows_the_text_in_use() {
    let (state, fake) = setup(true, AppConfig::default()).await;
    let (status, body) = call(&state, "GET", "/api/profile/docs", json!({})).await;
    assert_eq!(status, StatusCode::OK);
    let keys: Vec<&str> = body["documents"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["key"].as_str().unwrap())
        .collect();
    assert_eq!(
        keys,
        ["identity", "experience", "psych-and-vibe", "projects/alpha"]
    );
    let identity = doc(&state, "identity").await;
    assert_eq!(identity["source"], "file");
    assert_eq!(identity["heldBackLines"], 1);
    assert!(!identity["content"].as_str().unwrap().contains("undecided"));
    assert_eq!(identity["moveTitle"], "Career OS profile: Identity");

    // Neither reading nor syncing makes a Doc.
    sync(&state, json!({})).await;
    state.sync_google_workspace().await.unwrap();
    assert!(fake.lock().unwrap().uploads.is_empty());
}

#[tokio::test]
async fn the_google_sync_pulls_linked_docs() {
    let (state, fake) = setup(true, AppConfig::default()).await;
    move_keys(&state, &["experience"]).await;
    edit(&fake, "doc-1", "## Example Co\n\nEdited in Docs\\.");
    state.sync_google_workspace().await.unwrap();
    assert!(tailoring(&state).await.contains("Edited in Docs."));
}

#[tokio::test]
async fn move_links_once_strips_frontmatter_and_never_touches_the_projects_folder() {
    let config = AppConfig {
        google_drive_projects_folder_id: Some("projects-folder".into()),
        google_drive_output_folder_id: Some("out-folder".into()),
        ..AppConfig::default()
    };
    let (state, fake) = setup(true, config).await;
    let original = fs::read_to_string(state.config.data_dir.join("profile/identity.md")).unwrap();
    let before = tailoring(&state).await;

    // A double tap must not make two Docs.
    let (first, second) = tokio::join!(
        move_keys(&state, &["identity", "identity", "projects/alpha"]),
        move_keys(&state, &["identity", "projects/alpha"]),
    );
    assert_eq!(first.len(), 2);
    assert_eq!(second.len(), 2);
    {
        let fake = fake.lock().unwrap();
        assert_eq!(fake.uploads.len(), 2);
        for upload in &fake.uploads {
            assert!(!upload.contains("status:"), "frontmatter was uploaded");
            assert!(
                upload.contains("\"parents\":[\"out-folder\"]"),
                "not pinned to the output folder"
            );
            assert!(upload.contains("\"created_by\":\"career-os\""), "untagged");
            assert!(upload.contains("\"doc_type\":\"profile\""), "untagged");
        }
        assert!(fake.uploads[0].contains("<p>tbd: undecided headline</p>"));
    }

    let identity = doc(&state, "identity").await;
    assert_eq!(identity["source"], "google_doc");
    assert_eq!(identity["status"], "draft");
    assert!(identity["moveTitle"].is_null());
    // Until the first sync the app uses exactly what it used before.
    assert_eq!(tailoring(&state).await, before);
    assert_eq!(
        fs::read_to_string(state.config.data_dir.join("profile/identity.md")).unwrap(),
        original
    );
}

#[tokio::test]
async fn move_needs_google_and_known_keys() {
    let (state, fake) = setup(false, AppConfig::default()).await;
    let request = |keys: Value| {
        call(
            &state,
            "POST",
            "/api/profile/docs/move",
            json!({ "keys": keys }),
        )
    };
    let (status, body) = request(json!(["identity"])).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "GOOGLE_NOT_CONNECTED");
    for keys in [
        json!([]),
        json!(["identity", "targeting"]),
        json!(["doc-1"]),
    ] {
        assert_eq!(request(keys).await.0, StatusCode::BAD_REQUEST);
    }
    assert!(fake.lock().unwrap().uploads.is_empty());
}

#[tokio::test]
async fn partial_failures_leave_a_consistent_state() {
    let (state, fake) = setup(true, AppConfig::default()).await;
    fake.lock().unwrap().fail_create_after = Some(1);
    let results = move_keys(&state, &["identity", "experience", "projects/alpha"]).await;
    let outcomes: Vec<&str> = results
        .iter()
        .map(|r| r["outcome"].as_str().unwrap())
        .collect();
    assert_eq!(outcomes, ["created", "failed", "not_attempted"]);
    assert_eq!(doc(&state, "identity").await["source"], "google_doc");
    assert_eq!(doc(&state, "experience").await["source"], "file");

    // The Doc is made but the link can't be saved: say so, with its address.
    fake.lock().unwrap().fail_create_after = None;
    sqlx::query(
        "CREATE TRIGGER no_links BEFORE INSERT ON profile_docs
         BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    )
    .execute(&state.pool)
    .await
    .unwrap();
    let results = move_keys(&state, &["experience", "projects/alpha"]).await;
    assert_eq!(results[0]["outcome"], "created_not_linked");
    assert!(results[0]["driveUrl"].as_str().unwrap().contains("doc-2"));
    assert!(results[0]["message"]
        .as_str()
        .unwrap()
        .contains("could not save the link"));
    assert_eq!(results[1]["outcome"], "not_attempted");
    assert_eq!(doc(&state, "experience").await["source"], "file");
}

#[tokio::test]
async fn sync_keeps_the_last_good_copy_until_it_can_trust_a_new_one() {
    let (state, fake) = setup(true, AppConfig::default()).await;
    move_keys(&state, &["experience"]).await;
    let long = format!(
        "## Example Co\n\n* Ran a made\\-up cluster\\.\n* {}\n",
        "More detail. ".repeat(30)
    );
    edit(&fake, "doc-1", &long);
    assert_eq!(sync(&state, json!({})).await["updated"], 1);
    assert!(tailoring(&state).await.contains("- Ran a made-up cluster."));
    assert_eq!(sync(&state, json!({})).await["unchanged"], 1);

    let assert_kept = |reason: &'static str| {
        let state = &state;
        async move {
            let item = doc(state, "experience").await;
            assert!(item["content"].as_str().unwrap().contains("More detail."));
            let error = item["lastError"].as_str().unwrap().to_string();
            assert!(error.contains(reason), "{error}");
            assert!(tailoring(state).await.contains("More detail."));
        }
    };

    fake.lock()
        .unwrap()
        .docs
        .get_mut("doc-1")
        .unwrap()
        .export_fails = true;
    fake.lock().unwrap().docs.get_mut("doc-1").unwrap().modified += 1;
    assert_eq!(sync(&state, json!({})).await["failed"], 1);
    assert_kept("drive export returned 500").await;
    assert_eq!(
        doc(&state, "experience").await["canAcceptNewVersion"],
        false
    );

    edit(&fake, "doc-1", "  \n");
    sync(&state, json!({})).await;
    assert_kept("empty").await;

    fake.lock().unwrap().docs.get_mut("doc-1").unwrap().trashed = true;
    sync(&state, json!({})).await;
    assert_kept("trash").await;
    fake.lock().unwrap().docs.get_mut("doc-1").unwrap().trashed = false;

    edit(&fake, "doc-1", "## Example Co\n\nShort now\\.");
    sync(&state, json!({})).await;
    assert_kept(HELD_BACK_PREFIX).await;
    assert_eq!(doc(&state, "experience").await["canAcceptNewVersion"], true);

    let accept = json!({ "acceptNewVersion": true });
    let (status, _) = call(&state, "POST", "/api/profile/docs/sync", accept).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    sync(
        &state,
        json!({ "key": "experience", "acceptNewVersion": true }),
    )
    .await;
    let item = doc(&state, "experience").await;
    assert_eq!(item["content"], "## Example Co\n\nShort now.");
    assert!(item["lastError"].is_null());

    fake.lock().unwrap().docs.clear();
    assert_eq!(sync(&state, json!({})).await["failed"], 1);
    assert_eq!(
        doc(&state, "experience").await["content"],
        "## Example Co\n\nShort now."
    );
}

#[tokio::test]
async fn linked_docs_are_filtered_like_files() {
    let (state, fake) = setup(true, AppConfig::default()).await;
    move_keys(&state, &["psych-and-vibe", "projects/alpha", "identity"]).await;
    edit(
        &fake,
        "doc-1",
        "## Likes\n\n* Quiet mornings and a secret hobby\\.",
    );
    sync(&state, json!({ "key": "psych-and-vibe" })).await;

    let profile = load_effective_profile(&state.pool, &state.config.data_dir).await;
    assert!(profile
        .psych_and_vibe
        .as_ref()
        .unwrap()
        .body
        .contains("secret hobby"));
    assert!(profile
        .build_deep_eval_dossier(&[], 50_000)
        .unwrap()
        .contains("secret hobby"));
    let dossier = tailoring(&state).await;
    assert!(!dossier.contains("secret hobby"));
    assert!(!dossier.contains("psych-and-vibe"));
    assert_eq!(doc(&state, "psych-and-vibe").await["neverInResumes"], true);
    assert!(dossier.contains("Project Alpha [WIP] (source_file: profile/projects/alpha.md)"));
    assert!(!dossier.contains("undecided headline"));

    let set = |key: &'static str, status: &'static str| {
        let state = &state;
        async move {
            call(
                state,
                "PUT",
                "/api/profile/docs/status",
                json!({ "key": key, "status": status }),
            )
            .await
            .0
        }
    };
    assert_eq!(set("projects/alpha", "tbd").await, StatusCode::OK);
    assert!(!tailoring(&state).await.contains("Preview deploys"));
    let item = doc(&state, "projects/alpha").await;
    assert_eq!(item["status"], "tbd");
    assert_eq!(item["content"], "");
    assert_eq!(
        set("projects/alpha", "final").await,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(set("experience", "tbd").await, StatusCode::NOT_FOUND);

    // Without the file, the linked copy still applies and stays WIP.
    set("projects/alpha", "verified").await;
    fs::remove_file(state.config.data_dir.join("profile/projects/alpha.md")).unwrap();
    assert!(tailoring(&state).await.contains("Project Alpha [WIP]"));

    // A status chosen in the app wins over the file's; unlinking restores the file.
    set("identity", "tbd").await;
    assert!(!tailoring(&state).await.contains("Builder of platforms"));
    let unlink = json!({ "key": "identity" });
    let (status, _) = call(&state, "POST", "/api/profile/docs/unlink", unlink.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(tailoring(&state).await.contains("Builder of platforms"));
    assert!(fake.lock().unwrap().docs.contains_key("doc-3"));
    let (status, _) = call(&state, "POST", "/api/profile/docs/unlink", unlink).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn unreadable_links_fail_closed() {
    let (state, _fake) = setup(true, AppConfig::default()).await;
    sqlx::query("DROP TABLE profile_docs")
        .execute(&state.pool)
        .await
        .unwrap();
    let profile = load_effective_profile(&state.pool, &state.config.data_dir).await;
    assert!(profile.identity.is_none() && profile.experience.is_none());
    assert!(profile.psych_and_vibe.is_none() && profile.projects.is_empty());
}

#[tokio::test]
async fn project_docs_are_pruned_only_after_a_complete_listing() {
    let config = AppConfig {
        google_drive_projects_folder_id: Some("projects-folder".into()),
        ..AppConfig::default()
    };
    let (state, fake) = setup(true, config).await;
    move_keys(&state, &["psych-and-vibe"]).await;
    {
        let mut fake = fake.lock().unwrap();
        for id in ["report-a", "report-b"] {
            let export = format!("Report {id}\\.\n\n\\- tbd\\: hidden {id}");
            fake.docs.insert(
                id.into(),
                FakeDoc {
                    export,
                    ..FakeDoc::default()
                },
            );
        }
        // The user also dragged the vibe Doc into the projects folder.
        fake.folder = vec!["report-a".into(), "report-b".into(), "doc-1".into()];
    }
    // The generic project export asks for Markdown too.
    state.sync_project_docs("tok").await.unwrap();
    let titles = || async {
        state
            .load_project_docs_raw()
            .await
            .into_iter()
            .map(|(title, _)| title)
            .collect::<Vec<_>>()
    };
    assert_eq!(titles().await, ["report-a", "report-b"]);
    let dossier = tailoring(&state).await;
    assert!(dossier.contains("Report report-a."));
    assert!(!dossier.contains("hidden"));
    assert!(!dossier.contains("Quiet mornings"));

    fake.lock().unwrap().list_fails = true;
    assert!(state.sync_project_docs("tok").await.is_err());
    assert_eq!(titles().await.len(), 2);

    {
        let mut fake = fake.lock().unwrap();
        fake.list_fails = false;
        fake.folder = vec!["report-b".into()];
    }
    state.sync_project_docs("tok").await.unwrap();
    assert_eq!(titles().await, ["report-b"]);

    fake.lock().unwrap().folder.clear();
    state.sync_project_docs("tok").await.unwrap();
    assert!(titles().await.is_empty());
}

/// JOB-15: each profile Doc counts against the daily limit. At the limit the
/// rest are not attempted and nothing more reaches Drive.
#[tokio::test]
async fn moving_docs_stops_at_the_daily_limit() {
    let mut config = AppConfig::default();
    config.outside_write_limits.docs = 1;
    let (state, fake) = setup(true, config).await;
    let results = move_keys(&state, &["identity", "experience", "projects/alpha"]).await;
    let outcomes: Vec<&str> = results
        .iter()
        .map(|r| r["outcome"].as_str().unwrap())
        .collect();
    assert_eq!(outcomes, ["created", "failed", "not_attempted"]);
    assert!(results[1]["message"]
        .as_str()
        .unwrap()
        .contains("Daily limit reached"));
    assert_eq!(fake.lock().unwrap().uploads.len(), 1);
    let rows: Vec<String> = sqlx::query_scalar("SELECT status FROM outside_writes")
        .fetch_all(&state.pool)
        .await
        .unwrap();
    assert_eq!(rows, ["done"]);
}

#[tokio::test]
async fn move_needs_a_confirm_and_google_writes_on() {
    let (state, fake) = setup(true, AppConfig::default()).await;
    let body = json!({ "keys": ["identity"] });
    let (status, res) = call_with(
        &state,
        "POST",
        "/api/profile/docs/move",
        body.clone(),
        false,
    )
    .await;
    assert_eq!(status.as_u16(), 428, "{res}");
    assert_eq!(res["code"], "CONFIRM_REQUIRED");

    let mut off = state.clone();
    let mut config = (*off.config).clone();
    config.google_writes_enabled = false;
    off.config = Arc::new(config);
    let (status, res) = call(&off, "POST", "/api/profile/docs/move", body).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{res}");
    assert_eq!(res["code"], "GOOGLE_WRITES_DISABLED");

    assert!(fake.lock().unwrap().uploads.is_empty(), "no Drive call");
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM outside_writes")
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn move_refuses_without_a_usable_output_folder() {
    // An output folder equal to the projects folder is no output folder.
    let config = AppConfig {
        google_drive_projects_folder_id: Some("projects-folder".into()),
        google_drive_output_folder_id: Some("projects-folder".into()),
        ..AppConfig::default()
    };
    let (state, fake) = setup(true, config).await;
    let (status, res) = call(
        &state,
        "POST",
        "/api/profile/docs/move",
        json!({ "keys": ["identity"] }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{res}");
    assert_eq!(res["code"], "OUTPUT_FOLDER_REQUIRED");
    assert!(
        fake.lock().unwrap().uploads.is_empty(),
        "nothing at the Drive root"
    );
}

/// JOB-16: the app's own Docs never come back in as project reports, whether
/// tagged or made before tagging (known by the IDs the app recorded).
#[tokio::test]
async fn app_made_docs_in_the_projects_folder_are_skipped() {
    let config = AppConfig {
        google_drive_projects_folder_id: Some("projects-folder".into()),
        ..AppConfig::default()
    };
    let (state, fake) = setup(true, config).await;
    sqlx::query(
        "INSERT INTO outside_writes (id, created_at, kind, title, status, target_id)
         VALUES ('w1', '2026-11-01T00:00:00.000Z', 'doc', 'Old tailor', 'done', 'legacy-1')",
    )
    .execute(&state.pool)
    .await
    .unwrap();
    {
        let mut fake = fake.lock().unwrap();
        for id in ["report-a", "tagged-1", "legacy-1"] {
            fake.docs.insert(
                id.into(),
                FakeDoc {
                    export: format!("Report {id}\\."),
                    ..FakeDoc::default()
                },
            );
        }
        fake.folder = vec!["report-a".into(), "tagged-1".into(), "legacy-1".into()];
    }
    state.sync_project_docs("tok").await.unwrap();
    let titles: Vec<String> = state
        .load_project_docs_raw()
        .await
        .into_iter()
        .map(|(title, _)| title)
        .collect();
    assert_eq!(titles, ["report-a"]);
}
