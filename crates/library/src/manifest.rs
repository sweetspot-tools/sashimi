//! Reading and writing a project manifest. A manifest is untrusted input wherever it comes from (a remote, a package, a folder the
//! user was given): bounded, strictly typed, and checked for contradictions before anyone uses it. It cannot carry code, and
//! nothing in it is ever run.

use crate::atomic::{self, Stop, Transaction};
use crate::profile::{FieldValue, ProfileDef};
use crate::project::{Group, Occurrence, Pin, Project, ProjectId, SCHEMA};
use serde::Deserialize;
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

pub const MAX_MANIFEST_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_OCCURRENCES: usize = 10_000;
pub const MAX_GROUPS: usize = 1_000;
pub const MAX_FIELDS: usize = 256;
const MAX_NAME: usize = 256;
const MAX_REF: usize = 256;
const FILE: &str = "manifest.json";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ManifestError {
    TooLarge,
    UnsupportedSchema(u32),
    Invalid(String),
    NotFound,
    Io(String),
}
impl std::fmt::Display for ManifestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ManifestError::TooLarge => write!(f, "Il progetto è troppo grande per essere letto."),
            ManifestError::UnsupportedSchema(v) => write!(f, "Il progetto usa una versione del formato ({v}) che questa versione non conosce."),
            ManifestError::Invalid(why) => write!(f, "Il progetto non è valido: {why}"),
            ManifestError::NotFound => write!(f, "Progetto non trovato."),
            ManifestError::Io(e) => write!(f, "Errore di lettura o scrittura: {e}"),
        }
    }
}
impl std::error::Error for ManifestError {}
impl From<std::io::Error> for ManifestError {
    fn from(e: std::io::Error) -> Self {
        ManifestError::Io(e.to_string())
    }
}

/// The earlier reference style, as a project repository recorded it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LegacyProject {
    pub id: String,
    pub name: String,
    pub members: Vec<LegacyMember>,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LegacyMember {
    pub composition: String,
    /// The commit the submodule pointed at, if one was recorded.
    pub revision: Option<String>,
}

fn invalid<T>(why: impl Into<String>) -> Result<T, ManifestError> {
    Err(ManifestError::Invalid(why.into()))
}

/// Everything a parsed project must satisfy, and the same check before one is written.
pub fn validate(p: &Project) -> Result<(), ManifestError> {
    if p.schema != SCHEMA {
        return Err(ManifestError::UnsupportedSchema(p.schema));
    }
    check_body(&p.name, &p.profile, &p.fields, &p.groups, &p.occurrences)?;
    if p.versioned && p.occurrences.iter().any(|o| matches!(o.pin, Pin::Unversioned(_))) {
        return invalid("un progetto con versioni non può contenere composizioni senza versione");
    }
    let mut versions = HashSet::new();
    for v in &p.versions {
        if !versions.insert(&v.id) {
            return invalid(format!("versione con nome ripetuta: {}", v.id.0));
        }
        if v.name.chars().count() > MAX_NAME {
            return invalid("nome di versione troppo lungo");
        }
        let s = &v.snapshot;
        check_body(&s.name, &s.profile, &s.fields, &s.groups, &s.occurrences)?;
    }
    Ok(())
}

/// The part a project and each of its named snapshots have in common.
fn check_body(name: &str, profile: &ProfileDef, fields: &BTreeMap<String, FieldValue>, groups: &[Group], occurrences: &[Occurrence]) -> Result<(), ManifestError> {
    crate::profile::validate_profile(profile).map_err(|e| ManifestError::Invalid(format!("profilo: {e}")))?;
    if occurrences.len() > MAX_OCCURRENCES || groups.len() > MAX_GROUPS {
        return Err(ManifestError::TooLarge);
    }
    let long = |s: &str, max: usize| s.chars().count() > max;
    if long(name, MAX_NAME) || fields.len() > MAX_FIELDS {
        return invalid("nome o campi del progetto troppo lunghi");
    }
    let mut known = HashSet::new();
    for g in groups {
        if !known.insert(&g.id) {
            return invalid(format!("gruppo ripetuto: {}", g.id.0));
        }
        if long(&g.name, MAX_NAME) || g.fields.len() > MAX_FIELDS {
            return invalid("gruppo troppo lungo");
        }
    }
    let mut seen = HashSet::new();
    for o in occurrences {
        if !seen.insert(&o.id) {
            return invalid(format!("occorrenza ripetuta: {}", o.id.0));
        }
        if o.composition.0.is_empty() || long(&o.composition.0, MAX_REF) {
            return invalid("identificatore di composizione vuoto o troppo lungo");
        }
        if let Some(g) = &o.group {
            if !known.contains(g) {
                return invalid(format!("l'occorrenza {} cita il gruppo inesistente {}", o.id.0, g.0));
            }
        }
        if o.fields.len() > MAX_FIELDS {
            return invalid("troppi campi in un'occorrenza");
        }
        if let Some(r) = &o.remote {
            if long(&r.remote, MAX_REF) || long(&r.path, MAX_REF) {
                return invalid("riferimento remoto troppo lungo");
            }
        }
        match &o.pin {
            Pin::Revision(r) if r.0.is_empty() || long(&r.0, MAX_REF) => return invalid("revisione vuota o troppo lunga"),
            Pin::Unversioned(f) if f.0.is_empty() || long(&f.0, MAX_REF) => return invalid("impronta vuota o troppo lunga"),
            _ => {}
        }
    }
    Ok(())
}

