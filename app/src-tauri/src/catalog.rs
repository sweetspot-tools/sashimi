//! The library catalog as the interface sees it: commands over `sashimi-library`, the production document probe, the operating-system
//! trash, and file-backed revision services. The catalog lives in the application data folder, never next to the songs.

use sashimi_formats::{MAX_BYTES, fsio, native};
use sashimi_library::backup::{RebuildInput, RebuildPlan, apply_rebuild, latest_valid_backup, plan_rebuild, write_backup};
use sashimi_library::catalog::{Availability, Catalog, CopyRole, DuplicateId, Item, ItemId, RootId};
use sashimi_library::delete::{DeletionReview, LocalFile, OwnerCheck, execute_permanent_delete, review_permanent_delete};
use sashimi_library::duplicates::Classification;
use sashimi_library::identity::{CompositionId, ItemKey, RevisionId, fingerprint};
use sashimi_library::manifest::{list_projects, load_project, recover_projects};
use sashimi_library::open_mode::{OpenMode, Reason, open_mode};
use sashimi_library::probe::{DocumentProbe, ExternalProbe, IndexedMeta, ModifiedState, Probe, ProbeError, read_capped};
use sashimi_library::project::{OccurrenceId, Pin, Project, ProjectId, RemoteRef};
use sashimi_library::quarantine::Trash;
use sashimi_library::remote::{ProjectManifest, RemoteDescriptor, RemoteError, RemoteManifest, RemoteProvider};
use sashimi_library::revisions::{RevisionStore, RevisionSummary};
use sashimi_library::scan::{ScanLimits, scan};
use sashimi_library::scorep::{ExportKind, ImportLimits, ImportPlan, ProjectChoice, RevisionSource, SourceError, apply_import, export_scorep, plan_import};
use sashimi_library::search::Query;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{self, Cursor};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;

/// The catalog, opened the first time something asks for it, and the plans that wait for the user's confirmation.
#[derive(Default)]
pub struct CatalogState {
    catalog: Mutex<Option<Catalog>>,
    import: Mutex<Option<ImportPlan>>,
    rebuild: Mutex<Option<RebuildPlan>>,
    delete: Mutex<Option<DeletionReview>>,
}

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("catalog"))
}

/// Where backups live: beside the catalog folder, not in it, so that losing the catalog does not take the backup with it.
fn safety_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn busy() -> String {
    "La libreria è occupata: riprova tra un momento.".to_string()
}

fn with_catalog<R>(app: &tauri::AppHandle, state: &CatalogState, f: impl FnOnce(&mut Catalog) -> Result<R, String>) -> Result<R, String> {
    // a panic in an earlier call leaves a catalog whose open transaction was rolled back: it is safe to go on with
    let mut guard = state.catalog.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if guard.is_none() {
        *guard = Some(Catalog::open(&data_dir(app)?).map_err(|e| e.to_string())?);
    }
    f(guard.as_mut().expect("opened above"))
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

// ---- documents ----------------------------------------------------------------------------------------------------------------

/// Reads `.score` through the native format and every other extension as an external document.
pub struct AppProbe;

impl DocumentProbe for AppProbe {
    fn probe(&self, path: &Path) -> Result<Probe, ProbeError> {
        if path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("score")) {
            return score_probe(path);
        }
        // any other name: a native document is recognised by what it holds, so a hidden part file of an import reads like the file it
        // becomes; everything else is an external document
        let native = read_bounded(path).is_ok_and(|bytes| native::peek_schema(&bytes).is_some());
        if native { score_probe(path) } else { ExternalProbe.probe(path) }
    }
}

fn read_bounded(path: &Path) -> Result<Vec<u8>, ProbeError> {
    let mut file = File::open(path).map_err(|e| ProbeError::Unreadable(format!("{}: {e}", path.display())))?;
    let bytes = read_capped(&mut file, MAX_BYTES).map_err(|e| ProbeError::Unreadable(format!("{}: {e}", path.display())))?;
    if bytes.len() as u64 > MAX_BYTES { Err(ProbeError::TooLarge) } else { Ok(bytes) }
}

fn score_probe(path: &Path) -> Result<Probe, ProbeError> {
    let bytes = read_bounded(path)?;
    let doc = native::unpack(&bytes).map_err(ProbeError::Unreadable)?;
    let song: serde_json::Value = serde_json::from_str(&doc.current).unwrap_or(serde_json::Value::Null);
    let text = |k: &str| song.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let tracks = song.get("tracks").and_then(|t| t.as_array()).cloned().unwrap_or_default();
    let mut instruments: Vec<String> = tracks.iter().filter_map(|t| t.get("name").and_then(|n| n.as_str())).filter(|n| !n.is_empty()).map(str::to_string).collect();
    instruments.dedup();
    let mut tunings: Vec<String> = tracks.iter().filter_map(|t| t.get("strings").and_then(|s| s.as_array())).filter(|s| !s.is_empty()).map(|s| s.iter().filter_map(|x| x.as_i64()).map(|x| x.to_string()).collect::<Vec<_>>().join(" ")).collect();
    tunings.sort();
    tunings.dedup();
    let head = doc.history.as_ref().and_then(|h| h.head());
    let modified_state = match head {
        Some(e) if e.state_hash == fsio::to_hex(&fsio::fingerprint(doc.current.as_bytes())) => ModifiedState::Clean,
        Some(_) => ModifiedState::Modified,
        None => ModifiedState::Unknown,
    };
    Ok(Probe {
        key: ItemKey::Native(CompositionId(doc.id.clone())),
        revision: head.map(|e| RevisionId(e.id.clone())),
        meta: IndexedMeta { title: text("title"), artist: text("artist"), instruments, tunings, track_count: tracks.len() as u32, ..Default::default() },
        modified_state,
        content: fingerprint(&bytes),
    })
}

/// The operating-system trash. A file sent there can be recovered with the system's own tools.
pub struct OsTrash;

impl Trash for OsTrash {
    fn trash(&self, path: &Path) -> io::Result<()> {
        trash::delete(path).map_err(|e| io::Error::other(e.to_string()))
    }
}

/// No remote layer is wired yet (spec 005): every question to a remote says plainly that there is none.
pub struct NoRemote;

