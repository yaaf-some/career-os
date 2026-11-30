//! The target filter: role families, levels, places and years, all from the
//! targets file. It is deterministic, and a dropped job names the one rule that
//! dropped it, so counts per rule explain a total. The scoring gates (EVO-11)
//! and the learning loop (EVO-19) can reuse those counts. The live board scan
//! keeps its own filter.

use super::{settings::DiscoveryFilter, sources::RawHit, years};
use crate::profile::TargetingConfig;

/// The rules, in the order they are tried.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum DropRule {
    /// No role family is in the title.
    RoleFamily,
    /// An excluded level word, a level number above the highest kept, or only
    /// excluded levels in the source's own labels.
    Level,
    /// An exclusion from `scanner_filters`.
    Exclusion,
    /// Remote when remote jobs are off, or a stated place that isn't searched.
    Location,
    /// More years asked for than the candidate has, plus the tolerance.
    Years,
}

impl DropRule {
    pub const ALL: [Self; 5] = [
        Self::RoleFamily,
        Self::Level,
        Self::Exclusion,
        Self::Location,
        Self::Years,
    ];

    /// The name counts are stored under.
    pub fn id(self) -> &'static str {
        match self {
            Self::RoleFamily => "role_family",
            Self::Level => "level",
            Self::Exclusion => "exclusion",
            Self::Location => "location",
            Self::Years => "years",
        }
    }
}

/// A title or a setting as lower-case words, with level abbreviations spelled
/// out.
fn words(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split(|c: char| !(c.is_alphanumeric() || c == '+' || c == '#'))
        .filter(|word| !word.is_empty())
        .map(|word| match word {
            "sr" | "snr" => "senior",
            "mgr" => "manager",
            other => other,
        })
        .map(str::to_string)
        .collect()
}

fn phrases<'a>(list: impl IntoIterator<Item = &'a String>) -> Vec<Vec<String>> {
    list.into_iter()
        .map(|entry| words(entry))
        .filter(|phrase| !phrase.is_empty())
        .collect()
}

/// True when any phrase appears in the title as whole words, in order.
fn has_any(title: &[String], phrases: &[Vec<String>]) -> bool {
    phrases
        .iter()
        .any(|phrase| title.windows(phrase.len()).any(|part| part == phrase))
}

/// The lowest level number a title names, so one that is also open to a lower
/// level ("II/III") counts as the lower one. A level is a roman numeral up to
/// VI, `L3`, "level 3", or a single digit that ends the title.
fn lowest_level(title: &[String]) -> Option<u32> {
    let digit = |word: &str| match word.as_bytes() {
        [d @ b'1'..=b'9'] => Some(u32::from(d - b'0')),
        _ => None,
    };
    title
        .iter()
        .enumerate()
        .filter_map(|(i, word)| {
            let before = i.checked_sub(1).map(|j| title[j].as_str());
            match word.as_str() {
                "i" => Some(1),
                "ii" => Some(2),
                "iii" => Some(3),
                "iv" => Some(4),
                "v" => Some(5),
                "vi" => Some(6),
                other => other.strip_prefix('l').and_then(digit).or_else(|| {
                    // "Engineer 3" and "level 3", but not "24/7".
                    let ends = i + 1 == title.len();
                    let after_a_word = before.is_some_and(|w| w.chars().all(char::is_alphabetic));
                    digit(other).filter(|_| before == Some("level") || (ends && after_a_word))
                }),
            }
        })
        .min()
}

pub struct TargetFilter {
    families: Vec<Vec<String>>,
    excluded_levels: Vec<Vec<String>>,
    max_level: u32,
    exclusions: Vec<Vec<String>>,
    /// Each search location's name, without what follows a comma.
    places: Vec<Vec<String>>,
    include_remote: bool,
    /// The most years a posting may ask for. `None` turns the rule off: the
    /// candidate's years aren't set.
    max_years: Option<f64>,
}

impl TargetFilter {
    pub fn new(targeting: &TargetingConfig) -> Self {
        let defaults = DiscoveryFilter::default();
        let block = targeting.discovery.as_ref();
        let filter = block.map_or(&defaults, |block| &block.filter);
        let places = block.map(|block| block.search_locations.as_slice());
        let names = places.unwrap_or_default().iter().map(|place| {
            let name = place.label.split(',').next().unwrap_or_default();
            words(name)
        });
        let mut families = phrases(&filter.role_families);
        if families.is_empty() {
            let roles = &targeting.roles;
            families = phrases(roles.primary.iter().chain(&roles.secondary));
        }
        let scanner = &targeting.scanner_filters;
        Self {
            families,
            excluded_levels: phrases(&filter.excluded_levels),
            max_level: filter.max_level,
            exclusions: phrases(
                scanner
                    .excluded_seniority
                    .iter()
                    .chain(&scanner.excluded_domains),
            ),
            places: names.filter(|name| !name.is_empty()).collect(),
            include_remote: block.is_none_or(|block| block.include_remote),
            max_years: targeting
                .candidate
                .years_of_experience
                .map(|has| has + f64::from(filter.years_tolerance)),
        }
    }

