//! Splits text into the parts the grounding check compares: words, reduced to a
//! light stem, and numbers, read from digits or from words into one form, so
//! "seven", "7" and "7.0" are the same number and "60%" is not "60".

use unicode_normalization::UnicodeNormalization;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unit {
    Plain,
    Percent,
    Money,
    /// A multiple: `3x`.
    Times,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Number {
    /// The value in millionths, so `2.3 million` equals `2,300,000` exactly.
    pub micros: i128,
    pub unit: Unit,
    /// `5+`: "or more".
    pub or_more: bool,
    /// A plain four-digit year. It is a date, not a count of anything.
    pub year: bool,
}

impl Number {
    /// True when `fact` backs this number. "5+" needs "5+"; "5" is also
    /// backed by "5+".
    pub fn backed_by(&self, fact: &Number) -> bool {
        self.micros == fact.micros && self.unit == fact.unit && (fact.or_more || !self.or_more)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kind {
    /// Lowercase, without a possessive ending.
    Word(String),
    Number(Number),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Token {
    pub kind: Kind,
    /// As written, for flag messages.
    pub shown: String,
    /// Punctuation separates this token from the one before it.
    pub starts_clause: bool,
}

/// One run of characters before number words are combined.
#[derive(Debug)]
struct Piece {
    text: String,
    starts_clause: bool,
    money: bool,
    percent: bool,
    plus: bool,
}

fn pieces(text: &str) -> Vec<Piece> {
    let chars: Vec<char> = text.nfkc().collect();
    let digit_at = |i: usize| chars.get(i).is_some_and(char::is_ascii_digit);
    let alnum_at = |i: usize| chars.get(i).is_some_and(|c| c.is_alphanumeric());
    let mut out: Vec<Piece> = Vec::new();
    let mut starts_clause = true;
    let mut money = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c.is_alphanumeric() {
            let numeric = c.is_ascii_digit();
            let mut word = String::new();
            let mut plus = false;
            while i < chars.len() {
                let c = chars[i];
                if c.is_alphanumeric() {
                    word.push(c);
                } else if matches!(c, '\'' | '\u{2019}') && alnum_at(i + 1) {
                    word.push('\'');
                } else if numeric && matches!(c, ',' | '.') && digit_at(i - 1) && digit_at(i + 1) {
                    word.push(c);
                } else if matches!(c, '+' | '#') && !numeric {
                    // `C++`, `C#`.
                    word.push(c);
                } else if c == '+' && numeric {
                    plus = true;
                } else {
                    break;
                }
                i += 1;
            }
            let percent = numeric && chars.get(i) == Some(&'%');
            if percent {
                i += 1;
            }
            out.push(Piece {
                text: word,
                starts_clause,
                money: std::mem::take(&mut money),
                percent,
                plus,
            });
            starts_clause = false;
            continue;
        }
        match c {
            '$' => money = true,
            // A hyphen joins ("twenty-five", "on-call"); spaces separate.
            '-' | '\u{2010}' | '\u{2011}' => {}
            c if c.is_whitespace() && !matches!(c, '\n' | '\r') => {}
            _ => starts_clause = true,
        }
        i += 1;
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum NumberWord {
    /// 0 to 9.
    Unit(i128),
    /// 10 to 19.
    Teen(i128),
    /// 20, 30, ... 90.
    Tens(i128),
    Hundred,
    /// A thousand, million or billion.
    Scale(i128),
    Dozen,
}

fn number_word(word: &str) -> Option<NumberWord> {
    use NumberWord::{Dozen, Hundred, Scale, Teen, Tens, Unit};
    Some(match word {
        "zero" => Unit(0),
        "one" => Unit(1),
        "two" => Unit(2),
        "three" => Unit(3),
        "four" => Unit(4),
        "five" => Unit(5),
        "six" => Unit(6),
        "seven" => Unit(7),
        "eight" => Unit(8),
        "nine" => Unit(9),
        "ten" => Teen(10),
        "eleven" => Teen(11),
        "twelve" => Teen(12),
        "thirteen" => Teen(13),
        "fourteen" => Teen(14),
        "fifteen" => Teen(15),
        "sixteen" => Teen(16),
        "seventeen" => Teen(17),
        "eighteen" => Teen(18),
        "nineteen" => Teen(19),
        "twenty" => Tens(20),
        "thirty" => Tens(30),
        "forty" => Tens(40),
        "fifty" => Tens(50),
        "sixty" => Tens(60),
        "seventy" => Tens(70),
        "eighty" => Tens(80),
        "ninety" => Tens(90),
        "hundred" => Hundred,
        "thousand" => Scale(1_000),
        "million" => Scale(1_000_000),
        "billion" => Scale(1_000_000_000),
        "dozen" => Dozen,
        _ => return None,
    })
}

const MICROS: i128 = 1_000_000;

/// `2,000`, `3.5` -> millionths. None for absurdly long input.
fn decimal_micros(text: &str) -> Option<i128> {
    let clean: String = text.chars().filter(|c| *c != ',').collect();
    let (whole, fraction) = clean.split_once('.').unwrap_or((&clean, ""));
    if whole.len() > 18 || fraction.contains('.') {
        return None;
    }
    let fraction: String = fraction.chars().chain("000000".chars()).take(6).collect();
    Some(whole.parse::<i128>().ok()? * MICROS + fraction.parse::<i128>().ok()?)
}

/// A number being read from consecutive pieces.
struct Reading {
    total: i128,
    current: i128,
    last: Option<NumberWord>,
}

impl Reading {
    /// Adds `word` if it continues the number ("two hundred", "twenty five").
    fn push(&mut self, word: NumberWord) -> bool {
        use NumberWord::{Dozen, Hundred, Scale, Teen, Tens, Unit};
        let after_big = matches!(self.last, Some(Hundred | Scale(_)));
        match word {
            Unit(v) => {
                let after_tens = v > 0 && matches!(self.last, Some(Tens(_)));
                if !(after_big || after_tens) {
                    return false;
                }
                self.current += v * MICROS;
            }
            Teen(v) | Tens(v) => {
                if !after_big {
                    return false;
                }
                self.current += v * MICROS;
            }
            Hundred => {
                if matches!(self.last, Some(Hundred)) {
                    return false;
                }
                self.current = self.current.max(MICROS).saturating_mul(100);
            }
            Scale(s) => {
                let group = self.current.max(if self.total == 0 { MICROS } else { 0 });
                if group == 0 {
                    return false;
                }
                self.total = self.total.saturating_add(group.saturating_mul(s));
                self.current = 0;
            }
            Dozen => self.current = self.current.max(MICROS).saturating_mul(12),
        }
        self.last = Some(word);
        true
    }

    fn value(&self) -> i128 {
        self.total.saturating_add(self.current)
    }
}

/// Reads the number that starts at `pieces[at]`, if one does. Returns it with
/// how many pieces it used and its text.
fn read_number(pieces: &[Piece], at: usize) -> Option<(Number, usize, String)> {
    let first = &pieces[at];
    let lower = first.text.to_lowercase();
    let mut unit = if first.money {
        Unit::Money
    } else {
        Unit::Plain
    };
    let mut or_more = first.plus;
    let mut percent = first.percent;
    let mut year = false;
    // A unit glued to the digits (`200MB`) becomes its own word.
    let mut glued: Option<String> = None;

    let mut reading = if first.text.starts_with(|c: char| c.is_ascii_digit()) {
        let end = first
            .text
            .find(|c: char| !(c.is_ascii_digit() || matches!(c, ',' | '.')))
            .unwrap_or(first.text.len());
        let (digits, suffix) = first.text.split_at(end);
        let mut value = decimal_micros(digits)?;
        let scale = match suffix {
            "k" | "K" => Some(1_000),
            "M" => Some(1_000_000),
            "B" | "bn" => Some(1_000_000_000),
            _ => None,
        };
        match (suffix, scale) {
            (_, Some(s)) => value = value.saturating_mul(s),
            ("", None) => {
                year = digits.len() == 4
                    && (1900 * MICROS..2100 * MICROS).contains(&value)
                    && unit == Unit::Plain
                    && !percent
                    && !or_more;
            }
            ("x" | "X", None) => unit = Unit::Times,
            ("s", None) => {}
            // `3rd` is a word, not a count.
            ("st" | "nd" | "rd" | "th", None) => return None,
            (other, None) => glued = Some(other.to_string()),
        }
        Reading {
            total: 0,
            current: value,
            last: None,
        }
    } else {
        let word = number_word(&lower)?;
        let value = match word {
            NumberWord::Unit(v) | NumberWord::Teen(v) | NumberWord::Tens(v) => v * MICROS,
            NumberWord::Hundred => 100 * MICROS,
            NumberWord::Scale(s) => s * MICROS,
            NumberWord::Dozen => 12 * MICROS,
        };
        let is_scale = matches!(word, NumberWord::Scale(_));
        Reading {
            total: if is_scale { value } else { 0 },
            current: if is_scale { 0 } else { value },
            last: Some(word),
        }
    };

    let mut used = 1;
    while glued.is_none() && !percent {
        let Some(next) = pieces.get(at + used).filter(|p| !p.starts_clause) else {
            break;
        };
        let word = next.text.to_lowercase();
        if word == "and"
            && matches!(
                reading.last,
                Some(NumberWord::Hundred | NumberWord::Scale(_))
            )
        {
            let joined = pieces
                .get(at + used + 1)
                .filter(|p| !p.starts_clause)
                .and_then(|p| number_word(&p.text.to_lowercase()))
                .is_some_and(|w| reading.push(w));
            if joined {
                used += 2;
                continue;
            }
            break;
        }
        if !number_word(&word).is_some_and(|w| reading.push(w)) {
            break;
        }
        year = false;
        or_more |= next.plus;
        percent |= next.percent;
        used += 1;
    }

    // "60 percent", "60 per cent", "2 million dollars".
    if glued.is_none() {
        let next_word = |n: usize| {
            pieces
                .get(at + used + n)
                .filter(|p| !p.starts_clause)
                .map(|p| p.text.to_lowercase())
        };
        match next_word(0).as_deref() {
            Some("percent") => {
                percent = true;
                used += 1;
            }
            Some("per") if next_word(1).as_deref() == Some("cent") => {
                percent = true;
                used += 2;
            }
            Some("dollars" | "usd") => {
                unit = Unit::Money;
                used += 1;
            }
            _ => {}
        }
    }
    if percent {
        unit = Unit::Percent;
    }

    let mut shown = pieces[at..at + used]
        .iter()
        .map(|p| p.text.as_str())
        .collect::<Vec<_>>()
        .join(" ");
    if let Some(suffix) = &glued {
        shown.truncate(shown.len() - suffix.len());
    }
    if first.money {
        shown.insert(0, '$');
    }
    if or_more {
        shown.push('+');
    }
    if first.percent {
        shown.push('%');
    }
    let number = Number {
        micros: reading.value(),
        unit,
        or_more,
        year: year && unit == Unit::Plain,
    };
    Some((number, used, shown))
}

fn word_token(text: &str, starts_clause: bool) -> Token {
    let lower = text.to_lowercase();
    let word = lower.strip_suffix("'s").unwrap_or(&lower);
    Token {
        kind: Kind::Word(word.to_string()),
        shown: text.strip_suffix("'s").unwrap_or(text).to_string(),
        starts_clause,
    }
}

pub fn tokenize(text: &str) -> Vec<Token> {
    let pieces = pieces(text);
    let mut out = Vec::new();
    let mut at = 0;
    while at < pieces.len() {
        let piece = &pieces[at];
        match read_number(&pieces, at) {
            // "one" alone is usually prose ("one of the"), not a count.
            Some((_, 1, _)) if piece.text.eq_ignore_ascii_case("one") => {
                out.push(word_token(&piece.text, piece.starts_clause));
                at += 1;
            }
            Some((number, used, shown)) => {
                out.push(Token {
                    kind: Kind::Number(number),
                    shown,
                    starts_clause: piece.starts_clause,
                });
                if used == 1 && piece.text.starts_with(|c: char| c.is_ascii_digit()) {
                    let unit: String = piece
                        .text
                        .chars()
                        .skip_while(|c| c.is_ascii_digit() || matches!(c, ',' | '.'))
                        .collect();
                    if !matches!(
                        unit.as_str(),
                        "" | "k" | "K" | "M" | "B" | "bn" | "x" | "X" | "s"
                    ) {
                        out.push(word_token(&unit, false));
                    }
                }
                at += used;
            }
            None => {
                out.push(word_token(&piece.text, piece.starts_clause));
                at += 1;
            }
        }
    }
    out
}

/// Forms the suffix rules cannot reach.
const IRREGULAR: &[(&str, &str)] = &[
    ("built", "build"),
    ("wrote", "write"),
    ("written", "write"),
    ("ran", "run"),
    ("led", "lead"),
    ("made", "make"),
    ("grew", "grow"),
    ("grown", "grow"),
    ("held", "hold"),
    ("kept", "keep"),
    ("took", "take"),
    ("taken", "take"),
    ("brought", "bring"),
    ("drove", "drive"),
    ("driven", "drive"),
    ("taught", "teach"),
    ("used", "use"),
    ("using", "use"),
];

/// Folds inflections only (plural, `-ed`, `-ing`), so "operating" matches
/// "Operated". Endings that change meaning (`-er`, `-ion`) are kept.
pub fn stem(word: &str) -> String {
    let word = IRREGULAR
        .iter()
        .find(|(from, _)| *from == word)
        .map_or(word, |(_, to)| *to);
    if !word.is_ascii() {
        return word.to_string();
    }
    let len = word.len();
    let mut out = word.to_string();
    let cut = |n: usize| word[..len - n].to_string();
    if len > 4 && (word.ends_with("ies") || word.ends_with("ied")) {
        out = cut(3) + "y";
    } else if (len > 5 && word.ends_with("ing")) || (len > 4 && word.ends_with("ed")) {
        out = cut(if word.ends_with("ing") { 3 } else { 2 });
        let b = out.as_bytes();
        // "planned" -> "plan", while "billing" and "added" keep both letters.
        if b.len() > 3 && b[b.len() - 1] == b[b.len() - 2] && !b"aeioulsz".contains(&b[b.len() - 1])
        {
            out.pop();
        }
    } else if len > 3 && word.ends_with('s') && !word.ends_with("ss") {
        out = cut(1);
    }
    if out.len() > 3 && out.ends_with('e') {
        out.pop();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn numbers(text: &str) -> Vec<(i128, Unit, bool)> {
        tokenize(text)
            .into_iter()
            .filter_map(|t| match t.kind {
                Kind::Number(n) => Some((n.micros, n.unit, n.or_more)),
                Kind::Word(_) => None,
            })
            .collect()
    }

    fn plain(values: &[i128]) -> Vec<(i128, Unit, bool)> {
        values
            .iter()
            .map(|v| (v * MICROS, Unit::Plain, false))
            .collect()
    }

    #[test]
    fn digits_and_words_read_as_the_same_numbers() {
        for (a, b) in [
            ("seven years", "7 years"),
            ("twenty-five people", "25 people"),
            ("eleven", "11"),
            ("two thousand events", "2,000 events"),
            ("2 thousand", "2k"),
            ("one hundred and twenty", "120"),
            ("three hundred thousand", "300,000"),
            ("a dozen", "12"),
            ("two dozen", "24"),
            ("2.3 million", "2,300,000"),
            ("a million", "1M"),
            ("sixty percent", "60%"),
            ("60 per cent", "60%"),
            ("five million dollars", "$5M"),
            ("$140,000", "140,000 USD"),
            ("\u{FF17} years", "7 years"),
        ] {
            assert_eq!(numbers(a), numbers(b), "{a} / {b}");
            assert!(!numbers(a).is_empty(), "{a}");
        }
    }

    #[test]
    fn separate_numbers_stay_separate() {
        assert_eq!(numbers("between two and five"), plain(&[2, 5]));
        assert_eq!(numbers("two, three"), plain(&[2, 3]));
        assert_eq!(numbers("from nine to five"), plain(&[9, 5]));
        assert_eq!(numbers("six seven"), plain(&[6, 7]));
        assert_eq!(numbers("24/7"), plain(&[24, 7]));
        assert_eq!(numbers("2021\u{2013}2024"), plain(&[2021, 2024]));
    }

    #[test]
    fn units_and_markers_change_the_number() {
        assert_ne!(numbers("60%"), numbers("60"));
        assert_ne!(numbers("$40"), numbers("40"));
        assert_ne!(numbers("2M"), numbers("2"));
        assert_ne!(numbers("3x"), numbers("3"));
        assert_eq!(numbers("5+"), [(5 * MICROS, Unit::Plain, true)]);
        assert_eq!(numbers("3.5x"), [(3_500_000, Unit::Times, false)]);
        let five = |text: &str| match &tokenize(text)[0].kind {
            Kind::Number(n) => n.clone(),
            other => panic!("{other:?}"),
        };
        assert!(five("5").backed_by(&five("5+")));
        assert!(!five("5+").backed_by(&five("5")));
    }

    #[test]
    fn words_that_hold_digits_and_lone_one_are_words() {
        let words: Vec<String> = tokenize("One of the S3, k8s, v2 and 3rd C++ C# jobs; Acme's.")
            .into_iter()
            .map(|t| match t.kind {
                Kind::Word(w) => w,
                Kind::Number(n) => panic!("{n:?}"),
            })
            .collect();
        assert_eq!(
            words,
            ["one", "of", "the", "s3", "k8s", "v2", "and", "3rd", "c++", "c#", "jobs", "acme"]
        );
        // A unit glued to digits is split off, and both parts are checked.
        let shown: Vec<String> = tokenize("under 200MB")
            .into_iter()
            .map(|t| t.shown)
            .collect();
        assert_eq!(shown, ["under", "200", "MB"]);
    }

    #[test]
    fn stems_fold_inflections_only() {
        for group in [
            &["operate", "operated", "operating", "operates"][..],
            &["cluster", "clusters"],
            &["database", "databases"],
            &["cut", "cutting", "cuts"],
            &["plan", "planned", "planning"],
            &["build", "built", "building"],
            &["lead", "led", "leading"],
            &["migrate", "migrated"],
            &["process", "processes"],
            &["query", "queries"],
            &["add", "added"],
            &["bill", "billing"],
        ] {
            let stems: Vec<String> = group.iter().map(|w| stem(w)).collect();
            assert!(stems.iter().all(|s| *s == stems[0]), "{group:?} {stems:?}");
        }
        for (a, b) in [
            ("manage", "manager"),
            ("java", "javascript"),
            ("migrate", "migration"),
            ("using", "us"),
            ("go", "google"),
        ] {
            assert_ne!(stem(a), stem(b), "{a} {b}");
        }
    }
}
