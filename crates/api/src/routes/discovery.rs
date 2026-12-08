//! The discovery approval queue (AI-led discovery). What a source found reaches `jobs` or
//! `sources` only through an approval here. Each user reaches only their own.

use axum::{extract::Path, Json};
use chrono::Utc;
use serde::Serialize;
use tokio::sync::Mutex;
use utoipa::ToSchema;

use crate::{
    db::now_iso,
    discovery::{
        sources::{Credit, SourceId},
        store::{
            self, BoardProposal, Decision, JobProposal, Kind, Proposal, QueryProposal, Quote,
            RunRecord, SavedJobs, SourceState, Suggestion,
        },
    },
    error::AppError,
    integrations::scanner::{canonicalize_url_key, ScannedJob},
    routes::sources::{create_source, load_sources, CreateSourceRequest},
    state::AppState,
    state::UserState,
};

/// One decision at a time, so two requests can't both act on one suggestion.
static DECIDING: Mutex<()> = Mutex::const_new(());

/// The mail source's jobs are saved as Gmail alerts, as the jobs table names
/// them.
const MAIL_SOURCE: &str = "job_alert_email";

/// One suggestion as the queue shows it. Exactly one of `job`, `board` and
/// `query` is set. Their text came from a source and is untrusted.
#[derive(Debug, Serialize, ToSchema)]
pub struct SuggestionView {
    pub id: String,
    pub kind: Kind,
    pub source: String,
    /// What must show beside it, for a source whose terms ask for that.
    pub credit: Option<Credit>,
    /// Without the description: see `has_description`.
    pub job: Option<JobProposal>,
    pub has_description: bool,
    pub board: Option<BoardProposal>,
    pub query: Option<QueryProposal>,
    pub quotes: Vec<Quote>,
    pub reason: Option<String>,
    /// A saved job with the same company, title and place.
    pub possible_duplicate_job_id: Option<String>,
    pub created_at: String,
}

impl From<Suggestion> for SuggestionView {
    fn from(found: Suggestion) -> Self {
        let credit = SourceId::ALL
            .into_iter()
            .find(|source| source.name() == found.source)
            .map(SourceId::credit);
        let kind = found.proposal.kind();
        let (mut job, mut board, mut query) = (None, None, None);
        match found.proposal {
            Proposal::Job(proposal) => job = Some(proposal),
            Proposal::Board(proposal) => board = Some(proposal),
            Proposal::Query(proposal) => query = Some(proposal),
        }
        let description = job.as_mut().and_then(|job| job.description.take());
        Self {
            id: found.id,
            kind,
            source: found.source,
            credit,
            job,
            has_description: description.is_some(),
            board,
            query,
            quotes: found.quotes,
            reason: found.reason,
            possible_duplicate_job_id: found.possible_duplicate_job_id,
            created_at: found.created_at,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DiscoveryResponse {
    /// What waits for a decision.
    pub suggestions: Vec<SuggestionView>,
    pub last_run: Option<RunRecord>,
    pub sources: Vec<SourceState>,
}

#[utoipa::path(
    get,
    path = "/api/discovery",
    responses((status = 200, description = "The queue, the last run and each source's state", body = DiscoveryResponse)),
    tag = "discovery"
)]
pub async fn get_discovery(
    UserState(state): UserState,
) -> Result<Json<DiscoveryResponse>, AppError> {
    let open = store::open_suggestions(&state.pool, Utc::now()).await?;
    Ok(Json(DiscoveryResponse {
        suggestions: open.into_iter().map(SuggestionView::from).collect(),
        last_run: store::last_run(&state.pool).await?,
        sources: store::source_states(&state.pool).await?,
    }))
}

#[utoipa::path(
    post,
    path = "/api/discovery/suggestions/{id}/approve",
    params(("id" = String, Path, description = "Suggestion UUID")),
    responses(
        (status = 200, description = "Approved: the job or board is saved, or the query may run", body = Decision),
        (status = 400, description = "The suggestion can't be saved as it is", body = crate::error::ErrorResponse),
        (status = 404, description = "No such suggestion", body = crate::error::ErrorResponse),
        (status = 409, description = "Already decided or expired", body = crate::error::ErrorResponse)
    ),
    tag = "discovery"
)]
pub async fn approve_suggestion(
    UserState(state): UserState,
    Path(id): Path<String>,
) -> Result<Json<Decision>, AppError> {
    decide(&state, id, true).await.map(Json)
}

#[utoipa::path(
    post,
    path = "/api/discovery/suggestions/{id}/reject",
    params(("id" = String, Path, description = "Suggestion UUID")),
    responses(
        (status = 200, description = "Rejected: it is never suggested again", body = Decision),
        (status = 404, description = "No such suggestion", body = crate::error::ErrorResponse),
        (status = 409, description = "Already decided or expired", body = crate::error::ErrorResponse)
    ),
    tag = "discovery"
)]
pub async fn reject_suggestion(
    UserState(state): UserState,
    Path(id): Path<String>,
) -> Result<Json<Decision>, AppError> {
    decide(&state, id, false).await.map(Json)
}

