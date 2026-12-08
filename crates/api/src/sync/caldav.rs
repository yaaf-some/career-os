//! Bidirectional Radicale CalDAV sync engine (`VEVENT` + `VTODO`).

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};
use utoipa::ToSchema;

use crate::{
    config::CaldavConfig,
    db::{new_id, now_iso},
    error::AppError,
    integrations::caldav::{
        ics::{
            default_alarms, parse_calendar_ics, render_event_ics, render_todo_ics, EventKind,
            EventSpec, ParsedEvent, ParsedTodo, TodoSpec, TodoStatusSpec,
        },
        CollectionKind, DeleteOutcome, PutOutcome,
    },
    state::AppState,
    sync::link::relink_caldav,
};

const CURSOR_EVENTS_CTAG: &str = "caldav_events_ctag";
const CURSOR_TODOS_CTAG: &str = "caldav_todos_ctag";

#[derive(Debug, Clone, Serialize, Deserialize, FromRow, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CaldavSyncRunRecord {
    pub id: String,
    pub status: String,
    pub events_pushed: i64,
    pub events_pulled: i64,
    pub events_pruned: i64,
    pub todos_pushed: i64,
    pub todos_pulled: i64,
    pub todos_completed: i64,
    pub error_message: Option<String>,
    pub started_at: String,
    pub finished_at: Option<String>,
}

#[derive(Debug, Default)]
struct SyncCounts {
    events_pushed: i64,
    events_pulled: i64,
    events_pruned: i64,
    todos_pushed: i64,
    todos_pulled: i64,
    todos_completed: i64,
    errors: Vec<String>,
}

#[derive(Debug, FromRow)]
struct DirtyEventRow {
    id: String,
    caldav_uid: Option<String>,
    caldav_href: Option<String>,
    caldav_etag: Option<String>,
    job_id: Option<String>,
    kind: String,
    title: String,
    starts_at: String,
    ends_at: String,
    location: Option<String>,
    notes: Option<String>,
    sync_state: String,
}

#[derive(Debug, FromRow)]
struct DirtyTodoRow {
    id: String,
    caldav_uid: String,
    caldav_href: Option<String>,
    caldav_etag: Option<String>,
    job_id: Option<String>,
    title: String,
    notes: Option<String>,
    due_at: Option<String>,
    status: String,
    completed_at: Option<String>,
    sync_state: String,
}

#[derive(Debug, FromRow)]
struct LocalEventMeta {
    id: String,
    caldav_uid: Option<String>,
    caldav_href: Option<String>,
    caldav_etag: Option<String>,
    sync_state: String,
    updated_at: Option<String>,
}

#[derive(Debug, FromRow)]
struct LocalTodoMeta {
    id: String,
    caldav_uid: String,
    caldav_href: Option<String>,
    caldav_etag: Option<String>,
    application_id: Option<String>,
    due_at: Option<String>,
    status: String,
    sync_state: String,
    local_updated_at: String,
}

fn parse_utc(raw: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(raw)
        .ok()
        .map(|dt| dt.with_timezone(&Utc))
}

fn build_event_spec(row: &DirtyEventRow, uid: &str, cfg: &CaldavConfig) -> Option<EventSpec> {
    let starts_at = parse_utc(&row.starts_at)?;
    let ends_at = parse_utc(&row.ends_at).unwrap_or(starts_at + chrono::Duration::minutes(30));
    Some(EventSpec {
        uid: uid.to_string(),
        kind: EventKind::from_db(&row.kind),
        job_id: row.job_id.clone(),
        title: row.title.clone(),
        starts_at,
        ends_at,
        location: row.location.clone(),
        notes: row.notes.clone(),
        alarms: default_alarms(&row.kind, cfg),
    })
}

fn build_todo_spec(row: &DirtyTodoRow, cfg: &CaldavConfig) -> TodoSpec {
    TodoSpec {
        uid: row.caldav_uid.clone(),
        job_id: row.job_id.clone(),
        title: row.title.clone(),
        due_at: row.due_at.as_deref().and_then(parse_utc),
        notes: row.notes.clone(),
        status: TodoStatusSpec::from_db(&row.status),
        completed_at: row.completed_at.as_deref().and_then(parse_utc),
        alarms: default_alarms("followup", cfg),
    }
}

/// Inserts or updates the active open `caldav_todos` row for an application's follow-up.
/// Passing `due_at: None` marks an existing pushed todo `'pending_delete'` (or removes an unpushed one).
pub async fn upsert_open_todo_for_followup(
    pool: &SqlitePool,
    app_id: &str,
    due_at: Option<&str>,
    title_override: Option<&str>,
    notes_override: Option<&str>,
) -> Result<Option<String>, AppError> {
    let now = now_iso();
    let existing: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT id, caldav_href FROM caldav_todos \
         WHERE application_id = ?1 AND status = 'needs_action' \
         ORDER BY created_at DESC LIMIT 1",
    )
    .bind(app_id)
    .fetch_optional(pool)
    .await?;

    match due_at {
        Some(due) => {
            if let Some((todo_id, _)) = existing {
                sqlx::query(
                    "UPDATE caldav_todos \
                     SET due_at = ?1, \
                         title = COALESCE(?2, title), \
                         notes = COALESCE(?3, notes), \
                         sync_state = 'pending_push', \
                         local_updated_at = ?4, \
                         updated_at = ?4 \
                     WHERE id = ?5",
                )
                .bind(due)
                .bind(title_override)
                .bind(notes_override)
                .bind(&now)
                .bind(&todo_id)
                .execute(pool)
                .await?;
                Ok(Some(todo_id))
            } else {
                let company: String = sqlx::query_scalar(
                    "SELECT j.company FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id = ?1",
                )
                .bind(app_id)
                .fetch_optional(pool)
                .await?
                .unwrap_or_else(|| "Application".to_string());
                let todo_id = new_id();
                let uid = format!("career-os-todo-{}", new_id());
                let title = title_override
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("{company}: Follow up"));
                sqlx::query(
                    "INSERT INTO caldav_todos (
                        id, caldav_uid, application_id, title, notes, due_at,
                        status, link_source, sync_state, local_updated_at, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'needs_action', 'auto', 'pending_push', ?7, ?7, ?7)",
                )
                .bind(&todo_id)
                .bind(&uid)
                .bind(app_id)
                .bind(&title)
                .bind(notes_override)
                .bind(due)
                .bind(&now)
                .execute(pool)
                .await?;
                Ok(Some(todo_id))
            }
        }
        None => {
            let Some((todo_id, href)) = existing else {
                return Ok(None);
            };
            if href.is_none() {
                sqlx::query("DELETE FROM caldav_todos WHERE id = ?1")
                    .bind(&todo_id)
                    .execute(pool)
                    .await?;
                Ok(None)
            } else {
                sqlx::query(
                    "UPDATE caldav_todos \
                     SET sync_state = 'pending_delete', local_updated_at = ?1, updated_at = ?1 \
                     WHERE id = ?2",
                )
                .bind(&now)
                .bind(&todo_id)
                .execute(pool)
                .await?;
                Ok(Some(todo_id))
            }
        }
    }
}

/// Marks the open `caldav_todos` row(s) for `app_id` completed and queued for push.
pub async fn complete_open_todo_for_followup(
    pool: &SqlitePool,
    app_id: &str,
    now: &str,
) -> Result<Vec<String>, AppError> {
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM caldav_todos WHERE application_id = ?1 AND status = 'needs_action'",
    )
    .bind(app_id)
    .fetch_all(pool)
    .await?;

    if !ids.is_empty() {
        sqlx::query(
            "UPDATE caldav_todos \
             SET status = 'completed', completed_at = ?1, sync_state = 'pending_push', \
                 local_updated_at = ?1, updated_at = ?1 \
             WHERE application_id = ?2 AND status = 'needs_action'",
        )
        .bind(now)
        .bind(app_id)
        .execute(pool)
        .await?;
    }
    Ok(ids)
}

