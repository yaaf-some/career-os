//! The `discovery:` block of the targets file (`targeting.yml`). Nothing about
//! the search is in code. The master switch is off until the file sets it, and
//! the sources start at the owner's picks (`DiscoverySources::default`).
//! Bluesky and Mastodon get a setting only if they are built.

use serde::{de::Error as _, Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};
use utoipa::ToSchema;

use crate::profile::rules::{clean_list, squash};

/// The levels left out unless the file says otherwise (owner, 2026-11-30).
/// "executive" is the level a job source puts above director.
const DEFAULT_EXCLUDED_LEVELS: [&str; 7] = [
    "senior",
    "staff",
    "principal",
    "lead",
    "manager",
    "director",
    "executive",
];

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(default)]
pub struct DiscoveryConfig {
    pub enabled: bool,
    /// The places sent to search engines and job sites.
    pub search_locations: Vec<SearchLocation>,
    pub include_remote: bool,
    /// Extra text to cut from job-alert mail before the local model reads it.
    pub redact: Vec<String>,
    pub sources: DiscoverySources,
    pub filter: DiscoveryFilter,
}

impl Default for DiscoveryConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            search_locations: Vec::new(),
            include_remote: true,
            redact: Vec::new(),
            sources: DiscoverySources::default(),
            filter: DiscoveryFilter::default(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(default)]
pub struct SearchLocation {
    pub label: String,
    /// Two letters.
    pub country: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(default)]
pub struct DiscoverySources {
    pub searxng: bool,
    pub ats_index: bool,
    pub adzuna: bool,
    pub arbeitnow: bool,
    pub himalayas: bool,
    pub job_alert_email: bool,
    pub hn: bool,
}

/// The owner's defaults (2026-12-08), for a targets file that turns discovery
/// on but names no sources. Only sources that need no key are on: Himalayas
/// and HN Who is Hiring, plus the ATS index, which is gated here. Adzuna needs
/// an admin key, and Arbeitnow is skipped (EU noise). The master switch,
/// `discovery.enabled`, stays off in `DiscoveryConfig::default`, so nothing
/// runs until a targets file turns it on.
impl Default for DiscoverySources {
    fn default() -> Self {
        Self {
            searxng: false,
            ats_index: true,
            adzuna: false,
            arbeitnow: false,
            himalayas: true,
            job_alert_email: false,
            hn: true,
        }
    }
}

/// Which job titles discovery keeps.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(default)]
pub struct DiscoveryFilter {
    /// A title must contain one of these. Empty means the target roles.
    pub role_families: Vec<String>,
    /// A title that contains one of these is left out.
    pub excluded_levels: Vec<String>,
    /// The highest level number kept: 2 keeps I and II, and leaves out III.
    pub max_level: u32,
    /// A posting may state this many years more than the candidate has.
    pub years_tolerance: u32,
}

impl Default for DiscoveryFilter {
    fn default() -> Self {
        Self {
            role_families: Vec::new(),
            excluded_levels: DEFAULT_EXCLUDED_LEVELS.map(str::to_string).to_vec(),
            max_level: 2,
            years_tolerance: 1,
        }
    }
}

/// Reads the block without letting an error repeat anything from it. serde
/// quotes the value it could not read, and the block holds names, addresses and
/// phone numbers. Only the names of the settings that don't fit are reported.
pub fn read_quietly<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<DiscoveryConfig>, D::Error> {
    let value = Value::deserialize(deserializer)?;
    if value.is_null() {
        return Ok(None);
    }
    let read = |value: Value| serde_json::from_value::<DiscoveryConfig>(value);
    if let Ok(config) = read(value.clone()) {
        return Ok(Some(config));
    }
    let bad: Vec<String> = value
        .as_object()
        .into_iter()
        .flatten()
        .filter(|&(key, setting)| {
            let alone = Map::from_iter([(key.clone(), setting.clone())]);
            read(Value::Object(alone)).is_err()
        })
        .map(|(key, _)| format!("discovery.{key}"))
        .collect();
    let which = if bad.is_empty() {
        "discovery".to_string()
    } else {
        bad.join(", ")
    };
    Err(D::Error::custom(format!(
        "{which}: not the expected shape (put numbers in a list of text in quotes)"
    )))
}

