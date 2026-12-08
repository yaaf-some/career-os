//! The target filter: role families, levels, places and years, all from the
//! targets file. It is deterministic, and a dropped job names the one rule that
//! dropped it, so counts per rule explain a total. The scoring gates (fit engine)
//! and the learning loop (suggestions loop) can reuse those counts. The live board scan
//! keeps its own filter. The word and phrase matching is in `targets::classify`.

use super::{settings::DiscoveryFilter, sources::RawHit, years};
use crate::{
    profile::TargetingConfig,
    targets::classify::{self, Families},
};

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

pub struct TargetFilter {
    families: Families,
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
        // The families are the taxonomy's titles and the filter's own list. The
        // target roles stay in when the filter names none, as they always have,
        // so the families never shrink: discovery can only keep more titles.
        let taxonomy = targeting
            .role_families
            .iter()
            .flat_map(|family| &family.titles);
        let roles = targeting
            .roles
            .primary
            .iter()
            .chain(&targeting.roles.secondary);
        let families = if classify::phrases(&filter.role_families).is_empty() {
            Families::from_titles(taxonomy.chain(roles))
        } else {
            Families::from_titles(taxonomy.chain(&filter.role_families))
        };
        let scanner = &targeting.scanner_filters;
        Self {
            families,
            excluded_levels: classify::phrases(&filter.excluded_levels),
            max_level: filter.max_level,
            exclusions: classify::phrases(
                scanner
                    .excluded_seniority
                    .iter()
                    .chain(&scanner.excluded_domains),
            ),
            places: classify::place_names(
                places
                    .unwrap_or_default()
                    .iter()
                    .map(|place| place.label.as_str()),
            ),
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
        if self.families.family_of(&hit.title).is_none() {
            return Some(DropRule::RoleFamily);
        }
        let title = classify::words(&hit.title);
        let too_high = classify::level_of(&hit.title).is_some_and(|level| level > self.max_level);
        // A job also open to a kept level stays.
        let labelled_too_high = !hit.seniority.is_empty()
            && (hit.seniority.iter())
                .all(|label| classify::has_any(&classify::words(label), &self.excluded_levels));
        if too_high || labelled_too_high || classify::has_any(&title, &self.excluded_levels) {
            return Some(DropRule::Level);
        }
        if classify::has_any(&title, &self.exclusions) {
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
        hit.place_checked
            || self.places.is_empty()
            || classify::words(&hit.location).is_empty()
            || classify::in_place(&hit.location, &self.places)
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

    #[test]
    fn the_taxonomy_and_the_filter_families_are_unioned() {
        let both = filter(json!({
            "role_families": [
                { "id": "sre", "tier": "core", "titles": ["site reliability", "sre"] },
                { "id": "delivery", "tier": "adjacent", "titles": ["release engineer"] },
            ],
            "roles": { "primary": ["Platform Engineer"] },
            "discovery": { "filter": { "role_families": ["cloud"] } },
        }));
        assert_verdicts(
            &both,
            None,
            &[
                "Site Reliability Engineer",
                "SRE Engineer",
                "Release Engineer",
                "Cloud Engineer",
            ],
        );
        // The filter names families, so the target roles are not a fallback, as before.
        assert_verdicts(
            &both,
            Some(DropRule::RoleFamily),
            &["Platform Engineer", "Senior Accountant"],
        );
    }

    #[test]
    fn a_taxonomy_keeps_the_target_roles_so_no_title_is_newly_dropped() {
        let taxonomy_only = filter(json!({
            "role_families": [{ "id": "sre", "tier": "core", "titles": ["sre"] }],
            "roles": { "primary": ["Platform Engineer"], "secondary": ["DevOps"] },
        }));
        assert_verdicts(
            &taxonomy_only,
            None,
            &["SRE", "Platform Engineer", "DevOps Engineer II"],
        );
        assert_verdicts(&taxonomy_only, Some(DropRule::RoleFamily), &["Accountant"]);
        // Titles that fold to nothing count as no list, so the roles are the fallback.
        let blank = filter(json!({
            "role_families": [{ "id": "blank", "tier": "core", "titles": [" - "] }],
            "roles": { "primary": ["Platform Engineer"] },
        }));
        assert_verdicts(&blank, None, &["Platform Engineer"]);
        assert_verdicts(&blank, Some(DropRule::RoleFamily), &["SRE"]);
    }

    #[test]
    fn with_both_lists_empty_the_target_roles_are_the_families() {
        let roles_only = filter(json!({
            "role_families": [{ "id": "none", "tier": "core", "titles": [] }],
            "roles": { "primary": ["Platform Engineer"] },
        }));
        assert_verdicts(&roles_only, None, &["Platform Engineer II"]);
        assert_verdicts(&roles_only, Some(DropRule::RoleFamily), &["SRE"]);
        assert_eq!(
            TargetFilter::new(&TargetingConfig::default()).dropped_by(&hit("SRE")),
            Some(DropRule::RoleFamily)
        );
    }
}