/// Best-effort immediate push for a single `calendar_events` row; failures leave `pending_push`.
pub async fn push_event_best_effort(state: &AppState, event_id: &str) {
    if !state.caldav().is_configured() {
        return;
    }
    let row = match fetch_event_for_push(&state.pool, event_id).await {
        Ok(Some(r)) => r,
        Ok(None) => return,
        Err(err) => {
            tracing::warn!(event_id, error = %err, "failed reading event for CalDAV push");
            return;
        }
    };
    if let Err(err) = state
        .caldav()
        .ensure_collection(CollectionKind::Events)
        .await
    {
        tracing::warn!(event_id, error = %err, "Radicale unavailable; event queued for next sync");
        return;
    }
    if let Err(err) = push_event_row(state, &row).await {
        tracing::warn!(event_id, error = %err, "CalDAV event push deferred to next sync");
    }
}

type EventDeleteRow = (String, Option<String>, Option<String>, Option<String>);

/// Best-effort immediate delete for a `calendar_events` row; marks `'pending_delete'` on failure.
pub async fn delete_event_best_effort(state: &AppState, event_id: &str) -> Result<bool, AppError> {
    let row: Option<EventDeleteRow> = sqlx::query_as(
        "SELECT source, caldav_uid, caldav_href, caldav_etag FROM calendar_events WHERE id = ?1",
    )
    .bind(event_id)
    .fetch_optional(&state.pool)
    .await?;
    let Some((source, uid, href, etag)) = row else {
        return Ok(false);
    };

    if source != "caldav" || (href.is_none() && uid.is_none()) {
        sqlx::query("DELETE FROM calendar_events WHERE id = ?1")
            .bind(event_id)
            .execute(&state.pool)
            .await?;
        return Ok(true);
    }

    if state.caldav().is_configured() {
        if let Some(uid_ref) = uid.as_deref() {
            if let Ok(DeleteOutcome::Deleted) = state
                .caldav()
                .delete_ics(
                    CollectionKind::Events,
                    href.as_deref(),
                    uid_ref,
                    etag.as_deref(),
                )
                .await
            {
                sqlx::query("DELETE FROM calendar_events WHERE id = ?1")
                    .bind(event_id)
                    .execute(&state.pool)
                    .await?;
                return Ok(true);
            }
        }
    }

    sqlx::query(
        "UPDATE calendar_events SET sync_state = 'pending_delete', updated_at = ?1 WHERE id = ?2",
    )
    .bind(now_iso())
    .bind(event_id)
    .execute(&state.pool)
    .await?;
    Ok(true)
}

/// Best-effort immediate push or delete for a `caldav_todos` row; failures stay queued.
pub async fn push_or_delete_todo_best_effort(state: &AppState, todo_id: &str) {
    if !state.caldav().is_configured() {
        return;
    }
    let row = match fetch_todo_for_push(&state.pool, todo_id).await {
        Ok(Some(r)) => r,
        Ok(None) => return,
        Err(err) => {
            tracing::warn!(todo_id, error = %err, "failed reading todo for CalDAV push");
            return;
        }
    };
    if let Err(err) = state
        .caldav()
        .ensure_collection(CollectionKind::Todos)
        .await
    {
        tracing::warn!(todo_id, error = %err, "Radicale unavailable; todo queued for next sync");
        return;
    }
    if row.sync_state == "pending_delete" {
        if let Err(err) = delete_todo_row(state, &row).await {
            tracing::warn!(todo_id, error = %err, "CalDAV todo delete deferred to next sync");
        }
    } else if let Err(err) = push_todo_row(state, &row).await {
        tracing::warn!(todo_id, error = %err, "CalDAV todo push deferred to next sync");
    }
}

/// Runs a full bidirectional Radicale CalDAV sync and records the result in `caldav_sync_runs`.
pub async fn sync_caldav(state: &AppState) -> Result<CaldavSyncRunRecord, AppError> {
    // A login saved from the host (`career-os-api --set-caldav`) is written by
    // another process, so look at the saved settings before every run.
    state.reload_integrations().await?;
    if !state.caldav().is_configured() {
        return Err(AppError::ConflictCode(
            "CALDAV_NOT_CONFIGURED",
            "CalDAV is not configured; run scripts/rustical-init.sh, or set RADICALE_URL, RADICALE_USERNAME, and RADICALE_PASSWORD".into(),
        ));
    }
    let Ok(_guard) = state.caldav_sync_lock.try_lock() else {
        return Err(AppError::ConflictCode(
            "SYNC_IN_PROGRESS",
            "a CalDAV sync is already running".into(),
        ));
    };

    let run_id = new_id();
    sqlx::query("INSERT INTO caldav_sync_runs (id, status, started_at) VALUES (?1, 'running', ?2)")
        .bind(&run_id)
        .bind(now_iso())
        .execute(&state.pool)
        .await?;

    let mut counts = SyncCounts::default();
    let result = sync_caldav_inner(state, &mut counts).await;

    let (status, err_msg) = match result {
        Ok(()) if counts.errors.is_empty() => ("succeeded", None),
        Ok(()) => ("partial", Some(counts.errors.join("; "))),
        Err(err) => {
            let mut msgs = counts.errors.clone();
            msgs.push(err.to_string());
            ("failed", Some(msgs.join("; ")))
        }
    };

    sqlx::query(
        "UPDATE caldav_sync_runs \
         SET status = ?1, events_pushed = ?2, events_pulled = ?3, events_pruned = ?4, \
             todos_pushed = ?5, todos_pulled = ?6, todos_completed = ?7, \
             error_message = ?8, finished_at = ?9 \
         WHERE id = ?10",
    )
    .bind(status)
    .bind(counts.events_pushed)
    .bind(counts.events_pulled)
    .bind(counts.events_pruned)
    .bind(counts.todos_pushed)
    .bind(counts.todos_pulled)
    .bind(counts.todos_completed)
    .bind(err_msg)
    .bind(now_iso())
    .bind(&run_id)
    .execute(&state.pool)
    .await?;

    let run = sqlx::query_as::<_, CaldavSyncRunRecord>(
        "SELECT id, status, events_pushed, events_pulled, events_pruned, \
                todos_pushed, todos_pulled, todos_completed, error_message, \
                started_at, finished_at \
         FROM caldav_sync_runs WHERE id = ?1",
    )
    .bind(&run_id)
    .fetch_one(&state.pool)
    .await?;
    Ok(run)
}

/// RustiCal CalDAV: when the CalDAV server changes (Radicale to RustiCal, or a new
/// address or user), the saved hrefs, etags and change markers describe a
/// server that no longer holds them. Left alone, the first pull would read
/// "gone from the server" as "deleted" and drop local rows. Instead forget
/// them and queue every synced row to be pushed again. Returns true on a reset.
async fn reset_if_server_changed(state: &AppState) -> Result<bool, AppError> {
    const CURSOR_SERVER: &str = "caldav_server_fp";
    let fp = state.caldav().server_fingerprint();
    let stored = load_cursor(&state.pool, CURSOR_SERVER).await?;
    if stored.as_deref() == Some(fp.as_str()) {
        return Ok(false);
    }
    let known: i64 = sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM calendar_events WHERE source = 'caldav') \
              + (SELECT COUNT(*) FROM caldav_todos)",
    )
    .fetch_one(&state.pool)
    .await?;
    let reset = stored.is_some() || known > 0;
    if reset {
        let mut tx = state.pool.begin().await?;
        sqlx::query(
            "UPDATE calendar_events \
             SET caldav_href = NULL, caldav_etag = NULL, \
                 sync_state = CASE WHEN sync_state = 'synced' THEN 'pending_push' ELSE sync_state END \
             WHERE source = 'caldav'",
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE caldav_todos \
             SET caldav_href = NULL, caldav_etag = NULL, \
                 sync_state = CASE WHEN sync_state = 'synced' THEN 'pending_push' ELSE sync_state END",
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM sync_cursors WHERE cursor_key IN (?1, ?2)")
            .bind(CURSOR_EVENTS_CTAG)
            .bind(CURSOR_TODOS_CTAG)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        tracing::info!(
            "CalDAV server changed: queued every event and follow-up to be pushed again"
        );
    }
    save_cursor(&state.pool, CURSOR_SERVER, &fp).await?;
    Ok(reset)
}

