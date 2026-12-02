//! The calendar (RustiCal) login (EVO-31).
//!
//! RustiCal keeps its own users and app tokens, made with its CLI on the host
//! (`scripts/rustical-init.sh`). That script hands the user name and token to
//! the app (`career-os-api --set-caldav`), which keeps the token sealed. The
//! same login goes into an Apple profile so an iPhone or Mac adds Calendar and
//! Reminders in one tap.

use std::collections::BTreeMap;

use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

use crate::{
    error::AppError,
    integrations::live::{save_group, Group},
    secrets::SecretStore,
};

pub const DEFAULT_USERNAME: &str = "career_os";
/// Where the app reaches RustiCal inside Compose: its CalDAV root for principals.
pub const DEFAULT_URL: &str = "http://rustical:4000/caldav/principal";
/// The port RustiCal is served on over the tailnet (see `tailscale_command`).
pub const PUBLIC_PORT: u16 = 5232;
/// RustiCal's advice for Apple Calendar: the compatibility root.
const APPLE_ROOT: &str = "caldav-compat/principal";

/// The one command the phone cannot do for itself: make RustiCal reachable
/// over https on the tailnet.
pub fn tailscale_command() -> String {
    format!("tailscale serve --bg --https={PUBLIC_PORT} http://127.0.0.1:{PUBLIC_PORT}")
}

pub fn valid_username(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'@' | b'-'))
}

