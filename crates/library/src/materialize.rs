//! Bringing remote songs onto this computer, one at a time and only when asked. A project added from a remote holds metadata only;
//! a song is downloaded at its pinned revision (never the newest) into a folder the user chose, or the caller is told to ask. The
//! library remembers which files it downloaded, so cleaning up never reaches a file the user brought or edited.

use crate::catalog::{Availability, Catalog, CatalogError, CopyRole, ItemId, PathMapping, path_bytes, path_from};
use crate::identity::{ItemKey, fingerprint};
use crate::probe::ModifiedState;
use crate::project::{GroupId, Occurrence, OccurrenceId, Pin, Project, ProjectError};
use crate::quarantine::Trash;
use crate::remote::{RemoteError, RemoteProvider};
use crate::resolve::stat;
use rusqlite::{OptionalExtension, params};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

/// How much of a remote project is brought here. Adding a project never downloads songs: `MetadataOnly` is the default.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Materialize {
    #[default]
    MetadataOnly,
    Selected(Vec<OccurrenceId>),
    WholeProject,
}

/// Where downloads go: the folder of one song, else the folder of the project, else the base folder. Nothing set means ask.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Destinations {
    pub base: Option<PathBuf>,
    pub project: Option<PathBuf>,
    pub per_song: BTreeMap<OccurrenceId, PathBuf>,
}

pub fn destination_for(d: &Destinations, occurrence: &OccurrenceId) -> Option<PathBuf> {
    d.per_song.get(occurrence).or(d.project.as_ref()).or(d.base.as_ref()).cloned()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum MaterializeError {
    /// No folder is set for this song: the caller asks the user.
    AskDestination,
    BadDestination,
    NotInProject,
    /// Only an exact revision can be downloaded: a missing or unversioned pin has none.
    NotPinned,
    NoRemoteReference,
    /// The song is already here, or the catalog does not know it.
    NotRemoteOnly,
    NotAuthorized,
    Download(RemoteError),
    Io(String),
    Catalog(String),
}
impl std::fmt::Display for MaterializeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            MaterializeError::AskDestination => write!(f, "Scegli la cartella dove scaricare il brano."),
            MaterializeError::BadDestination => write!(f, "La cartella di destinazione deve essere un percorso assoluto."),
            MaterializeError::NotInProject => write!(f, "Il brano non è in questo progetto."),
            MaterializeError::NotPinned => write!(f, "Il brano non punta a una revisione precisa: non si può scaricare."),
            MaterializeError::NoRemoteReference => write!(f, "Il brano non indica da quale repository scaricarlo."),
            MaterializeError::NotRemoteOnly => write!(f, "Il brano è già su questo computer."),
            MaterializeError::NotAuthorized => write!(f, "Non hai autorizzato il repository di questo brano."),
            MaterializeError::Download(e) => write!(f, "Download non riuscito: {e}"),
            MaterializeError::Io(e) | MaterializeError::Catalog(e) => write!(f, "{e}"),
        }
    }
}
impl std::error::Error for MaterializeError {}
impl From<CatalogError> for MaterializeError {
    fn from(e: CatalogError) -> Self {
        MaterializeError::Catalog(e.to_string())
    }
}

pub(crate) fn clean_name(title: &str) -> String {
    let s: String = title.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '_' } else { c }).collect();
    let s: String = s.trim().trim_start_matches('.').trim().chars().take(100).collect();
    if s.is_empty() { "score".to_string() } else { s }
}

/// A name that does not exist yet in `dir`, and is not one of `taken`.
pub(crate) fn free_name(dir: &Path, stem: &str, taken: &HashSet<PathBuf>) -> PathBuf {
    free_name_ext(dir, stem, "score", taken)
}

pub(crate) fn free_name_ext(dir: &Path, stem: &str, ext: &str, taken: &HashSet<PathBuf>) -> PathBuf {
    for n in 1u32.. {
        let name = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem} ({n}).{ext}") };
        let p = dir.join(name);
        if !p.exists() && !taken.contains(&p) && p.symlink_metadata().is_err() {
            return p;
        }
    }
    unreachable!()
}

/// Gives `part` its final name without ever replacing a file. A hard link does it in one step; where the file system has none (FAT,
/// exFAT, many network shares) the bytes are copied into a name created exclusively. Either way a name that exists fails with
/// `AlreadyExists` and nothing is touched.
pub fn place_new(part: &Path, target: &Path) -> std::io::Result<()> {
    match fs::hard_link(part, target) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Err(e),
        Err(_) => {
            let mut out = fs::OpenOptions::new().write(true).create_new(true).open(target)?;
            let copied = fs::File::open(part).and_then(|mut src| std::io::copy(&mut src, &mut out)).and_then(|_| out.sync_all());
            if let Err(e) = copied {
                let _ = fs::remove_file(target);
                return Err(e);
            }
            Ok(())
        }
    }
}

