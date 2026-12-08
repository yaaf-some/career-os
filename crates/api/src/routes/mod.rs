pub mod account;
pub mod ai;
pub mod ai_settings;
pub mod alerts;
pub mod auth;
pub mod caldav;
pub mod calendar;
pub mod comms;
pub mod contacts;
pub mod csp_report;
pub mod descriptions;
pub mod discovery;
pub mod files;
pub mod fit;
pub mod health;
pub mod integrations;
pub mod job_edit;
pub mod jobs;
pub mod mail;
pub mod profile;
pub mod profile_docs;
pub mod rules;
pub mod settings;
pub mod sources;
pub mod tailor;
pub mod tracker;
pub mod triage;
pub mod workspace;

use utoipa::OpenApi;

use crate::state::AppState;

/// Declares every route module once for both the router and the API spec.
macro_rules! route_modules {
    ($($module:ident),* $(,)?) => {
        pub fn api_router() -> axum::Router<AppState> {
            axum::Router::new()$(.merge($module::router()))*
        }

        pub fn merge_docs(spec: &mut utoipa::openapi::OpenApi) {
            $(spec.merge($module::Doc::openapi());)*
        }
    };
}

route_modules!(
    account,
    ai,
    ai_settings,
    alerts,
    auth,
    caldav,
    calendar,
    comms,
    contacts,
    csp_report,
    descriptions,
    discovery,
    files,
    fit,
    health,
    integrations,
    job_edit,
    jobs,
    mail,
    profile,
    profile_docs,
    rules,
    settings,
    sources,
    tailor,
    tracker,
    triage,
    workspace,
);
