//! A lightweight backup of what the catalog cannot be rebuilt without, and a rebuild that is worked out before anything is written.
//!
//! The backup holds structure and preferences: the identities of the projects, the user's profile templates, personal labels, saved
//! queries, path preferences, the folders that were authorized and the non-secret descriptors of remotes. It never holds the search
//! index, item metadata, file paths of items, a project's content or any credential: those come back from the files, the projects
//! and the remotes themselves.

use crate::atomic::atomic_write;
use crate::catalog::{Catalog, CatalogError, Item, ItemId, PersonalState, RootId, path_bytes, path_from};
use crate::identity::{CompositionId, ItemKey};
use crate::manifest::{ManifestError, list_projects, save_project, validate};
use crate::materialize::Destinations;
use crate::probe::{DocumentProbe, IndexedMeta};
use crate::profile::{ProfileDef, validate_profile};
use crate::project::{OccurrenceId, Project, ProjectId, RemoteRef};
use crate::remote::{ManifestKind, MemberMeta, RemoteDescriptor, RemoteError, RemoteProvider};
use crate::scan::{ScanLimits, scan};
use crate::search::DynamicCollection;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

pub const BACKUP_SCHEMA: u32 = 1;
pub const LATEST: &str = "catalog-backup.json";
pub const PREVIOUS: &str = "catalog-backup.previous.json";
/// A backup is small; a file far beyond that is not one.
const MAX_BACKUP_BYTES: u64 = 16 * 1024 * 1024;
const MAX_LIST: usize = 100_000;

