//! Contacts, per-job activity and thread discovery (unit 3).
//! Contacts and activity entries are the user's own records. Synced email and
//! calendar text is only listed here: it is never sent to an AI model.

use crate::state::UserState;
use axum::{
    extract::{Path, Query},
    Json,
};
use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::{IntoParams, ToSchema};

use crate::{
    db::{new_id, now_iso},
    error::{AppError, ErrorResponse},
    routes::jobs::MailThreadRecord,
    state::AppState,
};

const MAX_NAME_CHARS: usize = 200;
const MAX_CONTACT_NOTE_CHARS: usize = 5_000;
const MAX_EMAIL_BYTES: usize = 320;
const MAX_PHONE_CHARS: usize = 50;
const MAX_URL_BYTES: usize = 2048;
const MAX_ACTIVITY_TITLE_CHARS: usize = 200;
const MAX_ACTIVITY_BODY_CHARS: usize = 10_000;
const ACTIVITY_KINDS: [&str; 5] = ["note", "call", "email", "interview", "other"];
const CONTACT_SEARCH_LIMIT: i64 = 50;
const DEFAULT_THREAD_LIMIT: i64 = 20;
const MAX_THREAD_LIMIT: i64 = 50;
const MAX_QUERY_CHARS: usize = 200;

// ---- Shapes ----

/// A contact's fields. An edit replaces them all; a blank field is cleared.
#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContactInput {
    pub name: String,
    pub role: Option<String>,
    pub company: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub profile_url: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, FromRow, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ContactJob {
    pub id: String,
    pub company: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, FromRow, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Contact {
    pub id: String,
    pub name: String,
    pub role: Option<String>,
    pub company: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub profile_url: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// Every job this contact is attached to.
    #[sqlx(skip)]
    pub jobs: Vec<ContactJob>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ContactsResponse {
    pub contacts: Vec<Contact>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DeleteContactResponse {
    pub deleted: String,
}

#[derive(Debug, Default, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ContactSearchQuery {
    /// Matches name, company, role or email.
    pub q: Option<String>,
    /// Leave out contacts already attached to this job.
    pub exclude_job: Option<String>,
}

/// An entry the user records. An edit replaces every field.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivityInput {
    /// `note`, `call`, `email`, `interview` or `other`.
    pub kind: String,
    pub title: String,
    pub body: Option<String>,
    /// RFC 3339; now when left out.
    pub occurred_at: Option<String>,
}

/// One line of a job's timeline.
#[derive(Debug, Default, Serialize, FromRow, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TimelineItem {
    pub id: String,
    /// `activity` (the user's, editable), `event` (automatic), `calendar` or `mail`.
    pub source: String,
    /// Activity: its kind. Event: `triage` or `stage`. Calendar:
    /// `followup`, `prep` or `interview`. Mail: `thread`.
    pub kind: String,
    /// Empty for automatic events, which are described by their values.
    pub title: String,
    pub detail: Option<String>,
    pub occurred_at: String,
    /// Calendar link, only when it is an http(s) address.
    #[sqlx(default)]
    pub url: Option<String>,
    #[sqlx(default)]
    pub from_value: Option<String>,
    #[sqlx(default)]
    pub to_value: Option<String>,
    /// Canonical mail thread identifier (no webmail deep link).
    #[sqlx(default)]
    pub thread_id: Option<String>,
    #[sqlx(default)]
    pub sender: Option<String>,
    #[sqlx(default)]
    pub needs_reply: bool,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct JobActivityResponse {
    /// `null` until the job is in the pipeline; linking a thread needs it.
    pub application_id: Option<String>,
    pub next_follow_up_at: Option<String>,
    /// Application notes.
    pub notes: String,
    /// Newest (and furthest ahead) first.
    pub timeline: Vec<TimelineItem>,
}

#[derive(Debug, Default, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct UnlinkedThreadsQuery {
    /// Matches subject, sender or snippet.
    pub q: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct UnlinkedThreadsResponse {
    pub threads: Vec<MailThreadRecord>,
    /// How many match, which may be more than are returned.
    pub total: i64,
}

// ---- Validation ----

/// Exactly one plain address: no display name, list or `mailto` parameters.
pub(crate) fn is_email(value: &str) -> bool {
    if value.len() > MAX_EMAIL_BYTES
        || value
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || "<>(),;:\"[]\\?".contains(c))
    {
        return false;
    }
    value.split_once('@').is_some_and(|(user, domain)| {
        !user.is_empty()
            && domain.contains('.')
            && domain.split('.').all(|part| {
                !part.is_empty() && part.chars().all(|c| c.is_alphanumeric() || c == '-')
            })
    })
}

