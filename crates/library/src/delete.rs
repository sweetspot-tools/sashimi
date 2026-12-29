//! Permanent deletion of a composition: a protected, owner-only flow that shows what it will touch, can write a backup first,
//! deletes the owner's remote history, and leaves every current project with an explicit missing-composition occurrence.

use crate::catalog::{Catalog, CatalogError, Item, ItemId};
use crate::identity::{CompositionId, ItemKey};
use crate::manifest::save_project;
use crate::project::{NamedVersionId, Occurrence, Pin, Project, ProjectId, RemoteRef};
use crate::quarantine::Trash;
use crate::remote::{RemoteError, RemoteProvider};
use crate::scorep::{ExportKind, RevisionSource, export_scorep};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

pub const NOTICE: &str = "L'eliminazione definitiva cancella il brano e la sua cronologia dal tuo repository. Le copie già scaricate dai collaboratori non possono essere richiamate.";

/// Who may delete a composition for good: the owner of its history. Sashimi does not decide this itself.
pub trait OwnerCheck {
    fn is_owner(&self, composition: &CompositionId) -> bool;
}

#[derive(Debug, PartialEq, Eq)]
pub struct NotOwner;
impl std::fmt::Display for NotOwner {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Solo il proprietario può eliminare in modo definitivo questo brano.")
    }
}
impl std::error::Error for NotOwner {}

/// A current project that holds the composition.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectRef {
    pub id: ProjectId,
    pub name: String,
    /// How many occurrences of the composition it holds.
    pub occurrences: usize,
}

/// What the user is shown before anything happens. Only `review_permanent_delete` builds one, so a deletion always follows a review
/// by the owner of what was reviewed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeletionReview {
    /// Current projects that hold the composition.
    pub projects: Vec<ProjectRef>,
    /// Named versions that mention it. They keep their snapshot as it was.
    pub named_versions: Vec<(ProjectId, NamedVersionId)>,
    /// There is something pinned that a backup package can carry.
    pub backup_offered: bool,
    pub notice: &'static str,
    composition: CompositionId,
    remotes: Vec<RemoteRef>,
}

impl DeletionReview {
    pub fn composition(&self) -> &CompositionId {
        &self.composition
    }
}

fn holds(p: &Project, c: &CompositionId) -> usize {
    p.occurrences.iter().filter(|o| o.composition == *c).count()
}

/// Lists every current project and named version that references the composition. Refuses anyone who is not the owner.
pub fn review_permanent_delete(_cat: &Catalog, projects: &[Project], owner: &dyn OwnerCheck, composition: &CompositionId) -> Result<DeletionReview, NotOwner> {
    if !owner.is_owner(composition) {
        return Err(NotOwner);
    }
    let mut refs = Vec::new();
    let mut named = Vec::new();
    let mut remotes: Vec<RemoteRef> = Vec::new();
    let mut backup = false;
    for p in projects {
        let n = holds(p, composition);
        if n > 0 {
            refs.push(ProjectRef { id: p.id.clone(), name: p.name.clone(), occurrences: n });
        }
        for o in p.occurrences.iter().filter(|o| o.composition == *composition) {
            backup |= !matches!(o.pin, Pin::Missing);
            if let Some(r) = &o.remote
                && !remotes.contains(r)
            {
                remotes.push(r.clone());
            }
        }
        for v in &p.versions {
            let mut mentioned = false;
            for o in v.snapshot.occurrences.iter().filter(|o| o.composition == *composition) {
                mentioned = true;
                backup |= !matches!(o.pin, Pin::Missing);
                if let Some(r) = &o.remote
                    && !remotes.contains(r)
                {
                    remotes.push(r.clone());
                }
            }
            if mentioned {
                named.push((p.id.clone(), v.id.clone()));
            }
        }
    }
    Ok(DeletionReview { projects: refs, named_versions: named, backup_offered: backup, notice: NOTICE, composition: composition.clone(), remotes })
}

