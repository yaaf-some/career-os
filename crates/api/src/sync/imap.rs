//! IMAP mail thread sync helper (`EVO-27a`).
//!
//! Fetches `INBOX` + `Sent` metadata/snippets via `ImapClient` without marking
//! messages `\Seen` and upserts threads into `mail_threads`. Never sends email
//! and never passes personal mail content to any AI model.

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    state::AppState,
};

/// Pulls recent IMAP threads into `mail_threads`.
pub async fn sync_threads(state: &AppState) -> Result<i64, AppError> {
    let threads = state.imap().fetch_inbox_and_sent().await?;
    let now = now_iso();
    let mut synced_count = 0_i64;

    for thr in &threads {
        sqlx::query(
            r#"
            INSERT INTO mail_threads (
                id, thread_id, message_id, imap_uid, mailbox, in_reply_to, references_header,
                provider, subject, from_email, snippet, needs_reply, last_message_at, synced_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'imap', ?8, ?9, ?10, ?11, ?12, ?13)
            ON CONFLICT(thread_id) DO UPDATE SET
                message_id = excluded.message_id,
                imap_uid = excluded.imap_uid,
                mailbox = excluded.mailbox,
                in_reply_to = excluded.in_reply_to,
                references_header = excluded.references_header,
                provider = 'imap',
                subject = excluded.subject,
                from_email = excluded.from_email,
                snippet = excluded.snippet,
                needs_reply = excluded.needs_reply,
                last_message_at = excluded.last_message_at,
                synced_at = excluded.synced_at
            "#,
        )
        .bind(new_id())
        .bind(&thr.thread_id)
        .bind(&thr.message_id)
        .bind(thr.imap_uid)
        .bind(&thr.mailbox)
        .bind(&thr.in_reply_to)
        .bind(&thr.references_header)
        .bind(&thr.subject)
        .bind(&thr.from_email)
        .bind(&thr.snippet)
        .bind(if thr.needs_reply { 1_i64 } else { 0_i64 })
        .bind(&thr.last_message_at)
        .bind(&now)
        .execute(&state.pool)
        .await?;

        synced_count += 1;
    }

    Ok(synced_count)
}