async fn sync_caldav_inner(state: &AppState, counts: &mut SyncCounts) -> Result<(), AppError> {
    state.caldav().ensure_collections().await?;
    reset_if_server_changed(state).await?;
    backfill_missing_followup_todos(&state.pool).await?;

    let event_conflicts = flush_dirty_events(state, counts).await?;
    let todo_conflicts = flush_dirty_todos(state, counts).await?;

    pull_events(state, &event_conflicts, counts).await?;
    pull_todos(state, &todo_conflicts, counts).await?;

    relink_caldav(&state.pool).await?;
    populate_followups_for_newly_linked_todos(&state.pool).await?;

    Ok(())
}

async fn backfill_missing_followup_todos(pool: &SqlitePool) -> Result<(), AppError> {
    let missing: Vec<(String, String)> = sqlx::query_as(
        "SELECT a.id, a.next_followup_at \
         FROM applications a \
         JOIN jobs j ON j.id = a.job_id \
         WHERE a.next_followup_at IS NOT NULL \
           AND a.stage <> 'closed' \
           AND j.archived_at IS NULL \
           AND NOT EXISTS ( \
               SELECT 1 FROM caldav_todos t \
               WHERE t.application_id = a.id AND t.status = 'needs_action' \
           )",
    )
    .fetch_all(pool)
    .await?;

    for (app_id, due_at) in missing {
        upsert_open_todo_for_followup(pool, &app_id, Some(&due_at), None, None).await?;
    }
    Ok(())
}

async fn populate_followups_for_newly_linked_todos(pool: &SqlitePool) -> Result<(), AppError> {
    let candidates: Vec<(String, String)> = sqlx::query_as(
        "SELECT t.application_id, t.due_at \
         FROM caldav_todos t \
         JOIN applications a ON a.id = t.application_id \
         WHERE t.application_id IS NOT NULL \
           AND t.status = 'needs_action' \
           AND t.due_at IS NOT NULL \
           AND a.next_followup_at IS NULL",
    )
    .fetch_all(pool)
    .await?;
    let now = now_iso();
    for (app_id, due_at) in candidates {
        sqlx::query(
            "UPDATE applications SET next_followup_at = ?1, updated_at = ?2 \
             WHERE id = ?3 AND next_followup_at IS NULL",
        )
        .bind(&due_at)
        .bind(&now)
        .bind(&app_id)
        .execute(pool)
        .await?;
    }
    Ok(())
}

async fn fetch_event_for_push(
    pool: &SqlitePool,
    event_id: &str,
) -> Result<Option<DirtyEventRow>, AppError> {
    Ok(sqlx::query_as(
        "SELECT e.id, e.caldav_uid, e.caldav_href, e.caldav_etag, a.job_id, \
                e.kind, e.title, e.starts_at, e.ends_at, e.location, e.notes, e.sync_state \
         FROM calendar_events e \
         LEFT JOIN applications a ON a.id = e.application_id \
         WHERE e.id = ?1 AND e.source = 'caldav'",
    )
    .bind(event_id)
    .fetch_optional(pool)
    .await?)
}

async fn fetch_todo_for_push(
    pool: &SqlitePool,
    todo_id: &str,
) -> Result<Option<DirtyTodoRow>, AppError> {
    Ok(sqlx::query_as(
        "SELECT t.id, t.caldav_uid, t.caldav_href, t.caldav_etag, a.job_id, \
                t.title, t.notes, t.due_at, t.status, t.completed_at, t.sync_state \
         FROM caldav_todos t \
         LEFT JOIN applications a ON a.id = t.application_id \
         WHERE t.id = ?1",
    )
    .bind(todo_id)
    .fetch_optional(pool)
    .await?)
}

async fn push_event_row(state: &AppState, row: &DirtyEventRow) -> Result<PutOutcome, AppError> {
    let uid = match row.caldav_uid.as_deref() {
        Some(u) => u.to_string(),
        None => {
            let minted = format!("career-os-evt-{}", new_id());
            sqlx::query("UPDATE calendar_events SET caldav_uid = ?1 WHERE id = ?2")
                .bind(&minted)
                .bind(&row.id)
                .execute(&state.pool)
                .await?;
            minted
        }
    };
    let Some(spec) = build_event_spec(row, &uid, &state.integrations().caldav_cfg) else {
        return Err(AppError::BadRequest(format!(
            "invalid starts_at on calendar event {}",
            row.id
        )));
    };
    let ics = render_event_ics(&spec);
    let outcome = state
        .caldav()
        .put_ics(
            CollectionKind::Events,
            row.caldav_href.as_deref(),
            &uid,
            &ics,
            row.caldav_etag.as_deref(),
        )
        .await?;
    if let PutOutcome::Saved { href, etag } = &outcome {
        sqlx::query(
            "UPDATE calendar_events \
             SET caldav_uid = ?1, caldav_href = ?2, caldav_etag = ?3, sync_state = 'synced', updated_at = ?4 \
             WHERE id = ?5",
        )
        .bind(&uid)
        .bind(href)
        .bind(etag)
        .bind(now_iso())
        .bind(&row.id)
        .execute(&state.pool)
        .await?;
    }
    Ok(outcome)
}

async fn push_todo_row(state: &AppState, row: &DirtyTodoRow) -> Result<PutOutcome, AppError> {
    let spec = build_todo_spec(row, &state.integrations().caldav_cfg);
    let ics = render_todo_ics(&spec);
    let outcome = state
        .caldav()
        .put_ics(
            CollectionKind::Todos,
            row.caldav_href.as_deref(),
            &row.caldav_uid,
            &ics,
            row.caldav_etag.as_deref(),
        )
        .await?;
    if let PutOutcome::Saved { href, etag } = &outcome {
        sqlx::query(
            "UPDATE caldav_todos \
             SET caldav_href = ?1, caldav_etag = ?2, sync_state = 'synced', updated_at = ?3 \
             WHERE id = ?4",
        )
        .bind(href)
        .bind(etag)
        .bind(now_iso())
        .bind(&row.id)
        .execute(&state.pool)
        .await?;
    }
    Ok(outcome)
}

async fn delete_todo_row(state: &AppState, row: &DirtyTodoRow) -> Result<DeleteOutcome, AppError> {
    if row.caldav_href.is_none() {
        sqlx::query("DELETE FROM caldav_todos WHERE id = ?1")
            .bind(&row.id)
            .execute(&state.pool)
            .await?;
        return Ok(DeleteOutcome::Deleted);
    }
    let outcome = state
        .caldav()
        .delete_ics(
            CollectionKind::Todos,
            row.caldav_href.as_deref(),
            &row.caldav_uid,
            row.caldav_etag.as_deref(),
        )
        .await?;
    if outcome == DeleteOutcome::Deleted {
        sqlx::query("DELETE FROM caldav_todos WHERE id = ?1")
            .bind(&row.id)
            .execute(&state.pool)
            .await?;
    }
    Ok(outcome)
}