fn remove_quiet(p: &Path) {
    let _ = fs::remove_file(p);
}

/// Downloads the exact revision an occurrence pins, to the folder `dests` resolves for it, and maps it as the item's primary copy. A
/// failed download leaves no file and no mapping, so the same call can be repeated. No pin changes.
pub fn open_remote_only(cat: &mut Catalog, provider: &dyn RemoteProvider, project: &Project, id: &OccurrenceId, dests: &Destinations) -> Result<PathBuf, MaterializeError> {
    let occurrence = project.occurrences.iter().find(|o| &o.id == id).ok_or(MaterializeError::NotInProject)?;
    let Pin::Revision(revision) = &occurrence.pin else { return Err(MaterializeError::NotPinned) };
    let remote = occurrence.remote.as_ref().ok_or(MaterializeError::NoRemoteReference)?;
    let mut item = cat.item_by_key(&ItemKey::Native(occurrence.composition.clone()))?.filter(|i| i.availability == Availability::RemoteOnly).ok_or(MaterializeError::NotRemoteOnly)?;
    if !cat.remotes().map_err(|e| MaterializeError::Catalog(e.to_string()))?.iter().any(|r| r.id == remote.remote && r.authorized) {
        return Err(MaterializeError::NotAuthorized);
    }
    let folder = destination_for(dests, id).ok_or(MaterializeError::AskDestination)?;
    if !folder.is_absolute() {
        return Err(MaterializeError::BadDestination);
    }
    fs::create_dir_all(&folder).map_err(|e| MaterializeError::Io(format!("{}: {e}", folder.display())))?;
    let folder = fs::canonicalize(&folder).map_err(|e| MaterializeError::Io(e.to_string()))?;
    let stem = clean_name(if item.meta.title.is_empty() { &occurrence.composition.0 } else { &item.meta.title });
    let part = folder.join(format!(".{}.sashimi-part", uuid::Uuid::new_v4().simple()));
    let fetched = provider.fetch_revision(remote, revision, &part).map_err(MaterializeError::Download);
    let result = fetched.and_then(|()| {
        let len = fs::metadata(&part).map_err(|e| MaterializeError::Io(e.to_string()))?.len();
        if len == 0 || len > sashimi_formats::MAX_BYTES {
            return Err(MaterializeError::Download(RemoteError::Invalid("il file scaricato ha una dimensione non valida".into())));
        }
        let bytes = fs::read(&part).map_err(|e| MaterializeError::Io(e.to_string()))?;
        // link, never rename: an existing file is never replaced, whatever appeared since the name was chosen
        let mut taken = HashSet::new();
        for _ in 0..1000 {
            let target = free_name(&folder, &stem, &taken);
            match place_new(&part, &target) {
                Ok(()) => return Ok((target, bytes)),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    taken.insert(target);
                }
                Err(e) => return Err(MaterializeError::Io(e.to_string())),
            }
        }
        Err(MaterializeError::Io("nessun nome libero nella cartella".into()))
    });
    remove_quiet(&part);
    let (path, bytes) = result?;
    let (mtime, size) = stat(&path).map_err(|e| {
        remove_quiet(&path);
        MaterializeError::Io(e.to_string())
    })?;
    let fp = fingerprint(&bytes);
    item.paths.push(PathMapping { path: path.clone(), role: CopyRole::Primary, revision: Some(revision.clone()), modified: ModifiedState::Clean, declared: None, root: None, mtime, size, probe_fingerprint: fp.clone(), missing: false });
    item.availability = if occurrence.offline { Availability::Offline } else { Availability::Local };
    let item_id = item.id;
    let stored = cat.batch(|c| -> Result<(), CatalogError> {
        c.upsert_item(item)?;
        c.conn.execute("INSERT OR REPLACE INTO downloads(item, path, fingerprint) VALUES (?1,?2,?3)", params![item_id.0, path_bytes(&path), fp.0]).map_err(|e| CatalogError::Sql(e.to_string()))?;
        Ok(())
    });
    match stored {
        Ok(Ok(())) => Ok(path),
        Ok(Err(e)) | Err(e) => {
            remove_quiet(&path);
            Err(e.into())
        }
    }
}

#[derive(Debug, Default)]
pub struct MaterializeReport {
    pub downloaded: Vec<OccurrenceId>,
    pub needs_destination: Vec<OccurrenceId>,
    pub failed: Vec<(OccurrenceId, MaterializeError)>,
}

