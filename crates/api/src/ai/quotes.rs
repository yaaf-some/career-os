//! Verbatim quote checks (local AI). A posting fact counts only when its quote
//! appears in the posting after NFKC, case folding, and quote, dash and
//! whitespace folding. Quotes are never repaired.

use unicode_normalization::UnicodeNormalization;

/// NFKC, lowercase, curly quotes and dashes folded, whitespace collapsed.
pub fn normalize(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last_space = true;
    for ch in text.nfkc().flat_map(char::to_lowercase) {
        let ch = match ch {
            '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}' | '\u{2032}' => '\'',
            '\u{201C}' | '\u{201D}' | '\u{201E}' | '\u{2033}' => '"',
            '\u{2010}'..='\u{2015}' | '\u{2212}' => '-',
            c if c.is_whitespace() => ' ',
            c => c,
        };
        if ch == ' ' {
            if !last_space {
                out.push(' ');
            }
            last_space = true;
        } else {
            out.push(ch);
            last_space = false;
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

/// A normalized quote without the punctuation a model tends to add or drop at its ends.
fn normalize_quote(quote: &str) -> String {
    normalize(quote)
        .trim_matches(|c: char| matches!(c, '.' | ',' | ';' | ':' | '!' | '?' | '"' | '\'' | ' '))
        .to_string()
}

/// A posting normalized once, then checked against many quotes.
#[derive(Debug, Clone)]
pub struct NormalizedText(String);

impl NormalizedText {
    pub fn new(text: &str) -> Self {
        Self(normalize(text))
    }

    /// True when `quote` (at least 3 characters once normalized) is in the text.
    pub fn contains_quote(&self, quote: &str) -> bool {
        let q = normalize_quote(quote);
        q.chars().count() >= 3 && self.0.contains(&q)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_match_after_folding() {
        let posting = NormalizedText::new(
            "We need 5+ years of experience with\u{00A0}Kubernetes.\n\nPay: \u{FF11}\u{FF15}0k\u{2013}200k \u{201C}remote-first\u{201D} team.",
        );
        assert!(posting.contains_quote("5+ years of experience with Kubernetes"));
        assert!(posting.contains_quote("5+  YEARS of experience\nwith kubernetes."));
        // Full-width digits fold to ASCII under NFKC; the en dash folds to '-'.
        assert!(posting.contains_quote("Pay: 150k-200k"));
        assert!(posting.contains_quote("\"remote-first\" team"));
        // Single quotes are not folded into double quotes.
        assert!(!posting.contains_quote("'remote-first' team"));
    }

    #[test]
    fn made_up_or_tiny_quotes_fail() {
        let posting = NormalizedText::new("Build distributed systems in Rust.");
        assert!(!posting.contains_quote("Build distributed systems in Go"));
        assert!(!posting.contains_quote("in"));
        assert!(!posting.contains_quote(""));
        assert!(!posting.contains_quote("  ...  "));
    }

    #[test]
    fn normalize_collapses_whitespace() {
        assert_eq!(normalize("  A\t\tB \n C  "), "a b c");
        assert_eq!(normalize("\u{2014}"), "-");
    }
}
