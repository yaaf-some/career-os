//! Scoring and search rules edited in the app: read, save, history, YAML
//! import and export, and how many jobs a rescore would touch.

use crate::state::UserState;
use axum::{extract::Path, Json};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    error::AppError,
    profile::{
        load_profile,
        rules::{self, FileRead, ImportIssue, RuleKind, SkillsRules},
        yaml::json_to_yaml,
        ScoringWeights, TargetingConfig,
    },
    routes::ai::{rescore_impact, RescoreImpact},
    state::AppState,
};

/// Mirrors the posting-age limit `routes::sources` sends when none is set.
const DEFAULT_MAX_POSTING_AGE_DAYS: u32 = 45;

/// The scanner's built-in lists, kept equal to `scanner/src/filter.mjs` by a
/// scanner test.
const SCANNER_DEFAULTS: &str = include_str!("../profile/scanner_defaults.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum RulesSource {
    /// Saved in the app.
    App,
    /// Read from the YAML file, which stays in charge until rules are saved.
    Files,
    /// Neither: built-in defaults apply.
    None,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RuleStatus {
    pub source: RulesSource,
    pub updated_at: Option<String>,
    pub file_found: bool,
    /// Why the rules in charge cannot be read.
    pub problem: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TargetingState {
    pub status: RuleStatus,
    pub rules: TargetingConfig,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SkillsState {
    pub status: RuleStatus,
    pub rules: SkillsRules,
}

#[derive(Debug, Serialize, Deserialize, ToSchema)]
#[serde(rename_all(serialize = "camelCase", deserialize = "camelCase"))]
pub struct ScannerDefaults {
    pub max_yoe: u32,
    #[serde(default)]
    pub max_posting_age_days: u32,
    pub strict_location: bool,
    pub remote_us: bool,
    pub target_title_keywords: Vec<String>,
    pub excluded_seniority: Vec<String>,
    pub excluded_domains: Vec<String>,
    pub metro_areas: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RulesResponse {
    pub targeting: TargetingState,
    pub skills: SkillsState,
    pub scanner_defaults: ScannerDefaults,
    pub default_weights: ScoringWeights,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FileImport {
    pub found: bool,
    /// Set when the file cannot be imported at all.
    pub error: Option<String>,
    pub issues: Vec<ImportIssue>,
    /// Values the app refuses to save; fix them in the form first.
    pub invalid: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TargetingImport {
    pub file: FileImport,
    pub rules: Option<TargetingConfig>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SkillsImport {
    pub file: FileImport,
    pub rules: Option<SkillsRules>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ImportPreview {
    pub targeting: TargetingImport,
    pub skills: SkillsImport,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ImportRequest {
    pub kinds: Vec<RuleKind>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RuleRevision {
    pub id: String,
    pub created_at: String,
    pub summary: String,
    /// The version in charge now.
    pub current: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RulesYaml {
    pub filename: String,
    pub yaml: String,
}

fn parse_kind(raw: &str) -> Result<RuleKind, AppError> {
    RuleKind::ALL
        .into_iter()
        .find(|kind| kind.as_str() == raw)
        .ok_or_else(|| AppError::NotFound(format!("no rules called {raw}")))
}

fn scanner_defaults() -> Result<ScannerDefaults, AppError> {
    let mut defaults: ScannerDefaults =
        serde_json::from_str(SCANNER_DEFAULTS).map_err(|e| AppError::Internal(e.into()))?;
    defaults.max_posting_age_days = DEFAULT_MAX_POSTING_AGE_DAYS;
    Ok(defaults)
}

/// The rules in charge for one kind: app, then file, then defaults.
async fn current<T>(
    state: &AppState,
    kind: RuleKind,
    file: FileRead<T>,
    from_files: Option<T>,
) -> Result<(RuleStatus, T), AppError>
where
    T: Default + serde::de::DeserializeOwned,
{
    let mut status = RuleStatus {
        source: RulesSource::None,
        updated_at: None,
        file_found: file.found,
        problem: None,
    };
    let rules = match rules::load_stored(&state.pool, kind).await? {
        Some(stored) => {
            status.source = RulesSource::App;
            status.updated_at = Some(stored.updated_at);
            serde_json::from_str(&stored.body_json).unwrap_or_else(|err| {
                status.problem = Some(format!(
                    "The saved rules can't be read, so none are used. Restore an earlier \
                     version or go back to the file. ({err})"
                ));
                T::default()
            })
        }
        None => {
            status.problem = file
                .error
                .map(|e| format!("{} isn't being used: {e}", kind.file_name()));
            match from_files {
                Some(rules) => {
                    status.source = RulesSource::Files;
                    rules
                }
                None => T::default(),
            }
        }
    };
    Ok((status, rules))
}

async fn rules_response(state: &AppState) -> Result<RulesResponse, AppError> {
    let data_dir = &state.config.data_dir;
    let files = load_profile(data_dir);
    let file_skills = files
        .skills
        .as_ref()
        .map(|config| SkillsRules::from_config(config, &mut Vec::new()));
    let (status, targeting) = current(
        state,
        RuleKind::Targeting,
        rules::read_targeting_file(data_dir),
        files.targeting,
    )
    .await?;
    let targeting = TargetingState {
        status,
        rules: targeting,
    };
    let (status, skills) = current(
        state,
        RuleKind::Skills,
        rules::read_skills_file(data_dir),
        file_skills,
    )
    .await?;
    Ok(RulesResponse {
        targeting,
        skills: SkillsState {
            status,
            rules: skills,
        },
        scanner_defaults: scanner_defaults()?,
        default_weights: ScoringWeights::default(),
    })
}

fn invalid(errors: &[String]) -> AppError {
    AppError::BadRequest(errors.join("; "))
}

#[utoipa::path(
    get,
    path = "/api/rules",
    responses((status = 200, description = "Targeting and skills rules in charge, with the scanner defaults", body = RulesResponse)),
    tag = "rules"
)]
pub async fn get_rules(UserState(state): UserState) -> Result<Json<RulesResponse>, AppError> {
    Ok(Json(rules_response(&state).await?))
}

#[utoipa::path(
    put,
    path = "/api/rules/targeting",
    request_body = TargetingConfig,
    responses(
        (status = 200, description = "Targeting saved in the app", body = RulesResponse),
        (status = 400, description = "A value is out of range", body = crate::error::ErrorResponse)
    ),
    tag = "rules"
)]
pub async fn save_targeting(
    UserState(state): UserState,
    Json(mut body): Json<TargetingConfig>,
) -> Result<Json<RulesResponse>, AppError> {
    // App rules replace the whole file (ADR-004). A save that carries no
    // discovery block keeps the one in charge, so only an import removes it.
    // The fit and role-family blocks are kept the same way.
    if body.discovery.is_none() || body.fit.is_none() || body.role_families.is_empty() {
        let current = rules_response(&state).await?.targeting.rules;
        body.discovery = body.discovery.or(current.discovery);
        body.fit = body.fit.or(current.fit);
        if body.role_families.is_empty() {
            body.role_families = current.role_families;
        }
    }
    let errors = rules::validate_targeting(&mut body);
    if !errors.is_empty() {
        return Err(invalid(&errors));
    }
    rules::save(&state.pool, RuleKind::Targeting, &body).await?;
    Ok(Json(rules_response(&state).await?))
}

#[utoipa::path(
    put,
    path = "/api/rules/skills",
    request_body = SkillsRules,
    responses(
        (status = 200, description = "Skills saved in the app", body = RulesResponse),
        (status = 400, description = "A value is out of range", body = crate::error::ErrorResponse)
    ),
    tag = "rules"
)]
pub async fn save_skills(
    UserState(state): UserState,
    Json(mut body): Json<SkillsRules>,
) -> Result<Json<RulesResponse>, AppError> {
    let errors = rules::validate_skills(&mut body);
    if !errors.is_empty() {
        return Err(invalid(&errors));
    }
    rules::save(&state.pool, RuleKind::Skills, &body).await?;
    Ok(Json(rules_response(&state).await?))
}

#[utoipa::path(
    delete,
    path = "/api/rules/{kind}/saved",
    params(("kind" = String, Path, description = "`targeting` or `skills`")),
    responses((status = 200, description = "App rules removed; the YAML file applies again", body = RulesResponse)),
    tag = "rules"
)]
pub async fn revert_rules(
    UserState(state): UserState,
    Path(kind): Path<String>,
) -> Result<Json<RulesResponse>, AppError> {
    rules::remove(&state.pool, parse_kind(&kind)?).await?;
    Ok(Json(rules_response(&state).await?))
}

fn describe(kind: RuleKind, body_json: &str) -> String {
    let summary = match kind {
        RuleKind::Targeting => serde_json::from_str::<TargetingConfig>(body_json).map(|t| {
            let w = &t.scoring_weights;
            let roles = match t.roles.primary.as_slice() {
                [] => "No roles".to_string(),
                [only] => only.clone(),
                [first, rest @ ..] => format!("{first} +{}", rest.len()),
            };
            format!(
                "{roles} · weights {}/{}/{}/{} · {} dealbreakers",
                w.role_stack,
                w.level_reachability,
                w.vibe_culture,
                w.logistics_comp,
                t.hard_dealbreakers.len()
            )
        }),
        RuleKind::Skills => serde_json::from_str::<SkillsRules>(body_json).map(|s| {
            let claimable: usize = s
                .strong_production
                .iter()
                .chain(&s.working_hands_on)
                .map(|g| g.skills.len())
                .sum();
            format!(
                "{claimable} claimable skills · {} learning · {} not my lane",
                s.active_learning_wip.len(),
                s.not_my_lane.len()
            )
        }),
    };
    summary.unwrap_or_else(|_| "Unreadable version".to_string())
}

#[utoipa::path(
    get,
    path = "/api/rules/{kind}/revisions",
    params(("kind" = String, Path, description = "`targeting` or `skills`")),
    responses((status = 200, description = "Saved versions, newest first", body = [RuleRevision])),
    tag = "rules"
)]
pub async fn list_revisions(
    UserState(state): UserState,
    Path(kind): Path<String>,
) -> Result<Json<Vec<RuleRevision>>, AppError> {
    let kind = parse_kind(&kind)?;
    let saved = rules::load_stored(&state.pool, kind)
        .await?
        .map(|s| s.body_json);
    let mut current_found = false;
    let list = rules::revisions(&state.pool, kind)
        .await?
        .into_iter()
        .map(|r| {
            // Newest first, so only the latest copy of the saved body is marked.
            let current = !current_found && saved.as_deref() == Some(r.body_json.as_str());
            current_found |= current;
            RuleRevision {
                summary: describe(kind, &r.body_json),
                id: r.id,
                created_at: r.created_at,
                current,
            }
        })
        .collect();
    Ok(Json(list))
}

#[utoipa::path(
    post,
    path = "/api/rules/{kind}/revisions/{revision_id}/restore",
    params(
        ("kind" = String, Path, description = "`targeting` or `skills`"),
        ("revision_id" = String, Path, description = "Revision id")
    ),
    responses(
        (status = 200, description = "That version is in charge again", body = RulesResponse),
        (status = 404, description = "No such version", body = crate::error::ErrorResponse)
    ),
    tag = "rules"
)]
pub async fn restore_revision(
    UserState(state): UserState,
    Path((kind, revision_id)): Path<(String, String)>,
) -> Result<Json<RulesResponse>, AppError> {
    let kind = parse_kind(&kind)?;
    let revision = rules::revisions(&state.pool, kind)
        .await?
        .into_iter()
        .find(|r| r.id == revision_id)
        .ok_or_else(|| AppError::NotFound("that version no longer exists".into()))?;
    let unreadable =
        |e: serde_json::Error| AppError::BadRequest(format!("that version can't be read: {e}"));
    match kind {
        RuleKind::Targeting => {
            let mut body: TargetingConfig =
                serde_json::from_str(&revision.body_json).map_err(unreadable)?;
            // A version saved before the fit blocks existed has none. Restoring
            // it keeps the blocks in charge, as a save does.
            if body.fit.is_none() || body.role_families.is_empty() {
                let current = rules_response(&state).await?.targeting.rules;
                body.fit = body.fit.or(current.fit);
                if body.role_families.is_empty() {
                    body.role_families = current.role_families;
                }
            }
            rules::save(&state.pool, kind, &body).await?;
        }
        RuleKind::Skills => {
            let body: SkillsRules =
                serde_json::from_str(&revision.body_json).map_err(unreadable)?;
            rules::save(&state.pool, kind, &body).await?;
        }
    }
    Ok(Json(rules_response(&state).await?))
}

