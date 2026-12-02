//! The calendar (Radicale) login, made from the app (EVO-29, P4).
//!
//! Radicale reads logins from an htpasswd file. A small volume holds that file:
//! the app can write it, Radicale can only read it. The app makes a random
//! password, writes its bcrypt hash, checks that the login works, and keeps the
//! password sealed. The same login goes into an Apple profile so an iPhone or
//! Mac adds Calendar and Reminders in one tap.

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::{rngs::SysRng, TryRng};
use sha2::{Digest, Sha256};

use crate::error::AppError;

pub const DEFAULT_USERNAME: &str = "career_os";
pub const DEFAULT_URL: &str = "http://radicale:5232";
/// Where the shared volume is mounted in the app container.
pub const DEFAULT_AUTH_FILE: &str = "/radicale-auth/users";
/// The port Radicale is served on over the tailnet (see `tailscale_command`).
pub const PUBLIC_PORT: u16 = 5232;
const BCRYPT_COST: u32 = 10;

pub fn auth_file_path() -> PathBuf {
    PathBuf::from(
        crate::config::env_non_empty("CALDAV_AUTH_FILE")
            .unwrap_or_else(|| DEFAULT_AUTH_FILE.to_string()),
    )
}

/// The one command the phone cannot do for itself: make Radicale reachable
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

/// 32 random characters (192 bits), safe in a URL, a profile and a shell.
pub fn generate_password() -> Result<String, AppError> {
    let mut bytes = [0u8; 24];
    SysRng
        .try_fill_bytes(&mut bytes)
        .map_err(|_| AppError::Internal(anyhow::anyhow!("no secure random source")))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub fn hash_password(password: &str) -> Result<String, AppError> {
    bcrypt::hash(password, BCRYPT_COST)
        .map_err(|_| AppError::Internal(anyhow::anyhow!("hashing the password failed")))
}

/// Puts `user:hash` into the file's lines: replaces that user's line, keeps
/// every other line, ends with a newline.
pub fn merge_users(existing: &str, user: &str, hash: &str) -> String {
    let mut lines: Vec<&str> = existing
        .lines()
        .filter(|l| !l.trim().is_empty() && l.split(':').next() != Some(user))
        .collect();
    let entry = format!("{user}:{hash}");
    lines.push(&entry);
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

/// Writes the entry so a reader never sees half a file: a temporary file in
/// the same directory, then a rename. Mode 0644 because Radicale runs as a
/// different user and only reads it; the file holds a salted hash of a 192-bit
/// random password, on a volume only these two containers mount.
pub fn write_users_file(path: &Path, user: &str, hash: &str) -> Result<(), AppError> {
    let unavailable = || {
        AppError::ConflictCode(
            "CALDAV_AUTH_UNAVAILABLE",
            "The calendar login folder is not mounted. Update the containers (docker compose up -d) and try again.".into(),
        )
    };
    let dir = path.parent().ok_or_else(unavailable)?;
    if !dir.is_dir() {
        return Err(unavailable());
    }
    let existing = fs::read_to_string(path).unwrap_or_default();
    let merged = merge_users(&existing, user, hash);
    let tmp = dir.join(".users.tmp");
    let write = || -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(merged.as_bytes())?;
        file.sync_all()?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&tmp, fs::Permissions::from_mode(0o644))?;
        }
        fs::rename(&tmp, path)
    };
    write().map_err(|e| {
        tracing::warn!(error = %e, "writing the calendar login file failed");
        let _ = fs::remove_file(&tmp);
        unavailable()
    })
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
/// Reminders both use it. The password is in the file by necessity, so the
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
        "{}/{}/",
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

    struct Dir(PathBuf);
    impl Dir {
        fn new(tag: &str) -> Self {
            let mut bytes = [0u8; 6];
            SysRng.try_fill_bytes(&mut bytes).unwrap();
            let p = std::env::temp_dir()
                .join(format!("career-os-{tag}-{}", URL_SAFE_NO_PAD.encode(bytes)));
            fs::create_dir_all(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_password_is_long_random_and_url_safe() {
        let a = generate_password().unwrap();
        let b = generate_password().unwrap();
        assert_ne!(a, b);
        assert_eq!(a.len(), 32);
        assert!(a
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'));
    }

    #[test]
    fn the_hash_is_bcrypt_that_radicale_reads_and_verifies() {
        let hash = hash_password("a-password").unwrap();
        assert!(
            hash.starts_with("$2b$10$") || hash.starts_with("$2y$10$"),
            "{hash}"
        );
        assert!(bcrypt::verify("a-password", &hash).unwrap());
        assert!(!bcrypt::verify("another", &hash).unwrap());
    }

    #[test]
    fn merging_replaces_one_user_and_keeps_the_rest() {
        let existing = "alice:$2b$10$aaaa\ncareer_os:$2b$10$old\n\nbob:$2b$10$bbbb\n";
        let merged = merge_users(existing, "career_os", "$2b$10$new");
        assert_eq!(
            merged,
            "alice:$2b$10$aaaa\nbob:$2b$10$bbbb\ncareer_os:$2b$10$new\n"
        );
        assert_eq!(merge_users("", "career_os", "h"), "career_os:h\n");
        // A name that merely starts the same is a different user.
        assert_eq!(
            merge_users("career_os2:x\n", "career_os", "h"),
            "career_os2:x\ncareer_os:h\n"
        );
    }

    #[test]
    fn the_file_is_written_whole_readable_and_without_leftovers() {
        let dir = Dir::new("auth");
        let path = dir.0.join("users");
        write_users_file(&path, "career_os", "$2b$10$one").unwrap();
        write_users_file(&path, "career_os", "$2b$10$two").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "career_os:$2b$10$two\n");
        assert!(!dir.0.join(".users.tmp").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o644
            );
        }
    }

    #[test]
    fn a_missing_folder_is_a_plain_conflict_not_a_crash() {
        let err =
            write_users_file(Path::new("/definitely/not/mounted/users"), "u", "h").unwrap_err();
        assert!(matches!(
            err,
            AppError::ConflictCode("CALDAV_AUTH_UNAVAILABLE", _)
        ));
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
        assert!(xml.contains("https://career.example.ts.net:5232/career_os/"));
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