async fn flush_dirty_events(
    state: &AppState,
    counts: &mut SyncCounts,
) -> Result<HashSet<String>, AppError> {
    let rows: Vec<DirtyEventRow> = sqlx::query_as(
        "SELECT e.id, e.caldav_uid, e.caldav_href, e.caldav_etag, a.job_id, \
                e.kind, e.title, e.starts_at, e.ends_at, e.location, e.notes, e.sync_state \
         FROM calendar_events e \
         LEFT JOIN applications a ON a.id = e.application_id \
         WHERE e.source = 'caldav' AND e.sync_state IN ('pending_push', 'pending_delete')",
    )
    .fetch_all(&state.pool)
    .await?;

    let mut conflicts = HashSet::new();
    for row in rows {
        if row.sync_state == "pending_delete" {
            let Some(uid) = row.caldav_uid.as_deref() else {
                sqlx::query("DELETE FROM calendar_events WHERE id = ?1")
                    .bind(&row.id)
                    .execute(&state.pool)
                    .await?;
                counts.events_pushed += 1;
                continue;
            };
            match state
                .caldav()
                .delete_ics(
                    CollectionKind::Events,
                    row.caldav_href.as_deref(),
                    uid,
                    row.caldav_etag.as_deref(),
                )
                .await
            {
                Ok(DeleteOutcome::Deleted) => {
                    sqlx::query("DELETE FROM calendar_events WHERE id = ?1")
                        .bind(&row.id)
                        .execute(&state.pool)
                        .await?;
                    counts.events_pushed += 1;
                }
                Ok(DeleteOutcome::PreconditionFailed) => {
                    sqlx::query("UPDATE calendar_events SET sync_state = 'synced' WHERE id = ?1")
                        .bind(&row.id)
                        .execute(&state.pool)
                        .await?;
                    conflicts.insert(uid.to_string());
                }
                Err(err) => counts
                    .errors
                    .push(format!("event delete {}: {err}", row.id)),
            }
        } else {
            match push_event_row(state, &row).await {
                Ok(PutOutcome::Saved { .. }) => counts.events_pushed += 1,
                Ok(PutOutcome::PreconditionFailed) => {
                    if let Some(uid) = row.caldav_uid {
                        conflicts.insert(uid);
                    }
                }
                Err(err) => counts.errors.push(format!("event push {}: {err}", row.id)),
            }
        }
    }
    Ok(conflicts)
}

async fn flush_dirty_todos(
    state: &AppState,
    counts: &mut SyncCounts,
) -> Result<HashSet<String>, AppError> {
    let rows: Vec<DirtyTodoRow> = sqlx::query_as(
        "SELECT t.id, t.caldav_uid, t.caldav_href, t.caldav_etag, a.job_id, \
                t.title, t.notes, t.due_at, t.status, t.completed_at, t.sync_state \
         FROM caldav_todos t \
         LEFT JOIN applications a ON a.id = t.application_id \
         WHERE t.sync_state IN ('pending_push', 'pending_delete')",
    )
    .fetch_all(&state.pool)
    .await?;

    let mut conflicts = HashSet::new();
    for row in rows {
        if row.sync_state == "pending_delete" {
            match delete_todo_row(state, &row).await {
                Ok(DeleteOutcome::Deleted) => counts.todos_pushed += 1,
                Ok(DeleteOutcome::PreconditionFailed) => {
                    sqlx::query("UPDATE caldav_todos SET sync_state = 'synced' WHERE id = ?1")
                        .bind(&row.id)
                        .execute(&state.pool)
                        .await?;
                    conflicts.insert(row.caldav_uid);
                }
                Err(err) => counts.errors.push(format!("todo delete {}: {err}", row.id)),
            }
        } else {
            match push_todo_row(state, &row).await {
                Ok(PutOutcome::Saved { .. }) => counts.todos_pushed += 1,
                Ok(PutOutcome::PreconditionFailed) => {
                    conflicts.insert(row.caldav_uid);
                }
                Err(err) => counts.errors.push(format!("todo push {}: {err}", row.id)),
            }
        }
    }
    Ok(conflicts)
}

async fn load_cursor(pool: &SqlitePool, key: &str) -> Result<Option<String>, AppError> {
    Ok(
        sqlx::query_scalar("SELECT cursor_value FROM sync_cursors WHERE cursor_key = ?1")
            .bind(key)
            .fetch_optional(pool)
            .await?,
    )
}

async fn save_cursor(pool: &SqlitePool, key: &str, value: &str) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO sync_cursors (cursor_key, cursor_value, updated_at) VALUES (?1, ?2, ?3) \
         ON CONFLICT(cursor_key) DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at",
    )
    .bind(key)
    .bind(value)
    .bind(now_iso())
    .execute(pool)
    .await?;
    Ok(())
}

async fn pull_events(
    state: &AppState,
    conflicts: &HashSet<String>,
    counts: &mut SyncCounts,
) -> Result<(), AppError> {
    let remote_ctag = state.caldav().get_ctag(CollectionKind::Events).await?;
    let stored_ctag = load_cursor(&state.pool, CURSOR_EVENTS_CTAG).await?;
    let missing_etags: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM calendar_events WHERE source = 'caldav' AND caldav_etag IS NULL",
    )
    .fetch_one(&state.pool)
    .await?;

    if conflicts.is_empty()
        && missing_etags == 0
        && remote_ctag.is_some()
        && remote_ctag == stored_ctag
    {
        return Ok(());
    }

    let remote_refs = state.caldav().list_etags(CollectionKind::Events).await?;
    let local_rows: Vec<LocalEventMeta> = sqlx::query_as(
        "SELECT id, caldav_uid, caldav_href, caldav_etag, sync_state, updated_at \
         FROM calendar_events WHERE source = 'caldav'",
    )
    .fetch_all(&state.pool)
    .await?;

    let mut by_href: HashMap<String, &LocalEventMeta> = HashMap::new();
    for row in &local_rows {
        if let Some(href) = &row.caldav_href {
            by_href.insert(href.clone(), row);
        }
    }

    let mut to_fetch = Vec::new();
    let mut remote_hrefs = HashSet::with_capacity(remote_refs.len());
    let mut ref_etags: HashMap<String, String> = HashMap::with_capacity(remote_refs.len());
    for item in &remote_refs {
        remote_hrefs.insert(item.href.clone());
        ref_etags.insert(item.href.clone(), item.etag.clone());
        let needs_fetch = match by_href.get(&item.href) {
            Some(local) => {
                local.caldav_etag.as_deref() != Some(item.etag.as_str())
                    || local
                        .caldav_uid
                        .as_deref()
                        .is_some_and(|u| conflicts.contains(u))
            }
            None => true,
        };
        if needs_fetch {
            to_fetch.push(item.href.clone());
        }
    }

    let objects = state
        .caldav()
        .fetch_multiget(CollectionKind::Events, &to_fetch)
        .await?;
    for obj in objects {
        let parsed = match parse_calendar_ics(&obj.calendar_data) {
            Ok(p) => p,
            Err(err) => {
                counts
                    .errors
                    .push(format!("parse event {}: {err}", obj.href));
                continue;
            }
        };
        let etag = obj.etag.or_else(|| ref_etags.get(&obj.href).cloned());
        for evt in parsed.events {
            apply_remote_event(state, &obj.href, etag.as_deref(), &evt, counts).await?;
        }
    }

    for local in &local_rows {
        if local.sync_state == "synced" {
            if let Some(href) = &local.caldav_href {
                if !remote_hrefs.contains(href) {
                    sqlx::query("DELETE FROM calendar_events WHERE id = ?1")
                        .bind(&local.id)
                        .execute(&state.pool)
                        .await?;
                    counts.events_pruned += 1;
                }
            }
        }
    }

    if let Some(ctag) = remote_ctag {
        save_cursor(&state.pool, CURSOR_EVENTS_CTAG, &ctag).await?;
    }
    Ok(())
}