fn preview<T: Clone>(
    read: FileRead<T>,
    validate: fn(&mut T) -> Vec<String>,
) -> (FileImport, Option<T>) {
    let invalid = read
        .rules
        .clone()
        .map(|mut rules| validate(&mut rules))
        .unwrap_or_default();
    (
        FileImport {
            found: read.found,
            error: read.error,
            issues: read.issues,
            invalid,
        },
        read.rules,
    )
}

fn import_preview(state: &AppState) -> ImportPreview {
    let data_dir = &state.config.data_dir;
    let (file, rules_) = preview(
        rules::read_targeting_file(data_dir),
        rules::validate_targeting,
    );
    let targeting = TargetingImport {
        file,
        rules: rules_,
    };
    let (file, rules_) = preview(rules::read_skills_file(data_dir), rules::validate_skills);
    ImportPreview {
        targeting,
        skills: SkillsImport {
            file,
            rules: rules_,
        },
    }
}

#[utoipa::path(
    get,
    path = "/api/rules/import",
    responses((status = 200, description = "What importing the YAML files would produce and lose; changes nothing", body = ImportPreview)),
    tag = "rules"
)]
pub async fn preview_import(UserState(state): UserState) -> Json<ImportPreview> {
    Json(import_preview(&state))
}

fn importable<'a, T>(
    kind: RuleKind,
    file: &FileImport,
    rules: &'a Option<T>,
) -> Result<&'a T, AppError> {
    let name = kind.file_name();
    if let Some(error) = &file.error {
        return Err(AppError::BadRequest(format!("{name}: {error}")));
    }
    if !file.invalid.is_empty() {
        return Err(AppError::BadRequest(format!(
            "{name}: {}",
            file.invalid.join("; ")
        )));
    }
    rules
        .as_ref()
        .ok_or_else(|| AppError::BadRequest(format!("{name} was not found")))
}

