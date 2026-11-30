//! The title filter: role families and levels, both from the targets file.
//! It is deterministic, and a dropped title names the one rule that dropped it,
//! so counts per rule explain a total. The scoring gates (EVO-11) and the
//! learning loop (EVO-19) can reuse those counts. The live board scan keeps its
//! own filter.

use super::settings::DiscoveryFilter;
use crate::profile::TargetingConfig;

/// The rules, in the order they are tried.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum DropRule {
    /// No role family is in the title.
    RoleFamily,
    /// An excluded level word, or a level number above the highest kept.
    Level,
    /// An exclusion from `scanner_filters`.
    Exclusion,
}

impl DropRule {
    /// The name counts are stored under.
    pub fn id(self) -> &'static str {
        match self {
            Self::RoleFamily => "role_family",
            Self::Level => "level",
            Self::Exclusion => "exclusion",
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

pub struct TitleFilter {
    families: Vec<Vec<String>>,
    excluded_levels: Vec<Vec<String>>,
    max_level: u32,
    exclusions: Vec<Vec<String>>,
}

impl TitleFilter {
    pub fn new(targeting: &TargetingConfig) -> Self {
        let defaults = DiscoveryFilter::default();
        let filter = targeting
            .discovery
            .as_ref()
            .map_or(&defaults, |block| &block.filter);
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
        }
    }

    /// The first rule that drops the title, or `None` to keep it. With no role
    /// family and no target role, nothing is kept.
    pub fn dropped_by(&self, title: &str) -> Option<DropRule> {
        let title = words(title);
        if !has_any(&title, &self.families) {
            return Some(DropRule::RoleFamily);
        }
        let too_high = lowest_level(&title).is_some_and(|level| level > self.max_level);
        if too_high || has_any(&title, &self.excluded_levels) {
            return Some(DropRule::Level);
        }
        has_any(&title, &self.exclusions).then_some(DropRule::Exclusion)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;

    fn filter(targeting: Value) -> TitleFilter {
        TitleFilter::new(&serde_json::from_value(targeting).unwrap())
    }

    /// The default levels, with a broad list of families.
    fn broad() -> TitleFilter {
        filter(json!({ "discovery": { "filter": { "role_families":
            ["devops", "sre", "site reliability", "cloud", "platform", "CI/CD"] } } }))
    }

    fn assert_verdicts(filter: &TitleFilter, expected: Option<DropRule>, titles: &[&str]) {
        for title in titles {
            assert_eq!(filter.dropped_by(title), expected, "{title}");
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
        let ids = [DropRule::RoleFamily, DropRule::Level, DropRule::Exclusion].map(DropRule::id);
        assert_eq!(ids, ["role_family", "level", "exclusion"]);
    }
}