async fn apply_remote_event(
    state: &AppState,
    href: &str,
    etag: Option<&str>,
    evt: &ParsedEvent,
    counts: &mut SyncCounts,
) -> Result<(), AppError> {
    if evt.cancelled {
        let res =
            sqlx::query("DELETE FROM calendar_events WHERE caldav_uid = ?1 AND source = 'caldav'")
                .bind(&evt.uid)
                .execute(&state.pool)
                .await?;
        counts.events_pruned += res.rows_affected() as i64;
        return Ok(());
    }

    let existing: Option<LocalEventMeta> = sqlx::query_as(
        "SELECT id, caldav_uid, caldav_href, caldav_etag, sync_state, updated_at \
         FROM calendar_events WHERE caldav_uid = ?1",
    )
    .bind(&evt.uid)
    .fetch_optional(&state.pool)
    .await?;

    if let Some(local) = &existing {
        if local.sync_state == "pending_push"
            && local_wins(local.updated_at.as_deref(), evt.last_modified.as_deref())
        {
            sqlx::query(
                "UPDATE calendar_events SET caldav_href = ?1, caldav_etag = ?2 WHERE id = ?3",
            )
            .bind(href)
            .bind(etag)
            .bind(&local.id)
            .execute(&state.pool)
            .await?;
            if let Ok(Some(dirty)) = fetch_event_for_push(&state.pool, &local.id).await {
                if let Ok(PutOutcome::Saved { .. }) = push_event_row(state, &dirty).await {
                    counts.events_pushed += 1;
                }
            }
            return Ok(());
        }
    }

    let gcal_id = format!("caldav:{}", evt.uid);
    let now = now_iso();
    sqlx::query(
        r#"
        INSERT INTO calendar_events (
            id, gcal_event_id, caldav_uid, caldav_href, caldav_etag,
            kind, title, starts_at, ends_at, location, notes,
            source, sync_state, created_at, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'caldav', 'synced', ?12, ?12)
        ON CONFLICT(gcal_event_id) DO UPDATE SET
            caldav_uid = excluded.caldav_uid,
            caldav_href = excluded.caldav_href,
            caldav_etag = excluded.caldav_etag,
            kind = excluded.kind,
            title = excluded.title,
            starts_at = excluded.starts_at,
            ends_at = excluded.ends_at,
            location = excluded.location,
            notes = excluded.notes,
            source = 'caldav',
            sync_state = 'synced',
            updated_at = excluded.updated_at
        "#,
    )
    .bind(new_id())
    .bind(&gcal_id)
    .bind(&evt.uid)
    .bind(href)
    .bind(etag)
    .bind(evt.kind.as_str())
    .bind(&evt.title)
    .bind(&evt.starts_at)
    .bind(&evt.ends_at)
    .bind(&evt.location)
    .bind(&evt.notes)
    .bind(&now)
    .execute(&state.pool)
    .await?;

    counts.events_pulled += 1;
    Ok(())
}

async fn pull_todos(
    state: &AppState,
    conflicts: &HashSet<String>,
    counts: &mut SyncCounts,
) -> Result<(), AppError> {
    let remote_ctag = state.caldav().get_ctag(CollectionKind::Todos).await?;
    let stored_ctag = load_cursor(&state.pool, CURSOR_TODOS_CTAG).await?;
    let missing_etags: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM caldav_todos WHERE caldav_etag IS NULL")
            .fetch_one(&state.pool)
            .await?;

    if conflicts.is_empty()
        && missing_etags == 0
        && remote_ctag.is_some()
        && remote_ctag == stored_ctag
    {
        return Ok(());
    }

    let remote_refs = state.caldav().list_etags(CollectionKind::Todos).await?;
    let local_rows: Vec<LocalTodoMeta> = sqlx::query_as(
        "SELECT id, caldav_uid, caldav_href, caldav_etag, application_id, \
                due_at, status, sync_state, local_updated_at \
         FROM caldav_todos",
    )
    .fetch_all(&state.pool)
    .await?;

    let mut by_href: HashMap<String, &LocalTodoMeta> = HashMap::new();
    for row in &local_rows {
        if let Some(href) = &row.caldav_href {
            by_href.insert(href.clone(), row);
        }
    }

    let mut to_fetch = Vec::new();
    let mut remote_hrefs = HashSet::with_capacity(remote_refs.len());
    let mut ref_etags: HashMap<String, String> = HashMap::with_capacity(remote_refs.len());
    for item in &remote_refs {
        remote_hrefs.insert(item.href.clone());
        ref_etags.insert(item.href.clone(), item.etag.clone());
        let needs_fetch = match by_href.get(&item.href) {
            Some(local) => {
                local.caldav_etag.as_deref() != Some(item.etag.as_str())
                    || conflicts.contains(&local.caldav_uid)
            }
            None => true,
        };
        if needs_fetch {
            to_fetch.push(item.href.clone());
        }
    }

    let objects = state
        .caldav()
        .fetch_multiget(CollectionKind::Todos, &to_fetch)
        .await?;
    for obj in objects {
        let parsed = match parse_calendar_ics(&obj.calendar_data) {
            Ok(p) => p,
            Err(err) => {
                counts
                    .errors
                    .push(format!("parse todo {}: {err}", obj.href));
                continue;
            }
        };
        let etag = obj.etag.or_else(|| ref_etags.get(&obj.href).cloned());
        for todo in parsed.todos {
            apply_remote_todo(state, &obj.href, etag.as_deref(), &todo, counts).await?;
        }
    }

    for local in &local_rows {
        if local.sync_state == "synced" {
            if let Some(href) = &local.caldav_href {
                if !remote_hrefs.contains(href) {
                    if local.status == "needs_action" {
                        if let Some(app_id) = &local.application_id {
                            clear_matching_followup(&state.pool, app_id, local.due_at.as_deref())
                                .await?;
                        }
                    }
                    sqlx::query("DELETE FROM caldav_todos WHERE id = ?1")
                        .bind(&local.id)
                        .execute(&state.pool)
                        .await?;
                }
            }
        }
    }

    if let Some(ctag) = remote_ctag {
        save_cursor(&state.pool, CURSOR_TODOS_CTAG, &ctag).await?;
    }
    Ok(())
}