fn required(value: &str, what: &str, max: usize) -> Result<String, AppError> {
    let value = value.trim();
    if value.is_empty() {
        return Err(AppError::BadRequest(format!("{what} is required")));
    }
    if value.chars().count() > max {
        return Err(AppError::BadRequest(format!(
            "{what} is too long (max {max} characters)"
        )));
    }
    Ok(value.to_string())
}

/// Blank means empty.
fn optional(value: Option<&str>, what: &str, max: usize) -> Result<Option<String>, AppError> {
    match value.map(str::trim).filter(|v| !v.is_empty()) {
        Some(v) => required(v, what, max).map(Some),
        None => Ok(None),
    }
}

impl ContactInput {
    /// Trimmed and checked, in the same shape.
    fn validated(&self) -> Result<ContactInput, AppError> {
        let email = optional(self.email.as_deref(), "email", MAX_EMAIL_BYTES)?;
        if email.as_deref().is_some_and(|e| !is_email(e)) {
            return Err(AppError::BadRequest(
                "email must be one address like name@example.com".into(),
            ));
        }
        let phone = optional(self.phone.as_deref(), "phone", MAX_PHONE_CHARS)?;
        if phone.as_deref().is_some_and(|p| {
            !p.chars().any(|c| c.is_ascii_digit())
                || !p
                    .chars()
                    .all(|c| c.is_ascii_digit() || " +-().#*,;extEXT".contains(c))
        }) {
            return Err(AppError::BadRequest(
                "phone may only hold digits, spaces, + - ( ) . and an extension".into(),
            ));
        }
        let profile_url = optional(self.profile_url.as_deref(), "profile link", MAX_URL_BYTES)?;
        if let Some(url) = &profile_url {
            let ok = url.len() <= MAX_URL_BYTES
                && !url.chars().any(|c| c.is_whitespace() || c.is_control())
                && reqwest::Url::parse(url).is_ok_and(|u| {
                    matches!(u.scheme(), "http" | "https") && u.host_str().is_some()
                });
            if !ok {
                return Err(AppError::BadRequest(
                    "profile link must start with http:// or https://".into(),
                ));
            }
        }
        Ok(ContactInput {
            name: required(&self.name, "name", MAX_NAME_CHARS)?,
            role: optional(self.role.as_deref(), "role", MAX_NAME_CHARS)?,
            company: optional(self.company.as_deref(), "company", MAX_NAME_CHARS)?,
            email,
            phone,
            profile_url,
            notes: optional(self.notes.as_deref(), "notes", MAX_CONTACT_NOTE_CHARS)?,
        })
    }
}

struct Activity {
    kind: String,
    title: String,
    body: Option<String>,
    occurred_at: Option<String>,
}

impl ActivityInput {
    fn validated(&self) -> Result<Activity, AppError> {
        if !ACTIVITY_KINDS.contains(&self.kind.as_str()) {
            return Err(AppError::BadRequest(format!(
                "kind must be one of {}",
                ACTIVITY_KINDS.join(", ")
            )));
        }
        let occurred_at = match self.occurred_at.as_deref() {
            Some(raw) => Some(
                DateTime::parse_from_rfc3339(raw)
                    .map_err(|_| {
                        AppError::BadRequest("occurredAt must be an RFC 3339 time".into())
                    })?
                    .with_timezone(&Utc)
                    .to_rfc3339_opts(SecondsFormat::Millis, true),
            ),
            None => None,
        };
        Ok(Activity {
            kind: self.kind.clone(),
            title: required(&self.title, "title", MAX_ACTIVITY_TITLE_CHARS)?,
            body: optional(self.body.as_deref(), "details", MAX_ACTIVITY_BODY_CHARS)?,
            occurred_at,
        })
    }
}

