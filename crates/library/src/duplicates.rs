//! Two accessible files that declare one identity. Sashimi shows them and asks; it never picks one, never merges them and never
//! writes either file. At most one copy per composition is the writable primary, and promoting another one is always explicit.

use crate::catalog::{Catalog, CatalogError, CopyRole, DuplicateId, Item, PathMapping};
use crate::identity::{CompositionId, ItemKey, RevisionId};
use crate::probe::ModifiedState;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CopyInfo {
    pub path: PathBuf,
    pub mtime: i64,
    pub revision: Option<RevisionId>,
    pub modified_state: ModifiedState,
    pub role: CopyRole,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DuplicateGroup {
    pub id: DuplicateId,
    pub composition: CompositionId,
    pub copies: Vec<CopyInfo>,
}

/// The outcomes the user can choose for one copy, in the order the review offers them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Classification {
    Primary,
    ReadOnlyReplica,
    UnindexedBackup,
    /// The copy becomes a different song. `provenance` is the composition it came from.
    NewIdentity { provenance: CompositionId },
    /// Decide nothing yet: the interface opens a comparison.
    CompareFirst,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PrimaryError {
    /// Two accessible copies, none chosen.
    Unresolved,
    AlreadyPrimary,
    NotACopy,
    Catalog(CatalogError),
}
impl From<CatalogError> for PrimaryError {
    fn from(e: CatalogError) -> Self {
        PrimaryError::Catalog(e)
    }
}
impl std::fmt::Display for PrimaryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PrimaryError::Unresolved => write!(f, "Due file dichiarano la stessa composizione: scegli quale è la copia principale."),
            PrimaryError::AlreadyPrimary => write!(f, "Esiste già una copia principale: promuovine un'altra in modo esplicito."),
            PrimaryError::NotACopy => write!(f, "Il file non è una copia di questa composizione."),
            PrimaryError::Catalog(e) => write!(f, "{e}"),
        }
    }
}
impl std::error::Error for PrimaryError {}

/// What the catalog cannot do itself: the new identity has to be written into the `.score` by the save workflow.
/// Until then the catalog remembers what the file still declares, so a rescan does not undo the decision.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PendingRewrite {
    pub path: PathBuf,
    pub new_id: CompositionId,
    pub provenance: CompositionId,
}

/// Copies that compete for the writable role: not a replica, not a backup, and present.
fn competing(item: &Item) -> impl Iterator<Item = &PathMapping> {
    item.paths.iter().filter(|m| !m.missing && matches!(m.role, CopyRole::Unclassified | CopyRole::Primary))
}

impl Catalog {
    /// The identities that have more than one competing copy. External documents are not here: identical bytes at two paths
    /// are one document, and there is nothing to choose between.
    pub fn duplicates(&self) -> Result<Vec<DuplicateGroup>, CatalogError> {
        let mut out = Vec::new();
        for item in self.items()? {
            let ItemKey::Native(composition) = &item.key else { continue };
            if competing(&item).count() < 2 {
                continue;
            }
            let copies = item.paths.iter().filter(|m| !m.missing).map(|m| CopyInfo { path: m.path.clone(), mtime: m.mtime, revision: m.revision.clone(), modified_state: m.modified, role: m.role }).collect();
            out.push(DuplicateGroup { id: DuplicateId(item.id), composition: composition.clone(), copies });
        }
        Ok(out)
    }

    /// Records the user's decision about one copy. No file is read or written. A new identity returns the rewrite it asks for.
    pub fn classify(&mut self, group: DuplicateId, path: &Path, how: Classification) -> Result<Option<PendingRewrite>, PrimaryError> {
        let mut item = self.item(group.0)?.ok_or(PrimaryError::NotACopy)?;
        if !item.paths.iter().any(|m| m.path == path && !m.missing) {
            return Err(PrimaryError::NotACopy);
        }
        match how {
            Classification::CompareFirst => Ok(None),
            Classification::Primary => {
                if item.paths.iter().any(|m| m.role == CopyRole::Primary && m.path != path && !m.missing) {
                    return Err(PrimaryError::AlreadyPrimary);
                }
                set_role(&mut item, path, CopyRole::Primary);
                self.upsert_item(item)?;
                Ok(None)
            }
            Classification::ReadOnlyReplica => {
                set_role(&mut item, path, CopyRole::Replica);
                self.upsert_item(item)?;
                Ok(None)
            }
            Classification::UnindexedBackup => {
                set_role(&mut item, path, CopyRole::Backup);
                self.upsert_item(item)?;
                Ok(None)
            }
            Classification::NewIdentity { provenance } => {
                let ItemKey::Native(origin) = item.key.clone() else { return Err(PrimaryError::NotACopy) };
                if provenance != origin {
                    return Err(PrimaryError::NotACopy);
                }
                let at = item.paths.iter().position(|m| m.path == path).ok_or(PrimaryError::NotACopy)?;
                let mut moved = item.paths.remove(at);
                moved.role = CopyRole::Unclassified;
                moved.declared = Some(item.key.clone());
                let new_id = CompositionId::new();
                let mut fresh = Item::new(ItemKey::Native(new_id.clone()), item.meta.clone());
                fresh.paths.push(moved);
                fresh.provenance = Some(origin.clone());
                fresh.last_seen = item.last_seen;
                fresh.availability = item.availability;
                // one transaction: the copy is never in both items, never in neither
                self.batch(|c| -> Result<(), CatalogError> {
                    c.upsert_item(item)?;
                    c.upsert_item(fresh)?;
                    Ok(())
                })??;
                Ok(Some(PendingRewrite { path: path.to_path_buf(), new_id, provenance: origin }))
            }
        }
    }

    /// The one file a composition is edited in, when that is settled: the chosen primary, or the only copy there is.
    /// Two competing copies and no choice is `Unresolved`; a composition with no writable copy is `None`.
    pub fn writable_primary(&self, composition: &CompositionId) -> Result<Option<PathBuf>, PrimaryError> {
        let Some(item) = self.item_by_key(&ItemKey::Native(composition.clone()))? else { return Ok(None) };
        if let Some(m) = item.paths.iter().find(|m| !m.missing && m.role == CopyRole::Primary) {
            return Ok(Some(m.path.clone()));
        }
        let mut rivals = competing(&item);
        match (rivals.next(), rivals.next()) {
            (Some(only), None) => Ok(Some(only.path.clone())),
            (Some(_), Some(_)) => Err(PrimaryError::Unresolved),
            _ => Ok(None),
        }
    }

    /// Makes `path` the primary. The previous primary becomes a read-only replica: it is demoted by this call and by nothing else.
    pub fn promote(&mut self, composition: &CompositionId, path: &Path) -> Result<(), PrimaryError> {
        let mut item = self.item_by_key(&ItemKey::Native(composition.clone()))?.ok_or(PrimaryError::NotACopy)?;
        if !item.paths.iter().any(|m| m.path == path && !m.missing) {
            return Err(PrimaryError::NotACopy);
        }
        for m in item.paths.iter_mut().filter(|m| m.role == CopyRole::Primary && m.path != path) {
            m.role = CopyRole::Replica;
        }
        set_role(&mut item, path, CopyRole::Primary);
        self.upsert_item(item)?;
        Ok(())
    }
}

fn set_role(item: &mut Item, path: &Path, role: CopyRole) {
    for m in item.paths.iter_mut().filter(|m| m.path == path) {
        m.role = role;
    }
}