    pub fn checks_years(&self) -> bool {
        self.max_years.is_some()
    }

    /// The first rule that drops the job, or `None` to keep it. With no role
    /// family and no target role, nothing is kept. What a job doesn't state (a
    /// place, a number of years) never drops it.
    pub fn dropped_by(&self, hit: &RawHit) -> Option<DropRule> {
        let title = words(&hit.title);
        if !has_any(&title, &self.families) {
            return Some(DropRule::RoleFamily);
        }
        let too_high = lowest_level(&title).is_some_and(|level| level > self.max_level);
        // A job also open to a kept level stays.
        let labelled_too_high = !hit.seniority.is_empty()
            && (hit.seniority.iter()).all(|label| has_any(&words(label), &self.excluded_levels));
        if too_high || labelled_too_high || has_any(&title, &self.excluded_levels) {
            return Some(DropRule::Level);
        }
        if has_any(&title, &self.exclusions) {
            return Some(DropRule::Exclusion);
        }
        if !self.place_fits(hit) {
            return Some(DropRule::Location);
        }
        let asks_too_much = self.max_years.is_some_and(|most| {
            years::stated(&hit.description).is_some_and(|asked| f64::from(asked) > most)
        });
        asks_too_much.then_some(DropRule::Years)
    }

    fn place_fits(&self, hit: &RawHit) -> bool {
        if hit.remote {
            return self.include_remote;
        }
        let at = words(&hit.location);
        hit.place_checked || self.places.is_empty() || at.is_empty() || has_any(&at, &self.places)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::discovery::sources::SourceId;

    fn filter(targeting: Value) -> TargetFilter {
        TargetFilter::new(&serde_json::from_value(targeting).unwrap())
    }

    /// A job that states nothing but its title.
    fn hit(title: &str) -> RawHit {
        RawHit::new(SourceId::Arbeitnow, title, "https://example.com/job")
    }

    /// The default levels, with a broad list of families.
    fn broad() -> TargetFilter {
        filter(json!({ "discovery": { "filter": { "role_families":
            ["devops", "sre", "site reliability", "cloud", "platform", "CI/CD"] } } }))
    }

    fn assert_verdicts(filter: &TargetFilter, expected: Option<DropRule>, titles: &[&str]) {
        for title in titles {
            assert_eq!(filter.dropped_by(&hit(title)), expected, "{title}");
        }
    }

    #[test]
    fn early_career_and_unlabelled_titles_stay() {
        assert_verdicts(
            &broad(),
            None,
            &[
                "DevOps Engineer",
                "Junior DevOps Engineer",
                "Associate Cloud Engineer",
                "Entry-Level SRE",
                "Graduate Platform Engineer",
                "Mid-Level Site-Reliability Engineer",
                "DevOps Engineer I",
                "DevOps Engineer II",
                "Site Reliability Engineer 2",
                "Cloud Engineer (L2)",
                "Platform Engineer, Level 1",
                // Open to a lower level too.
                "DevOps Engineer II/III",
                "Cloud Engineer L2-L3",
                // Numbers that are not levels.
                "Cloud Support Engineer 24/7",
                "Platform Engineer, Web 3 Payments",
                "CI / CD Engineer",
                // Level words only count as whole words.
                "Cloud Leadership Program Engineer",
            ],
        );
    }

    #[test]
    fn senior_and_above_are_dropped_by_level() {
        assert_verdicts(
            &broad(),
            Some(DropRule::Level),
            &[
                "Senior DevOps Engineer",
                "Sr. SRE",
                "Staff Platform Engineer",
                "Principal Cloud Engineer",
                "DevOps Lead",
                "Cloud Engineering Mgr",
                "Platform Manager",
                "Director, Cloud Operations",
                "Associate Director of DevOps",
                "DevOps Engineer III",
                "SRE IV",
                "Cloud Engineer 3",
                "Platform Engineer L5",
                "DevOps Engineer, Level 4 (Remote)",
                "Senior DevOps Engineer II",
            ],
        );
    }

    #[test]
    fn a_title_outside_every_family_counts_there_first() {
        assert_verdicts(
            &broad(),
            Some(DropRule::RoleFamily),
            &[
                "Senior Accountant",
                "Backend Developer III",
                "Reliability of the Site",
                "Cloudy",
                "",
            ],
        );
    }

    #[test]
    fn the_targets_file_changes_the_levels_and_adds_exclusions() {
        let open = filter(json!({
            "roles": { "primary": ["Platform Engineer"], "secondary": ["DevOps", " - "] },
            "scanner_filters": { "excluded_domains": ["Mobile"], "excluded_seniority": ["Intern"] },
            "discovery": { "filter": { "excluded_levels": [], "max_level": 3 } },
        }));
        assert_verdicts(
            &open,
            None,
            &["Senior Platform Engineer", "DevOps Engineer III"],
        );
        assert_verdicts(&open, Some(DropRule::Level), &["DevOps Engineer IV"]);
        assert_verdicts(
            &open,
            Some(DropRule::Exclusion),
            &["Mobile DevOps", "DevOps Intern"],
        );
        // With no role families, the target roles are the families.
        assert_verdicts(&open, Some(DropRule::RoleFamily), &["Cloud Engineer"]);
    }

    #[test]
    fn without_a_block_the_defaults_apply_and_without_targets_nothing_stays() {
        let roles_only = filter(json!({ "roles": { "primary": ["DevOps"] } }));
        assert_verdicts(&roles_only, None, &["DevOps Engineer II"]);
        assert_verdicts(&roles_only, Some(DropRule::Level), &["Lead DevOps"]);
        assert_verdicts(&filter(json!({})), Some(DropRule::RoleFamily), &["DevOps"]);
        assert_eq!(
            DropRule::ALL.map(DropRule::id),
            ["role_family", "level", "exclusion", "location", "years"]
        );
    }

    #[test]
    fn the_sources_level_labels_drop_only_when_all_are_excluded() {
        let labelled = |labels: &[&str]| RawHit {
            seniority: labels.iter().map(ToString::to_string).collect(),
            ..hit("DevOps Engineer")
        };
        let level = Some(DropRule::Level);
        for (labels, expected) in [
            (&["Senior"][..], level),
            (&["Manager", "Director"], level),
            (&["Executive"], level),
            (&["Senior", "Executive"], level),
            (&["Director", "Executive"], level),
            (&["Mid-level", "Senior"], None),
            (&["Entry-level"], None),
            (&[], None),
        ] {
            assert_eq!(
                broad().dropped_by(&labelled(labels)),
                expected,
                "{labels:?}"
            );
        }
    }

    #[test]
    fn places_drop_only_what_is_stated_and_not_searched() {
        let targets = |remote: bool, places: Value| {
            filter(json!({ "roles": { "primary": ["DevOps"] }, "discovery": {
                "include_remote": remote, "search_locations": places } }))
        };
        let at = |location: &str, remote, place_checked| RawHit {
            location: location.into(),
            remote,
            place_checked,
            ..hit("DevOps Engineer")
        };
        let here = json!([{ "label": "Springfield, XX", "country": "xx" }]);
        let (near, no_remote) = (targets(true, here.clone()), targets(false, here));
        let away = Some(DropRule::Location);
        for (hit, kept_near, kept_without_remote) in [
            (at("Springfield", false, false), None, None),
            (at("Greater Springfield Area", false, false), None, None),
            (at("Shelbyville, XX", false, false), away, away),
            (at("", false, false), None, None),
            // The source was asked for the place.
            (at("A suburb", false, true), None, None),
            (at("Shelbyville", true, false), None, away),
            (at("", true, true), None, away),
        ] {
            assert_eq!(near.dropped_by(&hit), kept_near, "{}", hit.location);
            assert_eq!(
                no_remote.dropped_by(&hit),
                kept_without_remote,
                "{}",
                hit.location
            );
        }
        // With no search location, no place is wrong.
        let anywhere = targets(true, json!([]));
        assert_eq!(anywhere.dropped_by(&at("Shelbyville", false, false)), None);
    }

    #[test]
    fn stated_years_above_the_candidates_plus_the_tolerance_drop() {
        let targets = |candidate: Value, tolerance: u32| {
            filter(
                json!({ "candidate": candidate, "roles": { "primary": ["DevOps"] },
                "discovery": { "filter": { "years_tolerance": tolerance } } }),
            )
        };
        let asking = |text: &str| RawHit {
            description: text.into(),
            ..hit("DevOps Engineer")
        };
        let two = targets(json!({ "years_of_experience": 2 }), 1);
        assert!(two.checks_years());
        for (text, expected) in [
            ("3+ years of experience", None),
            ("4+ years of experience", Some(DropRule::Years)),
            ("Terraform and AWS.", None),
        ] {
            assert_eq!(two.dropped_by(&asking(text)), expected, "{text}");
        }
        // Part years count, and the tolerance is the file's.
        let part = targets(json!({ "years_of_experience": 2.5 }), 0);
        assert_eq!(
            part.dropped_by(&asking("3 years of experience")),
            Some(DropRule::Years)
        );
        // Without the candidate's years, nothing is dropped for years.
        let unset = targets(json!({}), 1);
        assert!(!unset.checks_years());
        assert_eq!(unset.dropped_by(&asking("20 years of experience")), None);
        // The title rules come first.
        let senior = RawHit {
            title: "Senior DevOps".into(),
            ..asking("9 years of experience")
        };
        assert_eq!(two.dropped_by(&senior), Some(DropRule::Level));
    }
}
