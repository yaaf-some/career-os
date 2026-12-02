//! Finds IMAP and SMTP settings from an email address.
//!
//! Order: a built-in table of common providers, then the domain's own
//! Thunderbird-style autoconfig file. Only the domain part of the address is
//! ever sent anywhere, and only to that domain's `autoconfig.` host or its
//! `/.well-known/autoconfig/` path, through the SSRF-guarded fetcher (public
//! https, no redirects, 64 KiB). The local part never leaves the machine.

use std::{
    future::Future,
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
};

use serde::Serialize;
use utoipa::ToSchema;

use crate::config::is_single_email;

/// Largest autoconfig file read.
pub const AUTOCONFIG_MAX_BYTES: usize = 64 * 1024;

/// One-line help for getting an app password.
#[derive(Debug, Clone, Serialize, ToSchema, PartialEq, Eq)]
pub struct AppPasswordHelp {
    pub steps: String,
    pub url: String,
}

#[derive(Debug, Clone, Copy, Serialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SmtpSecurity {
    Starttls,
    Smtps,
}

impl SmtpSecurity {
    pub fn env_value(self) -> &'static str {
        match self {
            Self::Starttls => "starttls",
            Self::Smtps => "smtps",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum LoginName {
    /// The full address is the login.
    Address,
    /// Only the part before the `@` is the login.
    LocalPart,
}

#[derive(Debug, Clone, Copy, Serialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DetectSource {
    Builtin,
    Autoconfig,
}

#[derive(Debug, Clone, Serialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MailSettings {
    pub source: DetectSource,
    /// A friendly provider name, for the built-in table.
    pub provider: Option<String>,
    pub imap_host: String,
    pub imap_port: u16,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub smtp_security: SmtpSecurity,
    pub login: LoginName,
    /// The login the mail sending server wants, when it differs from `login`
    /// (iCloud reads mail with the name only but sends with the full address).
    pub smtp_login: LoginName,
    /// The login form is not certain: when the first one is refused, try the other.
    pub alternate_login: bool,
    pub app_password: Option<AppPasswordHelp>,
    /// A caveat worth showing before the owner tries.
    pub note: Option<String>,
}

struct Provider {
    name: &'static str,
    domains: &'static [&'static str],
    imap_host: &'static str,
    smtp_host: &'static str,
    smtp_port: u16,
    smtp_security: SmtpSecurity,
    steps: &'static str,
    url: &'static str,
    note: Option<&'static str>,
    login: LoginName,
    smtp_login: LoginName,
    alternate_login: bool,
}

const PROVIDERS: &[Provider] = &[
    Provider {
        name: "iCloud Mail",
        domains: &["icloud.com", "me.com", "mac.com"],
        imap_host: "imap.mail.me.com",
        smtp_host: "smtp.mail.me.com",
        smtp_port: 587,
        smtp_security: SmtpSecurity::Starttls,
        steps: "Create an app-specific password in your Apple Account under Sign-In and Security.",
        url: "https://support.apple.com/102654",
        note: None,
        // Apple lists the name before the @ for mail and the full address for
        // sending, and says to try the full address if the name is refused.
        login: LoginName::LocalPart,
        smtp_login: LoginName::Address,
        alternate_login: true,
    },
    Provider {
        name: "Fastmail",
        domains: &["fastmail.com", "fastmail.fm", "messagingengine.com"],
        imap_host: "imap.fastmail.com",
        smtp_host: "smtp.fastmail.com",
        smtp_port: 587,
        smtp_security: SmtpSecurity::Starttls,
        steps: "Create an app password in Fastmail settings under Privacy and Security.",
        url: "https://www.fastmail.help/hc/en-us/articles/360058752854",
        note: None,
        login: LoginName::Address,
        smtp_login: LoginName::Address,
        alternate_login: false,
    },
    Provider {
        name: "Gmail",
        domains: &["gmail.com", "googlemail.com"],
        imap_host: "imap.gmail.com",
        smtp_host: "smtp.gmail.com",
        smtp_port: 587,
        smtp_security: SmtpSecurity::Starttls,
        steps: "Turn on 2-Step Verification, then create an app password in your Google Account.",
        url: "https://support.google.com/accounts/answer/185833",
        note: None,
        login: LoginName::Address,
        smtp_login: LoginName::Address,
        alternate_login: false,
    },
    Provider {
        name: "Outlook",
        domains: &["outlook.com", "hotmail.com", "live.com", "msn.com"],
        imap_host: "outlook.office365.com",
        smtp_host: "smtp.office365.com",
        smtp_port: 587,
        smtp_security: SmtpSecurity::Starttls,
        steps: "Create an app password in your Microsoft account security settings.",
        url: "https://support.microsoft.com/account-billing/5896ed9b-4263-e681-128a-a6f2979a7944",
        note: Some("Microsoft has been turning off password sign-in for personal accounts, so this may be refused."),
        login: LoginName::Address,
        smtp_login: LoginName::Address,
        alternate_login: false,
    },
    Provider {
        name: "Yahoo Mail",
        domains: &["yahoo.com", "ymail.com", "rocketmail.com"],
        imap_host: "imap.mail.yahoo.com",
        smtp_host: "smtp.mail.yahoo.com",
        smtp_port: 587,
        smtp_security: SmtpSecurity::Starttls,
        steps: "Generate an app password in Yahoo Account Security.",
        url: "https://help.yahoo.com/kb/SLN15241.html",
        note: None,
        login: LoginName::Address,
        smtp_login: LoginName::Address,
        alternate_login: false,
    },
];

