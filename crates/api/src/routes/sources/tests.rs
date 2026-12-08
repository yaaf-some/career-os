use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};

use axum::{extract::Path, routing::get, Json, Router};
use serde_json::{json, Value};
use tokio::net::TcpListener;

use super::{filtered::add_filtered, presets::*, *};
use crate::{
    ai::MockAiProvider, config::AppConfig, db::init_pool,
    integrations::scanner::canonicalize_url_key, scanner::Scanner,
};

async fn fake_boards() -> (String, Arc<AtomicUsize>) {
    let fetches = Arc::new(AtomicUsize::new(0));
    let count = fetches.clone();
    let app = Router::new()
        .route(
            "/lever/exampleboard",
            get(|| async {
                Json(json!([
                    {
                        "id": "a",
                        "text": "Platform Engineer",
                        "hostedUrl": "https://jobs.lever.co/exampleboard/a",
                        "categories": { "location": "Remote, US" },
                        "workplaceType": "remote",
                        "createdAt": 1796083200000_i64,
                        "descriptionPlain": "Run the platform."
                    },
                    {
                        "id": "b",
                        "text": "Platform Engineer II",
                        "hostedUrl": "https://jobs.lever.co/exampleboard/b",
                        "categories": { "location": "Remote, US" },
                        "workplaceType": "remote",
                        "createdAt": 1796083200000_i64,
                        "descriptionPlain": "Run more platform."
                    },
                    {
                        "id": "c",
                        "text": "Account Executive",
                        "hostedUrl": "https://jobs.lever.co/exampleboard/c",
                        "categories": { "location": "Remote, US" },
                        "workplaceType": "remote",
                        "createdAt": 1796083200000_i64,
                        "descriptionPlain": "Sell things."
                    }
                ]))
            }),
        )
        .route(
            "/lever/two",
            get(|| async {
                Json(json!([
                    {
                        "id": "t1",
                        "text": "SRE",
                        "hostedUrl": "https://jobs.lever.co/two/t1",
                        "categories": { "location": "Remote, US" },
                        "workplaceType": "remote",
                        "createdAt": 1796083200000_i64,
                        "descriptionPlain": "Keep it up."
                    }
                ]))
            }),
        )
        .route(
            "/lever/exampleone/1",
            get(move || {
                let count = count.clone();
                async move {
                    count.fetch_add(1, Ordering::SeqCst);
                    Json(json!({
                        "text": "Seller",
                        "descriptionPlain": "Guarded text."
                    }))
                }
            }),
        );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://{addr}"), fetches)
}

async fn state() -> AppState {
    AppState::for_test(
        init_pool("sqlite::memory:").await.unwrap(),
        AppConfig {
            scheduler_enabled: false,
            data_dir: std::env::temp_dir().join("sources-tests-no-profile"),
            ..AppConfig::default()
        },
        Arc::new(MockAiProvider),
    )
}

async fn state_with_scanner(base: &str) -> AppState {
    let mut st = state().await;
    st.board_scanner = Scanner::local(base);
    st
}

async fn add(st: &AppState, company: &str, provider: &str, url: &str) -> SourceRecord {
    let req = CreateSourceRequest {
        company: company.into(),
        provider: provider.into(),
        careers_url: url.into(),
        board_id: None,
        enabled: None,
        notes: Some("keep me".into()),
        ashby_embed: None,
    };
    create_source(UserState(st.clone()), Json(req))
        .await
        .unwrap()
        .0
}

async fn patch(st: &AppState, id: &str, req: Value) -> Result<SourceRecord, AppError> {
    let req: UpdateSourceRequest = serde_json::from_value(req).unwrap();
    update_source(UserState(st.clone()), Path(id.into()), Json(req))
        .await
        .map(|r| r.0)
}

fn code(err: AppError) -> &'static str {
    err.status_and_code().1
}

#[tokio::test]
async fn edits_are_validated_and_a_new_address_forgets_old_results() {
    let st = state().await;
    let src = add(
        &st,
        "Example One",
        "ashby",
        "https://jobs.ashbyhq.com/exampleone",
    )
    .await;
    assert!(!src.ashby_embed, "the embed source is off by default");
    assert_eq!(
        src.board_url.as_deref(),
        Some("https://jobs.ashbyhq.com/exampleone")
    );
    record_scan(&st.pool, &src.id, Some("HTTP 404"), None)
        .await
        .unwrap();

    let on = patch(&st, &src.id, json!({ "ashby_embed": true }))
        .await
        .unwrap();
    assert!(on.ashby_embed);
    assert_eq!(
        on.last_error, None,
        "changing how it is read clears the error"
    );

    record_scan(&st.pool, &src.id, None, Some(ScanCounts::default()))
        .await
        .unwrap();
    let renamed = patch(
        &st,
        &src.id,
        json!({ "company": " Example Uno ", "enabled": false, "notes": "" }),
    )
    .await
    .unwrap();
    assert_eq!(renamed.company, "Example Uno");
    assert!(!renamed.enabled && renamed.ashby_embed);
    assert_eq!(renamed.notes, None);
    assert!(renamed.last_result.is_some() && renamed.last_scanned_at.is_some());

    let moved = patch(
        &st,
        &src.id,
        json!({ "provider": "lever", "careers_url": "https://jobs.lever.co/exampleone" }),
    )
    .await
    .unwrap();
    assert!(!moved.ashby_embed);
    assert_eq!(moved.last_result, None);
    assert_eq!(moved.last_scanned_at, None);

    for bad in [
        json!({ "company": "  " }),
        json!({ "careers_url": "javascript:alert(1)" }),
        json!({ "careers_url": "https://user:pw@example.com/jobs" }),
        json!({ "provider": "a b" }),
        json!({ "board_id": "../admin" }),
        json!({ "ashby_embed": true }),
    ] {
        let err = patch(&st, &src.id, bad.clone()).await.unwrap_err();
        assert_eq!(code(err), "BAD_REQUEST", "{bad}");
    }
    let err = patch(&st, "missing", json!({})).await.unwrap_err();
    assert_eq!(code(err), "NOT_FOUND");
}

