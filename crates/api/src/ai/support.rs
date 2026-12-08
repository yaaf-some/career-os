//! Support checks (fit engine). After a quote is found in the posting, each check
//! asks whether that quote backs the fact's value:
//! - a text value (role title, location, skill) appears in the quote, as whole words;
//! - a number (years, pay figure) is read from the quote by `claims` (digits,
//!   number words, `150k`);
//! - a kind (seniority, work mode, authorization, pay period, currency) has a
//!   cue word in the quote.
//!
//! The checks read words, not meaning: a negation such as "no clearance needed"
//! still has the cue "clearance". Signals and red flags have no check beyond the
//! quote (fit engine spec, section 1).

use super::{
    claims::{tokenize, Kind, Number, Unit},
    extract::{AuthKind, PayPeriod, SeniorityLabel, WorkMode},
    quotes::normalize,
};

const MICROS: i128 = 1_000_000;

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric()
}

/// True when `needle` occurs in `text` (both normalized) as a whole word. The
/// text may not have a letter just before the needle, and may not have a
/// letter or digit just after it when the needle ends with one. So "intern" is
/// not in "international", "$" is in "$150k" but not in "c$150k", and "/hr"
/// is in "$60/hr".
fn has_word(text: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return false;
    }
    text.match_indices(needle).any(|(at, _)| {
        let before = text[..at].chars().next_back();
        let after = text[at + needle.len()..].chars().next();
        !before.is_some_and(char::is_alphabetic)
            && !(needle.ends_with(is_word_char) && after.is_some_and(is_word_char))
    })
}

/// Any cue is a whole word or phrase of the quote.
fn cued(quote: &str, cues: &[&str]) -> bool {
    let text = normalize(quote);
    cues.iter().any(|cue| has_word(&text, cue))
}

/// The value's characters that end a sentence are not part of the value.
fn trimmed(value: &str) -> String {
    normalize(value)
        .trim_matches(|c: char| matches!(c, '.' | ',' | ';' | ':' | '!' | '?' | '"' | '\'' | ' '))
        .to_string()
}

/// A text value (role title, location, skill) appears in the quote as whole words.
pub fn text_backs(value: &str, quote: &str) -> bool {
    let value = trimmed(value);
    !value.is_empty() && has_word(&normalize(quote), &value)
}

fn numbers(quote: &str) -> Vec<Number> {
    tokenize(quote)
        .into_iter()
        .filter_map(|t| match t.kind {
            Kind::Number(n) => Some(n),
            Kind::Word(_) => None,
        })
        .collect()
}

/// The quote states this many years: digits, words (`five years`) or `5+`.
pub fn years_backs(years: u64, quote: &str) -> bool {
    let want = i128::from(years) * MICROS;
    numbers(quote)
        .iter()
        .any(|n| n.micros == want && n.unit == Unit::Plain)
}

/// The quote states this amount, as `150,000`, `150k`, `$150k` or number words.
pub fn money_backs(amount: u64, quote: &str) -> bool {
    let want = i128::from(amount) * MICROS;
    numbers(quote)
        .iter()
        .any(|n| n.micros == want && matches!(n.unit, Unit::Plain | Unit::Money))
}

pub fn seniority_backs(level: SeniorityLabel, quote: &str) -> bool {
    let cues: &[&str] = match level {
        SeniorityLabel::Intern => &["intern", "interns", "internship", "co-op", "coop"],
        SeniorityLabel::Entry => &[
            "entry",
            "entry-level",
            "junior",
            "jr",
            "new grad",
            "new graduate",
            "early career",
        ],
        SeniorityLabel::Mid => &["mid", "mid-level", "midlevel", "mid level", "intermediate"],
        SeniorityLabel::Senior => &["senior", "sr", "snr"],
        SeniorityLabel::StaffPlus => &["staff", "principal", "distinguished"],
        SeniorityLabel::Lead => &["lead", "leads", "leader", "tech lead"],
        SeniorityLabel::Manager => &[
            "manager",
            "managers",
            "management",
            "director",
            "head of",
            "vp",
            "vice president",
        ],
        // Not a claim, so nothing to back.
        SeniorityLabel::Unknown => return true,
    };
    cued(quote, cues)
}

pub fn work_mode_backs(mode: WorkMode, quote: &str) -> bool {
    let cues: &[&str] = match mode {
        WorkMode::Remote => &[
            "remote",
            "remotely",
            "work from home",
            "telecommute",
            "telework",
        ],
        WorkMode::Hybrid => &["hybrid"],
        WorkMode::Onsite => &[
            "onsite",
            "on-site",
            "on site",
            "in-office",
            "in office",
            "in-person",
            "in person",
        ],
        WorkMode::Unknown => return true,
    };
    cued(quote, cues)
}

pub fn authorization_backs(kind: AuthKind, quote: &str) -> bool {
    let cues: &[&str] = match kind {
        AuthKind::NoSponsorship => &[
            "sponsor",
            "sponsors",
            "sponsored",
            "sponsorship",
            "sponsoring",
            "visa",
            "visas",
        ],
        AuthKind::CitizenshipRequired => &["citizen", "citizens", "citizenship"],
        AuthKind::WorkAuthorizationRequired => &[
            "authorization",
            "authorized",
            "authorised",
            "authorisation",
            "work permit",
            "eligible to work",
            "right to work",
        ],
        AuthKind::ClearanceActive | AuthKind::ClearanceObtainable => &["clearance", "clearances"],
    };
    cued(quote, cues)
}

