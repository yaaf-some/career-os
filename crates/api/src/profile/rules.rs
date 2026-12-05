//! Targeting and skills edited in the app (`profile_rules`), laid over the files.
//!
//! Only the user's own actions write here: a form save, a restore, or an import
//! of their YAML files. The files themselves are never written.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::Path,
};

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{Map, Value};
use sqlx::SqlitePool;
use utoipa::ToSchema;

use super::{yaml::parse_yaml_to_json, LoadedProfile, ProfileFileStatus};
use super::{SkillsConfig, TargetingConfig};
use crate::{
    db::{new_id, now_iso},
    discovery::settings,
    error::AppError,
    fit::settings::{FitConfig, RoleFamily, SIGNALS},
};

const MAX_REVISIONS: i64 = 30;
const MAX_SKILLS: usize = 600;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum RuleKind {
    Targeting,
    Skills,
}

impl RuleKind {
    pub const ALL: [RuleKind; 2] = [RuleKind::Targeting, RuleKind::Skills];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Targeting => "targeting",
            Self::Skills => "skills",
        }
    }

    pub fn file_name(self) -> &'static str {
        match self {
            Self::Targeting => "targeting.yml",
            Self::Skills => "skills.yml",
        }
    }
}

/// One category of skills. An empty name is the uncategorised list.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct SkillGroup {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub skills: Vec<String>,
}

/// `skills.yml` in the shape the app edits and stores. Only
/// `strong_production` and `working_hands_on` may be claimed in a resume.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(default)]
pub struct SkillsRules {
    pub status: Option<String>,
    pub updated_at: Option<String>,
    pub use_in: Vec<String>,
    pub strong_production: Vec<SkillGroup>,
    pub working_hands_on: Vec<SkillGroup>,
    pub active_learning_wip: Vec<String>,
    pub not_my_lane: Vec<String>,
}

/// Something an import cannot carry over exactly.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct ImportIssue {
    /// `lost`: not understood and left out. `changed`: kept in another form.
    pub level: IssueLevel,
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum IssueLevel {
    Lost,
    Changed,
}

impl ImportIssue {
    fn lost(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            level: IssueLevel::Lost,
            path: path.into(),
            message: message.into(),
        }
    }

    fn changed(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            level: IssueLevel::Changed,
            path: path.into(),
            message: message.into(),
        }
    }
}

impl SkillsRules {
    /// The claimable lists as the rest of the app reads them.
    pub fn to_config(&self) -> SkillsConfig {
        SkillsConfig {
            status: self.status.clone(),
            updated_at: self.updated_at.clone(),
            use_in: self.use_in.clone(),
            strong_production: groups_to_value(&self.strong_production),
            working_hands_on: groups_to_value(&self.working_hands_on),
            active_learning_wip: self.active_learning_wip.clone(),
            not_my_lane: self.not_my_lane.clone(),
        }
    }

    /// Reads the free-form category trees. Whatever the app does not read as a
    /// skill today is reported and left out, so an import never claims more
    /// than the file did.
    pub fn from_config(config: &SkillsConfig, issues: &mut Vec<ImportIssue>) -> Self {
        Self {
            status: config.status.clone(),
            updated_at: config.updated_at.clone(),
            use_in: config.use_in.clone(),
            strong_production: value_to_groups(
                &config.strong_production,
                "strong_production",
                issues,
            ),
            working_hands_on: value_to_groups(&config.working_hands_on, "working_hands_on", issues),
            active_learning_wip: config.active_learning_wip.clone(),
            not_my_lane: config.not_my_lane.clone(),
        }
    }
}

fn groups_to_value(groups: &[SkillGroup]) -> Value {
    match groups {
        [] => Value::Null,
        [only] if only.name.is_empty() => only.skills.clone().into(),
        _ => {
            let mut map = Map::new();
            for group in groups {
                let name = if group.name.is_empty() {
                    "other"
                } else {
                    &group.name
                };
                let entry = map
                    .entry(name.to_string())
                    .or_insert_with(|| Value::Array(Vec::new()));
                if let Value::Array(items) = entry {
                    items.extend(group.skills.iter().cloned().map(Value::String));
                }
            }
            Value::Object(map)
        }
    }
}

fn value_to_groups(value: &Value, path: &str, issues: &mut Vec<ImportIssue>) -> Vec<SkillGroup> {
    fn walk(
        value: &Value,
        name: &str,
        path: &str,
        groups: &mut Vec<SkillGroup>,
        issues: &mut Vec<ImportIssue>,
    ) {
        match value {
            Value::Null => {}
            Value::Array(items) => {
                let mut skills = Vec::new();
                for (index, item) in items.iter().enumerate() {
                    match item {
                        Value::String(s) => skills.push(s.clone()),
                        _ => issues.push(ImportIssue::lost(
                            format!("{path}[{index}]"),
                            format!("not a text entry, so it is not read as a skill: {item}"),
                        )),
                    }
                }
                if !skills.is_empty() {
                    groups.push(SkillGroup {
                        name: name.to_string(),
                        skills,
                    });
                }
            }
            Value::Object(map) => {
                for (key, child) in map {
                    let child_name = if name.is_empty() {
                        key.clone()
                    } else {
                        issues.push(ImportIssue::changed(
                            format!("{path}.{key}"),
                            format!("nested category, shown as \"{name} / {key}\""),
                        ));
                        format!("{name} / {key}")
                    };
                    walk(child, &child_name, &format!("{path}.{key}"), groups, issues);
                }
            }
            other => issues.push(ImportIssue::lost(
                path,
                format!("not a list, so it is not read as a skill: {other}"),
            )),
        }
    }

    let mut groups = Vec::new();
    walk(value, "", path, &mut groups, issues);
    groups
}

