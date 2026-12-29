//! `.scorep` export: an explicit interchange and backup package, never the working copy. A complete package carries the project
//! manifest and exactly the revisions the project pins; a lightweight one carries the manifest and its remote references. The package
//! is built from the project and the revision source only, so nothing personal (labels, favorites, quarantine) and no credential can
//! be in it.

use crate::catalog::{Availability, Catalog, Item};
use crate::identity::{CompositionId, Fingerprint, ItemKey, RevisionId, fingerprint};
use crate::manifest::{MAX_MANIFEST_BYTES, load_project, parse_manifest, project_exists, save_project, to_manifest, validate};
use crate::materialize::{clean_name, free_name_ext, place_new};
use crate::probe::{DocumentProbe, IndexedMeta, ModifiedState};
use crate::project::{NamedVersionId, OccurrenceId, Pin, Project, ProjectId};
use crate::revisions::{MissingPinned, RevisionStore};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipArchive, ZipWriter};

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


// ---------------------------------------------------------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------------------------------------------------------

/// What a package may be before it is refused. The defaults keep an honest package far below every limit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportLimits {
    pub max_entries: usize,
    pub max_entry_bytes: u64,
    pub max_total_bytes: u64,
    /// Uncompressed size over compressed size, for entries large enough for the ratio to mean something.
    pub max_ratio: u32,
}
impl Default for ImportLimits {
    fn default() -> Self {
        ImportLimits { max_entries: 20_000, max_entry_bytes: sashimi_formats::MAX_BYTES, max_total_bytes: 1024 * 1024 * 1024, max_ratio: 100 }
    }
}

