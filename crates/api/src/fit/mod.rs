//! The fit engine (EVO-11). `settings` reads the `role_families` and `fit`
//! blocks of the targets file. `config` builds the canonical engine config and
//! its hash, `gates` runs the seven hard gates and `rubric` scores the four
//! parts. Nothing calls them yet (no `assess()`, no route, no scheduler, no
//! store), and nothing in these blocks reaches a prompt, a digest or the scanner.

pub mod config;
pub mod gates;
pub mod rubric;
pub mod settings;
pub mod store;
