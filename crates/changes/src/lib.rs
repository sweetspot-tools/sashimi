//! Portable change packages. Input is untrusted: nothing in a package is evaluated, extracted to disk or used as a path.
//!
//! A `.scorec` is a zip of four JSON entries: `manifest.json`, `changes.json`, `comments.json`, `context.json`.
//! Nothing else is accepted, and what is accepted is never run, extracted or turned into a path.

pub mod package;
pub mod remote;
pub mod sign;
pub mod store;
