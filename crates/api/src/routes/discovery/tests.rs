//! The approval queue over real TCP with the login middleware and two users,
//! each with their own database file. All data here is invented.

use std::{net::SocketAddr, path::PathBuf, sync::Arc};

use chrono::{Duration, Utc};
use reqwest::StatusCode;
use serde_json::{json, Value};
use tokio::net::TcpListener;

use crate::{
    ai::MockAiProvider,
    build_router,
    config::AppConfig,
    db::{init_pool, new_id},
    discovery::store::{
        self, Added, BoardProposal, JobProposal, NewSuggestion, Proposal, QueryProposal, Quote,
        SavedJobs,
    },
    middleware::auth::TAILSCALE_USER_HEADER,
    state::AppState,
    users::{Registry, STATUS_ACTIVE},
};

const ADMIN: &str = "admin@household.invalid";
const MEMBER: &str = "member@household.invalid";

struct TestApp {
    base: String,
    admin: AppState,
    member: AppState,
    dir: PathBuf,
}

impl Drop for TestApp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

async fn start() -> TestApp {
    let dir = std::env::temp_dir().join(format!("career-os-queue-test-{}", new_id()));
    std::fs::create_dir_all(dir.join("profile")).unwrap();
    let cfg = AppConfig {
        database_url: format!("sqlite://{}/admin.db?mode=rwc", dir.display()),
        data_dir: dir.join("profile"),
        allowed_auth_user: Some(ADMIN.into()),
        auth_open: false,
        scheduler_enabled: false,
        ..AppConfig::default()
    };
    let pool = init_pool(&cfg.database_url).await.unwrap();
    let template = AppState::for_test(pool, cfg, Arc::new(MockAiProvider));
    let registry = Registry::open(template.clone()).await.unwrap();
    registry.bootstrap().await.unwrap();
    let member = registry.create_user(MEMBER, "Member", None).await.unwrap();
    registry
        .set_status(&member.id, STATUS_ACTIVE)
        .await
        .unwrap();
    let admin = registry.find_by_login(ADMIN).await.unwrap().unwrap();
    let admin = registry.state_for(&admin).await.unwrap();
    let member = registry.find_by_login(MEMBER).await.unwrap().unwrap();
    let member = registry.state_for(&member).await.unwrap();

    let app = build_router(AppState {
        users: Some(registry),
        ..template
    });
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let service = app.into_make_service_with_connect_info::<SocketAddr>();
        axum::serve(listener, service).await.unwrap();
    });
    TestApp {
        base: format!("http://{addr}"),
        admin,
        member,
        dir,
    }
}

async fn read(response: reqwest::Response) -> (StatusCode, Value) {
    let status = response.status();
    let text = response.text().await.unwrap();
    (status, serde_json::from_str(&text).unwrap_or(Value::Null))
}