fn no_remote<T>() -> Result<T, RemoteError> {
    Err(RemoteError::Offline("nessun repository remoto è configurato".into()))
}
impl RemoteProvider for NoRemote {
    fn catalog_manifests(&self, _: &RemoteDescriptor) -> Result<Vec<RemoteManifest>, RemoteError> {
        no_remote()
    }
    fn fetch_project(&self, _: &RemoteRef) -> Result<ProjectManifest, RemoteError> {
        no_remote()
    }
    fn fetch_revision(&self, _: &RemoteRef, _: &RevisionId, _: &Path) -> Result<(), RemoteError> {
        no_remote()
    }
    fn create_private_catalog(&self) -> Result<RemoteDescriptor, RemoteError> {
        no_remote()
    }
    fn delete_owned(&self, _: &RemoteRef) -> Result<(), RemoteError> {
        no_remote()
    }
}

/// The bytes of every revision of one composition that its projects pin, read ahead so the catalog is free to change.
pub struct SnapshotSource(std::collections::HashMap<(String, String), Vec<u8>>);

impl SnapshotSource {
    pub fn load(cat: &Catalog, composition: &CompositionId, projects: &[Project]) -> SnapshotSource {
        let source = FileSource(cat);
        let mut held = std::collections::HashMap::new();
        let pins = projects.iter().flat_map(|p| p.occurrences.iter().chain(p.versions.iter().flat_map(|v| v.snapshot.occurrences.iter())));
        for o in pins.filter(|o| o.composition == *composition) {
            if let Pin::Revision(r) = &o.pin
                && let Ok(bytes) = source.bytes(composition, r)
            {
                held.insert((composition.0.clone(), r.0.clone()), bytes);
            }
        }
        SnapshotSource(held)
    }
}

impl RevisionSource for SnapshotSource {
    fn bytes(&self, composition: &CompositionId, revision: &RevisionId) -> Result<Vec<u8>, SourceError> {
        self.0.get(&(composition.0.clone(), revision.0.clone())).cloned().ok_or(SourceError::NotAvailable)
    }
}

/// The history that the local primary file of a composition carries, if it has one.
fn local_doc(cat: &Catalog, composition: &CompositionId) -> Option<native::NativeDoc> {
    let item = cat.item_by_key(&ItemKey::Native(composition.clone())).ok()??;
    let path = item.paths.iter().find(|m| !m.missing && m.role != CopyRole::Backup && m.role != CopyRole::Replica).or_else(|| item.paths.iter().find(|m| !m.missing))?.path.clone();
    let bytes = read_bounded(&path).ok()?;
    native::unpack(&bytes).ok().filter(|d| d.id == composition.0)
}

/// Revision answers taken from the history inside the primary `.score` of each composition.
pub struct FileStore<'a>(pub &'a Catalog);

impl RevisionStore for FileStore<'_> {
    fn latest(&self, composition: &CompositionId) -> Option<RevisionSummary> {
        let doc = local_doc(self.0, composition)?;
        let head = doc.history.as_ref()?.head()?.clone();
        Some(RevisionSummary { revision: RevisionId(head.id), author: Some(head.author).filter(|a| !a.is_empty()), summary: head.name.unwrap_or_default() })
    }
    fn has(&self, composition: &CompositionId, revision: &RevisionId) -> bool {
        local_doc(self.0, composition).and_then(|d| d.history).is_some_and(|h| h.entries().iter().any(|e| e.id == revision.0 && e.local))
    }
    fn is_newer(&self, composition: &CompositionId, candidate: &RevisionId, than: &RevisionId) -> bool {
        let Some(h) = local_doc(self.0, composition).and_then(|d| d.history) else { return false };
        let at = |r: &RevisionId| h.entries().iter().position(|e| e.id == r.0);
        matches!((at(candidate), at(than)), (Some(c), Some(t)) if c > t)
    }
}

/// The bytes of a pinned revision as a self-contained `.score` holding exactly that state and no history.
pub struct FileSource<'a>(pub &'a Catalog);

impl RevisionSource for FileSource<'_> {
    fn bytes(&self, composition: &CompositionId, revision: &RevisionId) -> Result<Vec<u8>, SourceError> {
        let doc = local_doc(self.0, composition).ok_or(SourceError::NotAvailable)?;
        let history = doc.history.as_ref().ok_or(SourceError::NotAvailable)?;
        if !history.entries().iter().any(|e| e.id == revision.0 && e.local) {
            return Err(SourceError::NotAvailable);
        }
        let state = history.state_of(&revision.0).map_err(SourceError::Io)?;
        native::pack(&native::NativeDoc::new(doc.id, state)).map_err(SourceError::Io)
    }
}

// ---- what the interface receives ----------------------------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathDto {
    path: String,
    role: &'static str,
    missing: bool,
    modified: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemDto {
    id: i64,
    key: String,
    native: bool,
    title: String,
    subtitle: String,
    artist: String,
    instruments: Vec<String>,
    tracks: u32,
    /// What downloading would cost, as a remote reported it. Only remote-only items have it.
    estimated_bytes: Option<u64>,
    availability: &'static str,
    stale: bool,
    update_available: bool,
    paths: Vec<PathDto>,
}

fn availability(a: Availability) -> &'static str {
    match a {
        Availability::Local => "local",
        Availability::RemoteOnly => "remoteOnly",
        Availability::Offline => "offline",
        Availability::Unavailable => "unavailable",
    }
}
fn role(r: CopyRole) -> &'static str {
    match r {
        CopyRole::Primary => "primary",
        CopyRole::Replica => "replica",
        CopyRole::Backup => "backup",
        CopyRole::Unclassified => "unclassified",
    }
}
fn modified(m: ModifiedState) -> &'static str {
    match m {
        ModifiedState::Clean => "clean",
        ModifiedState::Modified => "modified",
        ModifiedState::Unknown => "unknown",
    }
}
fn key_text(k: &ItemKey) -> (String, bool) {
    match k {
        ItemKey::Native(c) => (format!("native:{}", c.0), true),
        ItemKey::External(f) => (format!("external:{}", f.0), false),
    }
}