/// A key with no value means the same as a missing key.
pub(super) fn strip_null_members(value: &mut Value) {
    match value {
        Value::Object(map) => {
            map.retain(|_, v| !v.is_null());
            map.values_mut().for_each(strip_null_members);
        }
        Value::Array(items) => items.iter_mut().for_each(strip_null_members),
        _ => {}
    }
}

pub(crate) fn squash(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Trims entries, drops blank and repeated ones, and enforces the limits.
pub(crate) fn clean_list(
    list: &mut Vec<String>,
    path: &str,
    max_items: usize,
    max_chars: usize,
    errors: &mut Vec<String>,
) {
    let mut seen = BTreeSet::new();
    *list = list
        .iter()
        .map(|item| squash(item))
        .filter(|item| !item.is_empty() && seen.insert(item.to_lowercase()))
        .collect();
    if list.len() > max_items {
        errors.push(format!("{path}: at most {max_items} entries"));
    }
    if list.iter().any(|item| item.chars().count() > max_chars) {
        errors.push(format!(
            "{path}: each entry can be at most {max_chars} characters"
        ));
    }
}

fn clean_text(value: &mut Option<String>, path: &str, max_chars: usize, errors: &mut Vec<String>) {
    *value = value.as_deref().map(squash).filter(|s| !s.is_empty());
    if value
        .as_ref()
        .is_some_and(|s| s.chars().count() > max_chars)
    {
        errors.push(format!("{path}: at most {max_chars} characters"));
    }
}

fn check_range(value: Option<u32>, path: &str, min: u32, max: u32, errors: &mut Vec<String>) {
    if value.is_some_and(|v| v < min || v > max) {
        errors.push(format!("{path}: must be between {min} and {max}"));
    }
}

/// An id of 1 to `max` lower-case letters, digits, `-` or `_`. Ids are
/// trimmed and lower-cased before this check.
fn valid_id(id: &str, max: usize) -> bool {
    (1..=max).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}

/// A 24-hour time as `HH:MM`.
fn valid_clock(text: &str) -> bool {
    let Some((hours, minutes)) = text.split_once(':') else {
        return false;
    };
    text.bytes().all(|b| b.is_ascii_digit() || b == b':')
        && hours.len() == 2
        && minutes.len() == 2
        && hours.parse::<u32>().is_ok_and(|h| h < 24)
        && minutes.parse::<u32>().is_ok_and(|m| m < 60)
}

/// An IANA time-zone name in shape, such as `Europe/Berlin`, `Etc/GMT+5` or
/// `UTC`. The name is not looked up.
fn valid_zone(text: &str) -> bool {
    let parts: Vec<&str> = text.split('/').collect();
    (1..=3).contains(&parts.len())
        && parts.iter().all(|part| {
            part.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
                && part.len() <= 40
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'+'))
        })
}

/// The role families: ids unique and well formed, titles within the list limits.
fn validate_role_families(families: &mut [RoleFamily], errors: &mut Vec<String>) {
    if families.len() > 100 {
        errors.push("role_families: at most 100 families".into());
    }
    let mut ids = BTreeSet::new();
    for (i, family) in families.iter_mut().enumerate() {
        let path = format!("role_families[{i}]");
        family.id = family.id.trim().to_ascii_lowercase();
        if !valid_id(&family.id, 40) {
            errors.push(format!("{path}.id: use 1 to 40 letters, digits, - or _"));
        } else if !ids.insert(family.id.clone()) {
            errors.push(format!("{path}.id: another family already has this id"));
        }
        clean_list(
            &mut family.titles,
            &format!("{path}.titles"),
            100,
            120,
            errors,
        );
        if family.titles.is_empty() {
            errors.push(format!("{path}.titles: needs at least one title"));
        }
    }
}