const MAX_INDEX_BYTES: u64 = 1024 * 1024;
/// Below this size a high ratio proves nothing: a few bytes of JSON can compress a hundred to one.
const RATIO_FLOOR: u64 = 64 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub enum ImportError {
    NotAPackage(String),
    UnsupportedVersion(u32),
    /// An entry name that could write outside the destination, or an entry that is not a plain file.
    UnsafeName(String),
    TooManyEntries,
    TooLarge,
    SuspiciousCompression(String),
    Corrupt(String),
    Invalid(String),
    /// A package that says it is complete and does not carry what its project pins.
    Incomplete(Vec<MissingPinned>),
    ChoiceRequired,
    ChoiceNotApplicable,
    /// The project on disk is no longer what the plan was made against.
    Stale,
    /// A project with this identity is already stored and this version cannot read it. Nothing replaces it.
    ExistingProjectUnreadable(String),
    Frozen,
    NamedVersionConflict(Vec<NamedVersionId>),
    BadDestination,
    Io(String),
    Catalog(String),
}
impl std::fmt::Display for ImportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ImportError::NotAPackage(e) | ImportError::Invalid(e) | ImportError::Corrupt(e) | ImportError::Io(e) | ImportError::Catalog(e) => write!(f, "{e}"),
            ImportError::UnsupportedVersion(v) => write!(f, "Il pacchetto è della versione {v}, che questa versione non legge."),
            ImportError::UnsafeName(n) => write!(f, "Il pacchetto contiene un nome non sicuro: «{n}»."),
            ImportError::TooManyEntries => write!(f, "Il pacchetto contiene troppi file."),
            ImportError::TooLarge => write!(f, "Il pacchetto supera i limiti di dimensione."),
            ImportError::SuspiciousCompression(n) => write!(f, "Il file «{n}» è compresso in modo sospetto."),
            ImportError::Incomplete(list) => write!(f, "Il pacchetto si dichiara completo ma mancano {} revisioni.", list.len()),
            ImportError::ChoiceRequired => write!(f, "Esiste già un progetto con questa identità: scegli se aggiornarlo, riconciliarlo o importarlo come nuovo."),
            ImportError::ChoiceNotApplicable => write!(f, "Questa scelta non si applica a un progetto nuovo."),
            ImportError::Stale => write!(f, "Il progetto è cambiato dopo l'anteprima: ripeti l'importazione."),
            ImportError::ExistingProjectUnreadable(id) => write!(f, "Esiste già un progetto {id} che questa versione non sa leggere: non lo sostituisco."),
            ImportError::Frozen => write!(f, "Il progetto è bloccato: non viene modificato."),
            ImportError::NamedVersionConflict(_) => write!(f, "Due versioni con nome hanno lo stesso identificativo ma contenuto diverso."),
            ImportError::BadDestination => write!(f, "La cartella di destinazione deve essere un percorso assoluto."),
        }
    }
}
impl std::error::Error for ImportError {}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CompositionDecision {
    /// Nothing like it is here: the score is written and indexed.
    Add,
    /// The same revision is already here, unchanged.
    SameAsLocal,
    /// What is here is later in the history than what the package pins. Kept.
    LocalNewer,
    /// What is here is neither the pinned revision nor known to be later, or has been edited. Kept.
    Divergent,
    /// The package carries no score and none is here: the item is listed as remote-only.
    RemoteOnly,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompositionPlan {
    pub composition: CompositionId,
    /// The pinned revision, or for an unversioned member its content fingerprint.
    pub revision: String,
    pub unversioned: bool,
    pub decision: CompositionDecision,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Difference {
    Name,
    Profile,
    Fields,
    Groups,
    Order,
    OccurrenceAdded(OccurrenceId),
    OccurrenceRemoved(OccurrenceId),
    OccurrenceEdited(OccurrenceId),
    PinChanged { occurrence: OccurrenceId, local: Pin, package: Pin },
    NamedVersionAdded(NamedVersionId),
    NamedVersionRemoved(NamedVersionId),
    NamedVersionDiffers(NamedVersionId),
}

#[derive(Clone, Debug, PartialEq)]
pub enum ProjectMatch {
    New,
    SameIdentity { differences: Vec<Difference> },
}

/// What importing would do. Nothing has been written when this exists.
#[derive(Debug)]
pub struct ImportPlan {
    pub kind: ExportKind,
    pub project: ProjectMatch,
    pub compositions: Vec<CompositionPlan>,
    /// Entries the package carried that are not part of its format. They are never read into the library.
    pub ignored: Vec<String>,
    /// Remotes the package cites that the user has not authorized. Importing never authorizes one.
    pub unknown_remotes: Vec<String>,
    manifest: Project,
    existing: Option<Project>,
    taken_names: Vec<String>,
    files: BTreeMap<(String, String), Vec<u8>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProjectChoice {
    /// The package's manifest becomes the project. Local named versions are kept.
    Update,
    /// What only the package has is added; nothing local changes.
    Reconcile,
    /// A separate project with a new identity and a name nothing else has.
    ImportAsNew,
}

#[derive(Debug)]
pub struct ImportResult {
    pub project: ProjectId,
    pub written: Vec<PathBuf>,
    pub kept_local: Vec<(CompositionId, CompositionDecision)>,
    pub rejected: Vec<(CompositionId, String)>,
    pub remote_only: Vec<CompositionId>,
}

fn key_of(c: &CompositionId) -> ItemKey {
    c.item_key()
}

fn check_name(name: &str) -> Result<(), ImportError> {
    let unsafe_name = || ImportError::UnsafeName(name.replace('\0', "\\0"));
    if name.is_empty() || name.contains(['\0', '\\', ':']) || name.starts_with('/') {
        return Err(unsafe_name());
    }
    let body = name.strip_suffix('/').unwrap_or(name);
    if body.split('/').any(|c| c.is_empty() || c == "." || c == "..") {
        return Err(unsafe_name());
    }
    Ok(())
}

fn read_bounded(archive: &mut ZipArchive<impl Read + Seek>, index: usize, limit: u64) -> Result<Vec<u8>, ImportError> {
    let file = archive.by_index(index).map_err(|e| ImportError::Corrupt(e.to_string()))?;
    let mut out = Vec::new();
    file.take(limit + 1).read_to_end(&mut out).map_err(|e| ImportError::Corrupt(e.to_string()))?;
    if out.len() as u64 > limit {
        return Err(ImportError::TooLarge);
    }
    Ok(out)
}

enum Local {
    Absent,
    Present { paths: Vec<(Option<RevisionId>, ModifiedState, Fingerprint)> },
}

fn local_of(cat: &Catalog, c: &CompositionId) -> Result<Local, ImportError> {
    let item = cat.item_by_key(&key_of(c)).map_err(|e| ImportError::Catalog(e.to_string()))?;
    let paths: Vec<_> = item.map(|i| i.paths.into_iter().filter(|m| !m.missing).map(|m| (m.revision, m.modified, m.probe_fingerprint)).collect()).unwrap_or_default();
    Ok(if paths.is_empty() { Local::Absent } else { Local::Present { paths } })
}

fn decide(c: &CompositionId, pin: &Pin, local: &Local, has_bytes: bool, store: &dyn RevisionStore) -> CompositionDecision {
    let Local::Present { paths } = local else {
        return if has_bytes { CompositionDecision::Add } else { CompositionDecision::RemoteOnly };
    };
    if c.is_external() {
        return CompositionDecision::SameAsLocal;
    }
    match pin {
        Pin::Revision(r) => {
            if paths.iter().any(|(rev, m, _)| rev.as_ref() == Some(r) && *m == ModifiedState::Clean) {
                CompositionDecision::SameAsLocal
            } else if paths.iter().all(|(rev, m, _)| *m == ModifiedState::Clean && rev.as_ref().is_some_and(|x| store.is_newer(c, x, r))) {
                CompositionDecision::LocalNewer
            } else {
                CompositionDecision::Divergent
            }
        }
        Pin::Unversioned(fp) => {
            if paths.iter().any(|(_, _, f)| f == fp) { CompositionDecision::SameAsLocal } else { CompositionDecision::Divergent }
        }
        Pin::Missing => CompositionDecision::Divergent,
    }
}

fn differences(local: &Project, package: &Project) -> Vec<Difference> {
    let mut out = Vec::new();
    if local.name != package.name {
        out.push(Difference::Name);
    }
    if local.profile != package.profile {
        out.push(Difference::Profile);
    }
    if local.fields != package.fields || local.shared_tags != package.shared_tags {
        out.push(Difference::Fields);
    }
    if local.groups != package.groups {
        out.push(Difference::Groups);
    }
    let local_ids: Vec<&OccurrenceId> = local.occurrences.iter().map(|o| &o.id).collect();
    let package_ids: Vec<&OccurrenceId> = package.occurrences.iter().map(|o| &o.id).collect();
    let common_local: Vec<_> = local_ids.iter().filter(|i| package_ids.contains(i)).collect();
    let common_package: Vec<_> = package_ids.iter().filter(|i| local_ids.contains(i)).collect();
    if common_local != common_package {
        out.push(Difference::Order);
    }
    for o in &package.occurrences {
        match local.occurrences.iter().find(|l| l.id == o.id) {
            None => out.push(Difference::OccurrenceAdded(o.id.clone())),
            Some(l) if l.pin != o.pin => out.push(Difference::PinChanged { occurrence: o.id.clone(), local: l.pin.clone(), package: o.pin.clone() }),
            Some(l) if l != o => out.push(Difference::OccurrenceEdited(o.id.clone())),
            Some(_) => {}
        }
    }
    for l in &local.occurrences {
        if !package.occurrences.iter().any(|o| o.id == l.id) {
            out.push(Difference::OccurrenceRemoved(l.id.clone()));
        }
    }
    for v in &package.versions {
        match local.versions.iter().find(|l| l.id == v.id) {
            None => out.push(Difference::NamedVersionAdded(v.id.clone())),
            Some(l) if l != v => out.push(Difference::NamedVersionDiffers(v.id.clone())),
            Some(_) => {}
        }
    }
    for l in &local.versions {
        if !package.versions.iter().any(|v| v.id == l.id) {
            out.push(Difference::NamedVersionRemoved(l.id.clone()));
        }
    }
    out
}

/// Reads and checks a package and compares it with what is here. Nothing is written, and nothing in the package is trusted before it
/// has been checked: names entry by entry, sizes and compression ratio before reading, every score against the index's checksum.
pub fn plan_import(read: impl Read + Seek, cat: &Catalog, existing: &[Project], store: &dyn RevisionStore, limits: &ImportLimits) -> Result<ImportPlan, ImportError> {
    let mut archive = ZipArchive::new(read).map_err(|e| ImportError::NotAPackage(e.to_string()))?;
    if archive.len() > limits.max_entries {
        return Err(ImportError::TooManyEntries);
    }
    // 1. everything the archive's own headers say, before a byte is decompressed
    let mut names: Vec<(usize, String, bool)> = Vec::new();
    let mut seen = HashSet::new();
    let mut declared_total = 0u64;
    for i in 0..archive.len() {
        let f = archive.by_index_raw(i).map_err(|e| ImportError::NotAPackage(e.to_string()))?;
        let name = f.name().map_err(|_| ImportError::UnsafeName("(nome non valido)".into()))?.into_owned();
        check_name(&name)?;
        if f.encrypted() || f.is_symlink() {
            return Err(ImportError::UnsafeName(name));
        }
        if !seen.insert(name.clone()) {
            return Err(ImportError::Corrupt(format!("voce duplicata: {name}")));
        }
        let (size, packed) = (f.size(), f.compressed_size());
        if size > limits.max_entry_bytes {
            return Err(ImportError::TooLarge);
        }
        declared_total = declared_total.saturating_add(size);
        if declared_total > limits.max_total_bytes {
            return Err(ImportError::TooLarge);
        }
        if size > RATIO_FLOOR && size > packed.max(1).saturating_mul(limits.max_ratio as u64) {
            return Err(ImportError::SuspiciousCompression(name));
        }
        names.push((i, name, f.is_dir()));
    }
    let find = |wanted: &str| names.iter().find(|(_, n, d)| n == wanted && !d).map(|(i, _, _)| *i);
    let (Some(index_at), Some(manifest_at)) = (find(INDEX_NAME), find(MANIFEST_NAME)) else {
        return Err(ImportError::NotAPackage("manca package.json o manifest.json: non è un pacchetto .scorep".into()));
    };
    // 2. the index and the manifest
    let index: PackageIndex = serde_json::from_slice(&read_bounded(&mut archive, index_at, MAX_INDEX_BYTES)?).map_err(|e| ImportError::NotAPackage(format!("package.json non valido: {e}")))?;
    if index.format != FORMAT {
        return Err(ImportError::NotAPackage("formato sconosciuto".into()));
    }
    if index.version != VERSION {
        return Err(ImportError::UnsupportedVersion(index.version));
    }
    let manifest = parse_manifest(&read_bounded(&mut archive, manifest_at, MAX_MANIFEST_BYTES as u64)?).map_err(|e| ImportError::Invalid(e.to_string()))?;
    if index.kind == ExportKind::Lightweight && !index.entries.is_empty() {
        return Err(ImportError::Corrupt("un pacchetto leggero non può contenere brani".into()));
    }
    // 3. every score the index lists: its path is derived from its identifiers, its bytes match its checksum
    let mut files: BTreeMap<(String, String), Vec<u8>> = BTreeMap::new();
    let mut listed: HashSet<&str> = HashSet::new();
    let mut unversioned: HashSet<(String, String)> = HashSet::new();
    for e in &index.entries {
        let expected = entry_path(&e.composition, &e.revision).map_err(ImportError::Corrupt)?;
        if e.path != expected {
            return Err(ImportError::Corrupt(format!("percorso incoerente: {}", e.path)));
        }
        if e.unversioned && e.revision != e.fingerprint.0 {
            return Err(ImportError::Corrupt(format!("impronta incoerente: {}", e.path)));
        }
        let key = (e.composition.0.clone(), e.revision.clone());
        if files.contains_key(&key) {
            return Err(ImportError::Corrupt(format!("voce duplicata nell'indice: {}", e.path)));
        }
        let Some((at, _, false)) = names.iter().find(|(_, n, _)| n == &e.path) else {
            return Err(ImportError::Corrupt(format!("manca nel pacchetto: {}", e.path)));
        };
        if archive.by_index_raw(*at).map_err(|x| ImportError::Corrupt(x.to_string()))?.size() != e.size {
            return Err(ImportError::Corrupt(format!("dimensione diversa da quella dichiarata: {}", e.path)));
        }
        let bytes = read_bounded(&mut archive, *at, e.size)?;
        if fingerprint(&bytes) != e.fingerprint {
            return Err(ImportError::Corrupt(format!("contenuto diverso da quello dichiarato: {}", e.path)));
        }
        listed.insert(e.path.as_str());
        if e.unversioned {
            unversioned.insert(key.clone());
        }
        files.insert(key, bytes);
    }
    // 4. what the package did not say it holds is left alone, and said
    let mut ignored: Vec<String> = names.iter().filter(|(_, n, d)| !d && n != INDEX_NAME && n != MANIFEST_NAME && !listed.contains(n.as_str())).map(|(_, n, _)| n.clone()).collect();
    ignored.sort();
    // 5. a complete package carries every pin of its project
    if index.kind == ExportKind::Complete {
        let mut missing: Vec<MissingPinned> = Vec::new();
        for o in &manifest.occurrences {
            let carried = match &o.pin {
                Pin::Revision(r) => files.contains_key(&(o.composition.0.clone(), r.0.clone())) && !unversioned.contains(&(o.composition.0.clone(), r.0.clone())),
                Pin::Unversioned(fp) => unversioned.contains(&(o.composition.0.clone(), fp.0.clone())),
                Pin::Missing => false,
            };
            if !carried && !missing.iter().any(|m| m.composition == o.composition && m.pin == o.pin) {
                missing.push(MissingPinned { composition: o.composition.clone(), pin: o.pin.clone() });
            }
        }
        if !missing.is_empty() {
            missing.sort_by(|a, b| a.composition.0.cmp(&b.composition.0));
            return Err(ImportError::Incomplete(missing));
        }
    }
    // 6. compare with what is here
    let mut compositions: Vec<CompositionPlan> = Vec::new();
    for o in &manifest.occurrences {
        let (revision, is_unversioned) = match &o.pin {
            Pin::Revision(r) => (r.0.clone(), false),
            Pin::Unversioned(fp) => (fp.0.clone(), true),
            Pin::Missing => continue,
        };
        if compositions.iter().any(|c| c.composition == o.composition && c.revision == revision) {
            continue;
        }
        let has_bytes = files.contains_key(&(o.composition.0.clone(), revision.clone()));
        let decision = decide(&o.composition, &o.pin, &local_of(cat, &o.composition)?, has_bytes, store);
        compositions.push(CompositionPlan { composition: o.composition.clone(), revision, unversioned: is_unversioned, decision });
    }
    files.retain(|(c, r), _| compositions.iter().any(|p| &p.composition.0 == c && &p.revision == r && p.decision == CompositionDecision::Add));
    let authorized: BTreeSet<String> = cat.remotes().map_err(|e| ImportError::Catalog(e.to_string()))?.into_iter().filter(|r| r.authorized).map(|r| r.id).collect();
    let unknown_remotes: Vec<String> = manifest.occurrences.iter().filter_map(|o| o.remote.as_ref()).map(|r| r.remote.clone()).filter(|r| !authorized.contains(r)).collect::<BTreeSet<_>>().into_iter().collect();
    let matched = existing.iter().find(|p| p.id == manifest.id);
    if matched.is_none() && project_exists(cat.dir(), &manifest.id) {
        return Err(ImportError::ExistingProjectUnreadable(manifest.id.0.clone()));
    }
    let project = match matched {
        None => ProjectMatch::New,
        Some(local) => ProjectMatch::SameIdentity { differences: differences(local, &manifest) },
    };
    Ok(ImportPlan { kind: index.kind, project, compositions, ignored, unknown_remotes, manifest, existing: matched.cloned(), taken_names: existing.iter().map(|p| p.name.clone()).collect(), files })
}

fn unique_name(name: &str, taken: &[String]) -> String {
    if !taken.iter().any(|t| t == name) {
        return name.to_string();
    }
    (2u32..).map(|n| format!("{name} ({n})")).find(|c| !taken.iter().any(|t| t == c)).expect("a free name exists")
}

fn conflicting_versions(local: &Project, package: &Project) -> Vec<NamedVersionId> {
    package.versions.iter().filter(|v| local.versions.iter().any(|l| l.id == v.id && l != *v)).map(|v| v.id.clone()).collect()
}

/// The project the import will leave behind. Pure: it decides, it does not write.
fn resolve_project(cat: &Catalog, plan: &ImportPlan, choice: Option<ProjectChoice>) -> Result<Project, ImportError> {
    let package = &plan.manifest;
    match (&plan.project, choice) {
        (ProjectMatch::New, Some(_)) => Err(ImportError::ChoiceNotApplicable),
        (ProjectMatch::SameIdentity { .. }, None) => Err(ImportError::ChoiceRequired),
        (ProjectMatch::New, None) => {
            if project_exists(cat.dir(), &package.id) {
                return Err(ImportError::Stale);
            }
            let mut p = package.clone();
            p.name = unique_name(&p.name, &plan.taken_names);
            p.frozen = false;
            Ok(p)
        }
        (ProjectMatch::SameIdentity { .. }, Some(ProjectChoice::ImportAsNew)) => {
            let mut p = package.clone();
            p.id = ProjectId::new();
            while project_exists(cat.dir(), &p.id) {
                p.id = ProjectId::new();
            }
            p.name = unique_name(&p.name, &plan.taken_names);
            p.frozen = false;
            Ok(p)
        }
        (ProjectMatch::SameIdentity { .. }, Some(choice)) => {
            let local = plan.existing.as_ref().ok_or(ImportError::Stale)?;
            if load_project(cat.dir(), &local.id).ok().as_ref() != Some(local) {
                return Err(ImportError::Stale);
            }
            if local.frozen {
                return Err(ImportError::Frozen);
            }
            let clash = conflicting_versions(local, package);
            if !clash.is_empty() {
                return Err(ImportError::NamedVersionConflict(clash));
            }
            let p = if choice == ProjectChoice::Update {
                let mut p = package.clone();
                p.versions.extend(local.versions.iter().filter(|l| !package.versions.iter().any(|v| v.id == l.id)).cloned());
                p
            } else {
                let mut p = local.clone();
                p.groups.extend(package.groups.iter().filter(|g| !local.groups.iter().any(|l| l.id == g.id)).cloned());
                p.occurrences.extend(package.occurrences.iter().filter(|o| !local.occurrences.iter().any(|l| l.id == o.id)).cloned());
                p.versions.extend(package.versions.iter().filter(|v| !local.versions.iter().any(|l| l.id == v.id)).cloned());
                p.shared_tags.extend(package.shared_tags.iter().cloned());
                for (k, v) in &package.fields {
                    p.fields.entry(k.clone()).or_insert_with(|| v.clone());
                }
                p
            };
            Ok(p)
        }
    }
}

/// Carries out a plan. A project with the same identity as one already here needs `choice`; a new project takes none. Scores the
/// plan marked `Add` are written beside nothing that exists: never over a file, never over local content.
pub fn apply_import(cat: &mut Catalog, plan: ImportPlan, choice: Option<ProjectChoice>, dest: &Path, probe: &dyn DocumentProbe) -> Result<ImportResult, ImportError> {
    let project = resolve_project(cat, &plan, choice)?;
    validate(&project).map_err(|e| ImportError::Invalid(e.to_string()))?;
    let mut result = ImportResult { project: project.id.clone(), written: Vec::new(), kept_local: Vec::new(), rejected: Vec::new(), remote_only: Vec::new() };
    let mut plan = plan;
    let adds: Vec<CompositionPlan> = plan.compositions.iter().filter(|c| c.decision == CompositionDecision::Add).cloned().collect();
    if !adds.is_empty() {
        if !dest.is_absolute() {
            return Err(ImportError::BadDestination);
        }
        std::fs::create_dir_all(dest).map_err(|e| ImportError::Io(format!("{}: {e}", dest.display())))?;
    }
    let dest = if adds.is_empty() { dest.to_path_buf() } else { std::fs::canonicalize(dest).map_err(|e| ImportError::Io(e.to_string()))? };
    for c in &adds {
        let bytes = plan.files.remove(&(c.composition.0.clone(), c.revision.clone())).ok_or_else(|| ImportError::Corrupt("brano mancante nel piano".into()))?;
        match write_score(cat, probe, &dest, c, &bytes) {
            Ok(path) => result.written.push(path),
            Err(why) => result.rejected.push((c.composition.clone(), why)),
        }
    }
    for c in &plan.compositions {
        match c.decision {
            CompositionDecision::LocalNewer | CompositionDecision::Divergent => result.kept_local.push((c.composition.clone(), c.decision)),
            CompositionDecision::RemoteOnly => {
                let remote = project.occurrences.iter().find(|o| o.composition == c.composition).and_then(|o| o.remote.as_ref().map(|r| (o.title.clone(), r.clone())));
                let key = key_of(&c.composition);
                let existing = cat.item_by_key(&key).map_err(|e| ImportError::Catalog(e.to_string()))?;
                match (existing, remote, &key) {
                    (Some(item), _, _) if item.availability == Availability::RemoteOnly => result.remote_only.push(c.composition.clone()),
                    (None, Some((title, _)), ItemKey::Native(_)) => {
                        let meta = IndexedMeta { title: title.unwrap_or_else(|| c.composition.0.clone()), ..Default::default() };
                        let mut item = Item::new(key, meta);
                        item.availability = Availability::RemoteOnly;
                        cat.upsert_item(item).map_err(|e| ImportError::Catalog(e.to_string()))?;
                        result.remote_only.push(c.composition.clone());
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
    save_project(cat.dir(), &project).map_err(|e| ImportError::Io(e.to_string()))?;
    let mut members = Vec::new();
    for o in &project.occurrences {
        if let Some(item) = cat.item_by_key(&key_of(&o.composition)).map_err(|e| ImportError::Catalog(e.to_string()))? {
            if !members.contains(&item.id) {
                members.push(item.id);
            }
        }
    }
    cat.set_project_members(&project.id.0, &members).map_err(|e| ImportError::Catalog(e.to_string()))?;
    Ok(result)
}

/// The extension an external document is written with: the family the content is recognized as, else a neutral one.
fn external_extension(bytes: &[u8]) -> String {
    match sashimi_formats::detect::detect(bytes, None) {
        sashimi_formats::detect::Detection::Single(c) if !c.family.is_empty() && c.family.len() <= 8 && c.family.chars().all(|ch| ch.is_ascii_alphanumeric()) && !c.family.eq_ignore_ascii_case("score") => c.family.to_ascii_lowercase(),
        _ => "tab".to_string(),
    }
}

/// Writes one score through a hidden part file, checks what it declares about itself, and only then gives it its name and indexes
/// it. A file that does not declare the identity and revision the package attached to it never reaches the library.
fn write_score(cat: &mut Catalog, probe: &dyn DocumentProbe, dest: &Path, c: &CompositionPlan, bytes: &[u8]) -> Result<PathBuf, String> {
    let part = dest.join(format!(".{}.sashimi-part", uuid::Uuid::new_v4().simple()));
    let result = (|| -> Result<PathBuf, String> {
        std::fs::write(&part, bytes).map_err(|e| e.to_string())?;
        let p = probe.probe(&part).map_err(|e| e.to_string())?;
        if p.key != key_of(&c.composition) {
            return Err("il file dichiara un'identità diversa da quella del pacchetto".into());
        }
        // a score exported from a project carries the state of the pinned revision and no history of its own: the package index, whose
        // checksum was verified, says which revision it is. A file that declares a revision must declare that one.
        let mut revision_from_package = false;
        if c.unversioned {
            if p.content.0 != c.revision {
                return Err("il contenuto non corrisponde all'impronta fissata".into());
            }
        } else if p.revision.as_ref().is_some_and(|r| r.0 != c.revision) {
            return Err("il file dichiara una revisione diversa da quella fissata".into());
        } else if p.revision.is_none() && !c.composition.is_external() {
            revision_from_package = true;
        }
        let stem = clean_name(if p.meta.title.is_empty() { &c.composition.0 } else { &p.meta.title });
        // an external document keeps a name that says what it is: read as a `.score` it would be refused
        let ext = if c.composition.is_external() { external_extension(bytes) } else { "score".to_string() };
        let mut taken = HashSet::new();
        for _ in 0..1000 {
            let target = free_name_ext(dest, &stem, &ext, &taken);
            match place_new(&part, &target) {
                Ok(()) => {
                    let added = cat.add_individual(&target, probe).and_then(|_| if revision_from_package { cat.note_revision(&target, &RevisionId(c.revision.clone())) } else { Ok(()) });
                    if let Err(e) = added {
                        let _ = std::fs::remove_file(&target);
                        return Err(e.to_string());
                    }
                    return Ok(target);
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    taken.insert(target);
                }
                Err(e) => return Err(e.to_string()),
            }
        }
        Err("nessun nome libero nella cartella".into())
    })();
    let _ = std::fs::remove_file(&part);
    result
}