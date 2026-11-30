//! The discovery tables in one user's database: runs, source state, and the
//! suggestions that wait for approval. Nothing here makes a request, and no
//! function writes a hit: a source's text must pass the posting guard first.
//! The time is passed in, so tests don't depend on the clock.

use std::collections::{BTreeMap, HashMap};

use chrono::{DateTime, Duration, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use utoipa::ToSchema;

use crate::{
    db::new_id, error::AppError, integrations::scanner::canonicalize_url_key,
    routes::sources::board_link::board_url, scanner::detail,
};

/// A suggestion nobody decided on expires after this long.
const PENDING_DAYS: i64 = 30;
/// A hit not seen for this long is deleted.
const HIT_DAYS: i64 = 90;

/// The format of every stored time, so that text order is time order.
pub fn stamp(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// A suggestion made at or before this time has expired.
fn expired_before(now: DateTime<Utc>) -> String {
    stamp(now - Duration::days(PENDING_DAYS))
}

/// One source's numbers for one run.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(default)]
pub struct SourceCounts {
    pub requests: u64,
    pub rows: u64,
    pub new: u64,
    pub duplicate: u64,
    pub filtered: u64,
    pub model_calls: u64,
    pub model_seconds: u64,
    pub suggestions: u64,
}

pub type Counts = BTreeMap<String, SourceCounts>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunStatus {
    Succeeded,
    /// Something stopped it early. What it had done is kept.
    Partial,
    Failed,
}

impl RunStatus {
    fn as_str(self) -> &'static str {
        match self {
            Self::Succeeded => "succeeded",
            Self::Partial => "partial",
            Self::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct RunRecord {
    pub id: String,
    /// `running`, `succeeded`, `partial` or `failed`.
    pub status: String,
    pub stop_reason: Option<String>,
    /// By source. Spelled out so the API schema shows the map.
    pub counts: BTreeMap<String, SourceCounts>,
    pub started_at: String,
    pub ended_at: Option<String>,
}

/// Marks runs that a crash or a restart left open. Only one run happens at a
/// time, so any open one is dead.
pub async fn close_interrupted_runs(pool: &SqlitePool, now: DateTime<Utc>) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE discovery_runs SET status = 'failed', stop_reason = 'interrupted', ended_at = ?1
         WHERE status = 'running'",
    )
    .bind(stamp(now))
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn start_run(pool: &SqlitePool, now: DateTime<Utc>) -> Result<String, AppError> {
    close_interrupted_runs(pool, now).await?;
    let id = new_id();
    sqlx::query("INSERT INTO discovery_runs (id, started_at) VALUES (?1, ?2)")
        .bind(&id)
        .bind(stamp(now))
        .execute(pool)
        .await?;
    Ok(id)
}

pub async fn end_run(
    pool: &SqlitePool,
    id: &str,
    status: RunStatus,
    stop_reason: Option<&str>,
    counts: &Counts,
    now: DateTime<Utc>,
) -> Result<(), AppError> {
    let counts = serde_json::to_string(counts).map_err(anyhow::Error::from)?;
    sqlx::query(
        "UPDATE discovery_runs SET status = ?2, stop_reason = ?3, counts_json = ?4, ended_at = ?5
         WHERE id = ?1",
    )
    .bind(id)
    .bind(status.as_str())
    .bind(stop_reason)
    .bind(counts)
    .bind(stamp(now))
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn last_run(pool: &SqlitePool) -> Result<Option<RunRecord>, AppError> {
    type Row = (
        String,
        String,
        Option<String>,
        String,
        String,
        Option<String>,
    );
    let row: Option<Row> = sqlx::query_as(
        "SELECT id, status, stop_reason, counts_json, started_at, ended_at
         FROM discovery_runs ORDER BY started_at DESC, rowid DESC LIMIT 1",
    )
    .fetch_optional(pool)
    .await?;
    Ok(row.map(
        |(id, status, stop_reason, counts, started_at, ended_at)| RunRecord {
            id,
            status,
            stop_reason,
            counts: serde_json::from_str(&counts).unwrap_or_default(),
            started_at,
            ended_at,
        },
    ))
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, ToSchema, sqlx::FromRow)]
pub struct SourceState {
    pub source: String,
    /// Where the source's next read starts. Only the source understands it.
    #[serde(skip)]
    pub cursor: Option<String>,
    pub last_success_at: Option<String>,
    /// A status or a kind of failure, never text a source sent.
    pub last_error: Option<String>,
    pub backoff_until: Option<String>,
    /// Why the source turned itself off.
    pub off_reason: Option<String>,
}

const STATE_COLUMNS: &str =
    "source, cursor, last_success_at, last_error, backoff_until, off_reason";

pub async fn source_states(pool: &SqlitePool) -> Result<Vec<SourceState>, AppError> {
    let sql = format!("SELECT {STATE_COLUMNS} FROM discovery_source_state ORDER BY source");
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql));
    Ok(rows.fetch_all(pool).await?)
}

pub async fn source_state(
    pool: &SqlitePool,
    source: &str,
) -> Result<Option<SourceState>, AppError> {
    let sql = format!("SELECT {STATE_COLUMNS} FROM discovery_source_state WHERE source = ?1");
    let row = sqlx::query_as(sqlx::AssertSqlSafe(sql)).bind(source);
    Ok(row.fetch_optional(pool).await?)
}

/// Replaces the source's row.
pub async fn save_source_state(
    pool: &SqlitePool,
    state: &SourceState,
    now: DateTime<Utc>,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT OR REPLACE INTO discovery_source_state
         (source, cursor, last_success_at, last_error, backoff_until, off_reason, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )
    .bind(&state.source)
    .bind(&state.cursor)
    .bind(&state.last_success_at)
    .bind(&state.last_error)
    .bind(&state.backoff_until)
    .bind(&state.off_reason)
    .bind(stamp(now))
    .execute(pool)
    .await?;
    Ok(())
}

/// A job's suggestion key: the posting its URL names on a known ATS, else the
/// URL itself.
pub fn job_key(url: &str) -> String {
    let reference = detail::posting_ref(url).unwrap_or_else(|| canonicalize_url_key(url));
    format!("job:{reference}")
}

/// Lower-case words only, so punctuation and spacing don't matter.
fn plain(text: &str) -> String {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn same_words(company: &str, title: &str, location: Option<&str>) -> Option<String> {
    let (company, title) = (plain(company), plain(title));
    let location = plain(location.unwrap_or_default());
    (!company.is_empty() && !title.is_empty()).then(|| format!("{company}|{title}|{location}"))
}

/// The saved jobs, ready to compare candidates with. A run loads it once.
#[derive(Default)]
pub struct SavedJobs {
    by_posting: HashMap<String, String>,
    by_url: HashMap<String, String>,
    by_words: HashMap<String, String>,
}

impl SavedJobs {
    pub async fn load(pool: &SqlitePool) -> Result<Self, AppError> {
        let rows: Vec<(String, String, String, String, String, Option<String>)> =
            sqlx::query_as("SELECT id, url, canonical_key, company, title, location FROM jobs")
                .fetch_all(pool)
                .await?;
        let mut saved = Self::default();
        for (id, url, canonical_key, company, title, location) in rows {
            if let Some(posting) = detail::posting_ref(&url) {
                saved.by_posting.insert(posting, id.clone());
            }
            if let Some(words) = same_words(&company, &title, location.as_deref()) {
                saved.by_words.insert(words, id.clone());
            }
            saved.by_url.insert(canonical_key, id);
        }
        Ok(saved)
    }

    /// The saved job for this posting: first by the posting its URL names on a
    /// known ATS, then by the URL's key.
    pub fn same_posting(&self, url: &str) -> Option<&str> {
        let by_posting = detail::posting_ref(url).and_then(|p| self.by_posting.get(&p));
        by_posting
            .or_else(|| self.by_url.get(&canonicalize_url_key(url)))
            .map(String::as_str)
    }

    /// A saved job with the same company, title and place. It may be another
    /// opening, so the user is told and nothing is dropped.
    pub fn possible_duplicate(
        &self,
        company: &str,
        title: &str,
        location: Option<&str>,
    ) -> Option<&str> {
        let words = same_words(company, title, location)?;
        self.by_words.get(&words).map(String::as_str)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Job,
    Board,
    Query,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Job => "job",
            Self::Board => "board",
            Self::Query => "query",
        }
    }

    /// New suggestions of this kind a night. The rest wait.
    fn nightly_cap(self) -> i64 {
        match self {
            Self::Job => 30,
            Self::Board => 10,
            Self::Query => 5,
        }
    }
}

/// A job to add. Every text in it came from a source and is untrusted.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct JobProposal {
    /// Where Apply goes, exactly as the source requires.
    pub url: String,
    pub company: String,
    pub title: String,
    pub location: Option<String>,
    pub workplace_type: Option<String>,
    pub posted_at: Option<String>,
    /// Guarded posting text, saved with the job on approval.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// What the posting guard found, when it flagged anything.
    pub guard_flags_json: Option<String>,
}