/// The fit settings: ranges, the weights, the dealbreaker rules and their lists,
/// the skill aliases, pay and the shortlist.
fn validate_fit(fit: &mut FitConfig, errors: &mut Vec<String>) {
    check_range(Some(fit.stretch_cap), "fit.stretch_cap", 0, 100, errors);
    let w = &fit.weights;
    for (value, name) in [
        (w.stack, "stack"),
        (w.scope, "scope"),
        (w.growth, "growth"),
        (w.comp, "comp"),
    ] {
        check_range(Some(value), &format!("fit.weights.{name}"), 0, 100, errors);
    }
    let total: u64 = [w.stack, w.scope, w.growth, w.comp]
        .iter()
        .map(|part| u64::from(*part))
        .sum();
    if total != 100 {
        errors.push("fit.weights: the four weights must total 100".into());
    }

    if fit.dealbreakers.len() > 30 {
        errors.push("fit.dealbreakers: at most 30 rules".into());
    }
    let mut ids = BTreeSet::new();
    for (i, rule) in fit.dealbreakers.iter_mut().enumerate() {
        let path = format!("fit.dealbreakers[{i}]");
        rule.id = rule.id.trim().to_ascii_lowercase();
        if !valid_id(&rule.id, 40) {
            errors.push(format!("{path}.id: use 1 to 40 letters, digits, - or _"));
        } else if !ids.insert(rule.id.clone()) {
            errors.push(format!("{path}.id: another rule already has this id"));
        }
        rule.label = squash(&rule.label);
        if !(1..=120).contains(&rule.label.chars().count()) {
            errors.push(format!("{path}.label: needs 1 to 120 characters"));
        }
        clean_list(
            &mut rule.title_any,
            &format!("{path}.title_any"),
            50,
            120,
            errors,
        );
        clean_list(
            &mut rule.title_unless,
            &format!("{path}.title_unless"),
            50,
            120,
            errors,
        );
        clean_list(
            &mut rule.signals,
            &format!("{path}.signals"),
            SIGNALS.len(),
            40,
            errors,
        );
        if rule
            .signals
            .iter()
            .any(|signal| !SIGNALS.contains(&signal.as_str()))
        {
            errors.push(format!(
                "{path}.signals: each must be one of {}",
                SIGNALS.join(", ")
            ));
        }
        clean_list(
            &mut rule.signal_cues,
            &format!("{path}.signal_cues"),
            50,
            120,
            errors,
        );
        if rule.title_any.is_empty() && rule.signals.is_empty() {
            errors.push(format!("{path}: needs title_any or signals"));
        }
    }

    if fit.skill_aliases.len() > 200 {
        errors.push("fit.skill_aliases: at most 200 skills".into());
    }
    let mut kept = BTreeMap::new();
    for (skill, mut aliases) in std::mem::take(&mut fit.skill_aliases) {
        let skill = squash(&skill);
        if !(1..=120).contains(&skill.chars().count()) {
            errors.push("fit.skill_aliases: each skill needs 1 to 120 characters".into());
            continue;
        }
        clean_list(&mut aliases, "fit.skill_aliases", 20, 120, errors);
        kept.insert(skill, aliases);
    }
    fit.skill_aliases = kept;
    clean_list(
        &mut fit.growth_phrases,
        "fit.growth_phrases",
        100,
        120,
        errors,
    );

    if !(0.0..=1.0).contains(&fit.comp.unstated_credit) {
        errors.push("fit.comp.unstated_credit: must be between 0 and 1".into());
    }
    if fit
        .comp
        .target
        .is_some_and(|target| !(0..=100_000_000).contains(&target))
    {
        errors.push("fit.comp.target: must be between 0 and 100,000,000".into());
    }

    let shortlist = &mut fit.shortlist;
    check_range(
        Some(shortlist.daily_cap),
        "fit.shortlist.daily_cap",
        0,
        100,
        errors,
    );
    check_range(
        Some(shortlist.min_score),
        "fit.shortlist.min_score",
        0,
        100,
        errors,
    );
    shortlist.build_at = shortlist.build_at.trim().to_string();
    if !valid_clock(&shortlist.build_at) {
        errors.push("fit.shortlist.build_at: use a 24-hour time as HH:MM, such as 06:00".into());
    }
}

/// Tidies the rules in place and returns everything that stops them being saved.
pub fn validate_targeting(t: &mut TargetingConfig) -> Vec<String> {
    let mut errors = Vec::new();
    let e = &mut errors;

    let w = &t.scoring_weights;
    let parts = [
        w.role_stack,
        w.level_reachability,
        w.vibe_culture,
        w.logistics_comp,
    ];
    let total: u64 = parts.iter().map(|p| u64::from(*p)).sum();
    if total != 100 {
        e.push(format!(
            "scoring_weights: the four weights must total 100 (they total {total})"
        ));
    }

    if t.candidate
        .years_of_experience
        .is_some_and(|y| !(0.0..=60.0).contains(&y))
    {
        e.push("candidate.years_of_experience: must be between 0 and 60".into());
    }
    let band = &mut t.roles.level_band;
    check_range(band.min_yoe, "roles.level_band.min_yoe", 0, 60, e);
    check_range(band.max_yoe, "roles.level_band.max_yoe", 0, 60, e);
    if matches!((band.min_yoe, band.max_yoe), (Some(min), Some(max)) if min > max) {
        e.push("roles.level_band: the minimum is above the maximum".into());
    }
    clean_text(&mut band.label, "roles.level_band.label", 120, e);

    if t.compensation
        .minimum
        .is_some_and(|m| !(0..=100_000_000).contains(&m))
    {
        e.push("compensation.minimum: must be between 0 and 100,000,000".into());
    }
    clean_text(&mut t.compensation.currency, "compensation.currency", 12, e);
    clean_text(
        &mut t.compensation.target_range,
        "compensation.target_range",
        160,
        e,
    );
    clean_text(
        &mut t.candidate.home_location,
        "candidate.home_location",
        160,
        e,
    );
    clean_text(&mut t.candidate.timezone, "candidate.timezone", 64, e);
    if t.candidate
        .timezone
        .as_deref()
        .is_some_and(|zone| !valid_zone(zone))
    {
        e.push(
            "candidate.timezone: use an IANA name such as Europe/Berlin, or leave it empty".into(),
        );
    }

    check_range(
        t.location_policy.max_commute_minutes,
        "location_policy.max_commute_minutes",
        0,
        600,
        e,
    );
    check_range(
        t.scanner_filters.max_yoe,
        "scanner_filters.max_yoe",
        0,
        60,
        e,
    );
    check_range(
        t.scanner_filters.max_posting_age_days,
        "scanner_filters.max_posting_age_days",
        1,
        365,
        e,
    );

    for (list, path, max_items, max_chars) in [
        (&mut t.roles.primary, "roles.primary", 40, 120),
        (&mut t.roles.secondary, "roles.secondary", 40, 120),
        (
            &mut t.candidate.authorized_in,
            "candidate.authorized_in",
            40,
            120,
        ),
        (
            &mut t.location_policy.metro_hybrid_or_onsite,
            "location_policy.metro_hybrid_or_onsite",
            60,
            120,
        ),
        (&mut t.hard_dealbreakers, "hard_dealbreakers", 60, 500),
        (&mut t.positive_boosts, "positive_boosts", 60, 500),
        (
            &mut t.scanner_filters.target_title_keywords,
            "scanner_filters.target_title_keywords",
            100,
            120,
        ),
        (
            &mut t.scanner_filters.excluded_seniority,
            "scanner_filters.excluded_seniority",
            100,
            120,
        ),
        (
            &mut t.scanner_filters.excluded_domains,
            "scanner_filters.excluded_domains",
            100,
            120,
        ),
        (&mut t.tbd_topics, "tbd_topics", 100, 500),
        (&mut t.use_in, "use_in", 40, 120),
    ] {
        clean_list(list, path, max_items, max_chars, e);
    }
    validate_role_families(&mut t.role_families, e);
    let has_roles = !t.roles.primary.is_empty()
        || !t.roles.secondary.is_empty()
        || t.role_families
            .iter()
            .any(|family| !family.titles.is_empty());
    if let Some(discovery) = &mut t.discovery {
        settings::validate(discovery, has_roles, e);
    }
    if let Some(fit) = &mut t.fit {
        validate_fit(fit, e);
    }
    errors
}