async fn apply_remote_todo(
    state: &AppState,
    href: &str,
    etag: Option<&str>,
    todo: &ParsedTodo,
    counts: &mut SyncCounts,
) -> Result<(), AppError> {
    let existing: Option<LocalTodoMeta> = sqlx::query_as(
        "SELECT id, caldav_uid, caldav_href, caldav_etag, application_id, \
                due_at, status, sync_state, local_updated_at \
         FROM caldav_todos WHERE caldav_uid = ?1",
    )
    .bind(&todo.uid)
    .fetch_optional(&state.pool)
    .await?;

    if let Some(local) = &existing {
        let remote_completed = todo.status == TodoStatusSpec::Completed;
        let local_completed = local.status == "completed";
        if local.sync_state == "pending_push"
            && !remote_completed
            && (local_completed
                || local_wins(Some(&local.local_updated_at), todo.last_modified.as_deref()))
        {
            sqlx::query("UPDATE caldav_todos SET caldav_href = ?1, caldav_etag = ?2 WHERE id = ?3")
                .bind(href)
                .bind(etag)
                .bind(&local.id)
                .execute(&state.pool)
                .await?;
            if let Ok(Some(dirty)) = fetch_todo_for_push(&state.pool, &local.id).await {
                if let Ok(PutOutcome::Saved { .. }) = push_todo_row(state, &dirty).await {
                    counts.todos_pushed += 1;
                }
            }
            return Ok(());
        }
    }

    let now = now_iso();
    let was_open = existing
        .as_ref()
        .is_some_and(|l| l.status == "needs_action");
    let old_due = existing.as_ref().and_then(|l| l.due_at.clone());
    let app_id = existing.as_ref().and_then(|l| l.application_id.clone());

    sqlx::query(
        r#"
        INSERT INTO caldav_todos (
            id, caldav_uid, caldav_href, caldav_etag, title, notes, due_at,
            status, completed_at, link_source, sync_state, remote_modified_at,
            local_updated_at, created_at, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'auto', 'synced', ?10, ?11, ?11, ?11)
        ON CONFLICT(caldav_uid) DO UPDATE SET
            caldav_href = excluded.caldav_href,
            caldav_etag = excluded.caldav_etag,
            title = excluded.title,
            notes = excluded.notes,
            due_at = excluded.due_at,
            status = excluded.status,
            completed_at = excluded.completed_at,
            sync_state = 'synced',
            remote_modified_at = excluded.remote_modified_at,
            updated_at = excluded.updated_at
        "#,
    )
    .bind(new_id())
    .bind(&todo.uid)
    .bind(href)
    .bind(etag)
    .bind(&todo.title)
    .bind(&todo.notes)
    .bind(&todo.due_at)
    .bind(todo.status.as_db_str())
    .bind(&todo.completed_at)
    .bind(&todo.last_modified)
    .bind(&now)
    .execute(&state.pool)
    .await?;

    if let Some(app_id) = app_id {
        if was_open && todo.status == TodoStatusSpec::Completed {
            reconcile_remote_completion(&state.pool, &app_id, old_due.as_deref(), &now).await?;
            counts.todos_completed += 1;
        } else if todo.status == TodoStatusSpec::NeedsAction {
            match (&todo.due_at, &old_due) {
                (Some(new_due), _) => {
                    sqlx::query(
                        "UPDATE applications SET next_followup_at = ?1, updated_at = ?2 WHERE id = ?3",
                    )
                    .bind(new_due)
                    .bind(&now)
                    .bind(&app_id)
                    .execute(&state.pool)
                    .await?;
                }
                (None, Some(prev)) => {
                    clear_matching_followup(&state.pool, &app_id, Some(prev)).await?;
                }
                (None, None) => {}
            }
        }
    }

    counts.todos_pulled += 1;
    Ok(())
}

async fn clear_matching_followup(
    pool: &SqlitePool,
    app_id: &str,
    expected_due: Option<&str>,
) -> Result<(), AppError> {
    let now = now_iso();
    match expected_due {
        Some(due) => {
            sqlx::query(
                "UPDATE applications SET next_followup_at = NULL, updated_at = ?1 \
                 WHERE id = ?2 AND next_followup_at IS NOT NULL \
                   AND julianday(next_followup_at) = julianday(?3)",
            )
            .bind(&now)
            .bind(app_id)
            .bind(due)
            .execute(pool)
            .await?;
        }
        None => {
            sqlx::query(
                "UPDATE applications SET next_followup_at = NULL, updated_at = ?1 WHERE id = ?2",
            )
            .bind(&now)
            .bind(app_id)
            .execute(pool)
            .await?;
        }
    }
    Ok(())
}

async fn reconcile_remote_completion(
    pool: &SqlitePool,
    app_id: &str,
    expected_due: Option<&str>,
    now: &str,
) -> Result<(), AppError> {
    let row: Option<(String, Option<String>)> =
        sqlx::query_as("SELECT job_id, next_followup_at FROM applications WHERE id = ?1")
            .bind(app_id)
            .fetch_optional(pool)
            .await?;
    let Some((job_id, current_due)) = row else {
        return Ok(());
    };
    let should_clear = match (current_due.as_deref(), expected_due) {
        (Some(cur), Some(exp)) => same_instant(pool, cur, exp).await?,
        (Some(_), None) => true,
        (None, _) => false,
    };

    if should_clear {
        sqlx::query(
            "UPDATE applications \
             SET next_followup_at = NULL, followup_count = followup_count + 1, updated_at = ?1 \
             WHERE id = ?2",
        )
        .bind(now)
        .bind(app_id)
        .execute(pool)
        .await?;
    } else {
        sqlx::query(
            "UPDATE applications SET followup_count = followup_count + 1, updated_at = ?1 WHERE id = ?2",
        )
        .bind(now)
        .bind(app_id)
        .execute(pool)
        .await?;
    }

    sqlx::query(
        "INSERT INTO job_events (id, job_id, kind, from_value, to_value, created_at) \
         VALUES (?1, ?2, 'followup', ?3, 'done', ?4)",
    )
    .bind(new_id())
    .bind(&job_id)
    .bind(current_due.or_else(|| expected_due.map(str::to_string)))
    .bind(now)
    .execute(pool)
    .await?;
    Ok(())
}

async fn same_instant(pool: &SqlitePool, a: &str, b: &str) -> Result<bool, AppError> {
    if let (Some(da), Some(db)) = (parse_utc(a), parse_utc(b)) {
        return Ok(da.timestamp() == db.timestamp());
    }
    let equal: i64 = sqlx::query_scalar("SELECT julianday(?1) = julianday(?2)")
        .bind(a)
        .bind(b)
        .fetch_one(pool)
        .await?;
    Ok(equal == 1)
}