/// A company's job board to scan from now on.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct BoardProposal {
    /// Made from the board name. The user can change it once saved.
    pub company: String,
    pub provider: String,
    pub board_name: String,
    pub careers_url: String,
    pub postings: u32,
    pub matches: u32,
}

/// A search to run on later nights, shown exactly as it would be sent.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct QueryProposal {
    /// Its row in `discovery_queries`.
    pub query_id: String,
    pub source: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Proposal {
    Job(JobProposal),
    Board(BoardProposal),
    Query(QueryProposal),
}

/// One line of text.
fn is_line(text: &str) -> bool {
    !text.trim().is_empty() && !text.chars().any(char::is_control)
}

fn is_web_address(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|url| {
        matches!(url.scheme(), "https" | "http")
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
    })
}

impl Proposal {
    pub fn kind(&self) -> Kind {
        match self {
            Self::Job(_) => Kind::Job,
            Self::Board(_) => Kind::Board,
            Self::Query(_) => Kind::Query,
        }
    }

    /// Why it could never be approved. Such a proposal is not queued.
    pub fn problem(&self) -> Option<&'static str> {
        match self {
            Self::Job(job) if !is_web_address(&job.url) => Some("the job has no web address"),
            Self::Job(job) if !is_line(&job.company) || !is_line(&job.title) => {
                Some("the job needs a company and a title, each on one line")
            }
            Self::Board(board) if board.address().is_none() => {
                Some("the board is not on a known job board host")
            }
            Self::Board(board)
                if !is_line(&board.company) || board.company.chars().count() > 200 =>
            {
                Some("the board needs a company name")
            }
            Self::Query(query) if !is_line(&query.text) || query.query_id.is_empty() => {
                Some("the query is empty")
            }
            _ => None,
        }
    }

    /// What makes it the same suggestion again.
    pub fn dedupe_key(&self) -> String {
        match self {
            Self::Job(job) => job_key(&job.url),
            Self::Board(board) => format!(
                "board:{}:{}",
                board.provider.to_lowercase(),
                board.board_name.to_lowercase()
            ),
            Self::Query(query) => format!("query:{}:{}", query.source, plain_query(&query.text)),
        }
    }

    fn to_json(&self) -> Result<String, AppError> {
        let json = match self {
            Self::Job(job) => serde_json::to_string(job),
            Self::Board(board) => serde_json::to_string(board),
            Self::Query(query) => serde_json::to_string(query),
        };
        Ok(json.map_err(anyhow::Error::from)?)
    }

    fn from_json(kind: &str, json: &str) -> Option<Self> {
        match kind {
            "job" => serde_json::from_str(json).ok().map(Self::Job),
            "board" => serde_json::from_str(json).ok().map(Self::Board),
            "query" => serde_json::from_str(json).ok().map(Self::Query),
            _ => None,
        }
    }
}