#[tokio::test]
async fn an_old_unusual_source_can_still_be_paused() {
    let st = state().await;
    sqlx::query(
        "INSERT INTO sources (id, company, provider, careers_url, board_id, options_json)
         VALUES ('old', 'Example Old', 'Custom Thing', 'not a url', 'a b', 'not json')",
    )
    .execute(&st.pool)
    .await
    .unwrap();
    let out = patch(&st, "old", json!({ "enabled": false }))
        .await
        .unwrap();
    assert!(!out.enabled);
    assert_eq!(out.board_id.as_deref(), Some("a b"));
    assert_eq!(out.board_url, None);
}

#[tokio::test]
async fn deleting_a_source_keeps_its_jobs() {
    let st = state().await;
    let src = add(
        &st,
        "Example One",
        "lever",
        "https://jobs.lever.co/exampleone",
    )
    .await;
    sqlx::query(
        "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, source_id)
         VALUES ('j1', 'k1', 'https://jobs.example.com/1', 'Example One', 'Engineer', 'ats_board', ?1)",
    )
    .bind(&src.id)
    .execute(&st.pool)
    .await
    .unwrap();

    let out = delete_source(UserState(st.clone()), Path(src.id.clone()))
        .await
        .unwrap()
        .0;
    assert_eq!(out.jobs_kept, 1);
    let linked: Vec<(String, Option<String>)> = sqlx::query_as("SELECT id, source_id FROM jobs")
        .fetch_all(&st.pool)
        .await
        .unwrap();
    assert_eq!(linked, vec![("j1".to_string(), None)]);
    let err = delete_source(UserState(st), Path(src.id))
        .await
        .unwrap_err();
    assert_eq!(code(err), "NOT_FOUND");
}

#[tokio::test]
async fn scans_one_paused_source_and_counts_duplicates_and_filtered() {
    let (base, _) = fake_boards().await;
    let st = state_with_scanner(&base).await;
    let src = add(
        &st,
        "Example Board",
        "lever",
        "https://jobs.lever.co/exampleboard",
    )
    .await;
    let other = add(&st, "Example Two", "lever", "https://jobs.lever.co/two").await;
    patch(
        &st,
        &src.id,
        json!({ "board_id": "exampleboard", "enabled": false }),
    )
    .await
    .unwrap();

    let out = run_ats_scan(&st, Some(&src.id)).await.unwrap();
    assert_eq!((out.sources_scanned, out.items_ingested), (1, 2));

    let other_out = run_ats_scan(&st, Some(&other.id)).await.unwrap();
    assert_eq!(
        (other_out.sources_scanned, other_out.items_ingested),
        (1, 1)
    );

    // Re-scanning the paused source reports duplicates and keeps filtered counts.
    let out = run_ats_scan(&st, Some(&src.id)).await.unwrap();
    let expected = ScanCounts {
        fetched: 3,
        ingested: 0,
        duplicates: 2,
        filtered: 1,
    };
    assert_eq!(out.results[0].counts, expected);
    let saved = load_source(&st.pool, &src.id).await.unwrap();
    assert_eq!(saved.last_result, Some(expected));
    assert_eq!(saved.matched_count, 2);

    let err = run_ats_scan(&st, Some("missing")).await.unwrap_err();
    assert_eq!(code(err), "NOT_FOUND");
}

#[tokio::test]
async fn an_unreachable_scanner_is_recorded_on_the_run_and_the_source() {
    let st = state_with_scanner("http://127.0.0.1:9").await;
    let src = add(
        &st,
        "Example One",
        "lever",
        "https://jobs.lever.co/exampleone",
    )
    .await;
    let out = run_ats_scan(&st, Some(&src.id)).await.unwrap();
    assert_eq!(out.items_errored, 1);
    let saved = load_source(&st.pool, &src.id).await.unwrap();
    assert!(saved.last_error.is_some());
    assert!(saved.last_scanned_at.is_some());
    let status: String = sqlx::query_scalar("SELECT status FROM sync_runs")
        .fetch_one(&st.pool)
        .await
        .unwrap();
    assert_eq!(status, "failed");
}