/// Applies a choice. Songs that are already here are skipped; one that fails does not stop the others.
pub fn materialize(cat: &mut Catalog, provider: &dyn RemoteProvider, project: &Project, choice: &Materialize, dests: &Destinations) -> MaterializeReport {
    let mut report = MaterializeReport::default();
    let wanted: Vec<&Occurrence> = match choice {
        Materialize::MetadataOnly => return report,
        Materialize::WholeProject => project.occurrences.iter().collect(),
        Materialize::Selected(ids) => project.occurrences.iter().filter(|o| ids.contains(&o.id)).collect(),
    };
    for o in wanted {
        match open_remote_only(cat, provider, project, &o.id, dests) {
            Ok(_) => report.downloaded.push(o.id.clone()),
            Err(MaterializeError::NotRemoteOnly) => {}
            Err(MaterializeError::AskDestination) => report.needs_destination.push(o.id.clone()),
            Err(e) => report.failed.push((o.id.clone(), e)),
        }
    }
    report
}

pub enum OfflineScope {
    Occurrence(OccurrenceId),
    Group(GroupId),
    Project,
}

/// Marks songs to keep on this computer. Only the project's own flag changes; nothing is downloaded or deleted here.
pub fn set_offline(project: &mut Project, scope: OfflineScope, offline: bool) -> Result<(), ProjectError> {
    match scope {
        OfflineScope::Occurrence(id) => project.occurrences.iter_mut().find(|o| o.id == id).ok_or(ProjectError::NoSuchOccurrence)?.offline = offline,
        OfflineScope::Group(id) => {
            if !project.groups.iter().any(|g| g.id == id) {
                return Err(ProjectError::NoSuchGroup);
            }
            project.occurrences.iter_mut().filter(|o| o.group.as_ref() == Some(&id)).for_each(|o| o.offline = offline);
        }
        OfflineScope::Project => project.occurrences.iter_mut().for_each(|o| o.offline = offline),
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Keep {
    Modified,
    OfflinePinned,
    /// The file is gone or cannot be read: the library cannot tell it is safe to remove.
    Unreadable,
}

#[derive(Debug, Default)]
pub struct CleanupReport {
    pub removed: Vec<PathBuf>,
    pub kept: Vec<(PathBuf, Keep)>,
    pub failed: Vec<(PathBuf, String)>,
}

struct Download {
    item: ItemId,
    path: PathBuf,
    fingerprint: String,
}

impl Catalog {
    fn download_of(&self, item: ItemId) -> Result<Option<Download>, CatalogError> {
        self.conn
            .query_row("SELECT path, fingerprint FROM downloads WHERE item = ?1", [item.0], |r| Ok(Download { item, path: path_from(r.get(0)?), fingerprint: r.get(1)? }))
            .optional()
            .map_err(|e| CatalogError::Sql(e.to_string()))
    }
}

/// Removes the downloads of the given projects that nothing needs: not pinned for offline use, and not changed since they were
/// downloaded. Goes through the trash. The item stays in the library as remote-only; its remote reference is untouched.
pub fn cleanup_unpinned(cat: &mut Catalog, projects: &[Project], trash: &dyn Trash) -> CleanupReport {
    let mut report = CleanupReport::default();
    let mut pinned: HashSet<crate::identity::CompositionId> = HashSet::new();
    let mut candidates = Vec::new();
    for p in projects {
        for o in &p.occurrences {
            if o.offline {
                pinned.insert(o.composition.clone());
            }
            if !candidates.contains(&o.composition) {
                candidates.push(o.composition.clone());
            }
        }
    }
    for composition in candidates {
        let Ok(Some(mut item)) = cat.item_by_key(&ItemKey::Native(composition.clone())) else { continue };
        let Ok(Some(dl)) = cat.download_of(item.id) else { continue };
        if pinned.contains(&composition) {
            report.kept.push((dl.path, Keep::OfflinePinned));
            continue;
        }
        let Ok(bytes) = fs::read(&dl.path) else {
            report.kept.push((dl.path, Keep::Unreadable));
            continue;
        };
        let mapping_modified = item.paths.iter().any(|m| m.path == dl.path && m.modified != ModifiedState::Clean);
        if mapping_modified || fingerprint(&bytes).0 != dl.fingerprint {
            report.kept.push((dl.path, Keep::Modified));
            continue;
        }
        if let Err(e) = trash.trash(&dl.path) {
            report.failed.push((dl.path, e.to_string()));
            continue;
        }
        item.paths.retain(|m| m.path != dl.path);
        item.availability = Availability::RemoteOnly;
        let id = dl.item;
        let stored = cat.batch(|c| -> Result<(), CatalogError> {
            c.upsert_item(item)?;
            c.conn.execute("DELETE FROM downloads WHERE item = ?1", [id.0]).map_err(|e| CatalogError::Sql(e.to_string()))?;
            Ok(())
        });
        match stored {
            Ok(Ok(())) => report.removed.push(dl.path),
            Ok(Err(e)) | Err(e) => report.failed.push((dl.path, e.to_string())),
        }
    }
    report
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MoveEntry {
    pub item: ItemId,
    pub from: PathBuf,
    pub to: PathBuf,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MovePlan {
    pub entries: Vec<MoveEntry>,
}

#[derive(Debug, Default)]
pub struct MoveReport {
    pub moved: Vec<MoveEntry>,
    pub excluded: Vec<MoveEntry>,
    /// The first file that could not be moved, and why. The move stops there.
    pub failed: Vec<(MoveEntry, String)>,
    /// Never attempted because an earlier file failed.
    pub untouched: Vec<MoveEntry>,
}

/// What moving the project's downloaded files into `new_folder` would do. Writes nothing. Only files the library downloaded are
/// listed: a file the user brought is theirs to move.
pub fn plan_move(cat: &Catalog, project: &Project, new_folder: &Path) -> MovePlan {
    let mut plan = MovePlan::default();
    let mut taken = HashSet::new();
    let mut seen = HashSet::new();
    for o in &project.occurrences {
        let Ok(Some(item)) = cat.item_by_key(&ItemKey::Native(o.composition.clone())) else { continue };
        if !seen.insert(item.id) {
            continue;
        }
        let Ok(Some(dl)) = cat.download_of(item.id) else { continue };
        if !item.paths.iter().any(|m| m.path == dl.path && !m.missing) || dl.path.parent() == Some(new_folder) {
            continue;
        }
        let stem = dl.path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "score".into());
        let to = free_name(new_folder, &stem, &taken);
        taken.insert(to.clone());
        plan.entries.push(MoveEntry { item: item.id, from: dl.path, to });
    }
    plan
}

fn move_one(entry: &MoveEntry) -> Result<(), String> {
    let bytes = fs::read(&entry.from).map_err(|e| format!("{}: {e}", entry.from.display()))?;
    let dir = entry.to.parent().ok_or("destinazione non valida")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let part = dir.join(format!(".{}.sashimi-part", uuid::Uuid::new_v4().simple()));
    let copied = (|| -> Result<(), String> {
        fs::write(&part, &bytes).map_err(|e| e.to_string())?;
        if fs::read(&part).map_err(|e| e.to_string())? != bytes {
            return Err("la copia non coincide con l'originale".into());
        }
        // a link fails if the destination exists: nothing is ever overwritten
        place_new(&part, &entry.to).map_err(|e| format!("{}: {e}", entry.to.display()))
    })();
    remove_quiet(&part);
    copied?;
    if let Err(e) = fs::remove_file(&entry.from) {
        remove_quiet(&entry.to);
        return Err(format!("{}: {e}", entry.from.display()));
    }
    Ok(())
}

/// Moves each file by copying, checking the copy, and only then removing the original, one file at a time. A file in `exclude`
/// stays where it is and stays mapped. The first failure stops the move: that file and the rest keep their mapping.
pub fn execute_move(cat: &mut Catalog, plan: MovePlan, exclude: &HashSet<PathBuf>) -> MoveReport {
    let mut report = MoveReport::default();
    let mut entries = plan.entries.into_iter();
    for entry in entries.by_ref() {
        if exclude.contains(&entry.from) {
            report.excluded.push(entry);
            continue;
        }
        if let Err(e) = move_one(&entry) {
            report.failed.push((entry, e));
            break;
        }
        let remapped = (|| -> Result<(), String> {
            let mut item = cat.item(entry.item).map_err(|e| e.to_string())?.ok_or("elemento sconosciuto")?;
            let (mtime, size) = stat(&entry.to).map_err(|e| e.to_string())?;
            for m in item.paths.iter_mut().filter(|m| m.path == entry.from) {
                m.path = entry.to.clone();
                m.mtime = mtime;
                m.size = size;
                m.root = None;
            }
            let (from, to, id) = (entry.from.clone(), entry.to.clone(), entry.item);
            cat.batch(|c| -> Result<(), CatalogError> {
                c.upsert_item(item)?;
                c.conn.execute("UPDATE downloads SET path = ?2 WHERE item = ?1 AND path = ?3", params![id.0, path_bytes(&to), path_bytes(&from)]).map_err(|e| CatalogError::Sql(e.to_string()))?;
                Ok(())
            })
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())
        })();
        match remapped {
            Ok(()) => report.moved.push(entry),
            Err(e) => {
                // the mapping could not follow the file: put the file back so the two agree
                let _ = fs::rename(&entry.to, &entry.from);
                report.failed.push((entry, e));
                break;
            }
        }
    }
    report.untouched = entries.collect();
    report
}