/// The domain of an address, lowercased, when it is a plain ASCII host name.
/// Anything else (an IP literal, a single label, a non-ASCII name) is refused
/// so no request is ever made for it.
pub fn domain_of(email: &str) -> Option<String> {
    let email = email.trim();
    if !is_single_email(email) {
        return None;
    }
    let domain = email.rsplit_once('@')?.1.to_ascii_lowercase();
    let labels: Vec<&str> = domain.split('.').collect();
    let ok = domain.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(|l| {
            !l.is_empty()
                && l.len() <= 63
                && !l.starts_with('-')
                && !l.ends_with('-')
                && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        // An all-numeric last label would be an IP address.
        && !labels.last().is_some_and(|l| l.bytes().all(|b| b.is_ascii_digit()));
    ok.then_some(domain)
}

fn builtin(domain: &str) -> Option<MailSettings> {
    let p = PROVIDERS.iter().find(|p| p.domains.contains(&domain))?;
    Some(MailSettings {
        source: DetectSource::Builtin,
        provider: Some(p.name.to_string()),
        imap_host: p.imap_host.to_string(),
        imap_port: 993,
        smtp_host: p.smtp_host.to_string(),
        smtp_port: p.smtp_port,
        smtp_security: p.smtp_security,
        login: p.login,
        smtp_login: p.smtp_login,
        alternate_login: p.alternate_login,
        app_password: Some(AppPasswordHelp {
            steps: p.steps.to_string(),
            url: p.url.to_string(),
        }),
        note: p.note.map(str::to_string),
    })
}

/// The only URLs ever requested for a domain, in order.
pub fn autoconfig_urls(domain: &str) -> [String; 2] {
    [
        format!("https://autoconfig.{domain}/mail/config-v1.1.xml"),
        format!("https://{domain}/.well-known/autoconfig/mail/config-v1.1.xml"),
    ]
}

/// Reads a Thunderbird autoconfig file. The app connects to IMAP over
/// implicit TLS only, so an IMAP server is taken only when it offers `SSL`.
/// Placeholders are filled from the domain and never from the local part.
/// A DOCTYPE is refused by the parser, so entities cannot be expanded.
pub fn parse_autoconfig(xml: &[u8], domain: &str) -> Option<MailSettings> {
    let text = std::str::from_utf8(xml).ok()?;
    let doc = roxmltree::Document::parse(text).ok()?;
    let provider = doc
        .descendants()
        .find(|n| n.has_tag_name("emailProvider"))?;
    let child_text = |node: roxmltree::Node, tag: &str| -> Option<String> {
        node.children()
            .find(|c| c.has_tag_name(tag))
            .and_then(|c| c.text())
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
    };
    let host_of = |node: roxmltree::Node| -> Option<String> {
        let host = child_text(node, "hostname")?.replace("%EMAILDOMAIN%", domain);
        (!host.contains('%')).then(|| host.to_ascii_lowercase())
    };
    let port_of = |node: roxmltree::Node| -> Option<u16> {
        child_text(node, "port")?
            .parse::<u16>()
            .ok()
            .filter(|p| *p > 0)
    };

    let imap = provider.children().find(|n| {
        n.has_tag_name("incomingServer")
            && n.attribute("type") == Some("imap")
            && child_text(*n, "socketType").is_some_and(|s| s.eq_ignore_ascii_case("SSL"))
    })?;
    let imap_host = host_of(imap)?;
    let imap_port = port_of(imap).unwrap_or(993);

    // Prefer the submission port (STARTTLS), then implicit TLS.
    let smtps: Vec<_> = provider
        .children()
        .filter(|n| n.has_tag_name("outgoingServer") && n.attribute("type") == Some("smtp"))
        .collect();
    let pick = |wanted: &str| {
        smtps
            .iter()
            .find(|n| child_text(**n, "socketType").is_some_and(|s| s.eq_ignore_ascii_case(wanted)))
    };
    let (smtp, smtp_security) = match (pick("STARTTLS"), pick("SSL")) {
        (Some(n), _) => (*n, SmtpSecurity::Starttls),
        (None, Some(n)) => (*n, SmtpSecurity::Smtps),
        (None, None) => return None,
    };
    let smtp_host = host_of(smtp)?;
    let smtp_port = port_of(smtp).unwrap_or(match smtp_security {
        SmtpSecurity::Starttls => 587,
        SmtpSecurity::Smtps => 465,
    });

    let login = match child_text(imap, "username").as_deref() {
        Some("%EMAILLOCALPART%") => LoginName::LocalPart,
        _ => LoginName::Address,
    };
    Some(MailSettings {
        source: DetectSource::Autoconfig,
        provider: child_text(provider, "displayName"),
        imap_host,
        imap_port,
        smtp_host,
        smtp_port,
        smtp_security,
        login,
        smtp_login: login,
        alternate_login: false,
        app_password: None,
        note: None,
    })
}

/// Finds settings for `email`. `fetch` returns the body for a URL or `None`;
/// it is the only way this function touches the network, and is called for
/// the two autoconfig URLs of the address's own domain and nothing else.
pub async fn detect_mail<F, Fut>(email: &str, fetch: F) -> Option<MailSettings>
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Option<Vec<u8>>>,
{
    let domain = domain_of(email)?;
    if let Some(found) = builtin(&domain) {
        return Some(found);
    }
    for url in autoconfig_urls(&domain) {
        let Some(body) = fetch(url).await else {
            continue;
        };
        if let Some(found) = parse_autoconfig(&body, &domain) {
            // The file is a third party's word: its hosts get the same checks
            // as hosts the owner types.
            if check_host(&found.imap_host).is_ok() && check_host(&found.smtp_host).is_ok() {
                return Some(found);
            }
        }
    }
    None
}

// ---------------------------------------------------------------- host policy

/// Why a mail host was refused. The text is safe to show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostRefused(pub &'static str);

impl std::fmt::Display for HostRefused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

/// True for addresses a mail connection must never go to: this machine,
/// link-local (which holds cloud metadata services), unspecified and
/// multicast. Private LAN and tailnet addresses are allowed (a mail server at
/// home is plausible).
pub fn is_refused_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => refused_v4(v4),
        IpAddr::V6(v6) => v6
            .to_ipv4_mapped()
            .map_or_else(|| refused_v6(v6), refused_v4),
    }
}