fn item_dto(i: &Item) -> ItemDto {
    let (key, native) = key_text(&i.key);
    ItemDto {
        id: i.id.0,
        key,
        native,
        title: i.meta.title.clone(),
        subtitle: i.meta.subtitle.clone(),
        artist: i.meta.artist.clone(),
        instruments: i.meta.instruments.clone(),
        tracks: i.meta.track_count,
        estimated_bytes: i.meta.estimated_bytes,
        availability: availability(i.availability),
        stale: i.stale,
        update_available: i.update_available,
        paths: i.paths.iter().map(|m| PathDto { path: m.path.to_string_lossy().into_owned(), role: role(m.role), missing: m.missing, modified: modified(m.modified) }).collect(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RootDto {
    id: i64,
    path: String,
    exclusions: Vec<String>,
    recursive: bool,
    online: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchDto {
    total: usize,
    items: Vec<ItemDto>,
}

/// The most items one answer carries: the interface asks again, narrower, for the rest.
const MAX_ANSWER: usize = 2000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyDto {
    path: String,
    role: &'static str,
    revision: Option<String>,
    modified: &'static str,
    mtime: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateDto {
    group: i64,
    composition: String,
    copies: Vec<CopyDto>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanDto {
    added: u64,
    updated: u64,
    unchanged: u64,
    moved: u64,
    repaired: u64,
    duplicates: u64,
    skipped_excluded: u64,
    skipped_removed: u64,
    unreadable: Vec<(String, String)>,
    truncated: bool,
}

#[derive(Serialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AddResult {
    item_id: i64,
    /// The folder the file sits in, when it is not covered by an authorized folder. It is a suggestion; nothing is scanned.
    propose_parent: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum ClassifyArg {
    Primary,
    Replica,
    Backup,
    NewIdentity { provenance: String },
    CompareFirst,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RewriteDto {
    path: String,
    new_id: String,
    provenance: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OccurrenceDto {
    id: String,
    composition: String,
    /// The title the project gives this occurrence, if any.
    title: Option<String>,
    /// The title of the song itself, from the library.
    song_title: Option<String>,
    notes: String,
    pin: String,
    group: Option<String>,
    locked: bool,
    offline: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDto {
    id: String,
    name: String,
    profile: String,
    frozen: bool,
    versioned: bool,
    groups: Vec<(String, String)>,
    occurrences: Vec<OccurrenceDto>,
    named_versions: Vec<(String, String)>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectsDto {
    projects: Vec<ProjectDto>,
    unreadable: Vec<(String, String)>,
}

fn pin_text(p: &Pin) -> String {
    match p {
        Pin::Revision(r) => format!("revision:{}", r.0),
        Pin::Unversioned(f) => format!("unversioned:{}", f.0),
        Pin::Missing => "missing".to_string(),
    }
}

fn project_dto(p: &Project, title_of: &dyn Fn(&CompositionId) -> Option<String>) -> ProjectDto {
    ProjectDto {
        id: p.id.0.clone(),
        name: p.name.clone(),
        profile: p.profile.name.clone(),
        frozen: p.frozen,
        versioned: p.versioned,
        groups: p.groups.iter().map(|g| (g.id.0.clone(), g.name.clone())).collect(),
        occurrences: p.occurrences.iter().map(|o| OccurrenceDto { id: o.id.0.clone(), composition: o.composition.0.clone(), title: o.title.clone(), song_title: title_of(&o.composition), notes: o.notes.clone(), pin: pin_text(&o.pin), group: o.group.as_ref().map(|g| g.0.clone()), locked: o.locked, offline: o.offline }).collect(),
        named_versions: p.versions.iter().map(|v| (v.id.0.clone(), v.name.clone())).collect(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenModeDto {
    /// `primary`, `pinnedReadOnly`, `needsDownload` or `blocked`.
    mode: &'static str,
    path: Option<String>,
    revision: Option<String>,
    reason: Option<String>,
}

fn open_mode_dto(m: OpenMode) -> OpenModeDto {
    match m {
        OpenMode::Primary(p) => OpenModeDto { mode: "primary", path: Some(p.to_string_lossy().into_owned()), revision: None, reason: None },
        OpenMode::PinnedReadOnly { revision } => OpenModeDto { mode: "pinnedReadOnly", path: None, revision: Some(revision.0), reason: None },
        OpenMode::NeedsDownload { pin } => OpenModeDto { mode: "needsDownload", path: None, revision: Some(pin_text(&pin)), reason: None },
        OpenMode::Blocked(r) => OpenModeDto {
            mode: "blocked",
            path: None,
            revision: None,
            reason: Some(match r {
                Reason::Integrity(_) => "integrity",
                Reason::UnresolvedDuplicate => "unresolvedDuplicate",
                Reason::Unavailable => "unavailable",
            }
            .to_string()),
        },
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportDto {
    included: usize,
    notice: Option<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPlanDto {
    kind: &'static str,
    /// `new` or `sameIdentity`.
    project: &'static str,
    differences: Vec<String>,
    compositions: Vec<CompositionDto>,
    ignored: Vec<String>,
    unknown_remotes: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompositionDto {
    composition: String,
    revision: String,
    unversioned: bool,
    decision: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResultDto {
    project: String,
    written: Vec<String>,
    kept_local: Vec<(String, String)>,
    rejected: Vec<(String, String)>,
    remote_only: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RebuildDto {
    items: usize,
    projects: Vec<String>,
    unresolved_duplicates: Vec<String>,
    missing_paths: Vec<String>,
    unreadable: Vec<(String, String)>,
    missing_projects: Vec<String>,
    suggested_roots: Vec<String>,
    unmatched_labels: usize,
    personal_restored: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupDto {
    recovered_projects: usize,
    purged: usize,
}

fn text(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

// ---- the work, apart from the shell ------------------------------------------------------------------------------------------

/// Registers a file the user opened as an individual item. It never scans: the folder is only suggested.
pub fn add_individual_core(cat: &mut Catalog, path: &Path, probe: &dyn DocumentProbe) -> Result<AddResult, String> {
    let id = cat.add_individual(path, probe).map_err(|e| e.to_string())?;
    let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).map(|p| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()));
    let covered = |parent: &Path| cat.roots().map(|roots| roots.iter().any(|r| parent == r.path || (r.recursive && parent.starts_with(&r.path)))).unwrap_or(true);
    Ok(AddResult { item_id: id.0, propose_parent: parent.filter(|p| !covered(p)).map(|p| text(&p)) })
}

pub fn search_core(cat: &Catalog, q: &Query) -> Result<SearchDto, String> {
    let ids = cat.search(q).map_err(|e| e.to_string())?;
    let total = ids.len();
    let mut items = Vec::new();
    for id in ids.into_iter().take(MAX_ANSWER) {
        if let Some(item) = cat.item(id).map_err(|e| e.to_string())? {
            items.push(item_dto(&item));
        }
    }
    Ok(SearchDto { total, items })
}

fn classification(arg: ClassifyArg) -> Classification {
    match arg {
        ClassifyArg::Primary => Classification::Primary,
        ClassifyArg::Replica => Classification::ReadOnlyReplica,
        ClassifyArg::Backup => Classification::UnindexedBackup,
        ClassifyArg::NewIdentity { provenance } => Classification::NewIdentity { provenance: CompositionId(provenance) },
        ClassifyArg::CompareFirst => Classification::CompareFirst,
    }
}

fn parse_project(id: &str) -> Result<ProjectId, String> {
    ProjectId::parse(id).map_err(|e| format!("Identificativo di progetto non valido: {e}"))
}

fn rebuild_dto(plan: &RebuildPlan) -> RebuildDto {
    RebuildDto {
        items: plan.items.len(),
        projects: plan.projects.iter().map(|p| p.0.clone()).collect(),
        unresolved_duplicates: plan.unresolved_duplicates.iter().map(|c| c.0.clone()).collect(),
        missing_paths: plan.missing_paths.iter().map(|p| text(p)).collect(),
        unreadable: plan.unreadable.iter().map(|(p, why)| (text(p), why.clone())).collect(),
        missing_projects: plan.missing_projects.iter().map(|p| p.0.clone()).collect(),
        suggested_roots: plan.suggested_roots.iter().map(|p| text(p)).collect(),
        unmatched_labels: plan.unmatched_labels,
        personal_restored: plan.personal_restored,
    }
}

// ---- commands -----------------------------------------------------------------------------------------------------------------

#[tauri::command(async)]
pub fn catalog_startup(app: tauri::AppHandle, state: tauri::State<CatalogState>) -> Result<StartupDto, String> {
    let dir = data_dir(&app)?;
    with_catalog(&app, &state, |cat| {
        let recovered_projects = recover_projects(&dir).map_err(|e| e.to_string())?;
        cat.reconcile_individuals().map_err(|e| e.to_string())?;
        let purged = cat.purge_due(now()).map_err(|e| e.to_string())?;
        Ok(StartupDto { recovered_projects, purged })
    })
}

#[tauri::command(async)]
pub fn catalog_add_individual(app: tauri::AppHandle, state: tauri::State<CatalogState>, path: PathBuf) -> Result<AddResult, String> {
    with_catalog(&app, &state, |cat| add_individual_core(cat, &path, &AppProbe))
}

#[tauri::command(async)]
pub fn catalog_roots(app: tauri::AppHandle, state: tauri::State<CatalogState>) -> Result<Vec<RootDto>, String> {
    with_catalog(&app, &state, |cat| {
        let roots = cat.roots().map_err(|e| e.to_string())?;
        Ok(roots.into_iter().map(|r| RootDto { id: r.id.0, path: text(&r.path), exclusions: r.exclusions, recursive: r.recursive, online: r.online }).collect())
    })
}

/// Authorizes a folder. Nothing is read from it until `catalog_scan`.
#[tauri::command(async)]
pub fn catalog_authorize_root(app: tauri::AppHandle, state: tauri::State<CatalogState>, path: PathBuf) -> Result<i64, String> {
    with_catalog(&app, &state, |cat| cat.authorize_root(&path).map(|r| r.0).map_err(|e| e.to_string()))
}

#[tauri::command(async)]
pub fn catalog_scan(app: tauri::AppHandle, state: tauri::State<CatalogState>, root_id: i64) -> Result<ScanDto, String> {
    with_catalog(&app, &state, |cat| {
        let r = scan(cat, RootId(root_id), &AppProbe, &ScanLimits::default()).map_err(|e| e.to_string())?;
        Ok(ScanDto { added: r.added, updated: r.updated, unchanged: r.unchanged, moved: r.moved, repaired: r.repaired, duplicates: r.duplicates, skipped_excluded: r.skipped_excluded, skipped_removed: r.skipped_removed, unreadable: r.unreadable.iter().map(|(p, why)| (text(p), why.clone())).collect(), truncated: r.truncated })
    })
}

#[tauri::command(async)]
pub fn catalog_search(app: tauri::AppHandle, state: tauri::State<CatalogState>, query: Query) -> Result<SearchDto, String> {
    with_catalog(&app, &state, |cat| search_core(cat, &query))
}

#[tauri::command(async)]
pub fn catalog_duplicates(app: tauri::AppHandle, state: tauri::State<CatalogState>) -> Result<Vec<DuplicateDto>, String> {
    with_catalog(&app, &state, |cat| {
        let groups = cat.duplicates().map_err(|e| e.to_string())?;
        Ok(groups.into_iter().map(|g| DuplicateDto { group: g.id.0.0, composition: g.composition.0, copies: g.copies.into_iter().map(|c| CopyDto { path: text(&c.path), role: role(c.role), revision: c.revision.map(|r| r.0), modified: modified(c.modified_state), mtime: c.mtime }).collect() }).collect())
    })
}

#[tauri::command(async)]
pub fn catalog_classify(app: tauri::AppHandle, state: tauri::State<CatalogState>, group: i64, path: PathBuf, how: ClassifyArg) -> Result<Option<RewriteDto>, String> {
    with_catalog(&app, &state, |cat| {
        let pending = cat.classify(DuplicateId(ItemId(group)), &path, classification(how)).map_err(|e| e.to_string())?;
        Ok(pending.map(|p| RewriteDto { path: text(&p.path), new_id: p.new_id.0, provenance: p.provenance.0 }))
    })
}

/// Sends the local primary file to the operating-system trash. The item, its remote reference and its projects stay.
#[tauri::command(async)]
pub fn catalog_delete_local(app: tauri::AppHandle, state: tauri::State<CatalogState>, item_id: i64) -> Result<(), String> {
    with_catalog(&app, &state, |cat| cat.delete_local_primary(ItemId(item_id), &OsTrash).map_err(|e| e.to_string()))
}

/// Removes a download kept for offline use through the trash. The remote reference stays and the item becomes remote-only.
#[tauri::command(async)]
pub fn catalog_remove_offline(app: tauri::AppHandle, state: tauri::State<CatalogState>, item_id: i64) -> Result<(), String> {
    with_catalog(&app, &state, |cat| cat.remove_offline(ItemId(item_id), &OsTrash).map_err(|e| e.to_string()))
}

/// Takes an item out of the library. Its file stays where it is; the record waits in quarantine.
#[tauri::command(async)]
pub fn catalog_remove(app: tauri::AppHandle, state: tauri::State<CatalogState>, item_id: i64) -> Result<(), String> {
    with_catalog(&app, &state, |cat| cat.remove_from_library(ItemId(item_id), now()).map_err(|e| e.to_string()))
}

#[tauri::command(async)]
pub fn catalog_restore(app: tauri::AppHandle, state: tauri::State<CatalogState>, item_id: i64) -> Result<(), String> {
    with_catalog(&app, &state, |cat| cat.restore(ItemId(item_id)).map_err(|e| e.to_string()))
}

#[tauri::command(async)]
pub fn project_list(app: tauri::AppHandle, state: tauri::State<CatalogState>) -> Result<ProjectsDto, String> {
    let dir = data_dir(&app)?;
    with_catalog(&app, &state, |cat| {
        let listing = list_projects(&dir).map_err(|e| e.to_string())?;
        let title_of = |c: &CompositionId| cat.item_by_key(&ItemKey::Native(c.clone())).ok().flatten().map(|i| i.meta.title).filter(|t| !t.is_empty());
        Ok(ProjectsDto { projects: listing.projects.iter().map(|p| project_dto(p, &title_of)).collect(), unreadable: listing.unreadable.into_iter().map(|(name, why)| (name, why.to_string())).collect() })
    })
}

#[tauri::command(async)]
pub fn project_open_mode(app: tauri::AppHandle, state: tauri::State<CatalogState>, project: String, occurrence: String) -> Result<OpenModeDto, String> {
    let dir = data_dir(&app)?;
    with_catalog(&app, &state, |cat| {
        let project = load_project(&dir, &parse_project(&project)?).map_err(|e| e.to_string())?;
        let id = OccurrenceId::parse(&occurrence).map_err(|e| format!("Identificativo di occorrenza non valido: {e}"))?;
        Ok(open_mode_dto(open_mode(&project, &id, cat, &FileStore(cat))))
    })
}

/// Writes a `.scorep` package of a project. The file appears whole or not at all.
#[tauri::command(async)]
pub fn scorep_export(app: tauri::AppHandle, state: tauri::State<CatalogState>, project: String, kind: ExportKind, path: PathBuf) -> Result<ExportDto, String> {
    let dir = data_dir(&app)?;
    with_catalog(&app, &state, |cat| {
        let project = load_project(&dir, &parse_project(&project)?).map_err(|e| e.to_string())?;
        let mut out = Cursor::new(Vec::new());
        let report = export_scorep(&project, kind, &FileSource(cat), &mut out).map_err(|e| e.to_string())?;
        sashimi_library::atomic::atomic_write(&path, out.get_ref()).map_err(|e| format!("Non riesco a scrivere il pacchetto: {e}."))?;
        Ok(ExportDto { included: report.included.len(), notice: report.notice })
    })
}

/// Reads a package and says what importing would do. Nothing is written; `scorep_apply_import` carries the plan out.
#[tauri::command(async)]
pub fn scorep_plan_import(app: tauri::AppHandle, state: tauri::State<CatalogState>, path: PathBuf) -> Result<ImportPlanDto, String> {
    let dir = data_dir(&app)?;
    let plan = with_catalog(&app, &state, |cat| {
        let existing = list_projects(&dir).map_err(|e| e.to_string())?.projects;
        let file = File::open(&path).map_err(|e| format!("Non riesco ad aprire il pacchetto: {e}."))?;
        plan_import(file, cat, &existing, &FileStore(cat), &ImportLimits::default()).map_err(|e| e.to_string())
    })?;
    let dto = ImportPlanDto {
        kind: match plan.kind {
            ExportKind::Complete => "complete",
            ExportKind::Lightweight => "lightweight",
        },
        project: match plan.project {
            sashimi_library::scorep::ProjectMatch::New => "new",
            sashimi_library::scorep::ProjectMatch::SameIdentity { .. } => "sameIdentity",
        },
        differences: match &plan.project {
            sashimi_library::scorep::ProjectMatch::SameIdentity { differences } => differences.iter().map(|d| format!("{d:?}")).collect(),
            _ => Vec::new(),
        },
        compositions: plan.compositions.iter().map(|c| CompositionDto { composition: c.composition.0.clone(), revision: c.revision.clone(), unversioned: c.unversioned, decision: format!("{:?}", c.decision) }).collect(),
        ignored: plan.ignored.clone(),
        unknown_remotes: plan.unknown_remotes.clone(),
    };
    *state.import.lock().map_err(|_| busy())? = Some(plan);
    Ok(dto)
}

#[tauri::command(async)]
pub fn scorep_apply_import(app: tauri::AppHandle, state: tauri::State<CatalogState>, choice: Option<String>, destination: PathBuf) -> Result<ImportResultDto, String> {
    let choice = match choice.as_deref() {
        None => None,
        Some("update") => Some(ProjectChoice::Update),
        Some("reconcile") => Some(ProjectChoice::Reconcile),
        Some("importAsNew") => Some(ProjectChoice::ImportAsNew),
        Some(other) => return Err(format!("Scelta non riconosciuta: {other}.")),
    };
    let plan = state.import.lock().map_err(|_| busy())?.take().ok_or("Non c'è un'importazione in attesa: leggi di nuovo il pacchetto.")?;
    with_catalog(&app, &state, |cat| {
        let r = apply_import(cat, plan, choice, &destination, &AppProbe).map_err(|e| e.to_string())?;
        Ok(ImportResultDto { project: r.project.0, written: r.written.iter().map(|p| text(p)).collect(), kept_local: r.kept_local.into_iter().map(|(c, d)| (c.0, format!("{d:?}"))).collect(), rejected: r.rejected.into_iter().map(|(c, why)| (c.0, why)).collect(), remote_only: r.remote_only.into_iter().map(|c| c.0).collect() })
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedVersionDto {
    project: String,
    project_name: String,
    version: String,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewDto {
    composition: String,
    projects: Vec<(String, String, usize)>,
    named_versions: Vec<NamedVersionDto>,
    backup_offered: bool,
    notice: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteDto {
    projects_updated: Vec<String>,
    remote_deleted: usize,
    backup: Option<String>,
    /// `none`, `trashed` or `left`.
    local_file: &'static str,
    local_note: Option<String>,
}

/// The library can only vouch for a composition whose primary file is here; the remote enforces ownership of its own history.
struct AppOwner<'a>(&'a Catalog);
impl OwnerCheck for AppOwner<'_> {
    fn is_owner(&self, c: &CompositionId) -> bool {
        matches!(self.0.item_by_key(&ItemKey::Native(c.clone())), Ok(Some(i)) if matches!(i.availability, Availability::Local | Availability::Offline))
    }
}

/// The first step of a permanent deletion: what it would touch. Nothing is changed.
#[tauri::command(async)]
pub fn catalog_review_delete(app: tauri::AppHandle, state: tauri::State<CatalogState>, composition: String) -> Result<ReviewDto, String> {
    let dir = data_dir(&app)?;
    let review = with_catalog(&app, &state, |cat| {
        let projects = list_projects(&dir).map_err(|e| e.to_string())?.projects;
        review_permanent_delete(cat, &projects, &AppOwner(cat), &CompositionId(composition)).map_err(|e| e.to_string())
    })?;
    let projects = list_projects(&dir).map_err(|e| e.to_string())?.projects;
    let name_of = |id: &ProjectId| projects.iter().find(|p| p.id == *id).map(|p| p.name.clone()).unwrap_or_default();
    let version_name = |pid: &ProjectId, vid: &sashimi_library::project::NamedVersionId| projects.iter().find(|p| p.id == *pid).and_then(|p| p.versions.iter().find(|v| v.id == *vid)).map(|v| v.name.clone()).unwrap_or_default();
    let dto = ReviewDto {
        composition: review.composition().0.clone(),
        projects: review.projects.iter().map(|p| (p.id.0.clone(), p.name.clone(), p.occurrences)).collect(),
        named_versions: review.named_versions.iter().map(|(p, v)| NamedVersionDto { project: p.0.clone(), project_name: name_of(p), version: v.0.clone(), name: version_name(p, v) }).collect(),
        backup_offered: review.backup_offered,
        notice: review.notice,
    };
    *state.delete.lock().map_err(|_| busy())? = Some(review);
    Ok(dto)
}

/// The last step, after the user read the review and confirmed. With `backup`, a complete package is written first, in the
/// application's own folder. The remote history is deleted only if the remote can be reached; otherwise nothing changes.
#[tauri::command(async)]
pub fn catalog_execute_delete(app: tauri::AppHandle, state: tauri::State<CatalogState>, confirmed: bool, backup: bool) -> Result<DeleteDto, String> {
    let dir = data_dir(&app)?;
    let review = state.delete.lock().map_err(|_| busy())?.take().ok_or("Non c'è una revisione in attesa: preparala di nuovo.")?;
    with_catalog(&app, &state, |cat| {
        let mut projects = list_projects(&dir).map_err(|e| e.to_string())?.projects;
        let name: String = review.composition().0.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).take(64).collect();
        let target = if backup { Some(safety_dir(&app)?.join("deleted").join(format!("{name}-{}.scorep", now()))) } else { None };
        if let Some(t) = &target {
            std::fs::create_dir_all(t.parent().expect("has a parent")).map_err(|e| format!("Non riesco a preparare la cartella delle copie: {e}."))?;
        }
        let snapshot = SnapshotSource::load(cat, review.composition(), &projects);
        let report = execute_permanent_delete(cat, &mut projects, review, confirmed, target.as_deref(), &NoRemote, &snapshot, &OsTrash).map_err(|e| e.to_string())?;
        let (local_file, local_note) = match report.local_file {
            LocalFile::None => ("none", None),
            LocalFile::Trashed(_) => ("trashed", None),
            LocalFile::Left(p, why) => ("left", Some(format!("{}: {why}", text(&p)))),
        };
        Ok(DeleteDto { projects_updated: report.projects_updated.iter().map(|p| p.0.clone()).collect(), remote_deleted: report.remote_deleted.len(), backup: report.backup.map(|p| text(&p)), local_file, local_note })
    })
}

/// The saved queries: personal, local, never part of a project.
#[tauri::command(async)]
pub fn catalog_collections(app: tauri::AppHandle, state: tauri::State<CatalogState>) -> Result<Vec<(String, Query)>, String> {
    with_catalog(&app, &state, |cat| Ok(cat.collections().map_err(|e| e.to_string())?.into_iter().map(|c| (c.name, c.query)).collect()))
}

/// Writes the lightweight backup of structure and preferences. Never a score, never a credential.
#[tauri::command(async)]
pub fn backup_write(app: tauri::AppHandle, state: tauri::State<CatalogState>) -> Result<String, String> {
    let dir = safety_dir(&app)?.join("backup");
    with_catalog(&app, &state, |cat| {
        write_backup(cat, &dir).map_err(|e| e.to_string())?;
        Ok(text(&dir))
    })
}

/// Works out a rebuild from the folders and files the user named and the latest valid backup. Writes nothing.
#[tauri::command(async)]
pub fn rebuild_plan(app: tauri::AppHandle, state: tauri::State<CatalogState>, roots: Vec<PathBuf>, individuals: Vec<PathBuf>) -> Result<RebuildDto, String> {
    let data = data_dir(&app)?;
    let backup = latest_valid_backup(&safety_dir(&app)?.join("backup"));
    let plan = plan_rebuild(&RebuildInput { roots, individuals, remotes: Vec::new() }, &data, &NoRemote, backup.as_ref(), &AppProbe);
    let dto = rebuild_dto(&plan);
    *state.rebuild.lock().map_err(|_| busy())? = Some(plan);
    Ok(dto)
}

/// Carries out the plan the user reviewed. A catalog that already holds something refuses it.
#[tauri::command(async)]
pub fn rebuild_apply(app: tauri::AppHandle, state: tauri::State<CatalogState>) -> Result<usize, String> {
    let plan = state.rebuild.lock().map_err(|_| busy())?.take().ok_or("Non c'è una ricostruzione in attesa: preparala di nuovo.")?;
    with_catalog(&app, &state, |cat| apply_rebuild(cat, plan).map(|r| r.items).map_err(|e| e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sashimi_formats::native::{NativeDoc, pack};

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("sashimi-app-catalog-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }
    fn write_score(path: &Path, id: &str, title: &str) {
        let state = format!(r#"{{"title":"{title}","artist":"Band","bars":[],"tracks":[{{"name":"Guitar","strings":[64,59,55,50,45,40]}}]}}"#);
        std::fs::write(path, pack(&NativeDoc::new(id, state)).unwrap()).unwrap();
    }

    /// A project with one versioned song goes out as a complete package and comes back into an empty catalog, with the production
    /// probe, history store and revision source: the fakes the library tests use cannot show a gap between these three.
    #[test]
    fn a_complete_package_made_here_opens_here() {
        use sashimi_formats::history::{Incoming, KindName};
        use sashimi_formats::native::save_score_versioned;
        use sashimi_library::manifest::load_project;
        use sashimi_library::open_mode::{OpenMode, open_mode};
        use sashimi_library::project::{Occurrence, Pin, Project};
        use sashimi_library::scorep::{ExportKind, ImportLimits, apply_import, export_scorep, plan_import};
        let state = r#"{"title":"Song A","artist":"Band","bars":[],"tracks":[]}"#.to_string();
        let rev = Incoming { id: Some("app-1".into()), kind: KindName::Named, name: Some("first".into()), description: None, important: false, offline_pinned: false, session_ms: None, email: None, author: "Ada".into(), at: 1000, state: state.clone() };
        let songs = dir("rt-songs");
        let file = songs.join("a.score");
        let (saved, kept) = save_score_versioned(&file, None, &state, &[], None, &[rev]).unwrap();
        let pinned = RevisionId(kept[0].clone().expect("a revision was kept"));
        let mut here = Catalog::open(&dir("rt-here")).unwrap();
        add_individual_core(&mut here, &file, &AppProbe).unwrap();
        let mut project = Project::new("Gig");
        project.add_occurrence(Occurrence::new(CompositionId(saved.identity.clone()), Pin::Revision(pinned.clone())));
        let mut out = std::io::Cursor::new(Vec::new());
        export_scorep(&project, ExportKind::Complete, &FileSource(&here), &mut out).unwrap();

        let mut there = Catalog::open(&dir("rt-there")).unwrap();
        let lib = dir("rt-lib");
        let plan = plan_import(std::io::Cursor::new(out.into_inner()), &there, &[], &FileStore(&there), &ImportLimits::default()).unwrap();
        let result = apply_import(&mut there, plan, None, &lib, &AppProbe).unwrap();
        assert_eq!((result.written.len(), result.rejected.len()), (1, 0), "{:?}", result.rejected);
        let imported = load_project(there.dir(), &result.project).unwrap();
        let id = imported.occurrences[0].id.clone();
        assert!(matches!(open_mode(&imported, &id, &there, &FileStore(&there)), OpenMode::Primary(_)), "{:?}", open_mode(&imported, &id, &there, &FileStore(&there)));
    }

    #[test]
    fn add_individual_does_not_scan_parent() {
        let songs = dir("songs");
        write_score(&songs.join("a.score"), "id-a", "Song A");
        write_score(&songs.join("b.score"), "id-b", "Song B");
        let mut cat = Catalog::open(&dir("data-1")).unwrap();
        let r = add_individual_core(&mut cat, &songs.join("a.score"), &AppProbe).unwrap();
        assert_eq!(r.propose_parent, Some(text(&songs)));
        assert_eq!(cat.item_count().unwrap(), 1, "the neighbour was not indexed");
        assert!(cat.roots().unwrap().is_empty(), "nothing was authorized");
        assert!(cat.item_by_key(&ItemKey::Native(CompositionId("id-b".into()))).unwrap().is_none());
        let item = cat.item_by_key(&ItemKey::Native(CompositionId("id-a".into()))).unwrap().unwrap();
        assert_eq!((item.meta.title.as_str(), item.meta.artist.as_str(), item.meta.track_count), ("Song A", "Band", 1));
    }

    #[test]
    fn a_folder_that_is_already_authorized_is_not_proposed() {
        let songs = dir("covered");
        write_score(&songs.join("a.score"), "id-a", "Song A");
        let nested = songs.join("deeper");
        std::fs::create_dir_all(&nested).unwrap();
        write_score(&nested.join("n.score"), "id-n", "Nested");
        let mut cat = Catalog::open(&dir("data-2")).unwrap();
        cat.authorize_root(&songs).unwrap();
        assert_eq!(add_individual_core(&mut cat, &songs.join("a.score"), &AppProbe).unwrap().propose_parent, None);
        assert_eq!(add_individual_core(&mut cat, &nested.join("n.score"), &AppProbe).unwrap().propose_parent, None, "a recursive root covers its subfolders");
        // a root that does not look into subfolders does not cover them
        let flat = dir("flat");
        let below = flat.join("below");
        std::fs::create_dir_all(&below).unwrap();
        write_score(&below.join("b.score"), "id-b2", "Below");
        write_score(&flat.join("t.score"), "id-t", "Top");
        let id = cat.authorize_root(&flat).unwrap();
        cat.set_recursive(id, false).unwrap();
        assert_eq!(add_individual_core(&mut cat, &flat.join("t.score"), &AppProbe).unwrap().propose_parent, None);
        assert_eq!(add_individual_core(&mut cat, &below.join("b.score"), &AppProbe).unwrap().propose_parent, Some(text(&below)));
        // a folder beside it is not covered
        let other = dir("elsewhere");
        write_score(&other.join("o.score"), "id-o", "Other");
        assert_eq!(add_individual_core(&mut cat, &other.join("o.score"), &AppProbe).unwrap().propose_parent, Some(text(&other)));
    }

    #[test]
    fn a_file_that_cannot_be_read_is_reported_and_adds_nothing() {
        let d = dir("broken");
        std::fs::write(d.join("broken.score"), b"not a score").unwrap();
        let mut cat = Catalog::open(&dir("data-3")).unwrap();
        assert!(add_individual_core(&mut cat, &d.join("broken.score"), &AppProbe).is_err());
        assert_eq!(cat.item_count().unwrap(), 0);
    }

    #[test]
    fn the_score_probe_reads_identity_history_and_modification() {
        use sashimi_formats::history::{History, Kind};
        let d = dir("probe");
        let mut doc = NativeDoc::new("id-h", r#"{"title":"One","artist":"","bars":[],"tracks":[]}"#);
        doc.history = Some(History::empty(false));
        let first = doc.commit(Kind::Automatic).unwrap().unwrap();
        std::fs::write(d.join("clean.score"), pack(&doc).unwrap()).unwrap();
        let p = AppProbe.probe(&d.join("clean.score")).unwrap();
        assert_eq!(p.key, ItemKey::Native(CompositionId("id-h".into())));
        assert_eq!(p.revision, Some(RevisionId(first)));
        assert_eq!(p.modified_state, ModifiedState::Clean);
        doc.current = r#"{"title":"Two","artist":"","bars":[],"tracks":[]}"#.to_string();
        std::fs::write(d.join("edited.score"), pack(&doc).unwrap()).unwrap();
        assert_eq!(AppProbe.probe(&d.join("edited.score")).unwrap().modified_state, ModifiedState::Modified);
        write_score(&d.join("plain.score"), "id-p", "Plain");
        let plain = AppProbe.probe(&d.join("plain.score")).unwrap();
        assert_eq!((plain.revision, plain.modified_state), (None, ModifiedState::Unknown));
        assert_ne!(AppProbe.probe(&d.join("clean.score")).unwrap().content, AppProbe.probe(&d.join("edited.score")).unwrap().content);
    }

    #[test]
    fn a_pinned_revision_is_served_from_the_file_history_exactly() {
        use sashimi_formats::history::{History, Kind};
        let d = dir("source");
        let mut doc = NativeDoc::new("id-r", r#"{"title":"First","artist":"","bars":[],"tracks":[]}"#);
        doc.history = Some(History::empty(false));
        let first = doc.commit(Kind::Automatic).unwrap().unwrap();
        doc.current = r#"{"title":"Second","artist":"","bars":[],"tracks":[]}"#.to_string();
        let second = doc.commit(Kind::Automatic).unwrap().unwrap();
        std::fs::write(d.join("r.score"), pack(&doc).unwrap()).unwrap();
        let mut cat = Catalog::open(&dir("data-4")).unwrap();
        cat.add_individual(&d.join("r.score"), &AppProbe).unwrap();
        let (c, store, source) = (CompositionId("id-r".into()), FileStore(&cat), FileSource(&cat));
        assert_eq!(store.latest(&c).unwrap().revision, RevisionId(second.clone()));
        assert!(store.has(&c, &RevisionId(first.clone())) && !store.has(&c, &RevisionId("0".repeat(40))));
        assert!(store.is_newer(&c, &RevisionId(second.clone()), &RevisionId(first.clone())));
        assert!(!store.is_newer(&c, &RevisionId(first.clone()), &RevisionId(second)));
        let bytes = source.bytes(&c, &RevisionId(first.clone())).unwrap();
        let back = native::unpack(&bytes).unwrap();
        assert_eq!((back.id.as_str(), back.current.as_str(), back.history.is_none()), ("id-r", r#"{"title":"First","artist":"","bars":[],"tracks":[]}"#, true));
        assert_eq!(source.bytes(&c, &RevisionId("0".repeat(40))), Err(SourceError::NotAvailable));
        assert_eq!(source.bytes(&CompositionId("nope".into()), &RevisionId(first)), Err(SourceError::NotAvailable));
    }

    #[test]
    fn a_file_over_the_size_limit_is_refused_before_it_is_parsed() {
        let d = dir("huge");
        let f = File::create(d.join("huge.score")).unwrap();
        f.set_len(MAX_BYTES + 1).unwrap();
        assert_eq!(AppProbe.probe(&d.join("huge.score")).unwrap_err(), ProbeError::TooLarge);
        let f = File::create(d.join("huge.gp")).unwrap();
        f.set_len(MAX_BYTES + 1).unwrap();
        assert!(AppProbe.probe(&d.join("huge.gp")).is_err());
    }

    #[test]
    fn only_a_composition_with_its_file_here_can_be_reviewed_for_deletion() {
        use sashimi_library::project::Occurrence;
        let d = dir("owner");
        write_score(&d.join("mine.score"), "id-mine", "Mine");
        let mut cat = Catalog::open(&dir("data-6")).unwrap();
        cat.add_individual(&d.join("mine.score"), &AppProbe).unwrap();
        let mut remote_only = Item::new(ItemKey::Native(CompositionId("id-far".into())), IndexedMeta { title: "Far".into(), ..Default::default() });
        remote_only.availability = Availability::RemoteOnly;
        cat.upsert_item(remote_only).unwrap();
        let owner = AppOwner(&cat);
        assert!(owner.is_owner(&CompositionId("id-mine".into())));
        assert!(!owner.is_owner(&CompositionId("id-far".into())), "a song that is only remote is not the library's to delete");
        assert!(!owner.is_owner(&CompositionId("unknown".into())));
        let mut project = Project::new("P");
        project.add_occurrence(Occurrence::new(CompositionId("id-mine".into()), Pin::Missing));
        let review = review_permanent_delete(&cat, &[project], &owner, &CompositionId("id-mine".into())).unwrap();
        assert_eq!(review.projects.len(), 1);
    }

    #[test]
    fn the_pins_read_ahead_for_a_backup_are_only_this_compositions_and_only_real() {
        use sashimi_formats::history::{History, Kind};
        use sashimi_library::project::Occurrence;
        let d = dir("snapshot");
        let mut doc = NativeDoc::new("id-s", r#"{"title":"First","artist":"","bars":[],"tracks":[]}"#);
        doc.history = Some(History::empty(false));
        let first = doc.commit(Kind::Automatic).unwrap().unwrap();
        std::fs::write(d.join("s.score"), pack(&doc).unwrap()).unwrap();
        let mut cat = Catalog::open(&dir("data-7")).unwrap();
        cat.add_individual(&d.join("s.score"), &AppProbe).unwrap();
        let c = CompositionId("id-s".into());
        let mut p = Project::new("P");
        p.add_occurrence(Occurrence::new(c.clone(), Pin::Revision(RevisionId(first.clone()))));
        p.add_occurrence(Occurrence::new(c.clone(), Pin::Revision(RevisionId("0".repeat(40)))));
        p.add_occurrence(Occurrence::new(CompositionId("other".into()), Pin::Revision(RevisionId(first.clone()))));
        let snap = SnapshotSource::load(&cat, &c, &[p]);
        assert!(snap.bytes(&c, &RevisionId(first.clone())).is_ok());
        assert_eq!(snap.bytes(&c, &RevisionId("0".repeat(40))), Err(SourceError::NotAvailable));
        assert_eq!(snap.bytes(&CompositionId("other".into()), &RevisionId(first)), Err(SourceError::NotAvailable));
    }

    #[test]
    fn with_no_remote_layer_every_question_to_a_remote_says_so() {
        let r = NoRemote.fetch_project(&RemoteRef { remote: "x".into(), path: "p".into() });
        assert!(matches!(r, Err(RemoteError::Offline(_))));
        assert!(matches!(NoRemote.delete_owned(&RemoteRef { remote: "x".into(), path: "p".into() }), Err(RemoteError::Offline(_))));
    }

    #[test]
    fn search_is_capped_but_counts_everything() {
        let songs = dir("many");
        for i in 0..3 {
            write_score(&songs.join(format!("s{i}.score")), &format!("id-{i}"), &format!("Song {i}"));
        }
        let mut cat = Catalog::open(&dir("data-5")).unwrap();
        for i in 0..3 {
            add_individual_core(&mut cat, &songs.join(format!("s{i}.score")), &AppProbe).unwrap();
        }
        let all = search_core(&cat, &Query::default()).unwrap();
        assert_eq!((all.total, all.items.len()), (3, 3));
        assert_eq!(all.items[0].availability, "local");
        let one = search_core(&cat, &Query { text: Some("Song 1".into()), ..Default::default() }).unwrap();
        assert_eq!(one.total, 1);
    }
}