#[utoipa::path(
    post,
    path = "/api/rules/import",
    request_body = ImportRequest,
    responses(
        (status = 200, description = "The chosen files were read once into app rules", body = RulesResponse),
        (status = 400, description = "A chosen file cannot be imported; nothing was saved", body = crate::error::ErrorResponse)
    ),
    tag = "rules"
)]
pub async fn import_files(
    UserState(state): UserState,
    Json(req): Json<ImportRequest>,
) -> Result<Json<RulesResponse>, AppError> {
    if req.kinds.is_empty() {
        return Err(AppError::BadRequest("choose a file to import".into()));
    }
    let found = import_preview(&state);
    // Check every chosen file before saving any of them.
    let targeting = req
        .kinds
        .contains(&RuleKind::Targeting)
        .then(|| {
            importable(
                RuleKind::Targeting,
                &found.targeting.file,
                &found.targeting.rules,
            )
        })
        .transpose()?;
    let skills = req
        .kinds
        .contains(&RuleKind::Skills)
        .then(|| importable(RuleKind::Skills, &found.skills.file, &found.skills.rules))
        .transpose()?;
    if let Some(body) = targeting {
        rules::save(&state.pool, RuleKind::Targeting, body).await?;
    }
    if let Some(body) = skills {
        rules::save(&state.pool, RuleKind::Skills, body).await?;
    }
    Ok(Json(rules_response(&state).await?))
}