fn no_longer_waiting() -> AppError {
    AppError::ConflictCode(
        "SUGGESTION_CLOSED",
        "this suggestion is no longer waiting for a decision".into(),
    )
}

/// What an approval makes is made first and is safe to repeat, so a stop in
/// between leaves the suggestion waiting.
async fn decide(state: &AppState, id: String, approve: bool) -> Result<Decision, AppError> {
    let _one = DECIDING.lock().await;
    let found = store::suggestion(&state.pool, &id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("suggestion {id} not found")))?;
    if !found.is_open(Utc::now()) {
        return Err(no_longer_waiting());
    }
    if let Some(problem) = found.proposal.problem().filter(|_| approve) {
        return Err(AppError::BadRequest(problem.into()));
    }
    let mut decision = Decision {
        id,
        status: if approve { "approved" } else { "rejected" }.to_string(),
        ..Decision::default()
    };
    match &found.proposal {
        Proposal::Job(job) if approve => {
            decision.job_id = Some(save_job(state, &found.source, job).await?);
        }
        Proposal::Job(_) => {}
        Proposal::Board(board) => {
            if approve {
                decision.source_id = Some(save_board(state, board).await?);
            }
            sqlx::query(
                "UPDATE discovery_boards SET status = ?1
                 WHERE provider = ?2 COLLATE NOCASE AND board_name = ?3 COLLATE NOCASE",
            )
            .bind(&decision.status)
            .bind(&board.provider)
            .bind(&board.board_name)
            .execute(&state.pool)
            .await?;
        }
        Proposal::Query(query) => {
            sqlx::query("UPDATE discovery_queries SET status = ?1, decided_at = ?2 WHERE id = ?3")
                .bind(&decision.status)
                .bind(now_iso())
                .bind(&query.query_id)
                .execute(&state.pool)
                .await?;
        }
    }
    if !store::record_decision(&state.pool, &decision, Utc::now()).await? {
        return Err(no_longer_waiting());
    }
    Ok(decision)
}

/// The saved job for an approved suggestion: the one already there for this
/// posting, else a new one.
async fn save_job(state: &AppState, source: &str, job: &JobProposal) -> Result<String, AppError> {
    if let Some(id) = SavedJobs::load(&state.pool).await?.same_posting(&job.url) {
        return Ok(id.to_string());
    }
    let canonical_key = canonicalize_url_key(&job.url);
    let source_type = if source == MAIL_SOURCE {
        "gmail_alert"
    } else {
        "discovery"
    };
    // The table takes only these.
    let workplace_type = job
        .workplace_type
        .clone()
        .filter(|kind| matches!(kind.as_str(), "remote" | "hybrid" | "onsite" | "unknown"));
    let scanned = ScannedJob {
        canonical_key: canonical_key.clone(),
        url: job.url.clone(),
        company: job.company.trim().to_string(),
        title: job.title.trim().to_string(),
        location: job.location.clone(),
        workplace_type,
        posted_at: job.posted_at.clone(),
        source_type: source_type.to_string(),
        jd_text: job.description.clone(),
        guard_flags_json: job.guard_flags_json.clone(),
    };
    let saved = state.ingest_scanned_jobs(&[scanned], None).await?;
    if saved.ingested > 0 {
        sqlx::query("UPDATE jobs SET discovered_via = ?1 WHERE canonical_key = ?2")
            .bind(source)
            .bind(&canonical_key)
            .execute(&state.pool)
            .await?;
    }
    let id = sqlx::query_scalar("SELECT id FROM jobs WHERE canonical_key = ?1")
        .bind(&canonical_key)
        .fetch_one(&state.pool)
        .await?;
    Ok(id)
}

/// The saved source for an approved board: the one already there, else a new,
/// enabled one. Its address is rebuilt on the provider's own host.
async fn save_board(state: &AppState, board: &BoardProposal) -> Result<String, AppError> {
    let address = board
        .address()
        .ok_or_else(|| AppError::BadRequest("the board is not on a known host".into()))?;
    let saved = load_sources(&state.pool, "").await?;
    let same = saved.into_iter().find(|source| {
        let url = source.board_url.as_deref();
        url.is_some_and(|url| url.eq_ignore_ascii_case(&address))
    });
    if let Some(source) = same {
        return Ok(source.id);
    }
    let request = CreateSourceRequest {
        company: board.company.clone(),
        provider: board.provider.clone(),
        careers_url: address,
        board_id: Some(board.board_name.clone()),
        enabled: Some(true),
        notes: None,
        ashby_embed: None,
    };
    let created = create_source(UserState(state.clone()), Json(request)).await?;
    Ok(created.0.id)
}

pub fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/api/discovery", axum::routing::get(get_discovery))
        .route(
            "/api/discovery/suggestions/{id}/approve",
            axum::routing::post(approve_suggestion),
        )
        .route(
            "/api/discovery/suggestions/{id}/reject",
            axum::routing::post(reject_suggestion),
        )
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(get_discovery, approve_suggestion, reject_suggestion))]
pub struct Doc;

#[cfg(test)]
mod tests;