async fn audit(st: &AppState, id: &str, url: &str, at: &str) {
    sqlx::query(
        "INSERT INTO filtered_audit (id, canonical_key, url, company, title, location, reason_code, source_type, created_at)
         VALUES (?1, ?2, ?3, 'example one', 'Seller', 'Remote', 'TITLE_NOT_TARGET', 'ats_board', ?4)",
    )
    .bind(id)
    .bind(canonicalize_url_key(url))
    .bind(url)
    .bind(at)
    .execute(&st.pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn adds_a_filtered_posting_once_with_a_guarded_description() {
    let (base, fetches) = fake_boards().await;
    let st = state_with_scanner(&base).await;
    let src = add(
        &st,
        "Example One",
        "lever",
        "https://jobs.lever.co/exampleone",
    )
    .await;
    let posting = "https://jobs.lever.co/exampleone/1";
    let tracked = format!("{posting}?utm_source=x");
    audit(&st, "f1", &tracked, "2026-11-01T00:00:00Z").await;
    audit(&st, "f2", posting, "2026-11-02T00:00:00Z").await;
    audit(&st, "bad", "javascript:alert(1)", "2026-11-03T00:00:00Z").await;

    let listed = list_sources(UserState(st.clone()))
        .await
        .unwrap()
        .0
        .filtered_audit;
    let ids: Vec<&str> = listed.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["bad", "f2"], "one row per posting, the latest");
    assert_eq!(listed[1].job_id, None);

    let first = add_filtered(UserState(st.clone()), Path("f2".into()))
        .await
        .unwrap()
        .0;
    assert!(first.created);
    // The same posting under a tracking URL is the same job.
    let again = add_filtered(UserState(st.clone()), Path("f1".into()))
        .await
        .unwrap()
        .0;
    assert!(!again.created);
    assert_eq!(again.job_id, first.job_id);

    let (status, source_id, jd): (String, Option<String>, Option<String>) =
        sqlx::query_as("SELECT triage_status, source_id, jd_text FROM jobs")
            .fetch_one(&st.pool)
            .await
            .unwrap();
    assert_eq!(status, "pending_scoring");
    assert_eq!(source_id, Some(src.id));
    assert_eq!(jd.as_deref(), Some("Guarded text."));
    assert_eq!(fetches.load(Ordering::SeqCst), 1);

    let listed = list_sources(UserState(st.clone()))
        .await
        .unwrap()
        .0
        .filtered_audit;
    assert_eq!(listed[1].job_id.as_deref(), Some(first.job_id.as_str()));

    let err = add_filtered(UserState(st.clone()), Path("bad".into()))
        .await
        .unwrap_err();
    assert_eq!(code(err), "BAD_REQUEST");
    let err = add_filtered(UserState(st), Path("missing".into()))
        .await
        .unwrap_err();
    assert_eq!(code(err), "NOT_FOUND");
}

#[tokio::test]
async fn search_presets_can_be_created_edited_and_deleted() {
    let st = state().await;
    let make = |label: &str, query: &str| {
        create_preset(
            UserState(st.clone()),
            Json(CreateSearchPresetRequest {
                label: label.into(),
                query: query.into(),
            }),
        )
    };
    let a = make(" Platform ", "platform engineer hiring")
        .await
        .unwrap()
        .0;
    assert_eq!(a.label, "Platform");
    let b = make("Second", "rust").await.unwrap().0;
    assert!(b.position > a.position);
    for (label, query) in [("", "x"), ("x", "  "), ("x", "a\nb")] {
        assert_eq!(code(make(label, query).await.unwrap_err()), "BAD_REQUEST");
    }
    assert!(make("x", &"q".repeat(501)).await.is_err());

    let edit = UpdateSearchPresetRequest {
        label: None,
        query: Some("site reliability".into()),
    };
    let edited = update_preset(UserState(st.clone()), Path(a.id.clone()), Json(edit))
        .await
        .unwrap()
        .0;
    assert_eq!(
        (edited.label.as_str(), edited.query.as_str()),
        ("Platform", "site reliability")
    );

    let _ = delete_preset(UserState(st.clone()), Path(a.id.clone()))
        .await
        .unwrap();
    let err = delete_preset(UserState(st.clone()), Path(a.id))
        .await
        .unwrap_err();
    assert_eq!(code(err), "NOT_FOUND");
    for _ in 0..49 {
        let _ = make("more", "q").await.unwrap();
    }
    assert_eq!(
        code(make("too many", "q").await.unwrap_err()),
        "BAD_REQUEST"
    );
    let listed = list_presets(UserState(st.clone())).await.unwrap().0.presets;
    assert_eq!(listed.len(), 50);
    assert_eq!(listed[0].id, b.id);
}
