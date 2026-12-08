//! The shared classifiers (fit engine). Discovery's target filter calls them now,
//! and the fit gates will call them later. Each caller maps a match to its own
//! result. Matching is on whole words, after case and punctuation are folded,
//! so a phrase never matches inside a longer word.

pub mod classify;
