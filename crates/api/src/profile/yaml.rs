//! YAML for `profile/*.yml`, Markdown frontmatter and the "copy as YAML" export,
//! on top of `yaml-rust2`.

use serde_json::{Map, Number, Value};
use yaml_rust2::{
    parser::{Event, Parser},
    yaml::Hash,
    Yaml, YamlEmitter, YamlLoader,
};

const MAX_INPUT_BYTES: usize = 256 * 1024;
const MAX_DEPTH: usize = 32;

/// Parses one YAML document into a `serde_json::Value`. Anything that cannot be
/// read in full is an error, so no part of a profile file is silently dropped.
pub fn parse_yaml_to_json(input: &str) -> Result<Value, String> {
    let input = input.strip_prefix('\u{feff}').unwrap_or(input);
    if input.len() > MAX_INPUT_BYTES {
        return Err("the file is larger than 256 KB".into());
    }
    check_shape(input)?;
    let mut docs = YamlLoader::load_from_str(input).map_err(|err| err.to_string())?;
    if docs.len() > 1 {
        return Err("more than one YAML document in the file".into());
    }
    match docs.pop() {
        None | Some(Yaml::Null) => Ok(Value::Object(Map::new())),
        Some(doc) => to_json(doc),
    }
}

/// Rejects aliases (they can expand without bound) and very deep nesting before
/// the document tree is built.
fn check_shape(input: &str) -> Result<(), String> {
    let mut parser = Parser::new_from_str(input);
    let mut depth = 0usize;
    loop {
        let (event, mark) = parser.next_token().map_err(|err| err.to_string())?;
        match event {
            Event::StreamEnd => return Ok(()),
            Event::Alias(_) => {
                return Err(format!(
                    "line {}: YAML aliases are not supported",
                    mark.line()
                ))
            }
            Event::SequenceStart(..) | Event::MappingStart(..) => {
                depth += 1;
                if depth > MAX_DEPTH {
                    return Err(format!("line {}: nested too deeply", mark.line()));
                }
            }
            Event::SequenceEnd | Event::MappingEnd => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
}

fn to_json(yaml: Yaml) -> Result<Value, String> {
    Ok(match yaml {
        Yaml::Null => Value::Null,
        Yaml::Boolean(b) => Value::Bool(b),
        Yaml::Integer(i) => Value::Number(i.into()),
        Yaml::Real(raw) => raw
            .parse::<f64>()
            .ok()
            .and_then(Number::from_f64)
            .map_or(Value::String(raw), Value::Number),
        Yaml::String(s) => Value::String(s),
        Yaml::Array(items) => {
            Value::Array(items.into_iter().map(to_json).collect::<Result<_, _>>()?)
        }
        Yaml::Hash(hash) => {
            let mut map = Map::new();
            for (key, value) in hash {
                let key = match key {
                    Yaml::String(s) | Yaml::Real(s) => s,
                    Yaml::Integer(i) => i.to_string(),
                    Yaml::Boolean(b) => b.to_string(),
                    _ => return Err("only plain text keys are supported".into()),
                };
                if map.insert(key.clone(), to_json(value)?).is_some() {
                    return Err(format!("duplicate key `{key}`"));
                }
            }
            Value::Object(map)
        }
        Yaml::Alias(_) | Yaml::BadValue => return Err("unsupported YAML value".into()),
    })
}

fn from_json(value: &Value) -> Yaml {
    match value {
        Value::Null => Yaml::Null,
        Value::Bool(b) => Yaml::Boolean(*b),
        Value::Number(n) => n
            .as_i64()
            .map_or_else(|| Yaml::Real(n.to_string()), Yaml::Integer),
        Value::String(s) => Yaml::String(s.clone()),
        Value::Array(items) => Yaml::Array(items.iter().map(from_json).collect()),
        Value::Object(map) => {
            let mut hash = Hash::new();
            for (key, value) in map {
                hash.insert(Yaml::String(key.clone()), from_json(value));
            }
            Yaml::Hash(hash)
        }
    }
}

/// Writes a value as a YAML document, without the leading `---`.
pub fn json_to_yaml(value: &Value) -> Result<String, String> {
    let mut out = String::new();
    YamlEmitter::new(&mut out)
        .dump(&from_json(value))
        .map_err(|err| err.to_string())?;
    let body = out.strip_prefix("---\n").unwrap_or(&out);
    Ok(format!("{}\n", body.trim_end()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_nested_yaml_maps_lists_scalars_and_comments() {
        let yaml = r#"
# Top comment
schema_version: 1
status: verified
candidate:
  years_of_experience: 2.5
  authorized_in:
    - "United States"
  needs_sponsorship: false
compensation:
  minimum: null # tbd
  target_range: "90000-120000+"
updated_at: 2026-11-28
use_in: [hydrogen, neon, "cover_letter"]
inline: {years: 2}
note: |
  long text
url_note: "https://example.com/a#b"
"#;
        let json = parse_yaml_to_json(yaml).expect("parse yaml");
        assert_eq!(json["schema_version"], 1);
        assert_eq!(json["candidate"]["years_of_experience"], 2.5);
        assert_eq!(json["candidate"]["authorized_in"][0], "United States");
        assert_eq!(json["candidate"]["needs_sponsorship"], false);
        assert!(json["compensation"]["minimum"].is_null());
        assert_eq!(json["compensation"]["target_range"], "90000-120000+");
        assert_eq!(json["updated_at"], "2026-11-28");
        assert_eq!(json["use_in"][2], "cover_letter");
        assert_eq!(json["inline"]["years"], 2);
        assert_eq!(json["note"], "long text\n");
        assert_eq!(json["url_note"], "https://example.com/a#b");
        assert_eq!(parse_yaml_to_json("\n# nothing\n").unwrap(), json!({}));
    }

    #[test]
    fn rejects_input_it_would_otherwise_drop_or_expand() {
        for yaml in [
            "a: 1\n   b: 2\nc: 3",
            "- one\nkey: value",
            "a: 1\na: 2",
            "a: 1\n---\nb: 2",
            "a: &x [1]\nb: *x",
            "label: Platform: junior",
            "candidate:\n\tyears: 2",
        ] {
            assert!(parse_yaml_to_json(yaml).is_err(), "{yaml:?}");
        }
        assert!(parse_yaml_to_json(&"[".repeat(5_000)).is_err());
    }

    #[test]
    fn written_yaml_reads_back_unchanged() {
        let value = json!({
            "status": "verified",
            "weights": { "role_stack": 35 },
            "yoe": 2.5,
            "flags": [true, false, null],
            "strings": ["true", "5", "a: b", "# not a comment", "two\nlines", "", "- dash", "naïve"],
            "empty": [],
        });
        let text = json_to_yaml(&value).unwrap();
        assert!(!text.starts_with("---"));
        assert_eq!(parse_yaml_to_json(&text).unwrap(), value);
    }
}
