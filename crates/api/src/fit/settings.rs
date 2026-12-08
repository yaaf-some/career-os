//! The `role_families` and `fit` blocks of the targets file (fit engine). They are
//! read here and checked in `profile::rules`. An error names the setting and
//! never repeats its value, because the file can hold a person's details.

use std::collections::BTreeMap;

use serde::{de::Error as _, Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};
use utoipa::ToSchema;

/// The signal names a job posting's facts can carry (fit engine spec, section 1).
/// A dealbreaker names some of them. Unknown names are refused at save.
pub const SIGNALS: [&str; 12] = [
    "builds_automation",
    "runs_production",
    "on_call",
    "sets_technical_direction",
    "leads_people",
    "end_user_support",
    "hardware_design",
    "physical_work",
    "mentorship",
    "learning_budget",
    "early_career_welcome",
    "take_home",
];

/// How much a role family's titles count for scope. Discovery ignores it.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Tier {
    Core,
    Adjacent,
}

/// One family of role titles, shared by discovery and fit.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
pub struct RoleFamily {
    pub id: String,
    pub tier: Tier,
    pub titles: Vec<String>,
}

/// The `fit` block. A file that leaves it out gets these defaults, so no
/// dealbreaker drops anything until one is written.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq)]
#[serde(default)]
pub struct FitConfig {
    /// The highest score a stretch can get (a job above level, or too many years).
    pub stretch_cap: u32,
    pub weights: FitWeights,
    pub location: FitLocation,
    pub authorization: FitAuthorization,
    /// Rules that drop a job. The free-text `hard_dealbreakers` are not enforced
    /// by fit: they stay as context for job-eval.
    pub dealbreakers: Vec<Dealbreaker>,
    /// A skill name, and the other names a posting may use for it.
    pub skill_aliases: BTreeMap<String, Vec<String>>,
    pub growth_phrases: Vec<String>,
    pub comp: FitComp,
    pub shortlist: Shortlist,
}

impl Default for FitConfig {
    fn default() -> Self {
        Self {
            stretch_cap: 50,
            weights: FitWeights::default(),
            location: FitLocation::default(),
            authorization: FitAuthorization::default(),
            dealbreakers: Vec::new(),
            skill_aliases: BTreeMap::new(),
            growth_phrases: Vec::new(),
            comp: FitComp::default(),
            shortlist: Shortlist::default(),
        }
    }
}

/// The four parts of the score. They must total 100.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(default)]
pub struct FitWeights {
    pub stack: u32,
    pub scope: u32,
    pub growth: u32,
    pub comp: u32,
}