/// RustiCal app tokens are `<4 characters>_<64 alphanumerics>`; accept any
/// plain token of sensible length so a future format still works.
pub fn valid_token(token: &str) -> bool {
    (16..=200).contains(&token.len())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

/// Saves the login the host script made: user name in plain settings, token
/// sealed. Sets the internal address only when none is saved yet, and the
/// public address only when given.
pub async fn save_login(
    pool: &SqlitePool,
    store: &SecretStore,
    username: &str,
    token: &str,
    public_url: Option<&str>,
) -> Result<(), AppError> {
    if !valid_username(username) {
        return Err(AppError::BadRequest(
            "The calendar user name may only use letters, digits and . _ @ -".into(),
        ));
    }
    if !valid_token(token) {
        return Err(AppError::BadRequest(
            "The calendar token is not valid.".into(),
        ));
    }
    let mut plain = BTreeMap::from([
        ("RADICALE_URL".to_string(), DEFAULT_URL.to_string()),
        ("RADICALE_USERNAME".to_string(), username.to_string()),
    ]);
    if let Some(url) = public_url.filter(|u| !u.is_empty()) {
        plain.insert("RADICALE_PUBLIC_URL".to_string(), url.to_string());
    }
    let secrets = BTreeMap::from([("RADICALE_PASSWORD".to_string(), token.to_string())]);
    save_group(pool, store, Group::Caldav, &plain, &secrets).await
}

/// `https://<host>:5232` from the host the request came to, without its port.
pub fn public_url_from_host(host: &str) -> Option<String> {
    let host = host.trim().to_ascii_lowercase();
    let name = if let Some(rest) = host.strip_prefix('[') {
        rest.split(']').next()?.to_string()
    } else {
        host.split(':').next()?.to_string()
    };
    let ok = !name.is_empty()
        && name.len() <= 253
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'));
    ok.then(|| format!("https://{name}:{PUBLIC_PORT}"))
}

fn xml_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

/// A stable UUID from a name, so installing the profile again replaces the
/// account instead of adding a second one.
fn stable_uuid(name: &str) -> String {
    let d = Sha256::digest(format!("career-os-profile:{name}").as_bytes());
    let hex: String = d.iter().take(16).map(|b| format!("{b:02X}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

pub struct ProfileInput<'a> {
    pub public_url: &'a str,
    pub username: &'a str,
    pub password: &'a str,
}

/// An unsigned configuration profile with one CalDAV account. Calendar and
/// Reminders both use it. The token is in the file by necessity, so the
/// route that serves it needs the unlock and sends `no-store`.
pub fn mobileconfig(input: &ProfileInput<'_>) -> Result<String, AppError> {
    let url = reqwest::Url::parse(input.public_url)
        .map_err(|_| AppError::BadRequest("The calendar address is not a valid URL.".into()))?;
    let host = url
        .host_str()
        .ok_or_else(|| AppError::BadRequest("The calendar address has no host.".into()))?;
    let ssl = url.scheme() == "https";
    let port = url.port_or_known_default().unwrap_or(PUBLIC_PORT);
    let principal = format!(
        "{}/{APPLE_ROOT}/{}/",
        input.public_url.trim_end_matches('/'),
        input.username
    );
    let e = xml_escape;
    let account_id = stable_uuid(&format!("account:{}:{host}", input.username));
    let profile_id = stable_uuid(&format!("profile:{}:{host}", input.username));
    Ok(format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key><string>com.apple.caldav.account</string>
      <key>PayloadVersion</key><integer>1</integer>
      <key>PayloadIdentifier</key><string>com.career-os.caldav.{account_id}</string>
      <key>PayloadUUID</key><string>{account_id}</string>
      <key>PayloadDisplayName</key><string>Career OS Calendar</string>
      <key>CalDAVAccountDescription</key><string>Career OS</string>
      <key>CalDAVHostName</key><string>{host}</string>
      <key>CalDAVPort</key><integer>{port}</integer>
      <key>CalDAVUseSSL</key><{ssl}/>
      <key>CalDAVUsername</key><string>{user}</string>
      <key>CalDAVPassword</key><string>{password}</string>
      <key>CalDAVPrincipalURL</key><string>{principal}</string>
    </dict>
  </array>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadIdentifier</key><string>com.career-os.profile.{profile_id}</string>
  <key>PayloadUUID</key><string>{profile_id}</string>
  <key>PayloadDisplayName</key><string>Career OS Calendar and Reminders</string>
  <key>PayloadDescription</key><string>Adds your Career OS calendar and reminders.</string>
  <key>PayloadOrganization</key><string>Career OS</string>
  <key>PayloadRemovalDisallowed</key><false/>
</dict>
</plist>
"#,
        host = e(host),
        ssl = if ssl { "true" } else { "false" },
        user = e(input.username),
        password = e(input.password),
        principal = e(&principal),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_checked_for_shape() {
        assert!(valid_token(&format!("df82_{}", "a".repeat(64))));
        for bad in [
            "",
            "short",
            "has space 0123456789abcdef",
            "a:b0123456789abcdefg",
            &"x".repeat(201),
        ] {
            assert!(!valid_token(bad), "{bad:?}");
        }
    }

    #[test]
    fn usernames_are_limited_to_safe_characters() {
        for ok in ["career_os", "a.b-c@d", "A1"] {
            assert!(valid_username(ok), "{ok}");
        }
        for bad in ["", "a b", "a:b", "a/b", "a\nb", &"x".repeat(65)] {
            assert!(!valid_username(bad), "{bad:?}");
        }
    }

    #[test]
    fn the_public_address_comes_from_the_host_without_its_port() {
        assert_eq!(
            public_url_from_host("career.example.ts.net").as_deref(),
            Some("https://career.example.ts.net:5232")
        );
        assert_eq!(
            public_url_from_host("CAREER.example.ts.net:8443").as_deref(),
            Some("https://career.example.ts.net:5232")
        );
        // An IPv6 literal is not a tailnet name, so there is no address to offer.
        assert!(public_url_from_host("[::1]:8080").is_none());
        assert!(public_url_from_host("").is_none());
        assert!(public_url_from_host("bad host").is_none());
        assert!(public_url_from_host("a/b").is_none());
    }

    #[test]
    fn the_profile_carries_the_account_and_escapes_what_it_is_given() {
        let xml = mobileconfig(&ProfileInput {
            public_url: "https://career.example.ts.net:5232",
            username: "career_os",
            password: "p&ss<word>\"'",
        })
        .unwrap();
        assert!(xml.contains("<string>com.apple.caldav.account</string>"));
        assert!(xml.contains("<key>CalDAVHostName</key><string>career.example.ts.net</string>"));
        assert!(xml.contains("<key>CalDAVPort</key><integer>5232</integer>"));
        assert!(xml.contains("<key>CalDAVUseSSL</key><true/>"));
        assert!(xml.contains("<key>CalDAVUsername</key><string>career_os</string>"));
        assert!(xml.contains("p&amp;ss&lt;word&gt;&quot;&apos;"));
        assert!(
            xml.contains("https://career.example.ts.net:5232/caldav-compat/principal/career_os/")
        );
        // Well-formed, so iOS will read it.
        roxmltree::Document::parse(
            xml.split_once("?>")
                .unwrap()
                .1
                .replace("<!DOCTYPE", "<!--")
                .replace("\">\n<plist", "\"-->\n<plist")
                .as_str(),
        )
        .unwrap();
        // The same login always gives the same identifiers, so a reinstall replaces it.
        let again = mobileconfig(&ProfileInput {
            public_url: "https://career.example.ts.net:5232",
            username: "career_os",
            password: "different",
        })
        .unwrap();
        let id = |x: &str| {
            x.lines()
                .find(|l| l.contains("PayloadUUID"))
                .unwrap()
                .to_string()
        };
        assert_eq!(id(&xml), id(&again));
    }

    #[test]
    fn a_profile_without_a_valid_address_is_refused() {
        let bad = mobileconfig(&ProfileInput {
            public_url: "not a url",
            username: "u",
            password: "p",
        });
        assert!(matches!(bad, Err(AppError::BadRequest(_))));
    }
}
