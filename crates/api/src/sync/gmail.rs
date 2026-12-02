//! Gmail thread sync helper (JOB-6).

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    state::AppState,
};

const GMAIL_SYNC_QUERY: &str = "label:inbox (interview OR application OR recruiter)";
const GMAIL_SYNC_PAGE: u32 = 20;

/// Pulls recent recruiting/interview Gmail threads into `gmail_threads`.
pub async fn sync_threads(state: &AppState, access_token: &str) -> Result<i64, AppError> {
    let threads = state
        .gmail
        .list_and_fetch_threads(access_token, GMAIL_SYNC_QUERY, GMAIL_SYNC_PAGE)
        .await?;

    let now = now_iso();
    let mut gmail_count = 0_i64;
    for thr in &threads {
        let labels_json = serde_json::to_string(&thr.labels)
            .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;
        sqlx::query(
            r#"
            INSERT INTO gmail_threads (
                id, thread_id, subject, from_email, labels_json, snippet,
                needs_reply, last_message_at, synced_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            ON CONFLICT(thread_id) DO UPDATE SET
                subject = excluded.subject,
                from_email = excluded.from_email,
                labels_json = excluded.labels_json,
                snippet = excluded.snippet,
                needs_reply = excluded.needs_reply,
                last_message_at = excluded.last_message_at,
                synced_at = excluded.synced_at
            "#,
        )
        .bind(new_id())
        .bind(&thr.thread_id)
        .bind(&thr.subject)
        .bind(&thr.from_email)
        .bind(labels_json)
        .bind(&thr.snippet)
        .bind(if thr.needs_reply { 1_i64 } else { 0_i64 })
        .bind(&thr.last_message_at)
        .bind(&now)
        .execute(&state.pool)
        .await?;
        gmail_count += 1;
    }

    Ok(gmail_count)
}