/// Drops empty settings so the exported file reads cleanly.
fn compact(value: &mut serde_json::Value) {
    use serde_json::Value;
    match value {
        Value::Object(map) => {
            map.values_mut().for_each(compact);
            map.retain(|_, v| match v {
                Value::Null => false,
                Value::Array(a) => !a.is_empty(),
                Value::Object(o) => !o.is_empty(),
                _ => true,
            });
        }
        Value::Array(items) => items.iter_mut().for_each(compact),
        _ => {}
    }
}

#[utoipa::path(
    get,
    path = "/api/rules/{kind}/yaml",
    params(("kind" = String, Path, description = "`targeting` or `skills`")),
    responses((status = 200, description = "The rules in charge, written as YAML to copy", body = RulesYaml)),
    tag = "rules"
)]
pub async fn export_yaml(
    UserState(state): UserState,
    Path(kind): Path<String>,
) -> Result<Json<RulesYaml>, AppError> {
    let kind = parse_kind(&kind)?;
    let current = rules_response(&state).await?;
    let (problem, value) = match kind {
        RuleKind::Targeting => (
            current.targeting.status.problem,
            serde_json::to_value(&current.targeting.rules),
        ),
        RuleKind::Skills => (
            current.skills.status.problem,
            serde_json::to_value(current.skills.rules.to_config()),
        ),
    };
    if let Some(problem) = problem {
        return Err(AppError::Conflict(problem));
    }
    let mut value = value.map_err(|e| AppError::Internal(e.into()))?;
    compact(&mut value);
    let yaml = json_to_yaml(&value).map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;
    Ok(Json(RulesYaml {
        filename: kind.file_name().to_string(),
        yaml,
    }))
}