mod bytes_path {
    use super::{path_bytes, path_from};
    use serde::{Deserialize, Deserializer, Serialize, Serializer};
    use std::path::{Path, PathBuf};
    pub fn serialize<S: Serializer>(p: &Path, s: S) -> Result<S::Ok, S::Error> {
        path_bytes(p).serialize(s)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<PathBuf, D::Error> {
        Ok(path_from(Vec::<u8>::deserialize(d)?))
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct StoredDestinations {
    base: Option<Vec<u8>>,
    project: Option<Vec<u8>>,
    per_song: BTreeMap<OccurrenceId, Vec<u8>>,
}
impl From<&Destinations> for StoredDestinations {
    fn from(d: &Destinations) -> Self {
        StoredDestinations { base: d.base.as_deref().map(path_bytes), project: d.project.as_deref().map(path_bytes), per_song: d.per_song.iter().map(|(k, v)| (k.clone(), path_bytes(v))).collect() }
    }
}
impl From<StoredDestinations> for Destinations {
    fn from(s: StoredDestinations) -> Self {
        Destinations { base: s.base.map(path_from), project: s.project.map(path_from), per_song: s.per_song.into_iter().map(|(k, v)| (k, path_from(v))).collect() }
    }
}
mod destinations_serde {
    use super::{Destinations, StoredDestinations};
    use serde::{Deserialize, Deserializer, Serialize, Serializer};
    pub fn serialize<S: Serializer>(d: &Destinations, s: S) -> Result<S::Ok, S::Error> {
        StoredDestinations::from(d).serialize(s)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Destinations, D::Error> {
        Ok(StoredDestinations::deserialize(d)?.into())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct LabelEntry {
    key: ItemKey,
    state: PersonalState,
}
mod labels_serde {
    use super::{BTreeMap, ItemKey, LabelEntry, PersonalState};
    use serde::{Deserialize, Deserializer, Serialize, Serializer};
    pub fn serialize<S: Serializer>(m: &BTreeMap<ItemKey, PersonalState>, s: S) -> Result<S::Ok, S::Error> {
        let entries: Vec<LabelEntry> = m.iter().map(|(k, v)| LabelEntry { key: k.clone(), state: v.clone() }).collect();
        entries.serialize(s)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<BTreeMap<ItemKey, PersonalState>, D::Error> {
        Ok(Vec::<LabelEntry>::deserialize(d)?.into_iter().map(|e| (e.key, e.state)).collect())
    }
}

/// A folder the user had authorized, with what they set for it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BackupRoot {
    #[serde(with = "bytes_path")]
    pub path: PathBuf,
    pub exclusions: Vec<String>,
    pub recursive: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CatalogBackup {
    pub schema: u32,
    /// The projects the installation knew. Their manifests are not copied: they live beside the catalog and in their remotes.
    pub projects: Vec<ProjectId>,
    pub profile_templates: Vec<ProfileDef>,
    #[serde(with = "labels_serde")]
    pub labels: BTreeMap<ItemKey, PersonalState>,
    pub collections: Vec<DynamicCollection>,
    #[serde(with = "destinations_serde")]
    pub path_preferences: Destinations,
    pub roots: Vec<BackupRoot>,
    /// Non-secret descriptors only: there is no field for a credential.
    pub remotes: Vec<RemoteDescriptor>,
}

impl CatalogBackup {
    fn check(&self) -> Result<(), String> {
        if self.schema != BACKUP_SCHEMA {
            return Err(format!("schema {} non supportato", self.schema));
        }
        if self.projects.len() > MAX_LIST || self.labels.len() > MAX_LIST || self.collections.len() > MAX_LIST || self.roots.len() > MAX_LIST || self.remotes.len() > MAX_LIST || self.profile_templates.len() > MAX_LIST {
            return Err("troppi elementi".into());
        }
        for t in &self.profile_templates {
            validate_profile(t).map_err(|e| e.to_string())?;
        }
        for r in &self.remotes {
            r.validate().map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum BackupError {
    Catalog(String),
    Io(String),
}
impl std::fmt::Display for BackupError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            BackupError::Catalog(e) | BackupError::Io(e) => write!(f, "{e}"),
        }
    }
}
impl std::error::Error for BackupError {}
impl From<CatalogError> for BackupError {
    fn from(e: CatalogError) -> Self {
        BackupError::Catalog(e.to_string())
    }
}

const PROFILE_TEMPLATES_KEY: &str = "profile_templates";
const PATH_PREFERENCES_KEY: &str = "path_preferences";

impl Catalog {
    /// The user's own profile templates, kept beside the built-in ones.
    pub fn profile_templates(&self) -> Result<Vec<ProfileDef>, CatalogError> {
        match self.setting(PROFILE_TEMPLATES_KEY)? {
            None => Ok(Vec::new()),
            Some(text) => serde_json::from_str(&text).map_err(|e| CatalogError::Sql(e.to_string())),
        }
    }

    pub fn set_profile_templates(&mut self, templates: &[ProfileDef]) -> Result<(), CatalogError> {
        for t in templates {
            validate_profile(t).map_err(|e| CatalogError::Sql(e.to_string()))?;
        }
        let text = serde_json::to_string(templates).map_err(|e| CatalogError::Sql(e.to_string()))?;
        self.set_setting(PROFILE_TEMPLATES_KEY, &text)
    }

    /// Where downloads and imports go unless a project or a song says otherwise.
    pub fn path_preferences(&self) -> Result<Destinations, CatalogError> {
        match self.setting(PATH_PREFERENCES_KEY)? {
            None => Ok(Destinations::default()),
            Some(text) => serde_json::from_str::<StoredDestinations>(&text).map(Destinations::from).map_err(|e| CatalogError::Sql(e.to_string())),
        }
    }

    pub fn set_path_preferences(&mut self, d: &Destinations) -> Result<(), CatalogError> {
        let text = serde_json::to_string(&StoredDestinations::from(d)).map_err(|e| CatalogError::Sql(e.to_string()))?;
        self.set_setting(PATH_PREFERENCES_KEY, &text)
    }
}

fn snapshot(cat: &Catalog) -> Result<CatalogBackup, BackupError> {
    let mut labels = BTreeMap::new();
    for item in cat.items()? {
        let state = cat.personal(item.id)?;
        if state != PersonalState::default() {
            labels.insert(item.key, state);
        }
    }
    let listing = list_projects(cat.dir()).map_err(|e| BackupError::Io(e.to_string()))?;
    let mut projects: BTreeSet<ProjectId> = listing.projects.iter().map(|p| p.id.clone()).collect();
    projects.extend(listing.unreadable.iter().filter_map(|(name, _)| ProjectId::parse(name).ok()));
    let roots = cat.roots()?.into_iter().map(|r| BackupRoot { path: r.path, exclusions: r.exclusions, recursive: r.recursive }).collect();
    Ok(CatalogBackup { schema: BACKUP_SCHEMA, projects: projects.into_iter().collect(), profile_templates: cat.profile_templates()?, labels, collections: cat.collections()?, path_preferences: cat.path_preferences()?, roots, remotes: cat.remotes().map_err(|e| BackupError::Catalog(e.to_string()))? })
}

fn read_valid(path: &Path) -> Option<(CatalogBackup, Vec<u8>)> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_BACKUP_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    let backup: CatalogBackup = serde_json::from_slice(&bytes).ok()?;
    backup.check().ok()?;
    Some((backup, bytes))
}

/// Writes the backup into `dir`. The last valid backup is kept as the previous one, so a write that fails halfway, or a latest file
/// that was damaged since, never costs the one before it.
pub fn write_backup(cat: &Catalog, dir: &Path) -> Result<(), BackupError> {
    let backup = snapshot(cat)?;
    backup.check().map_err(BackupError::Io)?;
    let mut bytes = serde_json::to_vec_pretty(&backup).map_err(|e| BackupError::Io(e.to_string()))?;
    bytes.push(b'\n');
    fs::create_dir_all(dir).map_err(|e| BackupError::Io(format!("{}: {e}", dir.display())))?;
    if let Some((_, old)) = read_valid(&dir.join(LATEST)) {
        atomic_write(&dir.join(PREVIOUS), &old).map_err(|e| BackupError::Io(e.to_string()))?;
    }
    atomic_write(&dir.join(LATEST), &bytes).map_err(|e| BackupError::Io(e.to_string()))
}

/// The newest backup that reads back whole and valid: the latest, else the one before it, else none. Nothing is invented.
pub fn latest_valid_backup(dir: &Path) -> Option<CatalogBackup> {
    read_valid(&dir.join(LATEST)).or_else(|| read_valid(&dir.join(PREVIOUS))).map(|(b, _)| b)
}

/// What the user chose to rebuild from.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RebuildInput {
    /// Folders to scan. Only these: the folders a backup remembers are suggested, never scanned unasked.
    pub roots: Vec<PathBuf>,
    /// Individual files.
    pub individuals: Vec<PathBuf>,
    /// Remotes the user authorizes for this rebuild, on top of the authorized ones the backup remembers.
    pub remotes: Vec<RemoteDescriptor>,
}

#[derive(Debug)]
struct PlannedRoot {
    scratch: RootId,
    path: PathBuf,
    exclusions: Vec<String>,
    recursive: bool,
}

/// What a rebuild would do. Worked out in memory from reading only: no source file, backup or catalog location has been touched.
#[derive(Debug)]
pub struct RebuildPlan {
    pub items: Vec<Item>,
    pub projects: Vec<ProjectId>,
    pub unresolved_duplicates: Vec<CompositionId>,
    /// Inputs that are not there: a folder or file that does not exist, a suggested folder that is gone.
    pub missing_paths: Vec<PathBuf>,
    /// Inputs that are there and could not be read.
    pub unreadable: Vec<(PathBuf, String)>,
    /// Projects the backup knew that were found nowhere.
    pub missing_projects: Vec<ProjectId>,
    /// Remote projects that were refused, with the reason: (remote path, why).
    pub rejected_projects: Vec<(String, String)>,
    pub remote_failures: Vec<(String, RemoteError)>,
    pub skipped_unauthorized: usize,
    pub suggested_roots: Vec<PathBuf>,
    /// Labels in the backup for something no source brought back.
    pub unmatched_labels: usize,
    /// True only when a valid backup was supplied: without one no personal organization is invented.
    pub personal_restored: bool,
    roots: Vec<PlannedRoot>,
    fetched: Vec<(Project, RemoteRef)>,
    memberships: Vec<(ProjectId, Vec<ItemKey>)>,
    labels: BTreeMap<ItemKey, PersonalState>,
    collections: Vec<DynamicCollection>,
    templates: Vec<ProfileDef>,
    destinations: Destinations,
    remotes: Vec<RemoteDescriptor>,
}

fn keys_of(p: &Project) -> Vec<ItemKey> {
    let mut out: Vec<ItemKey> = Vec::new();
    for o in &p.occurrences {
        let key = match o.composition.external_content() {
            Some(fp) => ItemKey::External(fp),
            None => ItemKey::Native(o.composition.clone()),
        };
        if !out.contains(&key) {
            out.push(key);
        }
    }
    out
}

/// Works out a rebuild from the files, the projects and the authorized remotes the user points at, and from a valid backup if there is
/// one. Nothing is written: not to the sources, not to the backup, not to `data`, where the catalog and its projects will live.
pub fn plan_rebuild(input: &RebuildInput, data: &Path, provider: &dyn RemoteProvider, backup: Option<&CatalogBackup>, probe: &dyn DocumentProbe) -> RebuildPlan {
    let mut plan = RebuildPlan { items: Vec::new(), projects: Vec::new(), unresolved_duplicates: Vec::new(), missing_paths: Vec::new(), unreadable: Vec::new(), missing_projects: Vec::new(), rejected_projects: Vec::new(), remote_failures: Vec::new(), skipped_unauthorized: 0, suggested_roots: Vec::new(), unmatched_labels: 0, personal_restored: backup.is_some(), roots: Vec::new(), fetched: Vec::new(), memberships: Vec::new(), labels: BTreeMap::new(), collections: Vec::new(), templates: Vec::new(), destinations: Destinations::default(), remotes: Vec::new() };
    let Ok(mut scratch) = Catalog::open_in_memory() else { return plan };
    // 1. the files
    for path in &input.roots {
        match scratch.authorize_root(path) {
            Err(e) => {
                if path.exists() { plan.unreadable.push((path.clone(), e.to_string())) } else { plan.missing_paths.push(path.clone()) }
            }
            Ok(id) => {
                let root = scratch.root(id).ok().flatten();
                let preference = backup.and_then(|b| b.roots.iter().find(|r| root.as_ref().is_some_and(|x| x.path == r.path)));
                if let Some(pref) = preference {
                    let _ = scratch.set_exclusions(id, pref.exclusions.clone());
                    let _ = scratch.set_recursive(id, pref.recursive);
                }
                match scan(&mut scratch, id, probe, &ScanLimits::default()) {
                    Ok(report) => {
                        plan.unreadable.extend(report.unreadable);
                        if report.root_offline {
                            plan.missing_paths.push(path.clone());
                        }
                    }
                    Err(e) => plan.unreadable.push((path.clone(), format!("{e:?}"))),
                }
                if let Some(root) = scratch.root(id).ok().flatten() {
                    plan.roots.push(PlannedRoot { scratch: id, path: root.path, exclusions: root.exclusions, recursive: root.recursive });
                }
            }
        }
    }
    for path in &input.individuals {
        if !path.exists() {
            plan.missing_paths.push(path.clone());
        } else if let Err(e) = scratch.add_individual(path, probe) {
            plan.unreadable.push((path.clone(), e.to_string()));
        }
    }
    let mut seen_unreadable = HashSet::new();
    plan.unreadable.retain(|(p, _)| seen_unreadable.insert(p.clone()));
    let mut seen_missing = HashSet::new();
    plan.missing_paths.retain(|p| seen_missing.insert(p.clone()));
    let mut items = scratch.items().unwrap_or_default();
    let mut duplicates: Vec<CompositionId> = scratch.duplicates().unwrap_or_default().into_iter().map(|g| g.composition).collect();
    duplicates.sort();
    plan.unresolved_duplicates = duplicates;
    // 2. the folders the backup remembers are suggested, and reported when they are gone
    if let Some(b) = backup {
        for r in &b.roots {
            if !plan.roots.iter().any(|p| p.path == r.path) {
                plan.suggested_roots.push(r.path.clone());
                if !r.path.exists() {
                    plan.missing_paths.push(r.path.clone());
                }
            }
        }
    }
    // 3. the projects: those on this computer first, then the ones the authorized remotes hold
    let mut known: HashSet<ItemKey> = items.iter().map(|i| i.key.clone()).collect();
    let mut remote_only: Vec<Item> = Vec::new();
    let add_remote_only = |project: &Project, members: &[MemberMeta], known: &mut HashSet<ItemKey>, plan_items: &mut Vec<Item>| {
        for o in &project.occurrences {
            if o.composition.is_external() {
                continue;
            }
            let key = ItemKey::Native(o.composition.clone());
            if known.contains(&key) {
                continue;
            }
            let meta = match members.iter().find(|m| m.composition == o.composition) {
                Some(m) => m.meta.clone(),
                None if o.remote.is_some() => IndexedMeta { title: o.title.clone().unwrap_or_else(|| o.composition.0.clone()), ..Default::default() },
                None => continue,
            };
            let mut item = Item::new(key.clone(), meta);
            item.availability = crate::catalog::Availability::RemoteOnly;
            known.insert(key);
            plan_items.push(item);
        }
    };
    let on_disk = list_projects(data).map(|l| l.projects).unwrap_or_default();
    for p in &on_disk {
        add_remote_only(p, &[], &mut known, &mut remote_only);
        plan.memberships.push((p.id.clone(), keys_of(p)));
        plan.projects.push(p.id.clone());
    }
    let mut remotes: BTreeMap<String, RemoteDescriptor> = BTreeMap::new();
    for r in backup.iter().flat_map(|b| b.remotes.iter()).chain(input.remotes.iter()) {
        remotes.insert(r.id.clone(), r.clone());
    }
    let authorized: HashSet<String> = remotes.values().filter(|r| r.authorized).map(|r| r.id.clone()).collect();
    for r in remotes.values() {
        if !r.authorized {
            plan.skipped_unauthorized += 1;
            continue;
        }
        let manifests = match provider.catalog_manifests(r) {
            Ok(m) => m,
            Err(e) => {
                plan.remote_failures.push((r.id.clone(), e));
                continue;
            }
        };
        for m in manifests.into_iter().filter(|m| m.kind == ManifestKind::Project) {
            let from = RemoteRef { remote: r.id.clone(), path: m.path.clone() };
            let fetched = match provider.fetch_project(&from) {
                Ok(f) => f,
                Err(e) => {
                    plan.rejected_projects.push((m.path, e.to_string()));
                    continue;
                }
            };
            if let Err(e) = validate(&fetched.project) {
                plan.rejected_projects.push((m.path, e.to_string()));
                continue;
            }
            if fetched.project.occurrences.iter().any(|o| o.remote.as_ref().is_some_and(|x| !authorized.contains(&x.remote))) {
                plan.rejected_projects.push((m.path, "un brano rimanda a un repository non autorizzato".into()));
                continue;
            }
            if plan.projects.contains(&fetched.project.id) {
                continue;
            }
            add_remote_only(&fetched.project, &fetched.members, &mut known, &mut remote_only);
            plan.memberships.push((fetched.project.id.clone(), keys_of(&fetched.project)));
            plan.projects.push(fetched.project.id.clone());
            plan.fetched.push((fetched.project, from));
        }
    }
    if let Some(b) = backup {
        plan.missing_projects = b.projects.iter().filter(|id| !plan.projects.contains(id)).cloned().collect();
        plan.unmatched_labels = b.labels.keys().filter(|k| !known.contains(*k)).count();
        plan.labels = b.labels.clone();
        plan.collections = b.collections.clone();
        plan.templates = b.profile_templates.clone();
        plan.destinations = b.path_preferences.clone();
    }
    plan.remotes = remotes.into_values().collect();
    items.extend(remote_only);
    plan.items = items;
    plan
}

#[derive(Debug, PartialEq, Eq)]
pub enum RebuildError {
    /// A rebuild fills a new catalog; it does not merge into one that already holds items or folders.
    CatalogNotEmpty,
    Io(String),
    Catalog(String),
}
impl std::fmt::Display for RebuildError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RebuildError::CatalogNotEmpty => write!(f, "Il catalogo non è vuoto: la ricostruzione riempie un catalogo nuovo."),
            RebuildError::Io(e) | RebuildError::Catalog(e) => write!(f, "{e}"),
        }
    }
}
impl std::error::Error for RebuildError {}
impl From<CatalogError> for RebuildError {
    fn from(e: CatalogError) -> Self {
        RebuildError::Catalog(e.to_string())
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct RebuildReport {
    pub items: usize,
    pub roots: usize,
    pub projects_saved: usize,
    pub labels_restored: usize,
}

/// Carries out a plan on a new catalog: all of it or none of it in the catalog, and projects written only for what the remotes held.
pub fn apply_rebuild(cat: &mut Catalog, plan: RebuildPlan) -> Result<RebuildReport, RebuildError> {
    if cat.item_count()? != 0 || !cat.roots()?.is_empty() {
        return Err(RebuildError::CatalogNotEmpty);
    }
    let mut report = RebuildReport::default();
    for (project, _) in &plan.fetched {
        save_project(cat.dir(), project).map_err(|e: ManifestError| RebuildError::Io(e.to_string()))?;
        report.projects_saved += 1;
    }
    let RebuildPlan { items, roots, fetched, memberships, labels, collections, templates, destinations, remotes, personal_restored, .. } = plan;
    let outcome = cat.try_batch(|c| -> Result<RebuildReport, CatalogError> {
        let mut r = RebuildReport { projects_saved: report.projects_saved, ..Default::default() };
        let mut root_map: HashMap<RootId, RootId> = HashMap::new();
        for planned in &roots {
            let id = c.authorize_root(&planned.path)?;
            c.set_exclusions(id, planned.exclusions.clone())?;
            c.set_recursive(id, planned.recursive)?;
            root_map.insert(planned.scratch, id);
            r.roots += 1;
        }
        let mut ids: HashMap<ItemKey, ItemId> = HashMap::new();
        for mut item in items {
            for m in &mut item.paths {
                m.root = m.root.and_then(|old| root_map.get(&old).copied());
            }
            item.id = ItemId(0);
            let key = item.key.clone();
            ids.insert(key, c.upsert_item(item)?);
            r.items += 1;
        }
        for (project, members) in &memberships {
            let found: Vec<ItemId> = members.iter().filter_map(|k| ids.get(k).copied()).collect();
            c.set_project_members(&project.0, &found)?;
        }
        for (project, from) in &fetched {
            c.conn.execute("INSERT OR REPLACE INTO project_remotes(project, remote, path) VALUES (?1,?2,?3)", params![project.id.0, from.remote, from.path]).map_err(|e| CatalogError::Sql(e.to_string()))?;
        }
        for d in remotes {
            c.add_remote(d).map_err(|e| CatalogError::Sql(e.to_string()))?;
        }
        if personal_restored {
            for (key, state) in labels {
                if let Some(id) = ids.get(&key) {
                    c.set_personal(*id, state)?;
                    r.labels_restored += 1;
                }
            }
            for col in collections {
                c.save_collection(col)?;
            }
            c.set_profile_templates(&templates)?;
            c.set_path_preferences(&destinations)?;
        }
        Ok(r)
    })?;
    Ok(outcome?)
}