/// Tidies the skills in place and returns everything that stops them being saved.
pub fn validate_skills(skills: &mut SkillsRules) -> Vec<String> {
    let mut errors = Vec::new();
    let mut total = 0;
    for (groups, path) in [
        (&mut skills.strong_production, "strong_production"),
        (&mut skills.working_hands_on, "working_hands_on"),
    ] {
        let mut merged: Vec<SkillGroup> = Vec::new();
        for group in groups.drain(..) {
            let name = squash(&group.name);
            match merged
                .iter_mut()
                .find(|g| g.name.to_lowercase() == name.to_lowercase())
            {
                Some(existing) => existing.skills.extend(group.skills),
                None => merged.push(SkillGroup {
                    name,
                    skills: group.skills,
                }),
            }
        }
        for group in &mut merged {
            if group.name.chars().count() > 80 {
                errors.push(format!(
                    "{path}: category names can be at most 80 characters"
                ));
            }
            clean_list(&mut group.skills, path, MAX_SKILLS, 500, &mut errors);
        }
        merged.retain(|g| !g.skills.is_empty());
        total += merged.iter().map(|g| g.skills.len()).sum::<usize>();
        *groups = merged;
    }
    if total > MAX_SKILLS {
        errors.push(format!("skills: at most {MAX_SKILLS} claimable skills"));
    }
    clean_list(
        &mut skills.active_learning_wip,
        "active_learning_wip",
        100,
        500,
        &mut errors,
    );
    clean_list(
        &mut skills.not_my_lane,
        "not_my_lane",
        100,
        500,
        &mut errors,
    );
    clean_list(&mut skills.use_in, "use_in", 40, 120, &mut errors);
    errors.dedup();
    errors
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct StoredRules {
    pub body_json: String,
    pub updated_at: String,
}

pub async fn load_stored(
    pool: &SqlitePool,
    kind: RuleKind,
) -> Result<Option<StoredRules>, sqlx::Error> {
    sqlx::query_as("SELECT body_json, updated_at FROM profile_rules WHERE kind = ?1")
        .bind(kind.as_str())
        .fetch_optional(pool)
        .await
}

/// Saves the rules and keeps this version in the history. Saving what is already
/// saved changes nothing.
pub async fn save<T: Serialize>(
    pool: &SqlitePool,
    kind: RuleKind,
    body: &T,
) -> Result<(), AppError> {
    let body_json = serde_json::to_string(body).map_err(|e| AppError::Internal(e.into()))?;
    let now = now_iso();
    let mut tx = pool.begin().await?;
    let written = sqlx::query(
        "INSERT INTO profile_rules (kind, body_json, updated_at) VALUES (?1, ?2, ?3) \
         ON CONFLICT(kind) DO UPDATE SET body_json = excluded.body_json, \
         updated_at = excluded.updated_at \
         WHERE profile_rules.body_json <> excluded.body_json",
    )
    .bind(kind.as_str())
    .bind(&body_json)
    .bind(&now)
    .execute(&mut *tx)
    .await?;
    if written.rows_affected() > 0 {
        sqlx::query(
            "INSERT INTO profile_rule_revisions (id, kind, body_json, created_at) \
             VALUES (?1, ?2, ?3, ?4)",
        )
        .bind(new_id())
        .bind(kind.as_str())
        .bind(&body_json)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "DELETE FROM profile_rule_revisions WHERE kind = ?1 AND id NOT IN \
             (SELECT id FROM profile_rule_revisions WHERE kind = ?1 \
              ORDER BY created_at DESC, rowid DESC LIMIT ?2)",
        )
        .bind(kind.as_str())
        .bind(MAX_REVISIONS)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Removes the app rules so the files apply again. The history stays.
pub async fn remove(pool: &SqlitePool, kind: RuleKind) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM profile_rules WHERE kind = ?1")
        .bind(kind.as_str())
        .execute(pool)
        .await?;
    Ok(())
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct StoredRevision {
    pub id: String,
    pub body_json: String,
    pub created_at: String,
}

/// Newest first.
pub async fn revisions(
    pool: &SqlitePool,
    kind: RuleKind,
) -> Result<Vec<StoredRevision>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, body_json, created_at FROM profile_rule_revisions WHERE kind = ?1 \
         ORDER BY created_at DESC, rowid DESC",
    )
    .bind(kind.as_str())
    .fetch_all(pool)
    .await
}

// ---------------------------------------------------------------------------
// The profile layer
// ---------------------------------------------------------------------------