async fn queue(app: &TestApp, login: &str) -> Value {
    let request = crate::test_client()
        .get(format!("{}/api/discovery", app.base))
        .header(TAILSCALE_USER_HEADER, login);
    let (status, body) = read(request.send().await.unwrap()).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

async fn decide(app: &TestApp, login: &str, id: &str, verdict: &str) -> (StatusCode, Value) {
    let url = format!("{}/api/discovery/suggestions/{id}/{verdict}", app.base);
    let request = crate::test_client()
        .post(url)
        .header(TAILSCALE_USER_HEADER, login);
    read(request.send().await.unwrap()).await
}

fn job(url: &str, title: &str) -> Proposal {
    Proposal::Job(JobProposal {
        url: url.into(),
        company: "Acme".into(),
        title: title.into(),
        location: Some("Remote".into()),
        workplace_type: Some("remote".into()),
        ..JobProposal::default()
    })
}

async fn add(user: &AppState, source: &str, proposal: Proposal) -> Added {
    let saved = SavedJobs::load(&user.pool).await.unwrap();
    let quotes = [Quote {
        field: "title".into(),
        quote: "an invented line".into(),
    }];
    let new = NewSuggestion {
        proposal,
        source,
        hit_id: None,
        quotes: &quotes,
        reason: Some("an invented reason"),
    };
    let now = Utc::now();
    store::add_suggestion(&user.pool, &saved, new, now - Duration::hours(1), now)
        .await
        .unwrap()
}

/// Adds it and returns its id.
async fn queued(user: &AppState, source: &str, proposal: Proposal) -> String {
    let key = proposal.dedupe_key();
    assert_eq!(add(user, source, proposal).await, Added::New);
    sqlx::query_scalar("SELECT id FROM discovery_suggestions WHERE dedupe_key = ?1")
        .bind(key)
        .fetch_one(&user.pool)
        .await
        .unwrap()
}

async fn count(user: &AppState, table: &str) -> i64 {
    let sql = format!("SELECT COUNT(*) FROM {table}");
    sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
        .fetch_one(&user.pool)
        .await
        .unwrap()
}

async fn text(user: &AppState, sql: &'static str) -> Option<String> {
    sqlx::query_scalar(sql).fetch_one(&user.pool).await.unwrap()
}

#[tokio::test]
async fn each_user_sees_and_decides_only_their_own_queue() {
    let app = start().await;
    let theirs = queued(&app.admin, "himalayas", job("https://example.com/1", "SRE")).await;
    let mine = queued(&app.member, "hn", job("https://example.com/2", "DevOps")).await;

    let seen = queue(&app, MEMBER).await;
    let ids: Vec<&Value> = seen["suggestions"].as_array().unwrap().iter().collect();
    assert_eq!(ids.len(), 1);
    assert_eq!(ids[0]["id"], mine.as_str());
    assert_eq!(ids[0]["kind"], "job");
    assert_eq!(ids[0]["job"]["title"], "DevOps");
    assert_eq!(ids[0]["quotes"][0]["field"], "title");
    assert!(ids[0]["board"].is_null() && seen["last_run"].is_null());

    for verdict in ["approve", "reject"] {
        let (status, body) = decide(&app, MEMBER, &theirs, verdict).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    }
    assert_eq!(count(&app.admin, "jobs").await, 0);
    assert_eq!(count(&app.member, "jobs").await, 0);
    let admins = queue(&app, ADMIN).await;
    assert_eq!(admins["suggestions"][0]["id"], theirs.as_str());
    // A source whose terms ask for a credit carries it.
    assert!(
        admins["suggestions"][0]["credit"]["text"].is_string(),
        "{admins}"
    );
}

#[tokio::test]
async fn a_write_without_the_client_header_is_refused() {
    let app = start().await;
    let id = queued(&app.admin, "hn", job("https://example.com/1", "SRE")).await;
    for verdict in ["approve", "reject"] {
        let url = format!("{}/api/discovery/suggestions/{id}/{verdict}", app.base);
        let request = reqwest::Client::new()
            .post(url)
            .header(TAILSCALE_USER_HEADER, ADMIN);
        let (status, _) = read(request.send().await.unwrap()).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
    assert_eq!(
        queue(&app, ADMIN).await["suggestions"][0]["id"],
        id.as_str()
    );
    assert_eq!(count(&app.admin, "jobs").await, 0);
}

#[tokio::test]
async fn approving_a_job_twice_saves_one_row() {
    let app = start().await;
    let proposal = Proposal::Job(JobProposal {
        url: "https://example.com/jobs/1?utm_source=zed".into(),
        company: "Acme".into(),
        title: "Platform Engineer".into(),
        location: None,
        description: Some("An invented description.".into()),
        ..JobProposal::default()
    });
    let id = queued(&app.admin, "hn", proposal).await;
    let seen = queue(&app, ADMIN).await;
    assert_eq!(seen["suggestions"][0]["has_description"], true);
    assert!(seen["suggestions"][0]["job"].get("description").is_none());

    let (first, second) = tokio::join!(
        decide(&app, ADMIN, &id, "approve"),
        decide(&app, ADMIN, &id, "approve")
    );
    let (won, lost) = if first.0 == StatusCode::OK {
        (first, second)
    } else {
        (second, first)
    };
    assert_eq!(won.0, StatusCode::OK, "{}", won.1);
    assert_eq!(lost.0, StatusCode::CONFLICT, "{}", lost.1);
    assert_eq!(lost.1["code"], "SUGGESTION_CLOSED");
    assert_eq!(count(&app.admin, "jobs").await, 1);

    let row: (String, String, String, String, String) =
        sqlx::query_as("SELECT id, source_type, discovered_via, jd_text, triage_status FROM jobs")
            .fetch_one(&app.admin.pool)
            .await
            .unwrap();
    assert_eq!(won.1["job_id"], row.0.as_str());
    assert_eq!(
        (row.1.as_str(), row.2.as_str(), row.4.as_str()),
        ("discovery", "hn", "pending_scoring")
    );
    assert_eq!(row.3, "An invented description.");
    assert_eq!(queue(&app, ADMIN).await["suggestions"], json!([]));
}

#[tokio::test]
async fn approving_a_posting_saved_since_then_links_it() {
    let app = start().await;
    let url = "https://job-boards.greenhouse.io/acme/jobs/1234567";
    let id = queued(&app.admin, "job_alert_email", job(url, "SRE")).await;
    // A board scan saves the same posting under another address.
    sqlx::query(
        "INSERT INTO jobs (id, canonical_key, url, company, title, source_type)
         VALUES ('saved', 'zed', 'https://boards.greenhouse.io/acme/jobs/1234567?gh_src=zed',
                 'Acme', 'SRE', 'ats_board')",
    )
    .execute(&app.admin.pool)
    .await
    .unwrap();
    let (status, body) = decide(&app, ADMIN, &id, "approve").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["job_id"], "saved");
    assert_eq!(count(&app.admin, "jobs").await, 1);
    let via = text(&app.admin, "SELECT discovered_via FROM jobs").await;
    assert_eq!(via, None);

    // A mail job saved by an approval is typed as an alert.
    let url = "https://example.com/jobs/9";
    let id = queued(&app.admin, "job_alert_email", job(url, "Cloud Engineer")).await;
    assert_eq!(decide(&app, ADMIN, &id, "approve").await.0, StatusCode::OK);
    let kind = text(
        &app.admin,
        "SELECT source_type FROM jobs WHERE id != 'saved'",
    )
    .await;
    assert_eq!(kind.as_deref(), Some("gmail_alert"));
}

#[tokio::test]
async fn a_rejected_suggestion_saves_nothing_and_never_returns() {
    let app = start().await;
    let proposal = job("https://example.com/jobs/1", "SRE");
    let id = queued(&app.admin, "hn", proposal.clone()).await;
    let (status, body) = decide(&app, ADMIN, &id, "reject").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "rejected");
    assert!(body["job_id"].is_null());
    assert_eq!(add(&app.admin, "hn", proposal).await, Added::Known);
    assert_eq!(queue(&app, ADMIN).await["suggestions"], json!([]));
    assert_eq!(count(&app.admin, "jobs").await, 0);
    // It can't be approved afterwards.
    assert_eq!(
        decide(&app, ADMIN, &id, "approve").await.0,
        StatusCode::CONFLICT
    );
}

