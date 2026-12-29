//! `.scorep` export: an explicit interchange and backup package, never the working copy. A complete package carries the project
//! manifest and exactly the revisions the project pins; a lightweight one carries the manifest and its remote references. The package
//! is built from the project and the revision source only, so nothing personal (labels, favorites, quarantine) and no credential can
//! be in it.

use crate::identity::{CompositionId, Fingerprint, RevisionId, fingerprint};
use crate::manifest::to_manifest;
use crate::project::{Pin, Project};
use crate::revisions::MissingPinned;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{Seek, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipWriter};

pub const FORMAT: &str = "scorep";
pub const VERSION: u32 = 1;
pub const INDEX_NAME: &str = "package.json";
pub const MANIFEST_NAME: &str = "manifest.json";
pub const COMPOSITIONS_DIR: &str = "compositions";
/// What one package may carry in total, for export and import alike.
pub const MAX_PACKAGE_BYTES: u64 = 256 * 1024 * 1024;
const MAX_SEGMENT: usize = 200;

pub const LIGHTWEIGHT_NOTICE: &str = "Il pacchetto leggero contiene solo la struttura del progetto e i riferimenti ai repository: chi lo riceve ha bisogno dell'accesso ai repository autorizzati e di una connessione di rete per scaricare i brani mancanti.";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportKind {
    #[default]
    Complete,
    Lightweight,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SourceError {
    NotAvailable,
    Io(String),
}

/// Where the bytes of a pinned revision come from: the local history, a cache, a file the catalog maps.
pub trait RevisionSource {
    fn bytes(&self, composition: &CompositionId, revision: &RevisionId) -> Result<Vec<u8>, SourceError>;
}

/// One score inside a complete package.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IndexEntry {
    pub composition: CompositionId,
    /// The revision, or for an unversioned member the content fingerprint it is pinned by.
    pub revision: String,
    #[serde(default)]
    pub unversioned: bool,
    pub path: String,
    pub size: u64,
    pub fingerprint: Fingerprint,
}

/// `package.json`: what the package is and what it holds, with the means to check it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PackageIndex {
    pub format: String,
    pub version: u32,
    pub kind: ExportKind,
    pub entries: Vec<IndexEntry>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct ExportReport {
    pub included: Vec<(CompositionId, RevisionId)>,
    /// Said to the user for a lightweight export: what the recipient needs.
    pub notice: Option<&'static str>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ExportError {
    /// A complete package cannot be made while a pinned revision is unavailable: every one of them, listed.
    Missing(Vec<MissingPinned>),
    Invalid(String),
    TooLarge,
    Source(String),
    Io(String),
}
impl std::fmt::Display for ExportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ExportError::Missing(list) => write!(f, "Non si può creare un pacchetto completo: mancano {} revisioni fissate.", list.len()),
            ExportError::Invalid(e) | ExportError::Source(e) | ExportError::Io(e) => write!(f, "{e}"),
            ExportError::TooLarge => write!(f, "Il pacchetto supera i limiti di dimensione."),
        }
    }
}
impl std::error::Error for ExportError {}

/// A name that is safe as one path segment and one-to-one with the identifier it encodes: anything outside `[A-Za-z0-9_-]` and a
/// non-leading `.` becomes `%XX` per byte (so `%` itself is encoded too).
pub fn segment(s: &str) -> Result<String, String> {
    if s.is_empty() {
        return Err("identificativo vuoto".into());
    }
    let mut out = String::with_capacity(s.len());
    for (i, b) in s.bytes().enumerate() {
        if b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || (b == b'.' && i > 0) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    if out.len() > MAX_SEGMENT { Err("identificativo troppo lungo".into()) } else { Ok(out) }
}

pub fn entry_path(composition: &CompositionId, revision: &str) -> Result<String, String> {
    Ok(format!("{COMPOSITIONS_DIR}/{}/{}.score", segment(&composition.0)?, segment(revision)?))
}

fn options() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated).compression_level(Some(6)).last_modified_time(DateTime::default()).unix_permissions(0o644)
}