/// Tidies the block in place and adds what stops it being saved. An error names
/// the setting and never repeats its value.
pub fn validate(config: &mut DiscoveryConfig, has_roles: bool, errors: &mut Vec<String>) {
    if config.search_locations.len() > 20 {
        errors.push("discovery.search_locations: at most 20 entries".into());
    }
    for (i, place) in config.search_locations.iter_mut().enumerate() {
        let path = format!("discovery.search_locations[{i}]");
        place.label = squash(&place.label);
        if !(1..=80).contains(&place.label.chars().count()) {
            errors.push(format!("{path}.label: needs 1 to 80 characters"));
        }
        place.country = place.country.trim().to_ascii_lowercase();
        if place.country.len() != 2 || !place.country.bytes().all(|b| b.is_ascii_lowercase()) {
            errors.push(format!("{path}.country: use a two-letter code"));
        }
    }

    let filter = &mut config.filter;
    for (list, path, max_items, max_chars) in [
        (&mut config.redact, "discovery.redact", 50, 120),
        (
            &mut filter.role_families,
            "discovery.filter.role_families",
            100,
            120,
        ),
        (
            &mut filter.excluded_levels,
            "discovery.filter.excluded_levels",
            60,
            40,
        ),
    ] {
        clean_list(list, path, max_items, max_chars, errors);
    }
    if !(1..=9).contains(&filter.max_level) {
        errors.push("discovery.filter.max_level: must be between 1 and 9".into());
    }
    if filter.years_tolerance > 20 {
        errors.push("discovery.filter.years_tolerance: must be between 0 and 20".into());
    }
    if config.enabled && !has_roles && filter.role_families.is_empty() {
        errors.push("discovery.enabled: add a role family or a target role first".into());
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::profile::{
        load_profile,
        rules::{read_targeting_file, validate_targeting, IssueLevel},
        LoadedProfile, TargetingConfig,
    };

    /// A data directory whose targets file is `yaml`.
    fn data_dir(yaml: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("career-os-disc-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("profile")).unwrap();
        std::fs::write(dir.join("profile/targeting.yml"), yaml).unwrap();
        dir
    }

    const FULL: &str = r##"
status: verified
roles: { primary: [Platform Engineer] }
discovery:
  enabled: true
  search_locations: [{ label: "  Springfield  ", country: " XX " }]
  include_remote: false
  redact: ["Zed Placeholder", "555 0100"]
  sources:
    hn: true
    remotive: true
    telegram: [{ channel: somewhere }]
    mastodon: [{ instance: mastodon.example }]
  filter: { role_families: [devops], max_level: 3 }
role_families:
  - { id: zed_family, tier: core, titles: [Zed Family Title] }
fit:
  dealbreakers:
    - { id: zed_rule, label: Zed Rule Label, title_any: [Zed Rule Title], signals: [hardware_design] }
  skill_aliases: { zed_skill: [Zed Alias] }
"##;

    #[test]
    fn a_full_block_is_read_and_tidied_and_unknown_keys_are_reported_lost() {
        let read = read_targeting_file(&data_dir(FULL));
        assert_eq!(read.error, None);
        let lost: Vec<&str> = read
            .issues
            .iter()
            .filter(|issue| issue.level == IssueLevel::Lost)
            .map(|issue| issue.path.as_str())
            .collect();
        // Remotive and Telegram are dropped, and Mastodon isn't built.
        assert_eq!(
            lost,
            [
                "discovery.sources.mastodon",
                "discovery.sources.remotive",
                "discovery.sources.telegram"
            ]
        );
        let block = read.rules.unwrap().discovery.unwrap();
        assert_eq!(
            block.search_locations,
            [SearchLocation {
                label: "Springfield".into(),
                country: "xx".into()
            }]
        );
        assert!(block.sources.hn && !block.sources.adzuna && !block.include_remote);
        assert_eq!(block.filter.max_level, 3);
        // What the file leaves out keeps its default.
        assert_eq!(block.filter.excluded_levels, DEFAULT_EXCLUDED_LEVELS);
        assert_eq!(block.filter.years_tolerance, 1);
    }

    #[test]
    fn no_block_stays_absent_and_an_empty_one_turns_no_run_on() {
        let none: TargetingConfig = serde_json::from_value(json!({})).unwrap();
        assert!(none.discovery.is_none());
        assert!(serde_json::to_value(&none)
            .unwrap()
            .get("discovery")
            .is_none());
        let empty: TargetingConfig = serde_json::from_value(json!({ "discovery": {} })).unwrap();
        let block = empty.discovery.unwrap();
        assert_eq!(block, DiscoveryConfig::default());
        // The master switch stays off, so no source runs.
        assert!(!block.enabled && block.include_remote);
        // The sources an empty block gets are the owner's: no-key sources and
        // the ATS index on, Adzuna and Arbeitnow off.
        assert_eq!(block.sources, DiscoverySources::default());
        let s = &block.sources;
        assert!(s.himalayas && s.hn && s.ats_index);
        assert!(!s.adzuna && !s.arbeitnow && !s.searxng && !s.job_alert_email);
    }

    #[test]
    fn every_bad_value_is_named_and_never_repeated() {
        let mut rules: TargetingConfig = serde_json::from_value(json!({ "discovery": {
            "enabled": true,
            "search_locations": [{ "label": "", "country": "zed" }],
            "redact": ["zed".repeat(41)],
            "filter": { "max_level": 0, "years_tolerance": 21 },
        } }))
        .unwrap();
        let errors = validate_targeting(&mut rules);
        let paths: Vec<&str> = errors
            .iter()
            .map(|e| e.split(':').next().unwrap())
            .collect();
        assert_eq!(
            paths,
            [
                "discovery.search_locations[0].label",
                "discovery.search_locations[0].country",
                "discovery.redact",
                "discovery.filter.max_level",
                "discovery.filter.years_tolerance",
                "discovery.enabled",
            ]
        );
        assert!(!errors.join(" ").contains("zed"), "{errors:?}");
    }

    #[test]
    fn a_wrongly_shaped_block_never_puts_its_values_in_an_error() {
        for block in [
            "redact: Zed Placeholder",
            "redact: [5550100123]",
            "redact: [[Zed Placeholder]]",
            "redact: { name: Zed Placeholder }",
            "search_locations: [Zed Placeholder]",
            "sources: { hn: Zed Placeholder }",
            "filter: { max_level: Zed Placeholder }",
        ] {
            let dir = data_dir(&format!("status: verified\ndiscovery:\n  {block}\n"));
            let read = read_targeting_file(&dir);
            let loaded = load_profile(&dir);
            let shown = format!("{:?} {:?}", read.error, loaded.warnings);
            let setting = block.split(':').next().unwrap();
            assert!(shown.contains(&format!("discovery.{setting}")), "{shown}");
            assert!(
                !shown.contains("Zed") && !shown.contains("5550100"),
                "{shown}"
            );
        }
        // A block that is not a list of settings at all.
        let err = serde_json::from_str::<TargetingConfig>(r#"{"discovery":"Zed Placeholder"}"#)
            .unwrap_err()
            .to_string();
        assert!(err.contains("discovery") && !err.contains("Zed"), "{err}");
    }

    /// `redact` exists to keep text away from the model, so the block must not
    /// reach one, or the scanner, by being copied along with the targets.
    #[test]
    fn nothing_in_the_block_reaches_a_prompt_digest_or_the_scanner() {
        let profile: LoadedProfile = load_profile(&data_dir(FULL));
        let targeting = profile.targeting.as_ref().unwrap();
        assert!(targeting.discovery.is_some());
        assert!(targeting.fit.is_some() && !targeting.role_families.is_empty());
        let sent = format!(
            "{:?} {:?} {:?} {}",
            profile.build_triage_digest(&[]),
            profile.build_deep_eval_dossier(&[], 20_000),
            profile.build_tailoring_dossier(&[], 20_000),
            profile.to_portals_config(45)
        );
        assert!(sent.contains("Platform Engineer"), "{sent}");
        for private in [
            "Zed Placeholder",
            "555 0100",
            "Springfield",
            "Zed Family Title",
            "Zed Rule Label",
            "Zed Rule Title",
            "Zed Alias",
        ] {
            assert!(!sent.contains(private), "{private}: {sent}");
        }
    }
}