impl BoardProposal {
    /// The board's address, rebuilt on the provider's own host from checked
    /// parts. A found address is never used as it is. `None` when it is on no
    /// known host, or on one that doesn't match the provider and the name.
    pub fn address(&self) -> Option<String> {
        let address = board_url(&self.provider, &self.careers_url, Some(&self.board_name))?;
        let lower = address.to_ascii_lowercase();
        let (host, path) = lower.strip_prefix("https://")?.split_once('/')?;
        let name = self.board_name.to_ascii_lowercase();
        let named =
            host.starts_with(&format!("{name}.")) || path.split('/').any(|segment| segment == name);
        (named && host.contains(&self.provider.to_ascii_lowercase())).then_some(address)
    }
}

/// A query's text without case or extra spaces. Its punctuation can change
/// what it searches for, so that stays.
fn plain_query(text: &str) -> String {
    let words: Vec<&str> = text.split_whitespace().collect();
    words.join(" ").to_lowercase()
}

/// Words from the source that back a value.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Quote {
    pub field: String,
    pub quote: String,
}

pub struct NewSuggestion<'a> {
    pub proposal: Proposal,
    pub source: &'a str,
    pub hit_id: Option<&'a str>,
    pub quotes: &'a [Quote],
    pub reason: Option<&'a str>,
}