/// Reads a manifest from bytes that nobody vouches for.
pub fn parse_manifest(bytes: &[u8]) -> Result<Project, ManifestError> {
    if bytes.len() > MAX_MANIFEST_BYTES {
        return Err(ManifestError::TooLarge);
    }
    #[derive(Deserialize)]
    struct Peek {
        schema: u32,
    }
    // the version is read before the rest, so a newer file is reported as newer rather than as full of unknown keys
    let peek: Peek = serde_json::from_slice(bytes).map_err(|e| ManifestError::Invalid(e.to_string()))?;
    if peek.schema != SCHEMA {
        return Err(ManifestError::UnsupportedSchema(peek.schema));
    }
    let project: Project = serde_json::from_slice(bytes).map_err(|e| ManifestError::Invalid(e.to_string()))?;
    validate(&project)?;
    Ok(project)
}

/// The bytes of a manifest: the same project always gives the same bytes.
pub fn to_manifest(p: &Project) -> Result<Vec<u8>, ManifestError> {
    validate(p)?;
    let mut bytes = serde_json::to_vec_pretty(p).map_err(|e| ManifestError::Invalid(e.to_string()))?;
    bytes.push(b'\n');
    if bytes.len() > MAX_MANIFEST_BYTES {
        return Err(ManifestError::TooLarge);
    }
    Ok(bytes)
}

fn project_dir(data: &Path, id: &ProjectId) -> PathBuf {
    data.join("projects").join(&id.0)
}

/// Saves a project under the application data directory, `projects/<id>/manifest.json`, never beside the user's songs. Whatever an
/// earlier interrupted save decided is finished first.
pub fn save_project(data: &Path, p: &Project) -> Result<(), ManifestError> {
    save(data, p, None)
}

/// A save made to stop as a crash would: the hook for the tests of the recovery path.
pub fn save_project_stopping_at(data: &Path, p: &Project, stop: Stop) -> Result<(), ManifestError> {
    save(data, p, Some(stop))
}

fn save(data: &Path, p: &Project, stop: Option<Stop>) -> Result<(), ManifestError> {
    let bytes = to_manifest(p)?;
    let dir = project_dir(data, &p.id);
    atomic::recover(&dir)?;
    let mut tx = Transaction::begin(&dir)?;
    tx.put(FILE, bytes)?;
    if let Some(stop) = stop {
        tx = tx.stop_at(stop);
    }
    tx.commit()?;
    Ok(())
}

/// Is there a folder for this project, readable or not? Spelling differences only in case count as the same folder, because on some
/// file systems they are. A project this version cannot read is still somebody's work.
pub fn project_exists(data: &Path, id: &ProjectId) -> bool {
    if project_dir(data, id).exists() {
        return true;
    }
    let want = id.0.to_ascii_lowercase();
    fs::read_dir(data.join("projects")).map(|rd| rd.filter_map(Result::ok).any(|e| e.file_name().to_string_lossy().to_ascii_lowercase() == want)).unwrap_or(false)
}

pub fn load_project(data: &Path, id: &ProjectId) -> Result<Project, ManifestError> {
    let file = project_dir(data, id).join(FILE);
    let f = match fs::File::open(&file) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(ManifestError::NotFound),
        Err(e) => return Err(e.into()),
    };
    let mut bytes = Vec::new();
    f.take(MAX_MANIFEST_BYTES as u64 + 1).read_to_end(&mut bytes)?;
    let p = parse_manifest(&bytes)?;
    if &p.id != id {
        return invalid(format!("la cartella {} contiene il progetto {}", id.0, p.id.0));
    }
    Ok(p)
}

#[derive(Debug, Default)]
pub struct ProjectListing {
    pub projects: Vec<Project>,
    /// Folders that hold something that cannot be read, with why. One broken project never hides the others.
    pub unreadable: Vec<(String, ManifestError)>,
}

pub fn list_projects(data: &Path) -> Result<ProjectListing, ManifestError> {
    let mut listing = ProjectListing::default();
    let root = data.join("projects");
    let entries = match fs::read_dir(&root) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(listing),
        Err(e) => return Err(e.into()),
    };
    let mut names: Vec<_> = entries.filter_map(Result::ok).filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    for name in names {
        match ProjectId::parse(&name) {
            Ok(id) => match load_project(data, &id) {
                Ok(p) => listing.projects.push(p),
                Err(e) => listing.unreadable.push((name, e)),
            },
            Err(why) => listing.unreadable.push((name, ManifestError::Invalid(why))),
        }
    }
    Ok(listing)
}

/// Finishes the interrupted saves of every project. Called at start, before anything is written.
pub fn recover_projects(data: &Path) -> Result<usize, ManifestError> {
    let mut finished = 0;
    if let Ok(entries) = fs::read_dir(data.join("projects")) {
        for e in entries.filter_map(Result::ok).filter(|e| e.path().is_dir()) {
            if atomic::recover(&e.path())?.journal_found {
                finished += 1;
            }
        }
    }
    Ok(finished)
}
