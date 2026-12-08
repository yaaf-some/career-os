//! Disk-backed profile & project document editor API (live docs editor).
//!
//! Reads and atomically writes `{DATA_DIR}/profile/*.md` and
//! `{DATA_DIR}/profile/projects/*.md` with strict path/symlink confinement,
//! YAML frontmatter preservation, SHA-256 optimistic concurrency, local
//! project digest caching, and pre-live-docs-editor SQLite `profile_docs` transition.

use axum::{
    extract::Path,
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::{
    ai::{doc_digest_user, DocDigestOutput, ProjectDocDigest, Routed, Wait},
    db::now_iso,
    error::AppError,
    profile::{
        load_effective_profile,
        store::{
            self, ConflictInfo, DiskDoc, DocTarget, StoreError, WritableStatus, WriteDocInput,
        },
        strip_tbd_sections,
    },
    state::{AppState, UserState},
};

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct LegacySqliteOverride {
    pub file_key: String,
    pub title: String,
    pub status: String,
    pub markdown: String,
    pub synced_at: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ProfileDocDetail {
    pub key: String,
    pub title: String,
    pub category: String,
    pub slug: Option<String>,
    pub filename: String,
    pub path: String,
    pub status: String,
    pub markdown: String,
    pub frontmatter_yaml: Option<String>,
    pub body_markdown: String,
    pub content_sha256: String,
    pub updated_at: Option<String>,
    pub exists_on_disk: bool,
    pub editable: bool,
    pub docs_writable: bool,
    pub docs_writable_reason: Option<String>,
    pub tbd_count: usize,
    pub never_in_resumes: bool,
    pub legacy_sqlite_override: Option<LegacySqliteOverride>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ProfileRulesView {
    /// `targeting` or `skills`.
    pub kind: String,
    /// `file` or `app`.
    pub source: String,
    #[schema(value_type = Object)]
    pub data: serde_json::Value,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ProfileDocsResponse {
    pub documents: Vec<ProfileDocDetail>,
    pub rules: Vec<ProfileRulesView>,
    pub docs_writable: bool,
    pub docs_writable_reason: Option<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateProfileDocRequest {
    pub body_markdown: String,
    #[serde(default)]
    pub frontmatter_yaml: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub expected_hash: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DocConflictResponse {
    pub error: String,
    pub code: String,
    pub current_hash: String,
    pub body_markdown: String,
    pub frontmatter_yaml: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateProjectDocRequest {
    pub slug: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub body_markdown: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DeleteProjectDocResponse {
    pub deleted: bool,
    pub slug: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DigestProjectDocResponse {
    pub slug: String,
    pub title: String,
    pub source_sha256: String,
    pub digest_md: String,
    pub triage_digest: String,
    pub ai_generated: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, FromRow)]
struct LegacyRow {
    file_key: String,
    title: String,
    status: String,
    markdown: String,
    synced_at: String,
}

async fn load_legacy_rows(pool: &sqlx::SqlitePool) -> Vec<LegacyRow> {
    sqlx::query_as::<_, LegacyRow>(
        "SELECT file_key, title, status, markdown, synced_at FROM profile_docs ORDER BY file_key",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default()
}

fn find_legacy_override(
    target: &DocTarget,
    disk_body: &str,
    disk_exists: bool,
    rows: &[LegacyRow],
) -> Option<LegacySqliteOverride> {
    let keys = target.legacy_keys();
    let row = rows
        .iter()
        .find(|r| keys.iter().any(|k| k == &r.file_key))?;
    let trimmed = row.markdown.trim();
    if trimmed.is_empty() {
        return None;
    }
    if disk_exists && trimmed == disk_body.trim() {
        return None;
    }
    Some(LegacySqliteOverride {
        file_key: row.file_key.clone(),
        title: row.title.clone(),
        status: row.status.clone(),
        markdown: row.markdown.clone(),
        synced_at: row.synced_at.clone(),
    })
}

fn to_detail(
    doc: DiskDoc,
    writable: &WritableStatus,
    legacy: Option<LegacySqliteOverride>,
) -> ProfileDocDetail {
    let status = doc
        .frontmatter
        .status
        .clone()
        .unwrap_or_else(|| "unspecified".to_string());
    ProfileDocDetail {
        key: doc.key,
        title: doc.title,
        category: doc.category,
        slug: doc.slug,
        filename: doc.filename,
        path: doc.rel_path,
        status,
        markdown: doc.markdown,
        frontmatter_yaml: doc.frontmatter_yaml,
        body_markdown: doc.body_markdown,
        content_sha256: doc.content_sha256,
        updated_at: doc.updated_at,
        exists_on_disk: doc.exists_on_disk,
        editable: true,
        docs_writable: writable.writable,
        docs_writable_reason: writable.reason.clone(),
        tbd_count: doc.tbd_count,
        never_in_resumes: doc.never_in_resumes,
        legacy_sqlite_override: legacy,
    }
}

fn missing_project_detail(
    slug: &str,
    writable: &WritableStatus,
    legacy: LegacySqliteOverride,
) -> ProfileDocDetail {
    let title = legacy.title.clone();
    ProfileDocDetail {
        key: format!("project:{slug}"),
        title,
        category: "project".to_string(),
        slug: Some(slug.to_string()),
        filename: format!("{slug}.md"),
        path: format!("profile/projects/{slug}.md"),
        status: legacy.status.clone(),
        markdown: String::new(),
        frontmatter_yaml: None,
        body_markdown: String::new(),
        content_sha256: String::new(),
        updated_at: Some(legacy.synced_at.clone()),
        exists_on_disk: false,
        editable: true,
        docs_writable: writable.writable,
        docs_writable_reason: writable.reason.clone(),
        tbd_count: 0,
        never_in_resumes: false,
        legacy_sqlite_override: Some(legacy),
    }
}

#[utoipa::path(
    get,
    path = "/api/profile/docs",
    responses(
        (status = 200, description = "Disk-backed profile & project docs, rules, and legacy SQLite diff status", body = ProfileDocsResponse)
    ),
    tag = "profile"
)]
pub async fn list_profile_docs(
    UserState(state): UserState,
) -> Result<Json<ProfileDocsResponse>, AppError> {
    let writable = store::probe_writable(&state.config.data_dir);
    let (disk_docs, mut warnings) = store::list_docs(&state.config.data_dir)?;
    let legacy_rows = load_legacy_rows(&state.pool).await;
    let effective = load_effective_profile(&state.pool, &state.config.data_dir).await;
    warnings.extend(effective.warnings);

    let mut documents: Vec<ProfileDocDetail> = disk_docs
        .into_iter()
        .map(|doc| {
            let target = store::parse_doc_key(&doc.key).expect("listed doc key is valid");
            let legacy = find_legacy_override(
                &target,
                &doc.body_markdown,
                doc.exists_on_disk,
                &legacy_rows,
            );
            to_detail(doc, &writable, legacy)
        })
        .collect();

    // Surface pre-live-docs-editor legacy SQLite project drafts that have no file on disk yet.
    for row in &legacy_rows {
        if row.markdown.trim().is_empty() {
            continue;
        }
        let Ok(target) = store::parse_doc_key(&row.file_key) else {
            continue;
        };
        if let DocTarget::Project { slug } = target {
            let key = format!("project:{slug}");
            if !documents.iter().any(|d| d.key == key) {
                documents.push(missing_project_detail(
                    &slug,
                    &writable,
                    LegacySqliteOverride {
                        file_key: row.file_key.clone(),
                        title: row.title.clone(),
                        status: row.status.clone(),
                        markdown: row.markdown.clone(),
                        synced_at: row.synced_at.clone(),
                    },
                ));
            }
        }
    }

    let app_rules: Vec<String> = sqlx::query_scalar("SELECT kind FROM profile_rules")
        .fetch_all(&state.pool)
        .await?;
    let mut rules = Vec::new();
    for (kind, data) in [
        (
            "targeting",
            effective.targeting.as_ref().map(serde_json::to_value),
        ),
        (
            "skills",
            effective.skills.as_ref().map(serde_json::to_value),
        ),
    ] {
        if let Some(data) = data {
            let in_app = app_rules.iter().any(|k| k == kind);
            rules.push(ProfileRulesView {
                kind: kind.to_string(),
                source: if in_app { "app" } else { "file" }.to_string(),
                data: data.map_err(|e| AppError::Internal(e.into()))?,
            });
        }
    }

    Ok(Json(ProfileDocsResponse {
        documents,
        rules,
        docs_writable: writable.writable,
        docs_writable_reason: writable.reason,
        warnings,
    }))
}

#[utoipa::path(
    get,
    path = "/api/profile/docs/{key}",
    params(("key" = String, Path, description = "identity | experience | psych-and-vibe | project:<slug>")),
    responses(
        (status = 200, description = "Profile or project document with frontmatter, SHA-256 hash, and legacy SQLite check", body = ProfileDocDetail),
        (status = 400, description = "Invalid key", body = crate::error::ErrorResponse),
        (status = 404, description = "Project doc not found", body = crate::error::ErrorResponse),
        (status = 409, description = "SYMLINK_REJECTED", body = crate::error::ErrorResponse)
    ),
    tag = "profile"
)]
pub async fn get_profile_doc(
    UserState(state): UserState,
    Path(key): Path<String>,
) -> Result<Json<ProfileDocDetail>, AppError> {
    let target = store::parse_doc_key(&key)?;
    let writable = store::probe_writable(&state.config.data_dir);
    let legacy_rows = load_legacy_rows(&state.pool).await;
    match store::read_doc(&state.config.data_dir, &key) {
        Ok(doc) => {
            let legacy = find_legacy_override(
                &target,
                &doc.body_markdown,
                doc.exists_on_disk,
                &legacy_rows,
            );
            Ok(Json(to_detail(doc, &writable, legacy)))
        }
        Err(StoreError::NotFound(msg)) => {
            if let DocTarget::Project { slug } = &target {
                if let Some(legacy) = find_legacy_override(&target, "", false, &legacy_rows) {
                    return Ok(Json(missing_project_detail(slug, &writable, legacy)));
                }
            }
            Err(AppError::NotFound(msg))
        }
        Err(err) => Err(err.into()),
    }
}

fn conflict_response(info: ConflictInfo) -> Response {
    (
        StatusCode::CONFLICT,
        Json(DocConflictResponse {
            error: "Document was modified on disk since you opened it.".to_string(),
            code: "DOC_CONFLICT".to_string(),
            current_hash: info.current_hash,
            body_markdown: info.body_markdown,
            frontmatter_yaml: info.frontmatter_yaml,
            updated_at: info.updated_at,
        }),
    )
        .into_response()
}

#[utoipa::path(
    put,
    path = "/api/profile/docs/{key}",
    params(("key" = String, Path, description = "identity | experience | psych-and-vibe | project:<slug>")),
    request_body = UpdateProfileDocRequest,
    responses(
        (status = 200, description = "Saved atomically to disk", body = ProfileDocDetail),
        (status = 400, description = "Invalid key or frontmatter", body = crate::error::ErrorResponse),
        (status = 404, description = "Project doc not found", body = crate::error::ErrorResponse),
        (status = 409, description = "DOC_CONFLICT, DOCS_READ_ONLY, or SYMLINK_REJECTED", body = DocConflictResponse)
    ),
    tag = "profile"
)]
pub async fn put_profile_doc(
    UserState(state): UserState,
    Path(key): Path<String>,
    Json(req): Json<UpdateProfileDocRequest>,
) -> Result<Response, AppError> {
    let target = store::parse_doc_key(&key)?;
    let writable = store::probe_writable(&state.config.data_dir);
    let doc = match store::write_doc(
        &state.config.data_dir,
        &key,
        WriteDocInput {
            body_markdown: req.body_markdown,
            frontmatter_yaml: req.frontmatter_yaml,
            status: req.status,
            expected_hash: req.expected_hash,
        },
    ) {
        Ok(doc) => doc,
        Err(StoreError::Conflict(info)) => return Ok(conflict_response(info)),
        Err(err) => return Err(err.into()),
    };

    if let Some(slug) = doc.slug.as_deref() {
        let _ =
            sqlx::query("DELETE FROM project_doc_digests WHERE slug = ?1 AND source_sha256 != ?2")
                .bind(slug)
                .bind(&doc.content_sha256)
                .execute(&state.pool)
                .await;
    }

    let legacy_rows = load_legacy_rows(&state.pool).await;
    let legacy = find_legacy_override(
        &target,
        &doc.body_markdown,
        doc.exists_on_disk,
        &legacy_rows,
    );
    Ok(Json(to_detail(doc, &writable, legacy)).into_response())
}

#[utoipa::path(
    post,
    path = "/api/profile/projects",
    request_body = CreateProjectDocRequest,
    responses(
        (status = 200, description = "Created project doc on disk", body = ProfileDocDetail),
        (status = 400, description = "Invalid slug", body = crate::error::ErrorResponse),
        (status = 409, description = "PROJECT_EXISTS, DOCS_READ_ONLY, or SYMLINK_REJECTED", body = crate::error::ErrorResponse)
    ),
    tag = "profile"
)]
pub async fn create_project_doc(
    UserState(state): UserState,
    Json(req): Json<CreateProjectDocRequest>,
) -> Result<Json<ProfileDocDetail>, AppError> {
    let slug = req.slug.trim().to_string();
    let writable = store::probe_writable(&state.config.data_dir);
    let doc = store::create_project_doc(
        &state.config.data_dir,
        &slug,
        req.title.as_deref(),
        req.body_markdown.as_deref(),
    )?;
    let target = DocTarget::Project { slug };
    let legacy_rows = load_legacy_rows(&state.pool).await;
    let legacy = find_legacy_override(
        &target,
        &doc.body_markdown,
        doc.exists_on_disk,
        &legacy_rows,
    );
    Ok(Json(to_detail(doc, &writable, legacy)))
}

#[utoipa::path(
    delete,
    path = "/api/profile/projects/{slug}",
    params(("slug" = String, Path, description = "Project slug")),
    responses(
        (status = 200, description = "Deleted project doc and cached digest", body = DeleteProjectDocResponse),
        (status = 400, description = "Invalid slug", body = crate::error::ErrorResponse),
        (status = 404, description = "Project doc not found", body = crate::error::ErrorResponse),
        (status = 409, description = "DOCS_READ_ONLY or SYMLINK_REJECTED", body = crate::error::ErrorResponse)
    ),
    tag = "profile"
)]
pub async fn delete_project_doc(
    UserState(state): UserState,
    Path(slug): Path<String>,
) -> Result<Json<DeleteProjectDocResponse>, AppError> {
    store::delete_project_doc(&state.config.data_dir, &slug)?;
    let _ = sqlx::query("DELETE FROM project_doc_digests WHERE slug = ?1")
        .bind(&slug)
        .execute(&state.pool)
        .await;
    Ok(Json(DeleteProjectDocResponse {
        deleted: true,
        slug,
    }))
}