/// What became of a new suggestion.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Added {
    New,
    /// It was suggested before, whatever the user then did.
    Known,
    /// The job is already saved.
    Saved,
    /// The night's cap for its kind is used up. A later night can add it.
    Waits,
}

/// Adds a suggestion unless it is a repeat or over the cap. `night` is when
/// the night's window opened, so a cap holds for the whole night.
pub async fn add_suggestion(
    pool: &SqlitePool,
    saved: &SavedJobs,
    new: NewSuggestion<'_>,
    night: DateTime<Utc>,
    now: DateTime<Utc>,
) -> Result<Added, AppError> {
    if let Some(problem) = new.proposal.problem() {
        return Err(AppError::BadRequest(problem.into()));
    }
    let mut possible_duplicate = None;
    if let Proposal::Job(job) = &new.proposal {
        if saved.same_posting(&job.url).is_some() {
            return Ok(Added::Saved);
        }
        possible_duplicate =
            saved.possible_duplicate(&job.company, &job.title, job.location.as_deref());
    }
    let (kind, key) = (new.proposal.kind(), new.proposal.dedupe_key());
    let known: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM discovery_suggestions WHERE dedupe_key = ?1)",
    )
    .bind(&key)
    .fetch_one(pool)
    .await?;
    if known {
        return Ok(Added::Known);
    }
    let tonight: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM discovery_suggestions WHERE kind = ?1 AND created_at >= ?2",
    )
    .bind(kind.as_str())
    .bind(stamp(night))
    .fetch_one(pool)
    .await?;
    if tonight >= kind.nightly_cap() {
        return Ok(Added::Waits);
    }
    let quotes = serde_json::to_string(new.quotes).map_err(anyhow::Error::from)?;
    let added = sqlx::query(
        "INSERT INTO discovery_suggestions
         (id, kind, dedupe_key, source, hit_id, payload_json, quotes_json, reason,
          possible_duplicate_job_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(dedupe_key) DO NOTHING",
    )
    .bind(new_id())
    .bind(kind.as_str())
    .bind(&key)
    .bind(new.source)
    .bind(new.hit_id)
    .bind(new.proposal.to_json()?)
    .bind(quotes)
    .bind(new.reason)
    .bind(possible_duplicate)
    .bind(stamp(now))
    .execute(pool)
    .await?;
    Ok(if added.rows_affected() > 0 {
        Added::New
    } else {
        Added::Known
    })
}

#[derive(Debug, Clone)]
pub struct Suggestion {
    pub id: String,
    pub source: String,
    pub proposal: Proposal,
    pub quotes: Vec<Quote>,
    pub reason: Option<String>,
    pub possible_duplicate_job_id: Option<String>,
    /// `pending`, `approved`, `rejected` or `expired`.
    pub status: String,
    pub created_at: String,
}

