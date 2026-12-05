//! The fit engine (EVO-11). PR 1 holds only its settings: `settings` reads the
//! `role_families` and `fit` blocks of the targets file. Nothing calls the
//! engine yet, and nothing in these blocks reaches a prompt, a digest or the
//! scanner.

pub mod settings;
pub mod store;