impl Default for FitWeights {
    fn default() -> Self {
        Self {
            stack: 35,
            scope: 25,
            growth: 20,
            comp: 20,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UnknownMode {
    /// A job whose work mode isn't stated passes, flagged.
    #[default]
    Flag,
    /// A job whose work mode isn't stated is dropped when its places are outside the area.
    DropOutside,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(default)]
pub struct FitLocation {
    /// Remote jobs pass. False drops them (the owner's choice, not a default).
    pub remote_anywhere: bool,
    pub unknown_mode: UnknownMode,
}

impl Default for FitLocation {
    fn default() -> Self {
        Self {
            remote_anywhere: true,
            unknown_mode: UnknownMode::Flag,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(default)]
pub struct FitAuthorization {
    /// Drop a job that needs an active clearance. Otherwise it only gets a flag.
    pub drop_active_clearance: bool,
}

impl Default for FitAuthorization {
    fn default() -> Self {
        Self {
            drop_active_clearance: true,
        }
    }
}

/// What a dealbreaker does when its signal matches a title in a core family.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CoreTitles {
    /// Drop the job.
    #[default]
    Drop,
    /// Flag the job and keep it.
    Flag,
}

/// A rule that drops a job. The title part must match, and the signal part
/// needs a verified fact of a listed kind (see `profile::rules` for the checks).
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(default)]
pub struct Dealbreaker {
    pub id: String,
    pub label: String,
    pub title_any: Vec<String>,
    pub title_unless: Vec<String>,
    pub signals: Vec<String>,
    /// Words that must appear in the fact's quote, if any are set.
    pub signal_cues: Vec<String>,
    pub core_titles: CoreTitles,
}

/// Pay. `unstated_credit` is the share given when a posting states no usable
/// pay. `target` is a yearly figure, and unset means any pay at the floor is full credit.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq)]
#[serde(default)]
pub struct FitComp {
    pub unstated_credit: f64,
    pub target: Option<i64>,
}

impl Default for FitComp {
    fn default() -> Self {
        Self {
            unstated_credit: 0.6,
            target: None,
        }
    }
}

/// The daily shortlist of top picks.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(default)]
pub struct Shortlist {
    pub daily_cap: u32,
    pub min_score: u32,
    /// Local time, 24-hour `HH:MM`, when the day's picks are built.
    pub build_at: String,
}

impl Default for Shortlist {
    fn default() -> Self {
        Self {
            daily_cap: 10,
            min_score: 60,
            build_at: "06:00".into(),
        }
    }
}

/// Reads the `fit` block without letting an error repeat anything from it, as
/// `discovery::settings::read_quietly` does. Only the names of the settings
/// that don't fit are reported, as `fit.<setting>`.
pub fn read_quietly<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<FitConfig>, D::Error> {
    let value = Value::deserialize(deserializer)?;
    if value.is_null() {
        return Ok(None);
    }
    if let Ok(config) = serde_json::from_value::<FitConfig>(value.clone()) {
        return Ok(Some(config));
    }
    let bad = unreadable::<FitConfig>(&value, "fit");
    let which = if bad.is_empty() {
        "fit".to_string()
    } else {
        bad.join(", ")
    };
    Err(D::Error::custom(format!(
        "{which}: not the expected shape (check the setting's type and its allowed values)"
    )))
}

/// Reads the `role_families` list without repeating anything from it.
pub fn read_role_families_quietly<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Vec<RoleFamily>, D::Error> {
    let value = Value::deserialize(deserializer)?;
    if value.is_null() {
        return Ok(Vec::new());
    }
    serde_json::from_value::<Vec<RoleFamily>>(value).map_err(|_| {
        D::Error::custom(
            "role_families: not the expected shape (each family needs an id, a tier of core or adjacent, and a list of titles)",
        )
    })
}

/// The settings in `value` that `T` can't read on their own, as `prefix.key`.
fn unreadable<T: serde::de::DeserializeOwned>(value: &Value, prefix: &str) -> Vec<String> {
    value
        .as_object()
        .into_iter()
        .flatten()
        .filter(|&(key, setting)| {
            let alone = Map::from_iter([(key.clone(), setting.clone())]);
            serde_json::from_value::<T>(Value::Object(alone)).is_err()
        })
        .map(|(key, _)| format!("{prefix}.{key}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::profile::TargetingConfig;

    #[test]
    fn defaults_are_the_spec_values() {
        let fit = FitConfig::default();
        assert_eq!(fit.stretch_cap, 50);
        assert_eq!(
            [
                fit.weights.stack,
                fit.weights.scope,
                fit.weights.growth,
                fit.weights.comp
            ],
            [35, 25, 20, 20]
        );
        assert!(fit.location.remote_anywhere);
        assert_eq!(fit.location.unknown_mode, UnknownMode::Flag);
        assert!(fit.authorization.drop_active_clearance);
        assert!(fit.dealbreakers.is_empty() && fit.skill_aliases.is_empty());
        assert!(fit.growth_phrases.is_empty());
        assert!((fit.comp.unstated_credit - 0.6).abs() < f64::EPSILON);
        assert_eq!(fit.comp.target, None);
        assert_eq!(fit.shortlist.daily_cap, 10);
        assert_eq!(fit.shortlist.min_score, 60);
        assert_eq!(fit.shortlist.build_at, "06:00");
        // An empty block reads as the defaults, and the weights total 100.
        let empty: FitConfig = serde_json::from_value(json!({})).unwrap();
        assert_eq!(empty, fit);
        assert_eq!(
            fit.weights.stack + fit.weights.scope + fit.weights.growth + fit.weights.comp,
            100
        );
    }

    #[test]
    fn an_absent_or_empty_block_is_none_or_the_defaults() {
        let none: TargetingConfig = serde_json::from_value(json!({})).unwrap();
        assert!(none.fit.is_none() && none.role_families.is_empty());
        let null: TargetingConfig =
            serde_json::from_value(json!({ "fit": null, "role_families": null })).unwrap();
        assert!(null.fit.is_none() && null.role_families.is_empty());
        let empty: TargetingConfig = serde_json::from_value(json!({ "fit": {} })).unwrap();
        assert_eq!(empty.fit, Some(FitConfig::default()));
        // Nothing is written for a block that is not set.
        let written = serde_json::to_value(&none).unwrap();
        assert!(written.get("fit").is_none() && written.get("role_families").is_none());
    }

    #[test]
    fn a_wrongly_typed_setting_is_named_and_its_value_is_not_repeated() {
        let error = serde_json::from_value::<TargetingConfig>(json!({
            "fit": { "stretch_cap": "Zed Placeholder", "shortlist": { "daily_cap": 3 } }
        }))
        .unwrap_err()
        .to_string();
        assert!(error.contains("fit.stretch_cap"), "{error}");
        assert!(
            !error.contains("shortlist") && !error.contains("Zed"),
            "{error}"
        );

        let not_a_block = serde_json::from_value::<TargetingConfig>(json!({
            "fit": "Zed Placeholder"
        }))
        .unwrap_err()
        .to_string();
        assert!(not_a_block.contains("fit") && !not_a_block.contains("Zed"));

        let families = serde_json::from_value::<TargetingConfig>(json!({
            "role_families": [{ "id": "zed", "tier": "Zed Placeholder", "titles": [] }]
        }))
        .unwrap_err()
        .to_string();
        assert!(families.contains("role_families") && !families.contains("Zed Placeholder"));
    }

    #[test]
    fn families_read_with_their_tier_and_titles() {
        let read: TargetingConfig = serde_json::from_value(json!({
            "role_families": [
                { "id": "devops", "tier": "core", "titles": ["devops", "dev ops"] },
                { "id": "delivery", "tier": "adjacent", "titles": ["release engineer"] },
            ]
        }))
        .unwrap();
        assert_eq!(
            read.role_families,
            [
                RoleFamily {
                    id: "devops".into(),
                    tier: Tier::Core,
                    titles: vec!["devops".into(), "dev ops".into()],
                },
                RoleFamily {
                    id: "delivery".into(),
                    tier: Tier::Adjacent,
                    titles: vec!["release engineer".into()],
                },
            ]
        );
        assert!(SIGNALS.contains(&"take_home") && !SIGNALS.contains(&"take home"));
    }
}
