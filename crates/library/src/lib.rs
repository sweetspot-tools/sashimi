//! The library is an index over files the user owns and remotes the user authorized. It never owns, moves or copies a song.

pub mod atomic;
pub mod backup;
pub mod catalog;
pub mod delete;
pub mod duplicates;
pub mod identity;
pub mod manifest;
pub mod materialize;
pub mod open_mode;
pub mod probe;
pub mod profile;
pub mod project;
pub mod quarantine;
pub mod remote;
pub mod resolve;
pub mod revisions;
pub mod scan;
pub mod scorep;
pub mod search;
pub mod versioning;
