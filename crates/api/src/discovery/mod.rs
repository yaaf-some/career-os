//! AI-led discovery (EVO-18). So far the fetch rules, the settings in the
//! targets file, the target filter and the job APIs. No run is scheduled and
//! nothing is saved: only the `--discovery-dry-run` host command calls them.

pub mod dry_run;
pub mod filter;
pub mod policy;
pub mod settings;
pub mod sources;
pub mod years;