#[tokio::test]
async fn an_expired_suggestion_is_not_listed_or_approved() {
    let app = start().await;
    let id = queued(&app.admin, "hn", job("https://example.com/jobs/1", "SRE")).await;
    sqlx::query("UPDATE discovery_suggestions SET created_at = ?1")
        .bind(store::stamp(Utc::now() - Duration::days(31)))
        .execute(&app.admin.pool)
        .await
        .unwrap();
    assert_eq!(queue(&app, ADMIN).await["suggestions"], json!([]));
    assert_eq!(
        decide(&app, ADMIN, &id, "approve").await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(count(&app.admin, "jobs").await, 0);
}

#[tokio::test]
async fn a_row_that_fails_the_check_can_only_be_rejected() {
    let app = start().await;
    let id = queued(&app.admin, "hn", job("https://example.com/jobs/1", "SRE")).await;
    sqlx::query(
        "UPDATE discovery_suggestions
         SET payload_json = json_set(payload_json, '$.url', 'javascript:alert(1)')",
    )
    .execute(&app.admin.pool)
    .await
    .unwrap();
    let (status, body) = decide(&app, ADMIN, &id, "approve").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(count(&app.admin, "jobs").await, 0);
    assert_eq!(decide(&app, ADMIN, &id, "reject").await.0, StatusCode::OK);
}

fn board(name: &str) -> Proposal {
    Proposal::Board(BoardProposal {
        company: "Acme".into(),
        provider: "greenhouse".into(),
        board_name: name.into(),
        careers_url: format!("https://boards.greenhouse.io/{name}?utm_source=zed"),
        postings: 4,
        matches: 1,
    })
}

#[tokio::test]
async fn an_approved_board_becomes_one_saved_source() {
    let app = start().await;
    let id = queued(&app.admin, "serper", board("acme")).await;
    sqlx::query(
        "INSERT INTO discovery_boards (id, provider, board_name, origin, status, created_at)
         VALUES ('b1', 'greenhouse', 'Acme', 'probe', 'suggested', '2030-01-01T00:00:00.000Z')",
    )
    .execute(&app.admin.pool)
    .await
    .unwrap();
    let (status, body) = decide(&app, ADMIN, &id, "approve").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let row: (String, String, String, bool) =
        sqlx::query_as("SELECT id, careers_url, board_id, enabled FROM sources")
            .fetch_one(&app.admin.pool)
            .await
            .unwrap();
    assert_eq!(body["source_id"], row.0.as_str());
    // The address is rebuilt, not the one that was found.
    assert_eq!(row.1, "https://job-boards.greenhouse.io/acme");
    assert_eq!((row.2.as_str(), row.3), ("acme", true));
    let status = text(&app.admin, "SELECT status FROM discovery_boards").await;
    assert_eq!(status.as_deref(), Some("approved"));

    // A board the user saved themselves is linked, not added again.
    sqlx::query(
        "INSERT INTO sources (id, company, provider, careers_url, enabled, created_at)
         VALUES ('own', 'Zed', 'greenhouse', 'https://boards.greenhouse.io/Zed', 0,
                 '2030-01-01T00:00:00.000Z')",
    )
    .execute(&app.admin.pool)
    .await
    .unwrap();
    let id = queued(&app.admin, "serper", board("zed")).await;
    let (status, body) = decide(&app, ADMIN, &id, "approve").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["source_id"], "own");
    assert_eq!(count(&app.admin, "sources").await, 2);

    // A rejected board adds nothing.
    let id = queued(&app.admin, "serper", board("other")).await;
    assert_eq!(decide(&app, ADMIN, &id, "reject").await.0, StatusCode::OK);
    assert_eq!(count(&app.admin, "sources").await, 2);
}