/// The quote names this currency: its code, its symbol or its word. An unknown
/// code is backed by the code itself.
pub fn currency_backs(code: &str, quote: &str) -> bool {
    let cues: &[&str] = match code {
        "USD" => &["usd", "us$", "$", "dollar", "dollars"],
        "EUR" => &["eur", "euro", "euros", "€"],
        "GBP" => &["gbp", "pound", "pounds", "£"],
        "CAD" => &["cad", "c$", "canadian dollar"],
        "AUD" => &["aud", "a$", "australian dollar"],
        "ILS" => &["ils", "nis", "₪", "shekel", "shekels"],
        _ => {
            let is_iso_like = code.len() == 3 && code.chars().all(|c| c.is_ascii_uppercase());
            let lower = code.to_ascii_lowercase();
            return is_iso_like && cued(quote, &[lower.as_str()]);
        }
    };
    cued(quote, cues)
}

/// The quote says how often the pay is paid. Unknown is not a claim.
pub fn period_backs(period: PayPeriod, quote: &str) -> bool {
    let cues: &[&str] = match period {
        PayPeriod::Year => &[
            "year",
            "years",
            "yearly",
            "annual",
            "annually",
            "per annum",
            "/yr",
            "salary",
        ],
        PayPeriod::Month => &["month", "months", "monthly", "per month", "/mo"],
        PayPeriod::Hour => &[
            "hour", "hours", "hourly", "per hour", "an hour", "/hr", "/h",
        ],
        PayPeriod::Unknown => return true,
    };
    cued(quote, cues)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn role_title_is_in_its_quote() {
        assert!(text_backs(
            "Senior Platform Engineer",
            "Senior Platform Engineer, remote"
        ));
        assert!(!text_backs("Staff Engineer", "Senior Platform Engineer"));
        // Whole words only: a title is not a longer word that contains it.
        assert!(!text_backs("Engineer", "Engineering manager"));
        assert!(!text_backs("", "anything"));
    }

    #[test]
    fn seniority_needs_its_level_word_as_a_whole_word() {
        assert!(seniority_backs(
            SeniorityLabel::Senior,
            "Senior Platform Engineer"
        ));
        assert!(!seniority_backs(
            SeniorityLabel::Senior,
            "Build platform systems"
        ));
        assert!(!seniority_backs(
            SeniorityLabel::Intern,
            "Work with international teams"
        ));
        assert!(seniority_backs(
            SeniorityLabel::Entry,
            "Junior or entry-level welcome"
        ));
    }

    #[test]
    fn years_come_from_digits_or_words() {
        assert!(years_backs(5, "5+ years of Rust"));
        assert!(!years_backs(7, "5+ years of Rust"));
        assert!(years_backs(5, "five years of Rust"));
        assert!(!years_backs(5, "60% of the team"));
        assert!(!years_backs(12, "Built 2 clusters"));
    }

    #[test]
    fn locations_are_in_their_quote() {
        assert!(text_backs("Springfield", "Hybrid in Springfield, MA"));
        assert!(!text_backs("Springfield", "Hybrid in Shelbyville"));
    }

    #[test]
    fn work_mode_needs_a_cue_for_that_mode() {
        assert!(work_mode_backs(WorkMode::Remote, "Remote (US)"));
        assert!(!work_mode_backs(WorkMode::Hybrid, "Remote (US)"));
        assert!(work_mode_backs(
            WorkMode::Onsite,
            "Role is on-site, 3 days a week"
        ));
        assert!(!work_mode_backs(WorkMode::Onsite, "We build hardware"));
    }

    #[test]
    fn authorization_needs_its_cue() {
        assert!(authorization_backs(
            AuthKind::NoSponsorship,
            "We do not sponsor visas"
        ));
        assert!(!authorization_backs(
            AuthKind::CitizenshipRequired,
            "Remote team"
        ));
        assert!(authorization_backs(
            AuthKind::ClearanceActive,
            "Active clearance required"
        ));
        assert!(!authorization_backs(
            AuthKind::ClearanceObtainable,
            "Remote team"
        ));
    }

    #[test]
    fn skills_are_whole_words() {
        assert!(text_backs("Kubernetes", "Must know Kubernetes"));
        assert!(!text_backs("Go", "Must know Google Cloud"));
        assert!(text_backs("Go", "Must know Go."));
    }

    #[test]
    fn pay_figures_read_150k_and_number_words() {
        assert!(money_backs(150_000, "150k - 190k USD"));
        assert!(money_backs(150_000, "$150,000 base"));
        assert!(money_backs(150_000, "one hundred fifty thousand dollars"));
        assert!(!money_backs(160_000, "150k - 190k USD"));
        // A bare "150" is 150, not 150,000.
        assert!(!money_backs(150_000, "pay of 150 an hour"));
        // Percent is not pay.
        assert!(!money_backs(60, "60% bonus"));
    }

    #[test]
    fn currency_needs_its_code_or_symbol() {
        assert!(currency_backs("USD", "$150k - $190k"));
        assert!(!currency_backs("EUR", "$150k - $190k"));
        // `C$` is not the dollar sign of USD.
        assert!(!currency_backs("USD", "C$150k"));
        assert!(currency_backs("EUR", "€90k"));
        assert!(currency_backs("CHF", "salary CHF 120000"));
    }

    #[test]
    fn period_needs_its_cue_and_unknown_is_no_claim() {
        assert!(period_backs(PayPeriod::Year, "$150k per year"));
        assert!(period_backs(PayPeriod::Year, "Salary: $150k"));
        assert!(!period_backs(PayPeriod::Hour, "$150k per year"));
        assert!(period_backs(PayPeriod::Hour, "$60/hr"));
        assert!(period_backs(PayPeriod::Unknown, "anything"));
    }
}