fn refused_v4(ip: Ipv4Addr) -> bool {
    ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_multicast()
        || ip.is_broadcast()
        // Metadata services outside link-local: Alibaba and Oracle.
        || ip == Ipv4Addr::new(100, 100, 100, 200)
        || ip == Ipv4Addr::new(192, 0, 0, 192)
}

fn refused_v6(ip: Ipv6Addr) -> bool {
    let first = ip.segments()[0];
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || (first & 0xffc0) == 0xfe80
        // AWS metadata over IPv6.
        || ip == Ipv6Addr::new(0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254)
}

/// Checks a host name or IP literal as written. Names are checked again after
/// they resolve (see `probe::resolve_allowed`).
pub fn check_host(host: &str) -> Result<(), HostRefused> {
    let host = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() || host.len() > 253 {
        return Err(HostRefused("Enter a mail server name."));
    }
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = bare.parse::<IpAddr>() {
        return if is_refused_ip(ip) {
            Err(HostRefused(
                "That address points back at this machine or a cloud metadata service.",
            ))
        } else {
            Ok(())
        };
    }
    if host == "localhost"
        || host.ends_with(".localhost")
        || host == "metadata.google.internal"
        || host == "instance-data"
    {
        return Err(HostRefused(
            "That name points back at this machine or a cloud metadata service.",
        ));
    }
    let valid = host.split('.').all(|l| {
        !l.is_empty()
            && l.len() <= 63
            && !l.starts_with('-')
            && !l.ends_with('-')
            && l.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    });
    if valid {
        Ok(())
    } else {
        Err(HostRefused("That is not a valid server name."))
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;

    const GOOD_XML: &str = r#"<?xml version="1.0"?>
<clientConfig version="1.1">
  <emailProvider id="example.org">
    <displayName>Example Mail</displayName>
    <incomingServer type="imap">
      <hostname>imap.%EMAILDOMAIN%</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILLOCALPART%</username>
    </incomingServer>
    <incomingServer type="pop3">
      <hostname>pop.example.org</hostname><port>995</port><socketType>SSL</socketType>
    </incomingServer>
    <outgoingServer type="smtp">
      <hostname>smtp.example.org</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
    </outgoingServer>
    <outgoingServer type="smtp">
      <hostname>smtp.example.org</hostname>
      <port>587</port>
      <socketType>STARTTLS</socketType>
    </outgoingServer>
  </emailProvider>
</clientConfig>"#;

    /// A fetcher that serves `xml` for the first autoconfig URL and records
    /// every URL it was asked for.
    type Seen = Arc<Mutex<Vec<String>>>;

    fn recorder(
        xml: Option<&'static str>,
    ) -> (Seen, impl Fn(String) -> std::future::Ready<Option<Vec<u8>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&seen);
        let fetch = move |url: String| {
            let first = log.lock().unwrap().is_empty();
            log.lock().unwrap().push(url);
            std::future::ready(if first {
                xml.map(|x| x.as_bytes().to_vec())
            } else {
                None
            })
        };
        (seen, fetch)
    }

    #[tokio::test]
    async fn each_builtin_provider_is_found_without_any_request() {
        for (domain, imap, smtp_port) in [
            ("icloud.com", "imap.mail.me.com", 587),
            ("ME.com", "imap.mail.me.com", 587),
            ("fastmail.com", "imap.fastmail.com", 587),
            ("gmail.com", "imap.gmail.com", 587),
            ("outlook.com", "outlook.office365.com", 587),
            ("yahoo.com", "imap.mail.yahoo.com", 587),
        ] {
            let email = format!("you@{domain}");
            let (seen, fetch) = recorder(None);
            let found = detect_mail(&email, fetch).await.unwrap();
            assert_eq!(found.source, DetectSource::Builtin, "{email}");
            assert_eq!(found.imap_host, imap, "{email}");
            assert_eq!((found.imap_port, found.smtp_port), (993, smtp_port));
            assert!(found.app_password.is_some());
            assert!(seen.lock().unwrap().is_empty(), "{email} made a request");
        }
    }

    #[tokio::test]
    async fn icloud_reads_mail_with_the_name_and_sends_with_the_address() {
        let (_, fetch) = recorder(None);
        let found = detect_mail(&format!("you@{}", "icloud.com"), fetch)
            .await
            .unwrap();
        assert_eq!(found.login, LoginName::LocalPart);
        assert_eq!(found.smtp_login, LoginName::Address);
        assert!(found.alternate_login);
        for other in ["fastmail.com", "gmail.com", "outlook.com", "yahoo.com"] {
            let (_, fetch) = recorder(None);
            let found = detect_mail(&format!("you@{other}"), fetch).await.unwrap();
            assert_eq!(found.login, LoginName::Address, "{other}");
            assert!(!found.alternate_login, "{other}");
        }
    }

    #[tokio::test]
    async fn an_own_domain_is_read_from_its_autoconfig_file() {
        let (seen, fetch) = recorder(Some(GOOD_XML));
        let found = detect_mail("jane.doe@example.org", fetch).await.unwrap();
        assert_eq!(found.source, DetectSource::Autoconfig);
        assert_eq!(found.provider.as_deref(), Some("Example Mail"));
        assert_eq!(found.imap_host, "imap.example.org");
        assert_eq!(found.imap_port, 993);
        assert_eq!(found.smtp_host, "smtp.example.org");
        // STARTTLS on the submission port is preferred over implicit TLS.
        assert_eq!(
            (found.smtp_port, found.smtp_security),
            (587, SmtpSecurity::Starttls)
        );
        assert_eq!(found.login, LoginName::LocalPart);

        // Only that domain's own URLs, and never the local part.
        let urls = seen.lock().unwrap().clone();
        assert_eq!(urls, vec![autoconfig_urls("example.org")[0].clone()]);
        assert!(urls.iter().all(|u| !u.contains("jane") && !u.contains('@')));
    }

    #[tokio::test]
    async fn the_well_known_path_is_tried_second_and_nothing_else() {
        let (seen, fetch) = recorder(None);
        assert!(detect_mail("jane.doe@example.org", fetch).await.is_none());
        let urls = seen.lock().unwrap().clone();
        assert_eq!(
            urls,
            vec![
                "https://autoconfig.example.org/mail/config-v1.1.xml".to_string(),
                "https://example.org/.well-known/autoconfig/mail/config-v1.1.xml".to_string(),
            ]
        );
        assert!(urls.iter().all(|u| !u.contains("jane")));
    }

    #[tokio::test]
    async fn unusable_addresses_make_no_request() {
        for email in [
            "no-at-sign".to_string(),
            "".to_string(),
            format!("you@{}", "localhost"),
            format!("you@{}", "10.0.0.1"),
            format!("you@{}", "[::1]"),
            format!("you@{}", "exa mple.org"),
            format!("you@{}", "例え.jp"),
            format!("you@{}", "-bad.example.org"),
            format!("you@{}", ".example.org"),
        ] {
            let (seen, fetch) = recorder(Some(GOOD_XML));
            assert!(detect_mail(&email, fetch).await.is_none(), "{email}");
            assert!(seen.lock().unwrap().is_empty(), "{email} made a request");
        }
    }

    #[test]
    fn autoconfig_that_cannot_be_trusted_is_ignored() {
        // Only STARTTLS IMAP: the app cannot use it.
        let starttls_only = GOOD_XML.replace(
            "<socketType>SSL</socketType>\n      <username>",
            "<socketType>STARTTLS</socketType>\n      <username>",
        );
        assert!(parse_autoconfig(starttls_only.as_bytes(), "example.org").is_none());
        // A DOCTYPE (entity tricks) is refused.
        let doctype = format!("<!DOCTYPE x [<!ENTITY a \"b\">]>{GOOD_XML}");
        assert!(parse_autoconfig(doctype.as_bytes(), "example.org").is_none());
        // Unfilled placeholder in the host.
        let odd = GOOD_XML.replace("imap.%EMAILDOMAIN%", "imap.%EMAILLOCALPART%.example.org");
        assert!(parse_autoconfig(odd.as_bytes(), "example.org").is_none());
        // Not XML, not UTF-8.
        assert!(parse_autoconfig(b"<html>nope", "example.org").is_none());
        assert!(parse_autoconfig(&[0xff, 0xfe], "example.org").is_none());
    }

    #[tokio::test]
    async fn an_autoconfig_file_pointing_at_this_machine_is_refused() {
        let evil = GOOD_XML.replace("imap.%EMAILDOMAIN%", "169.254.169.254");
        let evil: &'static str = Box::leak(evil.into_boxed_str());
        let (_, fetch) = recorder(Some(evil));
        assert!(detect_mail("you@example.org", fetch).await.is_none());
    }

    #[test]
    fn hosts_pointing_at_this_machine_or_metadata_are_refused() {
        for bad in [
            "localhost",
            "LOCALHOST.",
            "mail.localhost",
            "127.0.0.1",
            "127.1.2.3",
            "0.0.0.0",
            "169.254.169.254",
            "169.254.1.1",
            "100.100.100.200",
            "192.0.0.192",
            "::1",
            "[::1]",
            "fe80::1",
            "fd00:ec2::254",
            "::ffff:127.0.0.1",
            "metadata.google.internal",
            "224.0.0.1",
            "",
            "has space.example.org",
            "-bad.example.org",
        ] {
            assert!(check_host(bad).is_err(), "{bad} should be refused");
        }
        for ok in [
            "imap.mail.me.com",
            "mail.example.org",
            "192.168.1.20",
            "10.0.0.5",
            "100.64.1.2",
            "2606:4700::1111",
            "nas.local",
        ] {
            assert!(check_host(ok).is_ok(), "{ok} should be allowed");
        }
    }
}