#[tokio::test]
async fn a_query_runs_only_once_approved() {
    let app = start().await;
    for (query_id, words, verdict, expected) in [
        ("q1", "platform engineer remote", "approve", "approved"),
        ("q2", "cloud engineer remote", "reject", "rejected"),
    ] {
        sqlx::query(
            "INSERT INTO discovery_queries (id, source, query_text, parts_json, origin, created_at)
             VALUES (?1, 'serper', ?2, '{}', 'model', '2030-01-01T00:00:00.000Z')",
        )
        .bind(query_id)
        .bind(words)
        .execute(&app.admin.pool)
        .await
        .unwrap();
        let proposal = Proposal::Query(QueryProposal {
            query_id: query_id.into(),
            source: "serper".into(),
            text: words.into(),
        });
        let id = queued(&app.admin, "serper", proposal).await;
        let seen = queue(&app, ADMIN).await;
        assert_eq!(seen["suggestions"][0]["query"]["text"], words);
        assert_eq!(decide(&app, ADMIN, &id, verdict).await.0, StatusCode::OK);
        let row: (String, Option<String>) =
            sqlx::query_as("SELECT status, decided_at FROM discovery_queries WHERE id = ?1")
                .bind(query_id)
                .fetch_one(&app.admin.pool)
                .await
                .unwrap();
        assert_eq!(row.0, expected);
        assert!(row.1.is_some());
    }
}
