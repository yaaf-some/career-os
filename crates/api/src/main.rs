use std::{net::SocketAddr, path::PathBuf, sync::Arc};

use tokio::{net::TcpListener, sync::watch};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter};

use career_os_api::{
    ai::live::{active_ai, LiveAi},
    build_router,
    config::AppConfig,
    db::init_pool,
    discovery::dry_run,
    integrations::{
        live::{load_overrides, IntegrationSet, LiveIntegrations},
        scanner::ScannerClient,
    },
    openapi::export_openapi_to_file,
    scanner::Scanner,
    scheduler::spawn_scheduler,
    secrets::SecretStore,
    state::AppState,
};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    if std::env::args().skip(1).any(|a| a == "--healthcheck") {
        std::process::exit(if healthcheck() { 0 } else { 1 });
    }

    // Nightly backup (scripts/backup-db.sh): snapshot the DB and stream it to
    // stdout, since the distroless image has no shell and /tmp is tmpfs.
    if std::env::args().skip(1).any(|a| a == "--backup-stdout") {
        return backup_to_stdout(arg_value("--db")).await;
    }
    // JOB-15: "<id>\t<control|admin|user>" per line, for Litestream/Garage backups.
    // `--paths` adds a third column, the file's path inside the data volume.
    if std::env::args().skip(1).any(|a| a == "--list-dbs") {
        return list_dbs(std::env::args().skip(1).any(|a| a == "--paths")).await;
    }

    // AI-led discovery: read the switched-on job APIs, print counts, save nothing.
    if std::env::args().skip(1).any(|a| a == "--discovery-dry-run") {
        let config = AppConfig::from_env();
        let (db, source) = (arg_value("--db"), arg_value("--source"));
        let report = dry_run::run(&config, db.as_deref(), source.as_deref()).await?;
        print!("{report}");
        return Ok(());
    }

    if let Some(export_path) = parse_export_openapi_arg() {
        export_openapi_to_file(&export_path)?;
        return Ok(());
    }

    if std::env::args()
        .skip(1)
        .any(|a| a == "--generate-vapid-keys")
    {
        let (public_key, private_key) = career_os_api::config::generate_vapid_keypair();
        println!("VAPID_PUBLIC_KEY={public_key}");
        println!("VAPID_PRIVATE_KEY={private_key}");
        return Ok(());
    }

    // RustiCal CalDAV: save the calendar login that `scripts/rustical-init.sh` made.
    // Reads the user name, the token and (optionally) the public https address
    // from stdin, one per line, so nothing shows in a process list:
    // `docker compose exec -T app /app/career-os-api --set-caldav`.
    if std::env::args().skip(1).any(|a| a == "--set-caldav") {
        let config = AppConfig::from_env();
        let pool = init_pool(&config.database_url).await?;
        let secrets =
            SecretStore::from_env(config.token_encryption_key.as_deref(), &config.data_dir)
                .map_err(|e| anyhow::anyhow!("{e}"))?;
        let mut input = String::new();
        std::io::Read::read_to_string(&mut std::io::stdin(), &mut input)?;
        let mut lines = input.lines().map(str::trim);
        let username = lines.next().unwrap_or_default();
        let token = lines.next().unwrap_or_default();
        let public_url = lines.next().filter(|u| !u.is_empty());
        career_os_api::onboarding::caldav::save_login(&pool, &secrets, username, token, public_url)
            .await
            .map_err(|e| anyhow::anyhow!("{e}"))?;
        println!(
            "Calendar login saved for {username}. The running app uses it from its next sync."
        );
        return Ok(());
    }

    // In-app account: forget passkeys, unlock sessions and the account claim so setup
    // starts again. Run on the host: `docker exec <app> /app/career-os-api --reset-setup`.
    if std::env::args().skip(1).any(|a| a == "--reset-setup") {
        let config = AppConfig::from_env();
        let pool = init_pool(&config.database_url).await?;
        career_os_api::account::reset_setup(&pool)
            .await
            .map_err(|e| anyhow::anyhow!("{e}"))?;
        println!("Setup reset: passkeys, unlock sessions and the account claim were removed. Your data and saved connection settings are untouched.");
        return Ok(());
    }

    init_tracing();
    let config = Arc::new(AppConfig::from_env());
    // JOB-15: fail closed. A missing or placeholder admin login, open mode on
    // a public bind, or output folder == projects folder stops the app.
    if let Err(reason) = config.validate_startup() {
        anyhow::bail!("refusing to start: {reason}");
    }
    if config.auth_open {
        tracing::warn!("CAREER_OS_AUTH_OPEN=true: no login check, every request acts as the admin (local tests only)");
    }

    let pool = init_pool(&config.database_url).await?;

    for problem in &config.discovery.problems {
        tracing::warn!(%problem, "discovery stays off until this setting is fixed");
    }
    // In-app account: settings saved in the app are layered over `.env`.
    let secrets = SecretStore::from_env(config.token_encryption_key.as_deref(), &config.data_dir)
        .map_err(|e| anyhow::anyhow!("{e}"))?;
    let overrides = load_overrides(&pool, &secrets)
        .await
        .map_err(|e| anyhow::anyhow!("reading saved connection settings: {e}"))?;
    let integrations = IntegrationSet::build(&config, &overrides);
    for problem in &integrations.caldav_cfg.problems {
        tracing::warn!(%problem, "CalDAV sync stays off until this setting is fixed");
    }
    for problem in &integrations.imap_cfg.config_errors {
        tracing::warn!(%problem, "Apple Mail IMAP stays off until this setting is fixed");
    }

    let legacy = career_os_api::config::legacy_ai_env_set();
    if !legacy.is_empty() {
        tracing::warn!(
            vars = ?legacy,
            "these AI settings are no longer read (AI is local-only, ADR-007); remove them"
        );
    }
    // The AI server saved in the app (AI settings card) overrides `.env`.
    let saved_ai = career_os_api::ai::settings::load(&pool)
        .await
        .map_err(|e| anyhow::anyhow!("reading saved AI server settings: {e}"))?;
    let ai = LiveAi::new(active_ai(&config, saved_ai.as_ref()));
    let board_scanner = Scanner::new()?;

    let state = AppState {
        pool,
        config: Arc::clone(&config),
        ai,
        scanner: ScannerClient::new(),
        board_scanner,
        live: LiveIntegrations::new(integrations),
        secrets: Arc::new(secrets),
        ceremonies: Default::default(),
        mail_sync_lock: Default::default(),
        caldav_sync_lock: Default::default(),
    };

    // A user who opted in to Anthropic (ADR-016) keeps it across restarts.
    career_os_api::ai::anthropic_settings::rebuild_active(&state)
        .await
        .map_err(|e| anyhow::anyhow!("reading the Anthropic AI setting: {e}"))?;

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    spawn_scheduler(state.clone(), shutdown_rx);

    let app = build_router(state);
    let listener = TcpListener::bind(&config.bind_addr).await?;
    tracing::info!(bind = %config.bind_addr, "career-os-api listening");

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal(shutdown_tx))
    .await?;

    Ok(())
}

