//! Drive profile and project doc sync helpers (JOB-8 / JOB-16).

use crate::{
    ai::{doc_digest_user, DocDigestOutput, ProjectDocDigest, Routed, Wait},
    db::{new_id, now_iso},
    error::AppError,
    state::{AppState, ProjectDocsSyncOutcome},
};

/// Syncs linked profile Docs and (when configured) project report Docs,
/// logging failures as warnings so Gmail/Calendar sync results are kept.
pub async fn sync_workspace_docs(state: &AppState, access_token: &str) {
    if let Err(err) =
        crate::profile::drive_docs::sync_linked(state, access_token, None, false).await
    {
        tracing::warn!(
            error = %err,
            "profile docs sync failed during google workspace sync"
        );
    }

    if state
        .config
        .google
        .drive_projects_folder_id
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty())
    {
        if let Err(err) = sync_project_docs(state, access_token).await {
            tracing::warn!(
                error = %err,
                "project docs sync failed during google workspace sync"
            );
        }
    }
}

/// Syncs Google Docs inside `GOOGLE_DRIVE_PROJECTS_FOLDER_ID` into SQLite `project_docs`
/// and runs a compact fast digest pass for any new or modified Doc.
pub async fn sync_project_docs(
    state: &AppState,
    access_token: &str,
) -> Result<ProjectDocsSyncOutcome, AppError> {
    let Some(folder_id) = state
        .config
        .google
        .drive_projects_folder_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(ProjectDocsSyncOutcome::default());
    };

    let mut files = state
        .drive
        .list_files_in_folder(access_token, folder_id)
        .await?;

    // A linked profile doc has its own rules (psych-and-vibe never reaches a
    // resume), so it is not also a project report if it sits in this folder.
    let profile_doc_ids: Vec<String> = sqlx::query_scalar("SELECT drive_file_id FROM profile_docs")
        .fetch_all(&state.pool)
        .await?;
    // JOB-16: the app's own output never feeds back in as the owner's
    // report. Tagged files are dropped by tag; older untagged ones by the
    // IDs the app recorded when it made them.
    let app_made_ids: Vec<String> = sqlx::query_scalar(
        "SELECT drive_file_id FROM drive_artifacts
         UNION SELECT target_id FROM outside_writes WHERE kind = 'doc' AND target_id IS NOT NULL",
    )
    .fetch_all(&state.pool)
    .await?;
    files.retain(|f| {
        f.mime_type.as_deref() == Some("application/vnd.google-apps.document")
            && !profile_doc_ids.contains(&f.id)
            && !f.is_app_created()
            && !app_made_ids.contains(&f.id)
    });
    // The listing above is complete (it errors otherwise), so anything not
    // in it has left the folder and must stop feeding scoring and tailoring.
    let keep: Vec<String> = files.iter().map(|f| f.id.clone()).collect();
    crate::profile::drive_docs::prune_project_docs(&state.pool, &keep).await?;

    let mut outcome = ProjectDocsSyncOutcome::default();
    // Once the local model is down, the remaining digests wait for the next sync.
    let mut ai_queued = false;

    for file in files {
        let existing: Option<(Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT modified_time, digest_json FROM project_docs WHERE drive_file_id = ?1",
        )
        .bind(&file.id)
        .fetch_optional(&state.pool)
        .await?;

        let now = now_iso();
        if let Some((prev_mod, prev_digest)) = &existing {
            if *prev_mod == file.modified_time && prev_digest.is_some() {
                sqlx::query(
                    "UPDATE project_docs SET title = ?1, drive_url = ?2, synced_at = ?3 WHERE drive_file_id = ?4",
                )
                .bind(&file.name)
                .bind(&file.web_view_link)
                .bind(&now)
                .bind(&file.id)
                .execute(&state.pool)
                .await?;
                outcome.skipped_unchanged += 1;
                continue;
            }
        }

        let raw_markdown = state
            .drive
            .export_doc_markdown(access_token, &file.id)
            .await?;
        let modified_changed = existing
            .as_ref()
            .is_some_and(|(prev_mod, _)| *prev_mod != file.modified_time);

        sqlx::query(
            r#"
            INSERT INTO project_docs (
                id, drive_file_id, title, drive_url, modified_time, raw_markdown, synced_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(drive_file_id) DO UPDATE SET
                title = excluded.title,
                drive_url = excluded.drive_url,
                modified_time = excluded.modified_time,
                raw_markdown = excluded.raw_markdown,
                digest_json = CASE WHEN ?8 THEN NULL ELSE project_docs.digest_json END,
                digested_at = CASE WHEN ?8 THEN NULL ELSE project_docs.digested_at END,
                synced_at = excluded.synced_at
            "#,
        )
        .bind(new_id())
        .bind(&file.id)
        .bind(&file.name)
        .bind(&file.web_view_link)
        .bind(&file.modified_time)
        .bind(&raw_markdown)
        .bind(&now)
        .bind(modified_changed)
        .execute(&state.pool)
        .await?;
        outcome.docs_synced += 1;

        let needs_digest =
            existing.is_none() || modified_changed || existing.is_some_and(|(_, d)| d.is_none());
        if needs_digest && !ai_queued && state.ai.is_enabled() && !raw_markdown.trim().is_empty() {
            let user = doc_digest_user(&file.name, &raw_markdown);
            match state
                .ai_complete::<DocDigestOutput>(&[], &user, None, Wait::Batch)
                .await
            {
                Ok(Routed::Done(done)) => {
                    let digest = ProjectDocDigest::from(done.value);
                    if let Ok(digest_json) = serde_json::to_string(&digest) {
                        sqlx::query(
                            "UPDATE project_docs SET digest_json = ?1, digested_at = ?2 WHERE drive_file_id = ?3",
                        )
                        .bind(digest_json)
                        .bind(now_iso())
                        .bind(&file.id)
                        .execute(&state.pool)
                        .await?;
                        outcome.docs_digested += 1;
                    }
                }
                Ok(Routed::QueuedLocal { reason }) => {
                    tracing::info!(%reason, "local AI unavailable; project doc digests wait for the next sync");
                    ai_queued = true;
                }
                Err(err) => {
                    tracing::warn!(title = %file.name, error = %err, "failed to digest project doc");
                }
            }
        }
    }

    Ok(outcome)
}