fn trim_prose(text: &str, max_chars: usize) -> String {
    let compact: String = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if compact.chars().count() <= max_chars {
        compact
    } else {
        let mut out: String = compact.chars().take(max_chars).collect();
        out.push_str("...");
        out
    }
}

fn format_digest_markdown(title: &str, d: &ProjectDocDigest) -> (String, String) {
    let mut md_lines = vec![format!("### {title}"), d.summary.clone()];
    if !d.stack.is_empty() {
        md_lines.push(format!("**Stack:** {}", d.stack.join(", ")));
    }
    if !d.verified_claims.is_empty() {
        md_lines.push("**Claims:**".to_string());
        for c in &d.verified_claims {
            md_lines.push(format!("- {c}"));
        }
    }
    let mut triage_parts = vec![d.summary.clone()];
    if !d.stack.is_empty() {
        triage_parts.push(format!("Stack: {}", d.stack.join(", ")));
    }
    if !d.verified_claims.is_empty() {
        triage_parts.push(format!("Claims: {}", d.verified_claims.join("; ")));
    }
    (md_lines.join("\n\n"), triage_parts.join(" | "))
}

#[utoipa::path(
    post,
    path = "/api/profile/projects/{slug}/digest",
    params(("slug" = String, Path, description = "Project slug")),
    responses(
        (status = 200, description = "Recomputed or fallback project digest stored in project_doc_digests", body = DigestProjectDocResponse),
        (status = 400, description = "Invalid slug", body = crate::error::ErrorResponse),
        (status = 404, description = "Project doc not found", body = crate::error::ErrorResponse)
    ),
    tag = "profile"
)]
pub async fn digest_project_doc(
    UserState(state): UserState,
    Path(slug): Path<String>,
) -> Result<Json<DigestProjectDocResponse>, AppError> {
    if !store::is_valid_project_slug(&slug) {
        return Err(AppError::BadRequest(format!(
            "invalid project slug: {slug}"
        )));
    }
    let key = format!("project:{slug}");
    let doc = store::read_doc(&state.config.data_dir, &key)?;
    let clean = if doc.frontmatter.status.as_deref() == Some("tbd") {
        String::new()
    } else {
        strip_tbd_sections(&doc.body_markdown)
    };

    let mut ai_generated = false;
    let (digest_md, triage_digest) = if state.ai.provider().is_enabled() && !clean.trim().is_empty()
    {
        let user = doc_digest_user(&doc.title, &clean);
        match state
            .ai_complete::<DocDigestOutput>(&[], &user, None, Wait::Interactive)
            .await
        {
            Ok(Routed::Done(done)) => {
                ai_generated = true;
                format_digest_markdown(&doc.title, &ProjectDocDigest::from(done.value))
            }
            Ok(Routed::QueuedLocal { .. }) | Err(_) => {
                (trim_prose(&clean, 800), trim_prose(&clean, 240))
            }
        }
    } else {
        (trim_prose(&clean, 800), trim_prose(&clean, 240))
    };

    let updated_at = now_iso();
    sqlx::query(
        r#"
        INSERT INTO project_doc_digests (slug, title, source_sha256, digest_md, triage_digest, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6)
        ON CONFLICT(slug) DO UPDATE SET
            title = excluded.title,
            source_sha256 = excluded.source_sha256,
            digest_md = excluded.digest_md,
            triage_digest = excluded.triage_digest,
            updated_at = excluded.updated_at
        "#,
    )
    .bind(&slug)
    .bind(&doc.title)
    .bind(&doc.content_sha256)
    .bind(&digest_md)
    .bind(&triage_digest)
    .bind(&updated_at)
    .execute(&state.pool)
    .await?;

    Ok(Json(DigestProjectDocResponse {
        slug,
        title: doc.title,
        source_sha256: doc.content_sha256,
        digest_md,
        triage_digest,
        ai_generated,
        updated_at,
    }))
}