#[derive(Debug, PartialEq, Eq)]
pub enum DeleteError {
    /// The user has not confirmed. Nothing was done.
    NotConfirmed,
    /// A project now holds the composition that the review did not list. Review again.
    Stale(Vec<ProjectId>),
    Backup(String),
    /// The backup path names a file that exists; a backup never replaces one.
    BackupExists(PathBuf),
    /// A reference points at a remote that is not known or not authorized here.
    RemoteNotAuthorized(String),
    /// Some of the remote history is gone and some is not. Local state was not changed; the deletion can be run again.
    Remote { deleted: Vec<RemoteRef>, failed: Vec<(RemoteRef, RemoteError)> },
    Save(String),
    Catalog(String),
}
impl std::fmt::Display for DeleteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DeleteError::NotConfirmed => write!(f, "Eliminazione non confermata: non è cambiato nulla."),
            DeleteError::Stale(_) => write!(f, "Un progetto è cambiato dopo la revisione. Ripeti la revisione."),
            DeleteError::Backup(e) => write!(f, "Copia di sicurezza non riuscita: {e}"),
            DeleteError::BackupExists(p) => write!(f, "Esiste già un file in {}: la copia di sicurezza non lo sostituisce.", p.display()),
            DeleteError::RemoteNotAuthorized(r) => write!(f, "Il repository {r} non è autorizzato."),
            DeleteError::Remote { failed, .. } => write!(f, "Eliminazione remota non riuscita per {} riferimenti. Riprova.", failed.len()),
            DeleteError::Save(e) | DeleteError::Catalog(e) => write!(f, "{e}"),
        }
    }
}
impl std::error::Error for DeleteError {}
impl From<CatalogError> for DeleteError {
    fn from(e: CatalogError) -> Self {
        DeleteError::Catalog(e.to_string())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LocalFile {
    /// There was no local file.
    None,
    Trashed(PathBuf),
    /// The file is still there: the trash refused it. The item stays in the library so the user can try again.
    Left(PathBuf, String),
}

#[derive(Debug, PartialEq, Eq)]
pub struct DeletionReport {
    pub projects_updated: Vec<ProjectId>,
    pub remote_deleted: Vec<RemoteRef>,
    pub backup: Option<PathBuf>,
    pub local_file: LocalFile,
}

fn write_backup(composition: &CompositionId, projects: &[Project], source: &dyn RevisionSource, out: &Path) -> Result<(), DeleteError> {
    if out.exists() {
        return Err(DeleteError::BackupExists(out.to_path_buf()));
    }
    let mut holder = Project::new("backup");
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut take = |o: &Occurrence| {
        if o.composition == *composition && !matches!(o.pin, Pin::Missing) && seen.insert(serde_json::to_string(&o.pin).unwrap_or_default()) {
            let mut copy = Occurrence::new(o.composition.clone(), o.pin.clone());
            copy.title = o.title.clone();
            holder.occurrences.push(copy);
        }
    };
    for p in projects {
        p.occurrences.iter().for_each(&mut take);
        for v in &p.versions {
            v.snapshot.occurrences.iter().for_each(&mut take);
        }
    }
    let part = PathBuf::from(format!("{}.part", out.display()));
    let result = (|| -> Result<(), String> {
        let mut file = fs::File::create(&part).map_err(|e| e.to_string())?;
        export_scorep(&holder, ExportKind::Complete, source, &mut file).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        fs::rename(&part, out).map_err(|e| e.to_string())
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&part);
        return Err(DeleteError::Backup(e));
    }
    Ok(())
}

/// Carries out a reviewed deletion. Order: confirm, check, backup, remote history, current projects, local file and catalog record.
/// Until the remote history is gone nothing local has changed, so a failure can simply be tried again.
#[allow(clippy::too_many_arguments)]
pub fn execute_permanent_delete(cat: &mut Catalog, projects: &mut [Project], review: DeletionReview, confirmed: bool, backup: Option<&Path>, remote: &dyn RemoteProvider, source: &dyn RevisionSource, trash: &dyn Trash) -> Result<DeletionReport, DeleteError> {
    if !confirmed {
        return Err(DeleteError::NotConfirmed);
    }
    let composition = review.composition.clone();
    let stale: Vec<ProjectId> = projects.iter().filter(|p| holds(p, &composition) > 0 && !review.projects.iter().any(|r| r.id == p.id)).map(|p| p.id.clone()).collect();
    if !stale.is_empty() {
        return Err(DeleteError::Stale(stale));
    }
    let known = cat.remotes().map_err(|e| DeleteError::Catalog(e.to_string()))?;
    for r in &review.remotes {
        if !known.iter().any(|k| k.id == r.remote && k.authorized) {
            return Err(DeleteError::RemoteNotAuthorized(r.remote.clone()));
        }
    }
    if let Some(out) = backup {
        write_backup(&composition, projects, source, out)?;
    }
    let mut deleted = Vec::new();
    let mut failed = Vec::new();
    for r in &review.remotes {
        match remote.delete_owned(r) {
            Ok(()) | Err(RemoteError::NotFound) => deleted.push(r.clone()),
            Err(e) => failed.push((r.clone(), e)),
        }
    }
    if !failed.is_empty() {
        return Err(DeleteError::Remote { deleted, failed });
    }
    let item = cat.item_by_key(&ItemKey::Native(composition.clone()))?;
    let last_title = item.as_ref().map(|i| i.meta.title.clone()).filter(|t| !t.is_empty()).unwrap_or_else(|| composition.0.clone());
    let mut updated = Vec::new();
    for p in projects.iter_mut().filter(|p| holds(p, &composition) > 0) {
        let mut next = p.clone();
        for o in next.occurrences.iter_mut().filter(|o| o.composition == composition) {
            o.pin = Pin::Missing;
            o.remote = None;
            if o.title.is_none() {
                o.title = Some(last_title.clone());
            }
        }
        save_project(cat.dir(), &next).map_err(|e| DeleteError::Save(e.to_string()))?;
        updated.push(next.id.clone());
        *p = next;
    }
    let local_file = match item {
        None => LocalFile::None,
        Some(item) => finish_item(cat, &item, trash)?,
    };
    Ok(DeletionReport { projects_updated: updated, remote_deleted: deleted, backup: backup.map(Path::to_path_buf), local_file })
}

fn finish_item(cat: &mut Catalog, item: &Item, trash: &dyn Trash) -> Result<LocalFile, DeleteError> {
    let local = item.paths.iter().find(|m| !m.missing && m.role != crate::catalog::CopyRole::Backup).map(|m| m.path.clone());
    let outcome = match local {
        None => LocalFile::None,
        Some(path) => match trash.trash(&path) {
            Ok(()) => LocalFile::Trashed(path),
            Err(e) => return Ok(LocalFile::Left(path, e.to_string())),
        },
    };
    cat.forget_item(item.id)?;
    Ok(outcome)
}

impl Catalog {
    /// Drops an item and everything the catalog holds for it, leaving no quarantine record.
    pub(crate) fn forget_item(&mut self, id: ItemId) -> Result<(), CatalogError> {
        self.batch(|c| -> Result<(), CatalogError> {
            c.conn.execute("DELETE FROM personal WHERE item = ?1", [id.0])?;
            c.conn.execute("DELETE FROM item_fts WHERE rowid = ?1", [id.0])?;
            c.conn.execute("DELETE FROM memberships WHERE item = ?1", [id.0])?;
            c.conn.execute("DELETE FROM downloads WHERE item = ?1", [id.0])?;
            c.conn.execute("DELETE FROM items WHERE id = ?1", [id.0])?;
            Ok(())
        })?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::probe::IndexedMeta;

    #[test]
    fn forgetting_an_item_leaves_no_row_for_a_later_item_to_inherit() {
        let dir = std::env::temp_dir().join(format!("sashimi-library-forget-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut cat = Catalog::open(&dir).unwrap();
        let id = cat.upsert_item(Item::new(ItemKey::Native(CompositionId("x".into())), IndexedMeta { title: "Banana".into(), ..Default::default() })).unwrap();
        cat.set_project_members("p", &[id]).unwrap();
        cat.conn.execute("INSERT INTO downloads(item, path, fingerprint) VALUES (?1, x'00', 'f')", [id.0]).unwrap();
        let count = |cat: &Catalog, table: &str, col: &str| -> i64 { cat.conn.query_row(&format!("SELECT COUNT(*) FROM {table} WHERE {col} = ?1"), [id.0], |r| r.get(0)).unwrap() };
        assert_eq!((count(&cat, "memberships", "item"), count(&cat, "downloads", "item"), count(&cat, "item_fts", "rowid")), (1, 1, 1));
        cat.forget_item(id).unwrap();
        for (t, c) in [("memberships", "item"), ("downloads", "item"), ("item_fts", "rowid"), ("items", "id"), ("personal", "item")] {
            assert_eq!(count(&cat, t, c), 0, "{t}");
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