/// A `LIKE` pattern matching `q` literally, or `None` for no filter.
fn like_pattern(q: Option<&str>) -> Result<Option<String>, AppError> {
    Ok(optional(q, "search", MAX_QUERY_CHARS)?.map(|q| {
        let escaped = q
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        format!("%{escaped}%")
    }))
}

// ---- Lookups ----

async fn ensure_job(state: &AppState, job_id: &str) -> Result<(), AppError> {
    let found: Option<i64> = sqlx::query_scalar("SELECT 1 FROM jobs WHERE id = ?1")
        .bind(job_id)
        .fetch_optional(&state.pool)
        .await?;
    found
        .map(|_| ())
        .ok_or_else(|| AppError::NotFound(format!("job {job_id} not found")))
}

fn no_contact(id: &str) -> AppError {
    AppError::NotFound(format!("contact {id} not found"))
}

const CONTACT_COLUMNS: &str =
    "id, name, role, company, email, phone, profile_url, notes, created_at, updated_at";

async fn with_jobs(state: &AppState, mut contacts: Vec<Contact>) -> Result<Vec<Contact>, AppError> {
    for contact in &mut contacts {
        contact.jobs = sqlx::query_as(
            "SELECT j.id, j.company, j.title FROM job_contacts jc JOIN jobs j ON j.id = jc.job_id \
             WHERE jc.contact_id = ?1 ORDER BY j.company COLLATE NOCASE, j.title, j.id",
        )
        .bind(&contact.id)
        .fetch_all(&state.pool)
        .await?;
    }
    Ok(contacts)
}

async fn contacts_of(state: &AppState, job_id: &str) -> Result<Json<ContactsResponse>, AppError> {
    let contacts = sqlx::query_as::<_, Contact>(sqlx::AssertSqlSafe(format!(
        "SELECT {CONTACT_COLUMNS} FROM contacts \
         WHERE id IN (SELECT contact_id FROM job_contacts WHERE job_id = ?1) \
         ORDER BY name COLLATE NOCASE, id"
    )))
    .bind(job_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(ContactsResponse {
        contacts: with_jobs(state, contacts).await?,
    }))
}

/// Only web addresses are ever offered as links.
fn web_link(url: Option<String>) -> Option<String> {
    url.filter(|u| u.starts_with("https://") || u.starts_with("http://"))
}

