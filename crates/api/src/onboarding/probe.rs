//! Tests a mail connection without changing anything: IMAP connects, logs in
//! and looks up the Drafts and Sent folders; SMTP connects and logs in but
//! never sends. A failure is one plain reason. Server replies, host names the
//! server returned and credentials are never repeated.

use std::net::SocketAddr;

use serde::Serialize;
use utoipa::ToSchema;

use super::detect::{check_host, is_refused_ip};
use crate::{
    config::SmtpConfig,
    error::AppError,
    integrations::{
        imap::{ImapClient, SpecialUseMailboxes},
        smtp::build_transport,
    },
};

/// Why a check did not pass, in words for the owner.
#[derive(Debug, Clone, Copy, Serialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Failure {
    /// The host name did not resolve, or nothing answered on that port.
    Unreachable,
    /// The server answered but not with a trusted secure connection.
    Secure,
    /// The server refused the user name or password.
    Login,
    /// The server took too long.
    Timeout,
    /// The host points somewhere the app will not connect to.
    Refused,
    /// Anything else.
    Other,
}

impl Failure {
    pub fn reason(self) -> &'static str {
        match self {
            Self::Unreachable => "Could not reach that server. Check the name and port.",
            Self::Secure => "The server did not offer a secure connection the app trusts. Check the port and security setting.",
            Self::Login => "The server refused that login. Check the user name and use an app password.",
            Self::Timeout => "The server took too long to answer.",
            Self::Refused => "The app will not connect to that address.",
            Self::Other => "The server did not accept the check.",
        }
    }
}

/// The outcome of one check, safe to return as is.
#[derive(Debug, Clone, Serialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProbeReport {
    pub ok: bool,
    pub failure: Option<Failure>,
    /// The plain sentence to show; `None` when `ok`.
    pub reason: Option<String>,
    /// Folders found (IMAP only).
    pub drafts_folder: Option<String>,
    pub sent_folder: Option<String>,
}

impl ProbeReport {
    fn passed(folders: Option<SpecialUseMailboxes>) -> Self {
        Self {
            ok: true,
            failure: None,
            reason: None,
            drafts_folder: folders.as_ref().map(|f| f.drafts.clone()),
            sent_folder: folders.map(|f| f.sent),
        }
    }

    pub fn failed(failure: Failure) -> Self {
        Self {
            ok: false,
            failure: Some(failure),
            reason: Some(failure.reason().to_string()),
            drafts_folder: None,
            sent_folder: None,
        }
    }
}

/// Maps the IMAP client's internal error text to a plain category. The text
/// itself is dropped.
pub fn classify_imap(err: &AppError) -> Failure {
    let text = match err {
        AppError::Upstream(t) | AppError::BadRequest(t) => t.as_str(),
        _ => return Failure::Other,
    };
    if text.contains("timed out") {
        Failure::Timeout
    } else if text.starts_with("IMAP TCP connect failed") {
        Failure::Unreachable
    } else if text.starts_with("IMAP TLS handshake failed")
        || text.starts_with("invalid IMAP hostname")
    {
        Failure::Secure
    } else if text.starts_with("IMAP login failed") {
        Failure::Login
    } else {
        Failure::Other
    }
}

/// Resolves `host:port` and refuses it when any address is one the app must
/// not connect to (see `detect::is_refused_ip`). This closes the gap a name
/// check leaves, a public-looking name that resolves to this machine.
pub async fn resolve_allowed(host: &str, port: u16) -> Result<(), Failure> {
    check_host(host).map_err(|_| Failure::Refused)?;
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| Failure::Unreachable)?
        .collect();
    if addrs.is_empty() {
        return Err(Failure::Unreachable);
    }
    if addrs.iter().any(|a| is_refused_ip(a.ip())) {
        return Err(Failure::Refused);
    }
    Ok(())
}

/// Connects, logs in and looks up the folders. Reads nothing else.
pub async fn probe_imap(client: &ImapClient) -> ProbeReport {
    match client.list_special_use_mailboxes().await {
        Ok(folders) => ProbeReport::passed(Some(folders)),
        Err(err) => {
            tracing::info!(error = ?err, "mail check did not pass");
            ProbeReport::failed(classify_imap(&err))
        }
    }
}