/// Writes the package to `out`. Everything is gathered and checked first: a failure leaves `out` untouched.
pub fn export_scorep(project: &Project, kind: ExportKind, source: &dyn RevisionSource, out: &mut (impl Write + Seek)) -> Result<ExportReport, ExportError> {
    let manifest = to_manifest(project).map_err(|e| ExportError::Invalid(e.to_string()))?;
    // the revisions to carry, once each and in a fixed order
    let mut wanted: BTreeMap<(String, String), (CompositionId, String, bool)> = BTreeMap::new();
    let mut missing = Vec::new();
    if kind == ExportKind::Complete {
        for o in &project.occurrences {
            match &o.pin {
                Pin::Revision(r) => {
                    wanted.insert((o.composition.0.clone(), r.0.clone()), (o.composition.clone(), r.0.clone(), false));
                }
                Pin::Unversioned(fp) => {
                    wanted.insert((o.composition.0.clone(), fp.0.clone()), (o.composition.clone(), fp.0.clone(), true));
                }
                Pin::Missing => {
                    if !missing.iter().any(|m: &MissingPinned| m.composition == o.composition && m.pin == Pin::Missing) {
                        missing.push(MissingPinned { composition: o.composition.clone(), pin: Pin::Missing });
                    }
                }
            }
        }
    }
    let mut files: Vec<(IndexEntry, Vec<u8>)> = Vec::new();
    let mut total = 0u64;
    for (composition, revision, unversioned) in wanted.into_values() {
        let bytes = match source.bytes(&composition, &RevisionId(revision.clone())) {
            Ok(b) => b,
            Err(SourceError::NotAvailable) => {
                let pin = if unversioned { Pin::Unversioned(Fingerprint(revision)) } else { Pin::Revision(RevisionId(revision)) };
                missing.push(MissingPinned { composition, pin });
                continue;
            }
            Err(SourceError::Io(e)) => return Err(ExportError::Source(e)),
        };
        if bytes.len() as u64 > sashimi_formats::MAX_BYTES {
            return Err(ExportError::TooLarge);
        }
        total += bytes.len() as u64;
        if total > MAX_PACKAGE_BYTES {
            return Err(ExportError::TooLarge);
        }
        let fp = fingerprint(&bytes);
        if unversioned && fp.0 != revision {
            return Err(ExportError::Source("il contenuto non corrisponde all'impronta fissata".into()));
        }
        let path = entry_path(&composition, &revision).map_err(ExportError::Invalid)?;
        files.push((IndexEntry { composition, revision, unversioned, path, size: bytes.len() as u64, fingerprint: fp }, bytes));
    }
    if !missing.is_empty() {
        missing.sort_by(|a, b| a.composition.0.cmp(&b.composition.0));
        return Err(ExportError::Missing(missing));
    }
    let index = PackageIndex { format: FORMAT.into(), version: VERSION, kind, entries: files.iter().map(|(e, _)| e.clone()).collect() };
    let mut index_bytes = serde_json::to_vec_pretty(&index).map_err(|e| ExportError::Invalid(e.to_string()))?;
    index_bytes.push(b'\n');
    let io = |e: &dyn std::fmt::Display| ExportError::Io(e.to_string());
    let mut zip = ZipWriter::new(&mut *out);
    for (name, bytes) in [(INDEX_NAME, &index_bytes), (MANIFEST_NAME, &manifest)] {
        zip.start_file(name, options()).map_err(|e| io(&e))?;
        zip.write_all(bytes).map_err(|e| io(&e))?;
    }
    for (entry, bytes) in &files {
        zip.start_file(entry.path.as_str(), options()).map_err(|e| io(&e))?;
        zip.write_all(bytes).map_err(|e| io(&e))?;
    }
    zip.finish().map_err(|e| io(&e))?;
    Ok(ExportReport { included: files.iter().map(|(e, _)| (e.composition.clone(), RevisionId(e.revision.clone()))).collect(), notice: (kind == ExportKind::Lightweight).then_some(LIGHTWEIGHT_NOTICE) })
}