fn local_wins(local_ts: Option<&str>, remote_ts: Option<&str>) -> bool {
    match (local_ts.and_then(parse_utc), remote_ts.and_then(parse_utc)) {
        (Some(l), Some(r)) => l > r,
        (Some(_), None) => true,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::{
        body::Bytes,
        extract::{Request, State},
        http::{HeaderMap, StatusCode},
        response::{IntoResponse, Response},
        Router,
    };
    use tokio::net::TcpListener;

    use super::*;
    use crate::{
        ai::MockAiProvider,
        config::{AppConfig, CaldavConfig},
        db::init_pool,
        integrations::caldav::CaldavClient,
    };

    #[derive(Default)]
    struct MockRadicale {
        collections: HashMap<String, String>,
        items: HashMap<String, (String, String)>,
        ctag_seq: u64,
        multiget_calls: usize,
        fail_requests: bool,
    }

    async fn mock_radicale(
        State(st): State<Arc<Mutex<MockRadicale>>>,
        headers: HeaderMap,
        req: Request,
    ) -> Response {
        let method = req.method().as_str().to_string();
        let path = req.uri().path().to_string();
        let bytes: Bytes = axum::body::to_bytes(req.into_body(), 1024 * 1024)
            .await
            .unwrap_or_default();
        let body = String::from_utf8_lossy(&bytes).to_string();

        let mut s = st.lock().unwrap();
        if s.fail_requests {
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        }
        match method.as_str() {
            "PROPFIND" => {
                if !s.collections.contains_key(&path) {
                    return StatusCode::NOT_FOUND.into_response();
                }
                let depth = headers
                    .get("depth")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("0");
                if depth == "0" {
                    let comp = s.collections.get(&path).cloned().unwrap_or_default();
                    let ctag = format!("\"ctag-{}\"", s.ctag_seq);
                    let xml = format!(
                        r#"<?xml version="1.0"?><multistatus xmlns="DAV:" xmlns:CS="http://calendarserver.org/ns/" xmlns:C="urn:ietf:params:xml:ns:caldav"><response><href>{path}</href><propstat><prop><CS:getctag>{ctag}</CS:getctag><C:supported-calendar-component-set><C:comp name="{comp}"/></C:supported-calendar-component-set></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>"#
                    );
                    (StatusCode::MULTI_STATUS, xml).into_response()
                } else {
                    let mut responses = String::new();
                    for (href, (etag, _)) in &s.items {
                        if href.starts_with(&path) {
                            responses.push_str(&format!(
                                "<response><href>{href}</href><propstat><prop><getetag>{etag}</getetag></prop><status>HTTP/1.1 200 OK</status></propstat></response>"
                            ));
                        }
                    }
                    (
                        StatusCode::MULTI_STATUS,
                        format!(r#"<?xml version="1.0"?><multistatus xmlns="DAV:">{responses}</multistatus>"#),
                    )
                        .into_response()
                }
            }
            "MKCALENDAR" => {
                let comp = if body.contains("VTODO") {
                    "VTODO"
                } else {
                    "VEVENT"
                };
                s.collections.insert(path, comp.into());
                s.ctag_seq += 1;
                StatusCode::CREATED.into_response()
            }
            "PUT" => {
                if let Some(expected) = headers.get("if-match").and_then(|v| v.to_str().ok()) {
                    if s.items.get(&path).map(|(e, _)| e.as_str()) != Some(expected) {
                        return StatusCode::PRECONDITION_FAILED.into_response();
                    }
                }
                s.ctag_seq += 1;
                let etag = format!("\"etag-{}\"", s.ctag_seq);
                s.items.insert(path, (etag.clone(), body));
                ([(axum::http::header::ETAG, etag)], StatusCode::CREATED).into_response()
            }
            "REPORT" => {
                s.multiget_calls += 1;
                let mut responses = String::new();
                for (href, (etag, data)) in &s.items {
                    if body.contains(href) {
                        responses.push_str(&format!(
                            "<response><href>{href}</href><propstat><prop><getetag>{etag}</getetag><C:calendar-data>{data}</C:calendar-data></prop><status>HTTP/1.1 200 OK</status></propstat></response>"
                        ));
                    }
                }
                (
                    StatusCode::MULTI_STATUS,
                    format!(r#"<?xml version="1.0"?><multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">{responses}</multistatus>"#),
                )
                    .into_response()
            }
            "DELETE" => {
                if let Some(expected) = headers.get("if-match").and_then(|v| v.to_str().ok()) {
                    if s.items.get(&path).map(|(e, _)| e.as_str()) != Some(expected) {
                        return StatusCode::PRECONDITION_FAILED.into_response();
                    }
                }
                s.ctag_seq += 1;
                if s.items.remove(&path).is_some() {
                    StatusCode::NO_CONTENT.into_response()
                } else {
                    StatusCode::NOT_FOUND.into_response()
                }
            }
            _ => StatusCode::METHOD_NOT_ALLOWED.into_response(),
        }
    }

    async fn setup() -> (AppState, Arc<Mutex<MockRadicale>>) {
        let mock = Arc::new(Mutex::new(MockRadicale::default()));
        let app = Router::new()
            .fallback(mock_radicale)
            .with_state(mock.clone());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let pool = init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO jobs (id, canonical_key, url, company, title, source_type, triage_status) VALUES
             ('job-1','k1','https://acme.example/1','Acme','Platform Engineer','manual','shortlisted')",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO applications (id, job_id, stage, next_followup_at, updated_at) VALUES
             ('app-1','job-1','applied','2026-12-15T17:00:00Z','2026-12-01T10:00:00Z')",
        )
        .execute(&pool)
        .await
        .unwrap();
        // Legacy Google Calendar row must never be pruned by CalDAV sync.
        sqlx::query(
            "INSERT INTO calendar_events (id, gcal_event_id, application_id, kind, title, starts_at, ends_at, source) VALUES
             ('legacy-1','gcal-old','app-1','interview','Legacy GCal Interview','2026-12-20T10:00:00Z','2026-12-20T11:00:00Z','gcal')",
        )
        .execute(&pool)
        .await
        .unwrap();

        let caldav_cfg = CaldavConfig {
            url: Some(format!("http://{addr}")),
            username: Some("demo_user".into()),
            password: Some("secret".into()),
            ..CaldavConfig::default()
        };
        let cfg = AppConfig {
            caldav: caldav_cfg.clone(),
            scheduler_enabled: false,
            ..AppConfig::default()
        };
        let state = AppState::for_test(pool, cfg, Arc::new(MockAiProvider));
        state
            .live
            .update(|set| set.caldav = CaldavClient::from_config(&caldav_cfg));
        (state, mock)
    }

    #[tokio::test]
    async fn unconfigured_sync_returns_409_and_offline_writes_recover_on_sync() {
        let (state, mock) = setup().await;
        let unconfigured = AppState::for_test(
            state.pool.clone(),
            AppConfig::default(),
            Arc::new(MockAiProvider),
        );
        let err = sync_caldav(&unconfigured).await.unwrap_err();
        assert_eq!(err.status_and_code().1, "CALDAV_NOT_CONFIGURED");

        // Offline while Radicale is down: best-effort push leaves pending_push.
        mock.lock().unwrap().fail_requests = true;
        sqlx::query(
            "INSERT INTO calendar_events (id, gcal_event_id, caldav_uid, application_id, kind, title, starts_at, ends_at, source, sync_state, updated_at)
             VALUES ('evt-1','caldav:career-os-evt-1','career-os-evt-1','app-1','interview','Acme Tech Screen','2026-12-10T15:00:00Z','2026-12-10T15:30:00Z','caldav','pending_push','2026-12-01T10:00:00Z')",
        )
        .execute(&state.pool)
        .await
        .unwrap();
        push_event_best_effort(&state, "evt-1").await;
        let sync_state: String =
            sqlx::query_scalar("SELECT sync_state FROM calendar_events WHERE id = 'evt-1'")
                .fetch_one(&state.pool)
                .await
                .unwrap();
        assert_eq!(sync_state, "pending_push");

        // Radicale comes back: sync flushes event + backfills & pushes open follow-up todo.
        mock.lock().unwrap().fail_requests = false;
        let run = sync_caldav(&state).await.unwrap();
        assert_eq!(run.status, "succeeded");
        assert_eq!(run.events_pushed, 1);
        assert_eq!(run.todos_pushed, 1);

        // Second immediate sync hits ctag cache and issues zero REPORT multigets.
        let before_multiget = mock.lock().unwrap().multiget_calls;
        let run2 = sync_caldav(&state).await.unwrap();
        assert_eq!(run2.status, "succeeded");
        assert_eq!(run2.events_pulled, 0);
        assert_eq!(run2.todos_pulled, 0);
        assert_eq!(mock.lock().unwrap().multiget_calls, before_multiget);
        state
            .live
            .update(|set| set.caldav = CaldavClient::new_unconfigured());
    }

    #[tokio::test]
    async fn pulls_remote_events_completes_todos_handles_412_and_preserves_gcal() {
        let (state, mock) = setup().await;
        // Initial sync creates collections and pushes the backfilled follow-up VTODO.
        let run1 = sync_caldav(&state).await.unwrap();
        assert_eq!(run1.todos_pushed, 1);

        // External Apple Calendar event added directly to Radicale with TZID, plus mark VTODO COMPLETED remotely.
        {
            let mut m = mock.lock().unwrap();
            m.ctag_seq += 1;
            m.items.insert(
                "/demo_user/interviews/apple-evt-1.ics".into(),
                (
                    "\"apple-etag-1\"".into(),
                    concat!(
                        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Apple//EN\r\n",
                        "BEGIN:VEVENT\r\nUID:apple-evt-1\r\n",
                        "SUMMARY:Acme Final Onsite\r\n",
                        "DTSTART;TZID=America/New_York:20261218T100000\r\n",
                        "DTEND;TZID=America/New_York:20261218T110000\r\n",
                        "LOCATION:HQ Room 4\r\n",
                        "END:VEVENT\r\nEND:VCALENDAR\r\n"
                    )
                    .into(),
                ),
            );
            let todo_href = m
                .items
                .keys()
                .find(|k| k.starts_with("/demo_user/followups/"))
                .unwrap()
                .clone();
            let todo_uid = todo_href
                .rsplit('/')
                .next()
                .unwrap()
                .trim_end_matches(".ics")
                .to_string();
            m.items.insert(
                todo_href,
                (
                    "\"todo-etag-completed\"".into(),
                    format!(
                        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Apple//EN\r\nBEGIN:VTODO\r\nUID:{todo_uid}\r\nSUMMARY:Acme: Follow up\r\nDUE:20261215T170000Z\r\nSTATUS:COMPLETED\r\nCOMPLETED:20261216T090000Z\r\nLAST-MODIFIED:20261216T090000Z\r\nEND:VTODO\r\nEND:VCALENDAR\r\n"
                    ),
                ),
            );
        }

        let run2 = sync_caldav(&state).await.unwrap();
        assert_eq!(run2.status, "succeeded");
        assert_eq!(run2.events_pulled, 1);
        assert_eq!(run2.todos_pulled, 1);
        assert_eq!(run2.todos_completed, 1);

        // External event was normalized to UTC, kept location, and auto-linked to Acme (`app-1`).
        let (app_id, starts_at, location): (Option<String>, String, Option<String>) =
            sqlx::query_as(
                "SELECT application_id, starts_at, location FROM calendar_events WHERE caldav_uid = 'apple-evt-1'",
            )
            .fetch_one(&state.pool)
            .await
            .unwrap();
        assert_eq!(app_id.as_deref(), Some("app-1"));
        assert_eq!(starts_at, "2026-12-18T15:00:00Z");
        assert_eq!(location.as_deref(), Some("HQ Room 4"));

        // Follow-up completion cleared next_followup_at, bumped followup_count, and logged job_event.
        let (next_fu, fu_count): (Option<String>, i64) = sqlx::query_as(
            "SELECT next_followup_at, followup_count FROM applications WHERE id = 'app-1'",
        )
        .fetch_one(&state.pool)
        .await
        .unwrap();
        assert_eq!(next_fu, None);
        assert_eq!(fu_count, 1);
        let ev_count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM job_events WHERE job_id = 'job-1' AND kind = 'followup' AND to_value = 'done'",
        )
        .fetch_one(&state.pool)
        .await
        .unwrap();
        assert_eq!(ev_count, 1);

        // Simulate 412 conflict: remote deletes apple-evt-1 while legacy-1 ('gcal') stays untouched.
        {
            let mut m = mock.lock().unwrap();
            m.ctag_seq += 1;
            m.items.remove("/demo_user/interviews/apple-evt-1.ics");
        }
        let run3 = sync_caldav(&state).await.unwrap();
        assert_eq!(run3.events_pruned, 1);
        let remaining: Vec<String> =
            sqlx::query_scalar("SELECT id FROM calendar_events ORDER BY id")
                .fetch_all(&state.pool)
                .await
                .unwrap();
        assert_eq!(remaining, ["legacy-1"]);
    }

    #[tokio::test]
    async fn precondition_412_on_todo_push_yields_to_remote_completed() {
        let (state, mock) = setup().await;
        sync_caldav(&state).await.unwrap();

        let (todo_id, todo_uid, todo_href): (String, String, String) = sqlx::query_as(
            "SELECT id, caldav_uid, caldav_href FROM caldav_todos WHERE application_id = 'app-1'",
        )
        .fetch_one(&state.pool)
        .await
        .unwrap();

        // Local snooze queues pending_push with old ETag, while remote simultaneously completes it.
        sqlx::query(
            "UPDATE caldav_todos SET due_at = '2026-12-22T17:00:00Z', sync_state = 'pending_push', local_updated_at = '2026-12-16T08:00:00Z' WHERE id = ?1",
        )
        .bind(&todo_id)
        .execute(&state.pool)
        .await
        .unwrap();
        {
            let mut m = mock.lock().unwrap();
            m.ctag_seq += 1;
            m.items.insert(
                todo_href,
                (
                    "\"newer-etag\"".into(),
                    format!(
                        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTODO\r\nUID:{todo_uid}\r\nSUMMARY:Acme: Follow up\r\nSTATUS:COMPLETED\r\nCOMPLETED:20261216T09:00:00Z\r\nLAST-MODIFIED:20261216T09:00:00Z\r\nEND:VTODO\r\nEND:VCALENDAR\r\n"
                    ),
                ),
            );
        }

        let run = sync_caldav(&state).await.unwrap();
        assert_eq!(run.status, "succeeded");
        assert_eq!(run.todos_completed, 1);
        let status: String = sqlx::query_scalar("SELECT status FROM caldav_todos WHERE id = ?1")
            .bind(&todo_id)
            .fetch_one(&state.pool)
            .await
            .unwrap();
        assert_eq!(status, "completed");
    }

    #[tokio::test]
    async fn a_new_server_never_prunes_local_rows_and_queues_them_to_be_pushed_again() {
        let (state, _mock) = setup().await;
        // A row that was synced with the old server, with its markers.
        sqlx::query(
            "INSERT INTO calendar_events (id, gcal_event_id, caldav_uid, caldav_href, caldav_etag, application_id, kind, title, starts_at, ends_at, source, sync_state, updated_at)
             VALUES ('ev-old','caldav:old-uid','old-uid','/demo_user/interviews/old-uid.ics','\"e1\"','app-1','interview','Phone interview','2026-12-18T10:00:00Z','2026-12-18T11:00:00Z','caldav','synced','2026-12-01T10:00:00Z')",
        )
        .execute(&state.pool)
        .await
        .unwrap();
        save_cursor(&state.pool, CURSOR_EVENTS_CTAG, "\"old-ctag\"")
            .await
            .unwrap();
        save_cursor(&state.pool, "caldav_server_fp", "0123456789abcdef")
            .await
            .unwrap();

        assert!(reset_if_server_changed(&state).await.unwrap());
        let (state_after, href, etag): (String, Option<String>, Option<String>) = sqlx::query_as(
            "SELECT sync_state, caldav_href, caldav_etag FROM calendar_events WHERE id = 'ev-old'",
        )
        .fetch_one(&state.pool)
        .await
        .unwrap();
        assert_eq!(state_after, "pending_push");
        assert!(href.is_none() && etag.is_none());
        assert!(load_cursor(&state.pool, CURSOR_EVENTS_CTAG)
            .await
            .unwrap()
            .is_none());
        // The Google row is not touched.
        let legacy: String =
            sqlx::query_scalar("SELECT sync_state FROM calendar_events WHERE id = 'legacy-1'")
                .fetch_one(&state.pool)
                .await
                .unwrap();
        assert_eq!(legacy, "synced");
        // The same server again does nothing.
        assert!(!reset_if_server_changed(&state).await.unwrap());
    }

    #[tokio::test]
    async fn the_first_sync_with_nothing_to_forget_just_remembers_the_server() {
        let (state, _mock) = setup().await;
        assert!(!reset_if_server_changed(&state).await.unwrap());
        assert!(load_cursor(&state.pool, "caldav_server_fp")
            .await
            .unwrap()
            .is_some());
    }

    #[tokio::test]
    async fn a_login_saved_by_another_process_is_used_by_the_next_sync() {
        // The app started with no CalDAV login; the host script saves one afterwards.
        let state = AppState::for_test(
            init_pool("sqlite::memory:").await.unwrap(),
            AppConfig {
                scheduler_enabled: false,
                ..AppConfig::default()
            },
            Arc::new(MockAiProvider),
        );
        assert!(!state.caldav().is_configured());
        crate::onboarding::caldav::save_login(
            &state.pool,
            &state.secrets,
            "career_os",
            "df82_iH5CHeW9e26z8VDkaTCNox27WqcatQdQsVdVYKQOsg9m2NmJjt",
            None,
        )
        .await
        .unwrap();
        // It may fail to reach the server, but it must no longer say "not configured".
        let result = sync_caldav(&state).await;
        assert!(
            !matches!(
                result,
                Err(AppError::ConflictCode("CALDAV_NOT_CONFIGURED", _))
            ),
            "{result:?}"
        );
        assert!(state.caldav().is_configured());
    }
}