/// Replaces file-based targeting and skills with saved app rules. Without saved
/// rules the profile is unchanged.
///
/// Saved rules that cannot be read fail closed: that part of the profile is
/// empty. Falling back to the file could claim skills the user has removed.
pub async fn apply(pool: &SqlitePool, profile: &mut LoadedProfile) {
    for kind in RuleKind::ALL {
        let stored = match load_stored(pool, kind).await {
            Ok(None) => continue,
            Ok(Some(stored)) => Ok(stored),
            Err(err) => Err(err.to_string()),
        };
        let outcome = stored.and_then(|stored| {
            let (status, use_in) = match kind {
                RuleKind::Targeting => {
                    let rules: TargetingConfig =
                        serde_json::from_str(&stored.body_json).map_err(|e| e.to_string())?;
                    let meta = (rules.status.clone(), rules.use_in.clone());
                    profile.targeting = Some(rules);
                    meta
                }
                RuleKind::Skills => {
                    let rules: SkillsRules =
                        serde_json::from_str(&stored.body_json).map_err(|e| e.to_string())?;
                    profile.skills = Some(rules.to_config());
                    (rules.status, rules.use_in)
                }
            };
            Ok(ProfileFileStatus {
                name: kind.as_str().to_string(),
                path: format!("app rules ({})", kind.as_str()),
                status: status.unwrap_or_else(|| "unspecified".into()),
                updated_at: Some(stored.updated_at),
                use_in,
            })
        });

        // The file is not used either way, so its warnings no longer apply.
        let file = format!("profile/{}", kind.file_name());
        profile.warnings.retain(|w| !w.contains(&file));
        profile.files.retain(|f| f.name != kind.as_str());
        match outcome {
            Ok(status) => {
                profile.files.push(status);
                profile.loaded = true;
            }
            Err(err) => {
                match kind {
                    RuleKind::Targeting => profile.targeting = None,
                    RuleKind::Skills => profile.skills = None,
                }
                profile.warnings.push(format!(
                    "the saved {} rules could not be read, so none are used: {err}",
                    kind.as_str()
                ));
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Importing the YAML files
// ---------------------------------------------------------------------------

/// What reading one YAML file produced.
#[derive(Debug, Clone)]
pub struct FileRead<T> {
    pub found: bool,
    pub error: Option<String>,
    pub rules: Option<T>,
    pub issues: Vec<ImportIssue>,
}

impl<T> FileRead<T> {
    fn missing() -> Self {
        Self {
            found: false,
            error: None,
            rules: None,
            issues: Vec::new(),
        }
    }

    fn failed(error: String) -> Self {
        Self {
            found: true,
            error: Some(error),
            rules: None,
            issues: Vec::new(),
        }
    }
}

/// Lists everything in `original` that did not survive into `kept`.
fn diff_lost(original: &Value, kept: &Value, path: &str, issues: &mut Vec<ImportIssue>) {
    match (original, kept) {
        (Value::Object(a), Value::Object(b)) => {
            for (key, value) in a {
                let child = if path.is_empty() {
                    key.clone()
                } else {
                    format!("{path}.{key}")
                };
                match b.get(key) {
                    Some(other) => diff_lost(value, other, &child, issues),
                    None => issues.push(ImportIssue::lost(
                        child,
                        "Career OS doesn't use this setting",
                    )),
                }
            }
        }
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => {
            for (index, (x, y)) in a.iter().zip(b).enumerate() {
                diff_lost(x, y, &format!("{path}[{index}]"), issues);
            }
        }
        (Value::Number(a), Value::Number(b)) if a.as_f64() == b.as_f64() => {}
        (a, b) if a == b => {}
        _ => issues.push(ImportIssue::changed(path, "read differently than written")),
    }
}

/// Reads a YAML file into `T`, naming the top-level settings that do not fit.
fn read_config<T: DeserializeOwned>(data_dir: &Path, kind: RuleKind) -> FileRead<(T, Value, bool)> {
    let path = data_dir.join("profile").join(kind.file_name());
    let raw = match fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return FileRead::missing(),
        Err(err) => return FileRead::failed(format!("the file could not be read: {err}")),
    };
    let mut json = match parse_yaml_to_json(&raw) {
        Ok(json) => json,
        Err(err) => return FileRead::failed(format!("not valid YAML: {err}")),
    };
    strip_null_members(&mut json);
    let Value::Object(map) = &json else {
        return FileRead::failed("the file is not a list of `key: value` settings".into());
    };
    let has_comments = raw
        .lines()
        .any(|line| line.trim_start().starts_with('#') || line.contains(" #"));
    match serde_json::from_value::<T>(json.clone()) {
        Ok(config) => FileRead {
            found: true,
            error: None,
            rules: Some((config, json, has_comments)),
            issues: Vec::new(),
        },
        Err(err) => {
            let bad: Vec<&str> = map
                .iter()
                .filter(|(key, value)| {
                    let alone = Map::from_iter([((*key).clone(), (*value).clone())]);
                    serde_json::from_value::<T>(Value::Object(alone)).is_err()
                })
                .map(|(key, _)| key.as_str())
                .collect();
            FileRead::failed(format!(
                "these settings don't have the expected shape: {} ({err})",
                bad.join(", ")
            ))
        }
    }
}

/// Reports what tidying changed, e.g. repeated entries.
fn note_tidied<T: Serialize>(before: &T, after: &T, issues: &mut Vec<ImportIssue>) {
    let (Ok(Value::Object(a)), Ok(Value::Object(b))) =
        (serde_json::to_value(before), serde_json::to_value(after))
    else {
        return;
    };
    for (key, value) in &a {
        if b.get(key) != Some(value) {
            issues.push(ImportIssue::changed(
                key.clone(),
                "tidied: extra spaces, blank entries and repeats are removed",
            ));
        }
    }
}

const COMMENTS_NOTE: &str = "comments (#) aren't copied into the app; your file keeps them";

pub fn read_targeting_file(data_dir: &Path) -> FileRead<TargetingConfig> {
    let read = read_config::<TargetingConfig>(data_dir, RuleKind::Targeting);
    let Some((config, json, has_comments)) = read.rules else {
        return FileRead {
            found: read.found,
            error: read.error,
            rules: None,
            issues: Vec::new(),
        };
    };
    let mut issues = Vec::new();
    if let Ok(kept) = serde_json::to_value(&config) {
        diff_lost(&json, &kept, "", &mut issues);
    }
    let mut tidy = config.clone();
    validate_targeting(&mut tidy);
    note_tidied(&config, &tidy, &mut issues);
    if has_comments {
        issues.push(ImportIssue::changed("comments", COMMENTS_NOTE));
    }
    FileRead {
        found: true,
        error: None,
        rules: Some(tidy),
        issues,
    }
}

pub fn read_skills_file(data_dir: &Path) -> FileRead<SkillsRules> {
    let read = read_config::<SkillsConfig>(data_dir, RuleKind::Skills);
    let Some((config, json, has_comments)) = read.rules else {
        return FileRead {
            found: read.found,
            error: read.error,
            rules: None,
            issues: Vec::new(),
        };
    };
    let mut issues = Vec::new();
    if let Ok(kept) = serde_json::to_value(&config) {
        diff_lost(&json, &kept, "", &mut issues);
    }
    let rules = SkillsRules::from_config(&config, &mut issues);
    let mut tidy = rules.clone();
    validate_skills(&mut tidy);
    note_tidied(&rules, &tidy, &mut issues);
    if has_comments {
        issues.push(ImportIssue::changed("comments", COMMENTS_NOTE));
    }
    FileRead {
        found: true,
        error: None,
        rules: Some(tidy),
        issues,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::profile::{load_effective_profile, load_profile};

    const TARGETING_YML: &str = r#"
# synthetic
schema_version: 1
status: verified
nickname: "not a setting"
candidate:
  years_of_experience: 2
  favourite_color: blue
roles:
  primary: ["Platform Engineer", "platform engineer", "DevOps Engineer"]
  secondary:
location_policy:
  remote_us: true
  metro_hybrid_or_onsite: ["Los Angeles", "Orange County"]
scoring_weights:
  role_stack: 40
  level_reachability: 20
  vibe_culture: 25
  logistics_comp: 15
hard_dealbreakers:
  - "Example dealbreaker: on-call every night"
"#;

    const SKILLS_YML: &str = r#"
status: verified
strong_production:
  platform: ["Kubernetes", "ArgoCD"]
  cloud:
    aws: ["EKS"]
    note: "not a list"
  languages: ["Go", 3]
working_hands_on: ["Terraform"]
active_learning_wip: ["Rust"]
not_my_lane: ["Mobile apps"]
"#;

    fn data_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("career-os-rules-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("profile")).unwrap();
        fs::write(dir.join("profile/targeting.yml"), TARGETING_YML).unwrap();
        fs::write(dir.join("profile/skills.yml"), SKILLS_YML).unwrap();
        dir
    }

    fn paths(issues: &[ImportIssue], level: IssueLevel) -> Vec<&str> {
        issues
            .iter()
            .filter(|i| i.level == level)
            .map(|i| i.path.as_str())
            .collect()
    }

    #[test]
    fn targeting_import_reports_what_is_not_carried_over() {
        let dir = data_dir();
        let read = read_targeting_file(&dir);
        assert!(read.error.is_none(), "{:?}", read.error);
        assert_eq!(
            paths(&read.issues, IssueLevel::Lost),
            ["candidate.favourite_color", "nickname"]
        );
        assert_eq!(
            paths(&read.issues, IssueLevel::Changed),
            ["roles", "comments"]
        );
        let rules = read.rules.unwrap();
        assert_eq!(
            rules.roles.primary,
            ["Platform Engineer", "DevOps Engineer"]
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn skills_import_claims_exactly_what_the_file_claimed() {
        let dir = data_dir();
        let read = read_skills_file(&dir);
        assert_eq!(
            paths(&read.issues, IssueLevel::Lost),
            [
                "strong_production.cloud.note",
                "strong_production.languages[1]"
            ]
        );
        let rules = read.rules.unwrap();
        let names: Vec<_> = rules
            .strong_production
            .iter()
            .map(|g| (g.name.as_str(), g.skills.join("|")))
            .collect();
        assert_eq!(
            names,
            [
                ("cloud / aws", "EKS".to_string()),
                ("languages", "Go".to_string()),
                ("platform", "Kubernetes|ArgoCD".to_string()),
            ]
        );
        assert_eq!(rules.working_hands_on[0].name, "");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_wrongly_shaped_file_is_refused_with_the_setting_named() {
        let dir = data_dir();
        fs::write(
            dir.join("profile/targeting.yml"),
            "status: ok\nhard_dealbreakers: nope\n",
        )
        .unwrap();
        let read = read_targeting_file(&dir);
        assert!(read.rules.is_none());
        let error = read.error.unwrap();
        assert!(error.contains("shape: hard_dealbreakers ("), "{error}");
        fs::write(dir.join("profile/targeting.yml"), "- a\n- b\n").unwrap();
        assert!(read_targeting_file(&dir).error.is_some());
        fs::remove_file(dir.join("profile/targeting.yml")).unwrap();
        assert!(!read_targeting_file(&dir).found);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn validation_rejects_bad_weights_ranges_and_long_entries() {
        let mut t = TargetingConfig::default();
        assert!(validate_targeting(&mut t).is_empty());
        t.scoring_weights.role_stack = 50;
        t.roles.level_band.min_yoe = Some(5);
        t.roles.level_band.max_yoe = Some(2);
        t.candidate.years_of_experience = Some(-1.0);
        t.scanner_filters.max_posting_age_days = Some(0);
        t.scanner_filters.target_title_keywords = vec!["x".repeat(121)];
        let errors = validate_targeting(&mut t).join("\n");
        for needle in [
            "they total 115",
            "minimum is above",
            "years_of_experience",
            "max_posting_age_days",
            "target_title_keywords",
        ] {
            assert!(errors.contains(needle), "{needle}: {errors}");
        }
        t.scoring_weights.role_stack = u32::MAX;
        assert!(!validate_targeting(&mut t).is_empty());
    }

    #[test]
    fn skills_are_tidied_without_adding_anything() {
        let mut skills = SkillsRules {
            strong_production: vec![
                SkillGroup {
                    name: " Platform ".into(),
                    skills: vec!["Kubernetes".into(), " ".into(), "kubernetes".into()],
                },
                SkillGroup {
                    name: "platform".into(),
                    skills: vec!["Argo\n CD".into()],
                },
                SkillGroup {
                    name: "empty".into(),
                    skills: vec![],
                },
            ],
            ..SkillsRules::default()
        };
        assert!(validate_skills(&mut skills).is_empty());
        assert_eq!(
            skills.strong_production,
            [SkillGroup {
                name: "Platform".into(),
                skills: vec!["Kubernetes".into(), "Argo CD".into()],
            }]
        );
    }

    #[tokio::test]
    async fn saved_rules_replace_the_files_without_changing_what_resumes_may_claim() {
        let dir = data_dir();
        // Only the shapes the app can hold exactly.
        fs::write(
            dir.join("profile/skills.yml"),
            "strong_production:\n  platform: [Kubernetes]\n  languages: [Go]\n\
             working_hands_on: [Terraform]\nnot_my_lane: [Mobile apps]\n\
             active_learning_wip: [Rust]\n",
        )
        .unwrap();
        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        let from_files = load_effective_profile(&pool, &dir).await;
        let before = from_files.build_tailoring_dossier(&[], 20_000).unwrap();

        let skills = read_skills_file(&dir).rules.unwrap();
        save(&pool, RuleKind::Skills, &skills).await.unwrap();
        let targeting = read_targeting_file(&dir).rules.unwrap();
        save(&pool, RuleKind::Targeting, &targeting).await.unwrap();

        // The app rules now stand alone: the files can change or break.
        fs::write(dir.join("profile/skills.yml"), "strong_production: [Cobol]").unwrap();
        fs::write(dir.join("profile/targeting.yml"), "a: 1\n   b: 2").unwrap();
        let applied = load_effective_profile(&pool, &dir).await;
        assert!(applied.warnings.is_empty(), "{:?}", applied.warnings);
        let after = applied.build_tailoring_dossier(&[], 20_000).unwrap();
        let skills_section = |s: &str| {
            s.split("## Verified Skills")
                .nth(1)
                .map(str::to_string)
                .unwrap()
        };
        assert_eq!(skills_section(&before), skills_section(&after));
        assert!(!after.contains("Mobile apps"));
        assert!(!after.contains("- Rust"));
        assert!(!after.contains("Cobol"));

        remove(&pool, RuleKind::Skills).await.unwrap();
        let reverted = load_effective_profile(&pool, &dir).await;
        assert!(reverted
            .build_tailoring_dossier(&[], 20_000)
            .unwrap()
            .contains("Cobol"));
        assert_eq!(revisions(&pool, RuleKind::Skills).await.unwrap().len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn rules_work_without_files_and_unreadable_rules_claim_nothing() {
        let dir = data_dir();
        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        let missing = dir.join("nowhere");
        save(&pool, RuleKind::Targeting, &TargetingConfig::default())
            .await
            .unwrap();
        let profile = load_effective_profile(&pool, &missing).await;
        assert!(profile.loaded);
        assert!(profile.targeting.is_some());

        sqlx::query(
            "INSERT INTO profile_rules (kind, body_json) VALUES ('skills', '{\"not_my_lane\": 3}')",
        )
        .execute(&pool)
        .await
        .unwrap();
        assert!(load_profile(&dir).skills.is_some());
        let profile = load_effective_profile(&pool, &dir).await;
        assert!(profile.skills.is_none());
        assert!(profile.warnings.iter().any(|w| w.contains("skills rules")));
        let _ = fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn history_keeps_each_change_once_and_is_capped() {
        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        let mut t = TargetingConfig::default();
        save(&pool, RuleKind::Targeting, &t).await.unwrap();
        save(&pool, RuleKind::Targeting, &t).await.unwrap();
        assert_eq!(
            revisions(&pool, RuleKind::Targeting).await.unwrap().len(),
            1
        );
        for days in 1..=40 {
            t.scanner_filters.max_posting_age_days = Some(days);
            save(&pool, RuleKind::Targeting, &t).await.unwrap();
        }
        let history = revisions(&pool, RuleKind::Targeting).await.unwrap();
        assert_eq!(history.len(), MAX_REVISIONS as usize);
        assert!(history[0].body_json.contains("\"max_posting_age_days\":40"));
    }

    const BLOCKS_YML: &str = r#"
status: verified
role_families:
  - { id: devops, tier: core, titles: [devops, dev ops] }
  - { id: delivery, tier: adjacent, titles: [release engineer, ci/cd] }
fit:
  stretch_cap: 40
  weights: { stack: 40, scope: 20, growth: 20, comp: 20 }
  location: { remote_anywhere: false, unknown_mode: drop_outside }
  authorization: { drop_active_clearance: false }
  dealbreakers:
    - id: hardware_physical
      label: Hardware or physical role
      title_any: [hardware engineer]
      title_unless: [software]
      signals: [hardware_design, physical_work]
      signal_cues: [pcb, solder]
      core_titles: flag
  skill_aliases: { kubernetes: [k8s] }
  growth_phrases: [learning budget]
  comp: { unstated_credit: 0.5, target: 150000 }
  shortlist: { daily_cap: 5, min_score: 65, build_at: "07:30" }
candidate:
  timezone: Europe/Berlin
"#;

    #[test]
    fn fit_and_family_settings_are_checked_and_no_error_repeats_a_value() {
        let mut t: TargetingConfig = serde_json::from_value(json!({
            "role_families": [
                { "id": "Devops", "tier": "core", "titles": ["devops"] },
                { "id": "devops", "tier": "adjacent", "titles": ["ops"] },
                { "id": "bad id!", "tier": "core", "titles": ["Zed Family"] },
                { "id": "empty", "tier": "core", "titles": [" "] },
            ],
            "fit": {
                "stretch_cap": 101,
                "weights": { "stack": 50, "scope": 25, "growth": 20, "comp": 20 },
                "dealbreakers": [
                    { "id": "hw", "label": "Zed Hardware", "title_any": ["hardware"],
                      "signals": ["zed_signal"] },
                    { "id": "hw", "label": "Second", "signals": ["hardware_design"] },
                    { "id": "none", "label": "Third" },
                    { "id": "long", "label": "x", "title_any": ["x"],
                      "signal_cues": ["y".repeat(121)] },
                ],
                "skill_aliases": { "": ["Zed Alias"] },
                "comp": { "unstated_credit": 1.5, "target": -4 },
                "shortlist": { "daily_cap": 500, "min_score": 60, "build_at": "25:00" },
            },
            "candidate": { "timezone": "Not/A Zone" },
        }))
        .unwrap();
        let errors = validate_targeting(&mut t);
        let all = errors.join("\n");
        for needle in [
            "role_families[1].id: another family",
            "role_families[2].id:",
            "role_families[3].titles: needs at least one title",
            "fit.stretch_cap: must be between 0 and 100",
            "fit.weights: the four weights must total 100",
            "fit.dealbreakers[1].id: another rule",
            "fit.dealbreakers[2]: needs title_any or signals",
            "fit.dealbreakers[3].signal_cues: each entry can be at most 120",
            "fit.dealbreakers[0].signals: each must be one of",
            "fit.skill_aliases: each skill needs 1 to 120 characters",
            "fit.comp.unstated_credit: must be between 0 and 1",
            "fit.comp.target: must be between 0 and 100,000,000",
            "fit.shortlist.daily_cap: must be between 0 and 100",
            "fit.shortlist.build_at: use a 24-hour time",
            "candidate.timezone: use an IANA name",
        ] {
            assert!(all.contains(needle), "missing {needle}: {all}");
        }
        for value in [
            "Zed",
            "zed_signal",
            "bad id!",
            "Not/A",
            "25:00",
            "-4",
            "1.5",
            "101",
            "Zed Alias",
        ] {
            assert!(!all.contains(value), "{value} is repeated: {all}");
        }
    }

    #[test]
    fn a_good_fit_block_passes_and_is_tidied() {
        let mut t: TargetingConfig = serde_json::from_value(json!({
            "role_families": [{ "id": " SRE ", "tier": "core", "titles": [" site  reliability ", "SRE", "sre"] }],
            "fit": {
                "dealbreakers": [{ "id": "hw", "label": "  Hardware   role ", "signals": ["take_home"],
                                   "title_any": ["hardware"] }],
                "shortlist": { "build_at": " 06:00 " },
            },
            "candidate": { "timezone": "UTC" },
        }))
        .unwrap();
        assert!(validate_targeting(&mut t).is_empty());
        assert_eq!(t.role_families[0].id, "sre");
        assert_eq!(t.role_families[0].titles, ["site reliability", "SRE"]);
        let fit = t.fit.unwrap();
        assert_eq!(fit.dealbreakers[0].label, "Hardware role");
        assert_eq!(fit.shortlist.build_at, "06:00");
        assert_eq!(
            fit.weights.stack + fit.weights.scope + fit.weights.growth + fit.weights.comp,
            100
        );
        // Zone names in shape pass, and so does an empty one.
        for zone in ["America/Argentina/Buenos_Aires", "Etc/GMT+5", "EST", ""] {
            let mut t = TargetingConfig::default();
            t.candidate.timezone = Some(zone.into());
            assert!(validate_targeting(&mut t).is_empty(), "{zone}");
        }
    }

    #[test]
    fn a_dealbreaker_needs_a_signal_name_from_the_known_list() {
        for signal in SIGNALS {
            let mut t: TargetingConfig = serde_json::from_value(json!({ "fit": {
                "dealbreakers": [{ "id": "one", "label": "One", "signals": [signal] }]
            } }))
            .unwrap();
            assert!(validate_targeting(&mut t).is_empty(), "{signal}");
        }
        assert!(SIGNALS.contains(&"hardware_design") && SIGNALS.len() == 12);
    }

    #[tokio::test]
    async fn the_fit_and_family_blocks_survive_an_import_and_a_save() {
        let dir = data_dir();
        fs::write(dir.join("profile/targeting.yml"), BLOCKS_YML).unwrap();
        let read = read_targeting_file(&dir);
        assert!(read.error.is_none(), "{:?}", read.error);
        // Nothing in the blocks is lost, and nothing is changed by tidying.
        assert!(paths(&read.issues, IssueLevel::Lost).is_empty());
        assert!(paths(&read.issues, IssueLevel::Changed).is_empty());
        let rules = read.rules.unwrap();
        assert_eq!(rules.role_families.len(), 2);
        assert_eq!(rules.fit.as_ref().unwrap().stretch_cap, 40);

        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        save(&pool, RuleKind::Targeting, &rules).await.unwrap();
        // The app rules stand alone, so the file can change or break.
        fs::write(dir.join("profile/targeting.yml"), "a: 1\n   b: 2").unwrap();
        let applied = load_effective_profile(&pool, &dir).await;
        let targeting = applied.targeting.unwrap();
        assert_eq!(targeting.role_families, rules.role_families);
        assert_eq!(targeting.fit, rules.fit);
        // And the stored copy is the one the import read, field for field.
        let stored = load_stored(&pool, RuleKind::Targeting)
            .await
            .unwrap()
            .unwrap();
        let back: TargetingConfig = serde_json::from_str(&stored.body_json).unwrap();
        assert_eq!(back.fit, rules.fit);
        let _ = fs::remove_dir_all(dir);
    }
}
