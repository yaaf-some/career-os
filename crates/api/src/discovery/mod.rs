//! AI-led discovery (EVO-18): the fetch rules, the settings in the targets
//! file, the target filter, the job APIs, the discovery tables and the nightly
//! run. The nightly run calls the ATS index and board probe only when
//! `discovery.sources.ats_index` is on. The `--discovery-dry-run` host command
//! reads each switched-on job API once and saves nothing.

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
