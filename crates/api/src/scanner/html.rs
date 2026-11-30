//! HTML to plain text, and ld+json extraction, on the `html5gum` tokenizer.

use html5gum::{DefaultEmitter, Token, Tokenizer};

fn tokens(html: &str) -> impl Iterator<Item = Token> + '_ {
    let mut emitter = DefaultEmitter::default();
    // With no tree builder, this is what keeps <script> and <style> bodies
    // whole instead of reading them as markup.
    emitter.naively_switch_states(true);
    Tokenizer::new_with_emitter(html, emitter).filter_map(Result::ok)
}

/// Closing one of these ends a line, as in the Node scanner.
fn ends_line(name: &[u8]) -> bool {
    matches!(
        name,
        b"p" | b"div"
            | b"ul"
            | b"ol"
            | b"li"
            | b"tr"
            | b"h1"
            | b"h2"
            | b"h3"
            | b"h4"
            | b"h5"
            | b"h6"
    )
}

fn is_hidden(name: &[u8]) -> bool {
    matches!(name, b"script" | b"style")
}

/// Collapses spaces, keeps at most one blank line, and keeps a bullet on the
/// line of its text.
fn tidy(raw: &str) -> String {
    let mut out = String::new();
    let mut blank = false;
    for line in raw.lines() {
        let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.is_empty() {
            blank = true;
            continue;
        }
        if out.ends_with('•') {
            out.push(' ');
        } else if !out.is_empty() {
            out.push_str(if blank { "\n\n" } else { "\n" });
        }
        out.push_str(&line);
        blank = false;
    }
    out
}

/// The visible text of an HTML fragment, with paragraphs and bullets kept.
pub fn to_text(html: &str) -> String {
    let mut out = String::new();
    let mut hidden = false;
    for token in tokens(html) {
        match token {
            Token::StartTag(tag) => match tag.name.as_slice() {
                name if is_hidden(name) => hidden = true,
                b"li" => out.push_str("\n• "),
                b"br" => out.push('\n'),
                b"td" | b"th" => out.push(' '),
                _ => {}
            },
            Token::EndTag(tag) if is_hidden(&tag.name) => hidden = false,
            Token::EndTag(tag) if ends_line(&tag.name) => out.push('\n'),
            Token::String(text) if !hidden => out.push_str(&String::from_utf8_lossy(&text)),
            _ => {}
        }
    }
    tidy(&out)
}

/// Text of a field that may arrive as entity-escaped markup (Greenhouse always
/// does): with no real tag in it, decode once to reveal the tags first.
pub fn markup_to_text(content: &str) -> String {
    let mut decoded = String::new();
    for token in tokens(content) {
        match token {
            Token::StartTag(_) | Token::EndTag(_) => return to_text(content),
            Token::String(text) => decoded.push_str(&String::from_utf8_lossy(&text)),
            _ => {}
        }
    }
    to_text(&decoded)
}

/// Where the fragment's links point, as written.
pub fn links(html: &str) -> Vec<String> {
    tokens(html)
        .filter_map(|token| match token {
            Token::StartTag(tag) if tag.name.as_slice() == b"a" => {
                let href = tag.attributes.get(b"href".as_slice())?;
                Some(String::from_utf8_lossy(href).into_owned())
            }
            _ => None,
        })
        .collect()
}

/// The contents of every `<script type="application/ld+json">`.
pub fn ld_json_blocks(html: &str) -> Vec<String> {
    let mut blocks: Vec<String> = Vec::new();
    let mut open = false;
    for token in tokens(html) {
        match token {
            Token::StartTag(tag) => {
                let kind = tag.attributes.get(b"type".as_slice());
                open = tag.name.as_slice() == b"script"
                    && kind.is_some_and(|v| {
                        v.trim_ascii().eq_ignore_ascii_case(b"application/ld+json")
                    });
                if open {
                    blocks.push(String::new());
                }
            }
            Token::EndTag(_) => open = false,
            Token::String(text) if open => {
                if let Some(block) = blocks.last_mut() {
                    block.push_str(&String::from_utf8_lossy(&text));
                }
            }
            _ => {}
        }
    }
    blocks
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markup_becomes_readable_text() {
        let cases = [
            // Double-encoded, as Greenhouse sends it.
            (
                "&lt;p&gt;Acme teams of &amp;lt;10&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Rust&lt;/li&gt;&lt;/ul&gt;",
                "Acme teams of <10\n\n• Rust",
            ),
            ("<P>teams of <10 engineers, b > c</P>", "teams of <10 engineers, b > c"),
            ("R&amp;D &eacute;&nbsp;&#x27;&rsquo; <b>bo</b>ld", "R&D é '’ bold"),
            ("a<br/>b<ul>\n<li>\n<p>c</p></li></ul>", "a\nb\n\n• c"),
            ("x<SCRIPT>if (a > b) '</b>'</SCRIPT><Style>p>a{}</b></style>y", "xy"),
            ("before<script>never closed </p> text", "before"),
            ("plain text", "plain text"),
        ];
        for (input, expected) in cases {
            assert_eq!(markup_to_text(input), expected, "{input}");
        }
    }

    #[test]
    fn finds_ld_json_scripts_whole() {
        let page = r#"<script>var a = 1;</script>
            <SCRIPT TYPE=" Application/LD+JSON ">{"d":"<p>a > b</p> &amp; </b>"}</SCRIPT>
            <style>p>a{}</style>
            <script type="application/ld+json">[1]</script>"#;
        assert_eq!(
            ld_json_blocks(page),
            [r#"{"d":"<p>a > b</p> &amp; </b>"}"#, "[1]"]
        );
    }
}