/// Connects and logs in over SMTP, then stops. Nothing is sent.
pub async fn probe_smtp(config: &SmtpConfig) -> ProbeReport {
    let Some(transport) = build_transport(config) else {
        return ProbeReport::failed(Failure::Other);
    };
    match transport.test_connection().await {
        Ok(true) => ProbeReport::passed(None),
        Ok(false) => ProbeReport::failed(Failure::Other),
        Err(err) => {
            tracing::info!(error = ?err, "digest server check did not pass");
            let failure = if err.is_permanent() {
                Failure::Login
            } else if err.is_timeout() {
                Failure::Timeout
            } else if err.is_tls() {
                Failure::Secure
            } else {
                Failure::Unreachable
            };
            ProbeReport::failed(failure)
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::{
        config::ImapConfig,
        integrations::imap::tests::{spawn_mock_imap, MockImapServerState},
    };

    fn loopback_cfg(port: u16) -> ImapConfig {
        ImapConfig {
            host: Some("127.0.0.1".into()),
            port,
            user: Some("owner@example.com".into()),
            password: Some("planted-secret-value-123".into()),
            ..ImapConfig::default()
        }
    }

    #[tokio::test]
    async fn a_good_imap_login_reports_the_folders() {
        let state = Arc::new(Mutex::new(MockImapServerState::default()));
        let (port, _server) = spawn_mock_imap(Arc::clone(&state)).await;
        let report = probe_imap(&ImapClient::from_loopback_config(loopback_cfg(port))).await;
        assert!(report.ok, "{report:?}");
        assert_eq!(report.drafts_folder.as_deref(), Some("Apple Drafts"));
        assert_eq!(report.sent_folder.as_deref(), Some("Sent Messages"));
        // The check only listed folders: no message was read or written.
        let commands = state.lock().unwrap().commands.clone();
        assert!(
            commands.iter().all(|c| {
                let c = c.to_ascii_uppercase();
                c.contains("LOGIN") || c.contains("LIST") || c.contains("LOGOUT")
            }),
            "{commands:?}"
        );
    }

    /// What goes over the wire matters for iCloud: the user and the app
    /// password must arrive exactly as given, in both of the forms Apple allows.
    #[tokio::test]
    async fn the_login_command_carries_the_user_and_app_password_unchanged() {
        for user in ["you", "you@example.com"] {
            let state = Arc::new(Mutex::new(MockImapServerState::default()));
            let (port, _server) = spawn_mock_imap(Arc::clone(&state)).await;
            let mut cfg = loopback_cfg(port);
            cfg.user = Some(user.into());
            cfg.password = Some("abcd-efgh-ijkl-mnop".into());
            let report = probe_imap(&ImapClient::from_loopback_config(cfg)).await;
            assert!(report.ok, "{report:?}");
            let commands = state.lock().unwrap().commands.clone();
            let login = commands
                .iter()
                .find(|c| c.to_ascii_uppercase().contains("LOGIN"))
                .unwrap();
            let args = login.split_once(' ').unwrap().1;
            assert_eq!(
                args.split_once(' ').unwrap().1,
                format!("\"{user}\" \"abcd-efgh-ijkl-mnop\"")
            );
        }
    }

    #[tokio::test]
    async fn a_closed_port_is_unreachable_and_leaks_nothing() {
        // Bind then drop to get a port nothing listens on.
        let port = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        let report = probe_imap(&ImapClient::from_loopback_config(loopback_cfg(port))).await;
        assert!(!report.ok);
        assert_eq!(report.failure, Some(Failure::Unreachable));
        let json = serde_json::to_string(&report).unwrap();
        assert!(
            !json.contains("planted-secret") && !json.contains("127.0.0.1"),
            "{json}"
        );
    }

    #[test]
    fn imap_errors_become_plain_categories_without_their_text() {
        let up = |t: &str| AppError::Upstream(t.to_string());
        assert_eq!(
            classify_imap(&up("IMAP TCP connect failed: refused")),
            Failure::Unreachable
        );
        assert_eq!(
            classify_imap(&up("IMAP TLS handshake failed: bad cert")),
            Failure::Secure
        );
        assert_eq!(
            classify_imap(&up(
                "IMAP login failed: NO [AUTHENTICATIONFAILED] bad password hunter2"
            )),
            Failure::Login
        );
        assert_eq!(
            classify_imap(&up("IMAP connection timed out")),
            Failure::Timeout
        );
        assert_eq!(
            classify_imap(&up("IMAP LIST failed: weird")),
            Failure::Other
        );
        assert_eq!(
            classify_imap(&AppError::BadRequest("invalid IMAP hostname: x".into())),
            Failure::Secure
        );
        for f in [
            Failure::Unreachable,
            Failure::Secure,
            Failure::Login,
            Failure::Timeout,
            Failure::Refused,
            Failure::Other,
        ] {
            assert!(!f.reason().contains("hunter2"));
        }
    }

    #[tokio::test]
    async fn names_and_addresses_that_point_at_this_machine_are_refused_before_connecting() {
        assert_eq!(
            resolve_allowed("127.0.0.1", 993).await,
            Err(Failure::Refused)
        );
        assert_eq!(
            resolve_allowed("localhost", 993).await,
            Err(Failure::Refused)
        );
        assert_eq!(
            resolve_allowed("169.254.169.254", 993).await,
            Err(Failure::Refused)
        );
        // A literal private LAN address passes the policy and needs no lookup.
        assert_eq!(resolve_allowed("192.168.1.20", 993).await, Ok(()));
    }

    #[tokio::test]
    async fn an_smtp_check_against_a_closed_port_is_unreachable() {
        let port = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        let cfg = SmtpConfig {
            host: Some("127.0.0.1".into()),
            port,
            ..SmtpConfig::default()
        };
        let report = probe_smtp(&cfg).await;
        assert!(!report.ok);
        assert!(matches!(
            report.failure,
            Some(Failure::Unreachable | Failure::Secure)
        ));
        // No host at all.
        assert_eq!(
            probe_smtp(&SmtpConfig::default()).await.failure,
            Some(Failure::Other)
        );
    }
}
