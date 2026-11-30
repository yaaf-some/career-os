//! The years of experience a posting asks for. It is a port of the live scan's
//! `extractYoe` (`scanner/src/filter.mjs`), so the two read a posting alike:
//! lines about preferred experience don't count, and of several figures the
//! lowest one does.

use std::sync::LazyLock;

use regex::Regex;

static SENTENCE_END: LazyLock<Regex> = LazyLock::new(|| pattern(r"[.!?]\s+|\n"));
static PREFERRED: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(?i)\b(?:preferred|nice\s+to\s+have|bonus|plus\s*:|desired)\b"));
/// Years that are about a degree or the company, not the candidate.
static OTHER_YEARS: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r"(?i)\b(?:degree|bachelor|master|founded|in\s+business|history|vesting|cliff)\b")
});
static EXPERIENCE: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?i)\bexperience\b"));

/// Each captures the lowest figure first, and a range's highest second.
static ASKS: LazyLock<[Regex; 3]> = LazyLock::new(|| {
    // "years of hands-on cloud experience"
    const EXPERIENCE_OF: &str = r"(?:years?|yrs?)\b(?:\s+of)?(?:\s+(?:relevant|professional|industry|hands-on|production|work|software|engineering|devops|sre|cloud|platform|infrastructure|related|technical)){0,3}\s+(?:experience|exp\b)";
    const OR_MORE: &str = r"\s*(?:\+|plus|\s+or\s+more)?\s*";
    [
        pattern(&format!(
            r"(?i)\b(\d{{1,2}})\s*(?:-|–|—|to)\s*(\d{{1,2}})\+?\s*{EXPERIENCE_OF}"
        )),
        pattern(&format!(r"(?i)\b(\d{{1,2}}){OR_MORE}{EXPERIENCE_OF}")),
        pattern(&format!(
            r"(?i)\b(\d{{1,2}}){OR_MORE}(?:years?|yrs?)\s+(?:in|working\s+(?:in|with|on))\s+(?:software|platform|devops|sre|site\s+reliability|cloud|infrastructure|systems|production)\b"
        )),
    ]
});

fn pattern(text: &str) -> Regex {
    Regex::new(text).expect("a fixed pattern")
}

/// The lowest number of years the text asks for, or `None` when it states none.
pub fn stated(text: &str) -> Option<u32> {
    SENTENCE_END
        .split(text)
        .filter(|line| !PREFERRED.is_match(line))
        .filter(|line| !OTHER_YEARS.is_match(line) || EXPERIENCE.is_match(line))
        .flat_map(|line| ASKS.iter().flat_map(|ask| ask.captures_iter(line)))
        .filter_map(|found| {
            let number = |i| found.get(i).and_then(|m| m.as_str().parse::<u32>().ok());
            let low = number(1).filter(|low| *low <= 30)?;
            let sensible = number(2).is_none_or(|high| (low..=40).contains(&high));
            sensible.then_some(low)
        })
        .min()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_a_posting_asks_for() {
        for (text, years) in [
            // The live scan's own cases.
            ("Requires 2-4 years of experience with Kubernetes.", Some(2)),
            ("Minimum 3+ years experience in DevOps.", Some(3)),
            ("No years mentioned, just Terraform and AWS.", None),
            (
                "2+ years of experience required. Preferred: 6+ years in SRE.",
                Some(2),
            ),
            (
                "At least 5+ years of experience in cloud infrastructure.",
                Some(5),
            ),
            ("5-8 years of DevOps experience required.", Some(5)),
            // Other wordings.
            ("• 4 to 6 yrs of relevant industry experience", Some(4)),
            ("7 or more years working with infrastructure", Some(7)),
            ("5 plus years in site reliability", Some(5)),
            ("min. 6 years' notice. 8 YEARS EXPERIENCE", Some(8)),
            // The lowest figure counts, wherever it is.
            (
                "6+ years of software experience\n3+ years of cloud experience",
                Some(3),
            ),
            // Not about the candidate, or not required.
            ("Nice to have: 9 years of experience.", None),
            ("Founded 12 years in cloud, and still growing.", None),
            ("Our 25 year history. 401k vesting after 4 years.", None),
            ("Experience from the last 10 years is a good story.", None),
            // Out of range.
            ("45 years of experience", None),
            ("9-3 years of experience", Some(3)),
            ("", None),
        ] {
            assert_eq!(stated(text), years, "{text}");
        }
    }
}