async fn activity_of(
    state: &AppState,
    job_id: &str,
) -> Result<Json<JobActivityResponse>, AppError> {
    let application: Option<(String, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT id, next_followup_at, notes FROM applications WHERE job_id = ?1")
            .bind(job_id)
            .fetch_optional(&state.pool)
            .await?;
    let (application_id, next_follow_up_at, notes) = match application {
        Some((id, follow_up, notes)) => (Some(id), follow_up, notes),
        None => (None, None, None),
    };

    let mut timeline: Vec<TimelineItem> = sqlx::query_as(
        "SELECT id, 'activity' AS source, kind, title, body AS detail, occurred_at \
         FROM activities WHERE job_id = ?1 ORDER BY created_at DESC, rowid DESC",
    )
    .bind(job_id)
    .fetch_all(&state.pool)
    .await?;
    timeline.extend(
        sqlx::query_as::<_, TimelineItem>(
            "SELECT id, 'event' AS source, kind, '' AS title, NULL AS detail, \
                    created_at AS occurred_at, from_value, to_value \
             FROM job_events WHERE job_id = ?1 ORDER BY created_at DESC, rowid DESC",
        )
        .bind(job_id)
        .fetch_all(&state.pool)
        .await?,
    );
    if let Some(app_id) = &application_id {
        let events: Vec<TimelineItem> = sqlx::query_as(
            "SELECT id, 'calendar' AS source, kind, title, \
                    CASE \
                        WHEN COALESCE(TRIM(location), '') <> '' AND COALESCE(TRIM(notes), '') <> '' \
                            THEN location || char(10) || notes \
                        WHEN COALESCE(TRIM(location), '') <> '' \
                            THEN location \
                        ELSE notes \
                    END AS detail, \
                    starts_at AS occurred_at, \
                    CASE WHEN source = 'caldav' THEN NULL ELSE html_link END AS url \
             FROM calendar_events WHERE application_id = ?1 AND sync_state <> 'pending_delete'",
        )
        .bind(app_id)
        .fetch_all(&state.pool)
        .await?;
        timeline.extend(events.into_iter().map(|mut event| {
            event.url = web_link(event.url.take());
            event
        }));
        timeline.extend(
            sqlx::query_as::<_, TimelineItem>(
                "SELECT id, 'mail' AS source, 'thread' AS kind, \
                        COALESCE(subject, '(no subject)') AS title, snippet AS detail, \
                        COALESCE(last_message_at, synced_at) AS occurred_at, thread_id, \
                        from_email AS sender, needs_reply \
                 FROM mail_threads WHERE application_id = ?1",
            )
            .bind(app_id)
            .fetch_all(&state.pool)
            .await?,
        );
    }
    // Stored times differ in precision, so compare instants rather than text.
    // The sort is stable: equal instants keep the newest-recorded-first order.
    timeline.sort_by_cached_key(|item| {
        std::cmp::Reverse(DateTime::parse_from_rfc3339(&item.occurred_at).ok())
    });

    Ok(Json(JobActivityResponse {
        application_id,
        next_follow_up_at,
        notes: notes.unwrap_or_default(),
        timeline,
    }))
}

// ---- Contacts ----

#[utoipa::path(
    get,
    path = "/api/jobs/{id}/contacts",
    params(("id" = String, Path, description = "Job UUID")),
    responses(
        (status = 200, description = "Contacts attached to the job", body = ContactsResponse),
        (status = 404, description = "Job not found", body = ErrorResponse)
    ),
    tag = "contacts"
)]
pub async fn list_job_contacts(
    UserState(state): UserState,
    Path(job_id): Path<String>,
) -> Result<Json<ContactsResponse>, AppError> {
    ensure_job(&state, &job_id).await?;
    contacts_of(&state, &job_id).await
}

#[utoipa::path(
    post,
    path = "/api/jobs/{id}/contacts",
    params(("id" = String, Path, description = "Job UUID")),
    request_body = ContactInput,
    responses(
        (status = 200, description = "Contact created and attached", body = ContactsResponse),
        (status = 400, description = "Invalid field", body = ErrorResponse),
        (status = 404, description = "Job not found", body = ErrorResponse)
    ),
    tag = "contacts"
)]
pub async fn create_job_contact(
    UserState(state): UserState,
    Path(job_id): Path<String>,
    Json(req): Json<ContactInput>,
) -> Result<Json<ContactsResponse>, AppError> {
    let c = req.validated()?;
    ensure_job(&state, &job_id).await?;
    let id = new_id();
    let now = now_iso();
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO contacts (id, name, role, company, email, phone, profile_url, notes, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
    )
    .bind(&id)
    .bind(&c.name)
    .bind(&c.role)
    .bind(&c.company)
    .bind(&c.email)
    .bind(&c.phone)
    .bind(&c.profile_url)
    .bind(&c.notes)
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    sqlx::query("INSERT INTO job_contacts (job_id, contact_id) VALUES (?1, ?2)")
        .bind(&job_id)
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    contacts_of(&state, &job_id).await
}

#[utoipa::path(
    put,
    path = "/api/jobs/{id}/contacts/{contact_id}",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("contact_id" = String, Path, description = "Existing contact")
    ),
    responses(
        (status = 200, description = "Attached (no change if already attached)", body = ContactsResponse),
        (status = 404, description = "Job or contact not found", body = ErrorResponse)
    ),
    tag = "contacts"
)]
pub async fn attach_contact(
    UserState(state): UserState,
    Path((job_id, contact_id)): Path<(String, String)>,
) -> Result<Json<ContactsResponse>, AppError> {
    ensure_job(&state, &job_id).await?;
    let found: Option<i64> = sqlx::query_scalar("SELECT 1 FROM contacts WHERE id = ?1")
        .bind(&contact_id)
        .fetch_optional(&state.pool)
        .await?;
    if found.is_none() {
        return Err(no_contact(&contact_id));
    }
    sqlx::query("INSERT OR IGNORE INTO job_contacts (job_id, contact_id) VALUES (?1, ?2)")
        .bind(&job_id)
        .bind(&contact_id)
        .execute(&state.pool)
        .await?;
    contacts_of(&state, &job_id).await
}