#[utoipa::path(
    delete,
    path = "/api/profile/docs/{key}/legacy",
    params(("key" = String, Path, description = "identity | experience | psych-and-vibe | project:<slug>")),
    responses(
        (status = 200, description = "Dismissed pre-live-docs-editor SQLite profile_docs draft", body = ProfileDocDetail),
        (status = 400, description = "Invalid key", body = crate::error::ErrorResponse)
    ),
    tag = "profile"
)]
pub async fn dismiss_legacy_profile_doc(
    UserState(state): UserState,
    Path(key): Path<String>,
) -> Result<Json<ProfileDocDetail>, AppError> {
    let target = store::parse_doc_key(&key)?;
    for legacy_key in target.legacy_keys() {
        let _ = sqlx::query("DELETE FROM profile_docs WHERE file_key = ?1")
            .bind(legacy_key)
            .execute(&state.pool)
            .await;
    }
    let writable = store::probe_writable(&state.config.data_dir);
    let doc = match store::read_doc(&state.config.data_dir, &key) {
        Ok(doc) => doc,
        Err(StoreError::NotFound(_)) => {
            return Ok(Json(ProfileDocDetail {
                key: target.canonical_key(),
                title: target.default_title(),
                category: target.category().to_string(),
                slug: target.slug().map(str::to_string),
                filename: target.filename(),
                path: target.rel_path(),
                status: "unspecified".to_string(),
                markdown: String::new(),
                frontmatter_yaml: None,
                body_markdown: String::new(),
                content_sha256: String::new(),
                updated_at: None,
                exists_on_disk: false,
                editable: true,
                docs_writable: writable.writable,
                docs_writable_reason: writable.reason,
                tbd_count: 0,
                never_in_resumes: target.never_in_resumes(),
                legacy_sqlite_override: None,
            }));
        }
        Err(err) => return Err(err.into()),
    };
    Ok(Json(to_detail(doc, &writable, None)))
}

pub fn router() -> axum::Router<AppState> {
    use axum::routing::{delete, get, post};
    axum::Router::new()
        .route("/api/profile/docs", get(list_profile_docs))
        .route(
            "/api/profile/docs/{key}",
            get(get_profile_doc).put(put_profile_doc),
        )
        .route(
            "/api/profile/docs/{key}/legacy",
            delete(dismiss_legacy_profile_doc),
        )
        .route("/api/profile/projects", post(create_project_doc))
        .route("/api/profile/projects/{slug}", delete(delete_project_doc))
        .route(
            "/api/profile/projects/{slug}/digest",
            post(digest_project_doc),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    list_profile_docs,
    get_profile_doc,
    put_profile_doc,
    dismiss_legacy_profile_doc,
    create_project_doc,
    delete_project_doc,
    digest_project_doc
))]
pub struct Doc;

#[cfg(test)]
#[path = "profile_docs/tests.rs"]
mod tests;
