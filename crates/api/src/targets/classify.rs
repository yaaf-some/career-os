//! Word, phrase, level and place matching, and role families. Moved here from
//! `discovery::filter` without a change in meaning.

use crate::fit::settings::{RoleFamily, Tier};

/// A title or a setting as lower-case words, with level abbreviations spelled
/// out.
pub fn words(text: &str) -> Vec<String> {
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

/// A list of phrases as words. An entry that folds to nothing is dropped.
pub fn phrases<'a>(list: impl IntoIterator<Item = &'a String>) -> Vec<Vec<String>> {
    list.into_iter()
        .map(|entry| words(entry))
        .filter(|phrase| !phrase.is_empty())
        .collect()
}

/// True when any phrase appears in the words as whole words, in order.
pub fn has_any(words: &[String], phrases: &[Vec<String>]) -> bool {
    phrases
        .iter()
        .any(|phrase| words.windows(phrase.len()).any(|part| part == phrase))
}

/// The lowest level number a title names, so one that is also open to a lower
/// level ("II/III") counts as the lower one. A level is a roman numeral up to
/// VI, `L3`, \"level 3\", or a single digit that ends the title.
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

/// The lowest level number a title names, or `None` when it names none.
pub fn level_of(title: &str) -> Option<u32> {
    lowest_level(&words(title))
}

/// The place names a search covers: each label's name, without what follows a
/// comma. A name that folds to nothing is dropped.
pub fn place_names<'a>(labels: impl IntoIterator<Item = &'a str>) -> Vec<Vec<String>> {
    labels
        .into_iter()
        .map(|label| words(label.split(',').next().unwrap_or_default()))
        .filter(|name| !name.is_empty())
        .collect()
}

/// True when a stated place names one of the places, as whole words.
pub fn in_place(location: &str, places: &[Vec<String>]) -> bool {
    has_any(&words(location), places)
}

/// One role family as the classifier matches it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Family {
    /// The family's id in the taxonomy. Empty for a flat list of titles.
    pub id: String,
    /// `None` for a flat list of titles, which has no tiers.
    pub tier: Option<Tier>,
    phrases: Vec<Vec<String>>,
}

/// The role families a title can belong to.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Families {
    entries: Vec<Family>,
}

impl Families {
    /// Every title in the taxonomy, each family by its own id and tier. A family
    /// with no title that folds to a word is left out.
    pub fn from_taxonomy(families: &[RoleFamily]) -> Self {
        let entries = families
            .iter()
            .filter_map(|family| {
                let titles = phrases(&family.titles);
                (!titles.is_empty()).then(|| Family {
                    id: family.id.clone(),
                    tier: Some(family.tier),
                    phrases: titles,
                })
            })
            .collect();
        Self { entries }
    }

    /// A flat list of titles, with no ids or tiers. Empty when no title folds to a word.
    pub fn from_titles<'a>(titles: impl IntoIterator<Item = &'a String>) -> Self {
        let titles = phrases(titles);
        let entries = if titles.is_empty() {
            Vec::new()
        } else {
            vec![Family {
                id: String::new(),
                tier: None,
                phrases: titles,
            }]
        };
        Self { entries }
    }

    /// True when no family has a title.
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// The family a title belongs to, or `None`. A title in two families belongs
    /// to the one with the better tier (core, then adjacent, then no tier), and
    /// then to the one listed first.
    pub fn family_of(&self, title: &str) -> Option<&Family> {
        let title_words = words(title);
        self.entries
            .iter()
            .filter(|family| has_any(&title_words, &family.phrases))
            .min_by_key(|family| match family.tier {
                Some(Tier::Core) => 0,
                Some(Tier::Adjacent) => 1,
                None => 2,
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titles(list: &[&str]) -> Vec<String> {
        list.iter().map(ToString::to_string).collect()
    }

    fn family(id: &str, tier: Tier, list: &[&str]) -> RoleFamily {
        RoleFamily {
            id: id.into(),
            tier,
            titles: titles(list),
        }
    }

    #[test]
    fn words_fold_case_punctuation_and_abbreviations() {
        assert_eq!(words("Sr. SRE, Mgr"), ["senior", "sre", "manager"]);
        assert_eq!(words("C++ / C# 24/7"), ["c++", "c#", "24", "7"]);
        assert!(words(" - ").is_empty());
    }

    #[test]
    fn phrases_match_whole_words_in_order() {
        let list = phrases(&titles(&["CI/CD", "site reliability", " - "]));
        assert_eq!(list.len(), 2);
        assert!(has_any(&words("CI / CD Engineer"), &list));
        assert!(has_any(&words("Senior Site Reliability"), &list));
        assert!(!has_any(&words("Reliability Site"), &list));
        assert!(!has_any(&words("Cloudy"), &phrases(&titles(&["cloud"]))));
    }

    #[test]
    fn levels_are_read_as_the_lowest_number_named() {
        for (title, level) in [
            ("Engineer II", Some(2)),
            ("DevOps Engineer II/III", Some(2)),
            ("Cloud Engineer L2-L3", Some(2)),
            ("Platform Engineer, Level 4", Some(4)),
            ("Site Reliability Engineer 3", Some(3)),
            ("Cloud Support Engineer 24/7", None),
            ("Cloud Leadership Engineer", None),
            ("Senior DevOps Engineer", None),
        ] {
            assert_eq!(level_of(title), level, "{title}");
        }
    }

    #[test]
    fn a_title_in_two_families_takes_the_better_tier() {
        let taxonomy = [
            family("delivery", Tier::Adjacent, &["ops engineer"]),
            family("sre", Tier::Core, &["sre"]),
        ];
        let families = Families::from_taxonomy(&taxonomy);
        let id = |title| families.family_of(title).map(|f| f.id.as_str());
        assert_eq!(id("Ops Engineer, SRE"), Some("sre"));
        assert_eq!(id("Ops Engineer"), Some("delivery"));
        assert_eq!(id("Accountant"), None);
        assert_eq!(families.family_of("SRE").unwrap().tier, Some(Tier::Core));
    }

    #[test]
    fn equal_tiers_take_the_family_listed_first_and_empty_titles_match_nothing() {
        let taxonomy = [
            family("first", Tier::Core, &["platform"]),
            family("second", Tier::Core, &["platform engineer"]),
            family("blank", Tier::Core, &[" - "]),
        ];
        let families = Families::from_taxonomy(&taxonomy);
        assert_eq!(families.family_of("Platform Engineer").unwrap().id, "first");
        assert!(families.family_of("-").is_none());
        assert!(Families::from_taxonomy(&[family("blank", Tier::Core, &[" - "])]).is_empty());
    }

    #[test]
    fn a_flat_list_matches_every_title_and_has_no_tier() {
        let flat = Families::from_titles(&titles(&["CI/CD", "cloud"]));
        let hit = flat.family_of("CI / CD Engineer").unwrap();
        assert_eq!((hit.id.as_str(), hit.tier), ("", None));
        assert!(flat.family_of("Cloud Architect").is_some());
        assert!(Families::from_titles(&titles(&["", " "])).is_empty());
    }

    #[test]
    fn places_are_matched_by_their_name_before_the_comma() {
        let places = place_names(["Springfield, XX", " , nothing", "Shelbyville"]);
        assert_eq!(places.len(), 2);
        assert!(in_place("Springfield", &places));
        assert!(in_place("Greater Springfield Area", &places));
        assert!(!in_place("Springfie", &places));
        assert!(!in_place("Ogdenville", &places));
    }
}