#[utoipa::path(
    delete,
    path = "/api/jobs/{id}/contacts/{contact_id}",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("contact_id" = String, Path, description = "Attached contact")
    ),
    responses(
        (status = 200, description = "Removed from this job; the contact is kept", body = ContactsResponse),
        (status = 404, description = "Not attached to this job", body = ErrorResponse)
    ),
    tag = "contacts"
)]
pub async fn detach_contact(
    UserState(state): UserState,
    Path((job_id, contact_id)): Path<(String, String)>,
) -> Result<Json<ContactsResponse>, AppError> {
    let res = sqlx::query("DELETE FROM job_contacts WHERE job_id = ?1 AND contact_id = ?2")
        .bind(&job_id)
        .bind(&contact_id)
        .execute(&state.pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(no_contact(&contact_id));
    }
    contacts_of(&state, &job_id).await
}

#[utoipa::path(
    get,
    path = "/api/contacts",
    params(ContactSearchQuery),
    responses((status = 200, description = "Saved contacts, up to 50, by name", body = ContactsResponse)),
    tag = "contacts"
)]
pub async fn search_contacts(
    UserState(state): UserState,
    Query(query): Query<ContactSearchQuery>,
) -> Result<Json<ContactsResponse>, AppError> {
    let pattern = like_pattern(query.q.as_deref())?;
    let contacts = sqlx::query_as::<_, Contact>(sqlx::AssertSqlSafe(format!(
        "SELECT {CONTACT_COLUMNS} FROM contacts \
         WHERE (?1 IS NULL OR name LIKE ?1 ESCAPE '\\' OR company LIKE ?1 ESCAPE '\\' \
                OR role LIKE ?1 ESCAPE '\\' OR email LIKE ?1 ESCAPE '\\') \
           AND (?2 IS NULL OR id NOT IN (SELECT contact_id FROM job_contacts WHERE job_id = ?2)) \
         ORDER BY name COLLATE NOCASE, id LIMIT ?3"
    )))
    .bind(pattern)
    .bind(query.exclude_job)
    .bind(CONTACT_SEARCH_LIMIT)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(ContactsResponse {
        contacts: with_jobs(&state, contacts).await?,
    }))
}

#[utoipa::path(
    put,
    path = "/api/contacts/{id}",
    params(("id" = String, Path, description = "Contact id")),
    request_body = ContactInput,
    responses(
        (status = 200, description = "Updated everywhere it is attached", body = Contact),
        (status = 400, description = "Invalid field", body = ErrorResponse),
        (status = 404, description = "Contact not found", body = ErrorResponse)
    ),
    tag = "contacts"
)]
pub async fn update_contact(
    UserState(state): UserState,
    Path(id): Path<String>,
    Json(req): Json<ContactInput>,
) -> Result<Json<Contact>, AppError> {
    let c = req.validated()?;
    let res = sqlx::query(
        "UPDATE contacts SET name = ?1, role = ?2, company = ?3, email = ?4, phone = ?5, \
         profile_url = ?6, notes = ?7, updated_at = ?8 WHERE id = ?9",
    )
    .bind(&c.name)
    .bind(&c.role)
    .bind(&c.company)
    .bind(&c.email)
    .bind(&c.phone)
    .bind(&c.profile_url)
    .bind(&c.notes)
    .bind(now_iso())
    .bind(&id)
    .execute(&state.pool)
    .await?;
    if res.rows_affected() == 0 {
        return Err(no_contact(&id));
    }
    let contact = sqlx::query_as::<_, Contact>(sqlx::AssertSqlSafe(format!(
        "SELECT {CONTACT_COLUMNS} FROM contacts WHERE id = ?1"
    )))
    .bind(&id)
    .fetch_one(&state.pool)
    .await?;
    let mut contacts = with_jobs(&state, vec![contact]).await?;
    Ok(Json(contacts.remove(0)))
}