impl Suggestion {
    /// True while the user can still decide on it.
    pub fn is_open(&self, now: DateTime<Utc>) -> bool {
        self.status == "pending" && self.created_at > expired_before(now)
    }
}

#[derive(sqlx::FromRow)]
struct SuggestionRow {
    id: String,
    kind: String,
    source: String,
    payload_json: String,
    quotes_json: Option<String>,
    reason: Option<String>,
    possible_duplicate_job_id: Option<String>,
    status: String,
    created_at: String,
}

impl SuggestionRow {
    fn read(self) -> Option<Suggestion> {
        let Some(proposal) = Proposal::from_json(&self.kind, &self.payload_json) else {
            tracing::warn!(suggestion = %self.id, "a discovery suggestion can't be read");
            return None;
        };
        let quotes = self.quotes_json.as_deref();
        Some(Suggestion {
            id: self.id,
            source: self.source,
            proposal,
            quotes: quotes
                .and_then(|json| serde_json::from_str(json).ok())
                .unwrap_or_default(),
            reason: self.reason,
            possible_duplicate_job_id: self.possible_duplicate_job_id,
            status: self.status,
            created_at: self.created_at,
        })
    }
}

const SUGGESTION_SELECT: &str =
    "SELECT id, kind, source, payload_json, quotes_json, reason, possible_duplicate_job_id,
            status, created_at
     FROM discovery_suggestions";

/// What waits for the user, oldest first within each kind.
pub async fn open_suggestions(
    pool: &SqlitePool,
    now: DateTime<Utc>,
) -> Result<Vec<Suggestion>, AppError> {
    let sql = format!(
        "{SUGGESTION_SELECT} WHERE status = 'pending' AND created_at > ?1
         ORDER BY kind, created_at, rowid"
    );
    let rows: Vec<SuggestionRow> = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(expired_before(now))
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().filter_map(SuggestionRow::read).collect())
}

pub async fn suggestion(pool: &SqlitePool, id: &str) -> Result<Option<Suggestion>, AppError> {
    let sql = format!("{SUGGESTION_SELECT} WHERE id = ?1");
    let row: Option<SuggestionRow> = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(row.and_then(SuggestionRow::read))
}

/// The user's decision on a pending suggestion, and what it created or found.
#[derive(Debug, Default, Clone, Serialize, ToSchema)]
pub struct Decision {
    pub id: String,
    /// `approved` or `rejected`.
    pub status: String,
    /// The job an approval added, or the saved one it matched.
    pub job_id: Option<String>,
    /// The saved source an approved board became, or the one it matched.
    pub source_id: Option<String>,
}

/// Records it. False when the suggestion was no longer pending.
pub async fn record_decision(
    pool: &SqlitePool,
    decision: &Decision,
    now: DateTime<Utc>,
) -> Result<bool, AppError> {
    let done = sqlx::query(
        "UPDATE discovery_suggestions SET status = ?2, job_id = ?3, source_id = ?4, decided_at = ?5
         WHERE id = ?1 AND status = 'pending'",
    )
    .bind(&decision.id)
    .bind(&decision.status)
    .bind(&decision.job_id)
    .bind(&decision.source_id)
    .bind(stamp(now))
    .execute(pool)
    .await?;
    Ok(done.rows_affected() > 0)
}

/// Expires old pending suggestions, then deletes old hits that no pending
/// suggestion needs.
pub async fn expire(pool: &SqlitePool, now: DateTime<Utc>) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE discovery_suggestions SET status = 'expired', decided_at = ?1
         WHERE status = 'pending' AND created_at <= ?2",
    )
    .bind(stamp(now))
    .bind(expired_before(now))
    .execute(pool)
    .await?;
    sqlx::query(
        "DELETE FROM discovery_hits WHERE last_seen_at < ?1 AND id NOT IN
         (SELECT hit_id FROM discovery_suggestions WHERE status = 'pending' AND hit_id IS NOT NULL)",
    )
    .bind(stamp(now - Duration::days(HIT_DAYS)))
    .execute(pool)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests;