fn arg_value(name: &str) -> Option<String> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == name {
            return args.next();
        }
        if let Some(v) = arg.strip_prefix(&format!("{name}=")) {
            return Some(v.to_string());
        }
    }
    None
}

async fn list_dbs(with_paths: bool) -> anyhow::Result<()> {
    let config = AppConfig::from_env();
    if !with_paths {
        println!("owner\tadmin");
        return Ok(());
    }
    let path =
        career_os_api::config::database_relative_path(&config.database_url, &config.database_url)
            .ok_or_else(|| anyhow::anyhow!("database is outside the data directory"))?;
    println!("owner\tadmin\t{path}");
    Ok(())
}

/// Streams a snapshot of the single SQLite database to stdout.
async fn backup_to_stdout(_db: Option<String>) -> anyhow::Result<()> {
    use std::io::Write;
    let config = AppConfig::from_env();
    let tmp = std::env::temp_dir().join(format!("career-os-backup-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&tmp);
    career_os_api::db::backup_into(&config.database_url, &tmp).await?;
    let bytes = std::fs::read(&tmp);
    let _ = std::fs::remove_file(&tmp);
    let mut out = std::io::stdout().lock();
    out.write_all(&bytes?)?;
    out.flush()?;
    Ok(())
}

fn parse_export_openapi_arg() -> Option<PathBuf> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--export-openapi" {
            return args.next().map(PathBuf::from);
        }
        if let Some(path) = arg.strip_prefix("--export-openapi=") {
            return Some(PathBuf::from(path));
        }
    }
    None
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,tower_http=info"));

    let use_json = std::env::var("CAREER_OS_LOG_FORMAT")
        .map(|v| v.eq_ignore_ascii_case("json"))
        .unwrap_or(false);

    if use_json {
        tracing_subscriber::registry()
            .with(filter)
            .with(tracing_subscriber::fmt::layer().json())
            .init();
    } else {
        tracing_subscriber::registry()
            .with(filter)
            .with(tracing_subscriber::fmt::layer())
            .init();
    }
}

/// Container liveness probe for shell-less (distroless) images: `career-os-api --healthcheck`
/// issues `GET /healthz` against the configured bind port on loopback and exits 0 on HTTP 200.
fn healthcheck() -> bool {
    use std::io::{Read, Write};
    use std::net::{Ipv4Addr, SocketAddrV4, TcpStream};
    use std::time::Duration;

    let bind = std::env::var("CAREER_OS_BIND").unwrap_or_else(|_| "127.0.0.1:3000".to_string());
    let port = bind
        .rsplit_once(':')
        .and_then(|(_, p)| p.parse::<u16>().ok())
        .unwrap_or(3000);
    let addr = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port).into();
    let timeout = Duration::from_secs(2);

    let Ok(mut stream) = TcpStream::connect_timeout(&addr, timeout) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    if stream
        .write_all(b"GET /healthz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut buf = [0u8; 32];
    match stream.read(&mut buf) {
        Ok(n) => {
            let head = String::from_utf8_lossy(&buf[..n]);
            head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")
        }
        Err(_) => false,
    }
}

/// Resolve on SIGINT (Ctrl-C) or SIGTERM (`docker stop`). As container PID 1 the process
/// ignores SIGTERM unless it installs a handler, which would force a SIGKILL after the
/// stop timeout and skip the graceful SQLite/scheduler shutdown.
async fn shutdown_signal(shutdown_tx: watch::Sender<bool>) {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut sig) => {
                sig.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
    tracing::info!("shutdown signal received");
    let _ = shutdown_tx.send(true);
}