#[utoipa::path(
    delete,
    path = "/api/contacts/{id}",
    params(("id" = String, Path, description = "Contact id")),
    responses(
        (status = 200, description = "Deleted and removed from every job", body = DeleteContactResponse),
        (status = 404, description = "Contact not found", body = ErrorResponse)
    ),
    tag = "contacts"
)]
pub async fn delete_contact(
    UserState(state): UserState,
    Path(id): Path<String>,
) -> Result<Json<DeleteContactResponse>, AppError> {
    let res = sqlx::query("DELETE FROM contacts WHERE id = ?1")
        .bind(&id)
        .execute(&state.pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(no_contact(&id));
    }
    Ok(Json(DeleteContactResponse { deleted: id }))
}

// ---- Timeline ----

#[utoipa::path(
    get,
    path = "/api/jobs/{id}/activity",
    params(("id" = String, Path, description = "Job UUID")),
    responses(
        (status = 200, description = "Follow-up, application notes and the merged timeline", body = JobActivityResponse),
        (status = 404, description = "Job not found", body = ErrorResponse)
    ),
    tag = "activity"
)]
pub async fn get_job_activity(
    UserState(state): UserState,
    Path(job_id): Path<String>,
) -> Result<Json<JobActivityResponse>, AppError> {
    ensure_job(&state, &job_id).await?;
    activity_of(&state, &job_id).await
}

#[utoipa::path(
    post,
    path = "/api/jobs/{id}/activities",
    params(("id" = String, Path, description = "Job UUID")),
    request_body = ActivityInput,
    responses(
        (status = 200, description = "Entry added", body = JobActivityResponse),
        (status = 400, description = "Invalid kind, time or length", body = ErrorResponse),
        (status = 404, description = "Job not found", body = ErrorResponse)
    ),
    tag = "activity"
)]
pub async fn add_activity(
    UserState(state): UserState,
    Path(job_id): Path<String>,
    Json(req): Json<ActivityInput>,
) -> Result<Json<JobActivityResponse>, AppError> {
    let entry = req.validated()?;
    ensure_job(&state, &job_id).await?;
    let now = now_iso();
    sqlx::query(
        "INSERT INTO activities (id, job_id, kind, title, body, occurred_at, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )
    .bind(new_id())
    .bind(&job_id)
    .bind(&entry.kind)
    .bind(&entry.title)
    .bind(&entry.body)
    .bind(entry.occurred_at.as_deref().unwrap_or(&now))
    .bind(&now)
    .execute(&state.pool)
    .await?;
    activity_of(&state, &job_id).await
}

fn no_activity(id: &str) -> AppError {
    AppError::NotFound(format!("activity {id} not found"))
}

#[utoipa::path(
    put,
    path = "/api/jobs/{id}/activities/{activity_id}",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("activity_id" = String, Path, description = "The user's entry")
    ),
    request_body = ActivityInput,
    responses(
        (status = 200, description = "Entry replaced (time kept when left out)", body = JobActivityResponse),
        (status = 400, description = "Invalid kind, time or length", body = ErrorResponse),
        (status = 404, description = "No such entry on this job", body = ErrorResponse)
    ),
    tag = "activity"
)]
pub async fn update_activity(
    UserState(state): UserState,
    Path((job_id, activity_id)): Path<(String, String)>,
    Json(req): Json<ActivityInput>,
) -> Result<Json<JobActivityResponse>, AppError> {
    let entry = req.validated()?;
    let res = sqlx::query(
        "UPDATE activities SET kind = ?1, title = ?2, body = ?3, \
         occurred_at = COALESCE(?4, occurred_at) WHERE id = ?5 AND job_id = ?6",
    )
    .bind(&entry.kind)
    .bind(&entry.title)
    .bind(&entry.body)
    .bind(&entry.occurred_at)
    .bind(&activity_id)
    .bind(&job_id)
    .execute(&state.pool)
    .await?;
    if res.rows_affected() == 0 {
        return Err(no_activity(&activity_id));
    }
    activity_of(&state, &job_id).await
}

