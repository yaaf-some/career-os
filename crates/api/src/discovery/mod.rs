//! AI-led discovery (EVO-18): the fetch rules, the settings in the targets
//! file, the target filter, the job APIs, the discovery tables and the nightly
//! run. The run has no source yet, so it makes no request: only the
//! `--discovery-dry-run` host command calls the APIs.

pub mod ats_index;
pub mod dry_run;
pub mod filter;
pub mod policy;
pub mod probe;
pub mod runner;
pub mod settings;
pub mod sources;
pub mod store;
pub mod years;