#[utoipa::path(
    get,
    path = "/api/rules/rescore-impact",
    responses((status = 200, description = "How many jobs a rescore would put back in the scoring queue", body = RescoreImpact)),
    tag = "rules"
)]
pub async fn get_rescore_impact(
    UserState(state): UserState,
) -> Result<Json<RescoreImpact>, AppError> {
    Ok(Json(rescore_impact(&state.pool).await?))
}

pub fn router() -> axum::Router<AppState> {
    use axum::routing::{delete, get, post, put};
    axum::Router::new()
        .route("/api/rules", get(get_rules))
        .route("/api/rules/targeting", put(save_targeting))
        .route("/api/rules/skills", put(save_skills))
        .route("/api/rules/import", get(preview_import).post(import_files))
        .route("/api/rules/rescore-impact", get(get_rescore_impact))
        .route("/api/rules/{kind}/saved", delete(revert_rules))
        .route("/api/rules/{kind}/revisions", get(list_revisions))
        .route(
            "/api/rules/{kind}/revisions/{revision_id}/restore",
            post(restore_revision),
        )
        .route("/api/rules/{kind}/yaml", get(export_yaml))
}

#[derive(utoipa::OpenApi)]
#[openapi(paths(
    get_rules,
    save_targeting,
    save_skills,
    revert_rules,
    list_revisions,
    restore_revision,
    preview_import,
    import_files,
    export_yaml,
    get_rescore_impact
))]
pub struct Doc;

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use reqwest::{Method, StatusCode};
    use serde_json::{json, Value};

    use super::*;
    use crate::{ai::MockAiProvider, config::AppConfig};

    /// The rules routes on a local port, with a synthetic targeting file.
    async fn app() -> (String, std::path::PathBuf) {
        let (base, dir, _) = app_with_pool().await;
        (base, dir)
    }

    async fn app_with_pool() -> (String, std::path::PathBuf, sqlx::SqlitePool) {
        let dir =
            std::env::temp_dir().join(format!("career-os-rules-api-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("profile")).unwrap();
        std::fs::write(
            dir.join("profile/targeting.yml"),
            "status: verified\nprimary_roles: [Platform Engineer]\ncandidate:\n  years_of_experience: 2\n",
        )
        .unwrap();
        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        let config = AppConfig {
            data_dir: dir.clone(),
            ..AppConfig::default()
        };
        let state = AppState::for_test(pool.clone(), config, Arc::new(MockAiProvider));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let service = router().with_state(state);
        tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
        (base, dir, pool)
    }

    async fn call(base: &str, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
        let method = Method::from_bytes(method.as_bytes()).unwrap();
        let mut request = reqwest::Client::new().request(method, format!("{base}{uri}"));
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }

    #[test]
    fn scanner_defaults_are_readable() {
        let defaults = scanner_defaults().unwrap();
        assert!(!defaults.target_title_keywords.is_empty());
        assert_eq!(defaults.max_yoe, 4);
    }

    #[tokio::test]
    async fn import_save_history_revert_and_export() {
        let (app, dir) = app().await;
        let file = std::fs::read_to_string(dir.join("profile/targeting.yml")).unwrap();

        let (_, rules) = call(&app, "GET", "/api/rules", None).await;
        assert_eq!(rules["targeting"]["status"]["source"], "files");
        assert_eq!(rules["skills"]["status"]["source"], "none");

        let (_, preview) = call(&app, "GET", "/api/rules/import", None).await;
        assert_eq!(
            preview["targeting"]["file"]["issues"][0]["path"],
            "primary_roles"
        );
        assert_eq!(preview["skills"]["file"]["found"], false);

        // One missing file stops the whole import.
        let both = json!({ "kinds": ["targeting", "skills"] });
        let (status, _) = call(&app, "POST", "/api/rules/import", Some(both)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (_, rules) = call(&app, "GET", "/api/rules", None).await;
        assert_eq!(rules["targeting"]["status"]["source"], "files");

        let one = json!({ "kinds": ["targeting"] });
        let (status, imported) = call(&app, "POST", "/api/rules/import", Some(one)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(imported["targeting"]["status"]["source"], "app");

        let mut body = imported["targeting"]["rules"].clone();
        body["scoring_weights"]["role_stack"] = json!(90);
        let (status, error) = call(&app, "PUT", "/api/rules/targeting", Some(body.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(error["error"].as_str().unwrap().contains("total 100"));

        body["scoring_weights"] = json!({
            "role_stack": 70, "level_reachability": 10,
            "vibe_culture": 10, "logistics_comp": 10
        });
        body["roles"]["primary"] = json!(["Example Engineer"]);
        let (status, saved) = call(&app, "PUT", "/api/rules/targeting", Some(body)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            saved["targeting"]["rules"]["scoring_weights"]["role_stack"],
            70
        );

        let (_, history) = call(&app, "GET", "/api/rules/targeting/revisions", None).await;
        assert_eq!(history.as_array().unwrap().len(), 2);
        assert_eq!(history[0]["current"], true);
        assert_eq!(history[1]["current"], false);

        let (_, yaml) = call(&app, "GET", "/api/rules/targeting/yaml", None).await;
        assert!(yaml["yaml"].as_str().unwrap().contains("Example Engineer"));

        let (status, reverted) = call(&app, "DELETE", "/api/rules/targeting/saved", None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(reverted["targeting"]["status"]["source"], "files");

        let id = history[0]["id"].as_str().unwrap();
        let uri = format!("/api/rules/targeting/revisions/{id}/restore");
        let (status, restored) = call(&app, "POST", &uri, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            restored["targeting"]["rules"]["roles"]["primary"][0],
            "Example Engineer"
        );

        let (status, _) = call(&app, "DELETE", "/api/rules/other/saved", None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        // DATA_DIR is never written.
        assert_eq!(
            std::fs::read_to_string(dir.join("profile/targeting.yml")).unwrap(),
            file
        );
        assert_eq!(std::fs::read_dir(dir.join("profile")).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn a_save_without_a_discovery_block_keeps_the_one_in_charge() {
        let (app, dir) = app().await;
        std::fs::write(
            dir.join("profile/targeting.yml"),
            "roles: { primary: [Platform Engineer] }\n\
             discovery: { enabled: true, redact: [Zed Placeholder], sources: { hn: true } }\n",
        )
        .unwrap();
        let (_, rules) = call(&app, "GET", "/api/rules", None).await;
        let loaded = rules["targeting"]["rules"].clone();
        assert_eq!(loaded["discovery"]["sources"]["hn"], true);

        // The web form sends back what it loaded, with its edits spread on top.
        let (status, saved) = call(&app, "PUT", "/api/rules/targeting", Some(loaded.clone())).await;
        assert_eq!(status, StatusCode::OK, "{saved}");
        let kept = &saved["targeting"]["rules"]["discovery"];
        assert_eq!(*kept, loaded["discovery"]);

        // Nor does a client that sends no block (`null` reads the same).
        let mut body = loaded.clone();
        body.as_object_mut().unwrap().remove("discovery");
        body["positive_boosts"] = json!(["a change"]);
        let (_, saved) = call(&app, "PUT", "/api/rules/targeting", Some(body)).await;
        let kept = &saved["targeting"]["rules"]["discovery"];
        assert_eq!(*kept, loaded["discovery"]);

        // A save that carries a block replaces it.
        let mut body = loaded.clone();
        body["discovery"] = json!({ "sources": { "adzuna": true } });
        let (_, saved) = call(&app, "PUT", "/api/rules/targeting", Some(body)).await;
        let replaced = &saved["targeting"]["rules"]["discovery"];
        assert_eq!(replaced["enabled"], false);
        // The owner's default: an omitted source keeps its default, and HN is on.
        assert_eq!(replaced["sources"]["hn"], true);
        assert_eq!(replaced["sources"]["adzuna"], true);
        assert_eq!(replaced["redact"], json!([]));

        // A bad value is refused and nothing changes.
        let mut bad = loaded;
        bad["discovery"]["filter"]["max_level"] = json!(0);
        let (status, error) = call(&app, "PUT", "/api/rules/targeting", Some(bad)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(error["error"]
            .as_str()
            .unwrap()
            .contains("discovery.filter.max_level"));

        // An import takes the file as it is, here without a block.
        std::fs::write(
            dir.join("profile/targeting.yml"),
            "roles: { primary: [Platform Engineer] }\n",
        )
        .unwrap();
        let one = json!({ "kinds": ["targeting"] });
        let (_, imported) = call(&app, "POST", "/api/rules/import", Some(one)).await;
        assert!(imported["targeting"]["rules"].get("discovery").is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn a_save_or_restore_without_fit_or_families_keeps_them() {
        let (app, dir, pool) = app_with_pool().await;
        std::fs::write(
            dir.join("profile/targeting.yml"),
            "roles: { primary: [Platform Engineer] }\n\
             role_families:\n  - { id: sre, tier: core, titles: [sre] }\n\
             fit:\n  stretch_cap: 40\n  shortlist: { daily_cap: 4 }\n",
        )
        .unwrap();
        let (_, listing) = call(&app, "GET", "/api/rules", None).await;
        let loaded = listing["targeting"]["rules"].clone();
        assert_eq!(loaded["fit"]["stretch_cap"], 40);

        // A save that leaves both blocks out keeps them.
        let mut body = loaded.clone();
        let object = body.as_object_mut().unwrap();
        object.remove("fit");
        object.remove("role_families");
        body["positive_boosts"] = json!(["a change"]);
        let (status, saved) = call(&app, "PUT", "/api/rules/targeting", Some(body)).await;
        assert_eq!(status, StatusCode::OK, "{saved}");
        assert_eq!(saved["targeting"]["rules"]["fit"], loaded["fit"]);
        assert_eq!(
            saved["targeting"]["rules"]["role_families"],
            loaded["role_families"]
        );

        // A save that carries a fit block replaces it.
        let mut body = loaded.clone();
        body["fit"] = json!({ "stretch_cap": 30 });
        let (_, saved) = call(&app, "PUT", "/api/rules/targeting", Some(body)).await;
        assert_eq!(saved["targeting"]["rules"]["fit"]["stretch_cap"], 30);
        assert_eq!(
            saved["targeting"]["rules"]["fit"]["shortlist"]["daily_cap"],
            10
        );

        // A bad fit value is refused by name, and nothing changes.
        let mut bad = loaded.clone();
        bad["fit"]["weights"] = json!({ "stack": 90 });
        let (status, error) = call(&app, "PUT", "/api/rules/targeting", Some(bad)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(error["error"].as_str().unwrap().contains("fit.weights"));

        // A version saved before the blocks existed has none. Restoring it keeps
        // the blocks in charge, as a save does.
        let old = TargetingConfig {
            positive_boosts: vec!["an older version".into()],
            ..TargetingConfig::default()
        };
        rules::save(&pool, RuleKind::Targeting, &old).await.unwrap();
        let body = json!({
            "fit": { "stretch_cap": 30 },
            "role_families": [{ "id": "sre", "tier": "core", "titles": ["sre"] }],
        });
        let (status, _) = call(&app, "PUT", "/api/rules/targeting", Some(body)).await;
        assert_eq!(status, StatusCode::OK);
        // Newest first: the save above, then the older version.
        let (_, history) = call(&app, "GET", "/api/rules/targeting/revisions", None).await;
        let older = history[1]["id"].as_str().unwrap().to_string();
        let restore = format!("/api/rules/targeting/revisions/{older}/restore");
        let (status, restored) = call(&app, "POST", &restore, None).await;
        assert_eq!(status, StatusCode::OK, "{restored}");
        assert_eq!(
            restored["targeting"]["rules"]["positive_boosts"][0],
            "an older version"
        );
        assert_eq!(restored["targeting"]["rules"]["fit"]["stretch_cap"], 30);
        assert_eq!(
            restored["targeting"]["rules"]["role_families"][0]["id"],
            "sre"
        );
        let _ = std::fs::remove_dir_all(dir);
    }
}