#[utoipa::path(
    delete,
    path = "/api/jobs/{id}/activities/{activity_id}",
    params(
        ("id" = String, Path, description = "Job UUID"),
        ("activity_id" = String, Path, description = "The user's entry")
    ),
    responses(
        (status = 200, description = "Entry deleted", body = JobActivityResponse),
        (status = 404, description = "No such entry on this job", body = ErrorResponse)
    ),
    tag = "activity"
)]
pub async fn delete_activity(
    UserState(state): UserState,
    Path((job_id, activity_id)): Path<(String, String)>,
) -> Result<Json<JobActivityResponse>, AppError> {
    let res = sqlx::query("DELETE FROM activities WHERE id = ?1 AND job_id = ?2")
        .bind(&activity_id)
        .bind(&job_id)
        .execute(&state.pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(no_activity(&activity_id));
    }
    activity_of(&state, &job_id).await
}

// ---- Thread discovery ----

#[utoipa::path(
    get,
    path = "/api/mail-threads/unlinked",
    params(UnlinkedThreadsQuery),
    responses((status = 200, description = "Synced threads linked to no job, newest first", body = UnlinkedThreadsResponse)),
    tag = "activity"
)]
pub async fn list_unlinked_threads(
    UserState(state): UserState,
    Query(query): Query<UnlinkedThreadsQuery>,
) -> Result<Json<UnlinkedThreadsResponse>, AppError> {
    const MATCHES: &str = "application_id IS NULL AND (?1 IS NULL \
        OR subject LIKE ?1 ESCAPE '\\' OR from_email LIKE ?1 ESCAPE '\\' \
        OR snippet LIKE ?1 ESCAPE '\\')";
    let pattern = like_pattern(query.q.as_deref())?;
    let limit = query
        .limit
        .unwrap_or(DEFAULT_THREAD_LIMIT)
        .clamp(1, MAX_THREAD_LIMIT);
    let total = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT COUNT(*) FROM mail_threads WHERE {MATCHES}"
    )))
    .bind(&pattern)
    .fetch_one(&state.pool)
    .await?;
    let threads = sqlx::query_as::<_, MailThreadRecord>(sqlx::AssertSqlSafe(format!(
        "SELECT id, thread_id, subject, from_email, snippet, needs_reply, last_message_at, \
                link_source, provider, imap_uid, message_id \
         FROM mail_threads WHERE {MATCHES} \
         ORDER BY COALESCE(last_message_at, synced_at) DESC, id LIMIT ?2"
    )))
    .bind(&pattern)
    .bind(limit)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(UnlinkedThreadsResponse { threads, total }))
}

pub fn router() -> axum::Router<AppState> {
    use axum::routing::{get, post, put};
    axum::Router::new()
        .route(
            "/api/jobs/{id}/contacts",
            get(list_job_contacts).post(create_job_contact),
        )
        .route(
            "/api/jobs/{id}/contacts/{contact_id}",
            put(attach_contact).delete(detach_contact),
        )
        .route("/api/contacts", get(search_contacts))
        .route(
            "/api/contacts/{id}",
            put(update_contact).delete(delete_contact),
        )
        .route("/api/jobs/{id}/activity", get(get_job_activity))
        .route("/api/jobs/{id}/activities", post(add_activity))
        .route(
            "/api/jobs/{id}/activities/{activity_id}",
            put(update_activity).delete(delete_activity),
        )
        .route("/api/mail-threads/unlinked", get(list_unlinked_threads))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    list_job_contacts,
    create_job_contact,
    attach_contact,
    detach_contact,
    search_contacts,
    update_contact,
    delete_contact,
    get_job_activity,
    add_activity,
    update_activity,
    delete_activity,
    list_unlinked_threads
))]
pub struct Doc;

#[cfg(test)]
mod tests;
