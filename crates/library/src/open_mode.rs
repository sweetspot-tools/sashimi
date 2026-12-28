//! Opening an occurrence from a project, and what the user may then ask for. The pin decides what opens: the primary file only when
//! it is the pinned revision, otherwise exactly the pinned revision, read-only. The current content is never put in its place and
//! no hidden writable copy is made. The actions here are plans, data to show; comparing and adopting are done by the history layer.

use crate::catalog::Catalog;
use crate::duplicates::PrimaryError;
use crate::identity::{CompositionId, ItemKey, RevisionId};
use crate::project::{OccurrenceId, Pin, Project, ProjectId};
use crate::revisions::{MissingPinned, OccurrenceState, RevisionStore, resolve};
use std::path::PathBuf;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Reason {
    /// The pinned revision or content cannot be found. It is never replaced by the newest.
    Integrity(MissingPinned),
    /// Two copies claim the composition and none was chosen as primary.
    UnresolvedDuplicate,
    /// The composition has no reachable file or the occurrence is not in the project.
    Unavailable,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OpenMode {
    /// The writable primary, because it is the pinned state.
    Primary(PathBuf),
    /// The pinned revision, exactly, read-only.
    PinnedReadOnly { revision: RevisionId },
    /// The composition is only remote: the pinned state has to be downloaded first.
    NeedsDownload { pin: Pin },
    Blocked(Reason),
}

pub fn open_mode(project: &Project, id: &OccurrenceId, catalog: &Catalog, store: &dyn RevisionStore) -> OpenMode {
    let Some(o) = project.occurrence(id) else { return OpenMode::Blocked(Reason::Unavailable) };
    match resolve(project, id, catalog, store) {
        OccurrenceState::Integrity(m) => OpenMode::Blocked(Reason::Integrity(m)),
        OccurrenceState::Unresolved => OpenMode::Blocked(Reason::UnresolvedDuplicate),
        OccurrenceState::Unavailable => OpenMode::Blocked(Reason::Unavailable),
        OccurrenceState::RemoteOnly => OpenMode::NeedsDownload { pin: o.pin.clone() },
        OccurrenceState::Local(path) => match &o.pin {
            // resolve already checked that the file still holds the pinned content
            Pin::Unversioned(_) => OpenMode::Primary(path),
            Pin::Revision(pinned) => {
                if primary_revision(catalog, &o.composition, &path).as_ref() == Some(pinned) {
                    OpenMode::Primary(path)
                } else {
                    OpenMode::PinnedReadOnly { revision: pinned.clone() }
                }
            }
            Pin::Missing => OpenMode::Blocked(Reason::Unavailable),
        },
    }
}

/// The revision the primary file was last known to be at, if it says.
fn primary_revision(catalog: &Catalog, composition: &CompositionId, path: &std::path::Path) -> Option<RevisionId> {
    let item = catalog.item_by_key(&ItemKey::Native(composition.clone())).ok()??;
    item.paths.iter().find(|m| m.path == path).and_then(|m| m.revision.clone())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PinnedAction {
    Compare,
    UpdateOccurrenceToPrimary,
    AdoptPinnedAsNewBase,
}

/// Adopting the pinned state as a visible new working base: an ordinary new revision on top of the newest history, so nothing newer
/// is lost and nothing is rewritten.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AdoptPlan {
    pub composition: CompositionId,
    pub pinned: RevisionId,
    pub on_top_of: RevisionId,
    pub creates_new_revision: bool,
    pub rewrites_history: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ActionPlan {
    Compare { composition: CompositionId, pinned: RevisionId, against: RevisionId },
    /// Repins this occurrence, and only this one, to the primary's revision.
    Update { project: ProjectId, occurrence: OccurrenceId, composition: CompositionId, from: RevisionId, to: RevisionId },
    Adopt(AdoptPlan),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ActionError {
    NotInProject,
    /// An unversioned occurrence has no revisions to compare, update between or adopt.
    NotVersioned,
    PinnedRevisionMissing,
    /// The pin already is the primary's revision.
    AlreadyCurrent,
    NoPrimary,
    Unresolved,
    NotAnUpdate,
    Locked,
    Frozen,
    Stale,
    WrongProject,
}
impl std::fmt::Display for ActionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let text = match self {
            ActionError::NotInProject => "Il brano non è in questo progetto.",
            ActionError::NotVersioned => "Questo brano non ha una cronologia di revisioni.",
            ActionError::PinnedRevisionMissing => "La revisione fissata non si trova più: è un problema di integrità, non viene sostituita.",
            ActionError::AlreadyCurrent => "Il progetto è già alla revisione della copia principale.",
            ActionError::NoPrimary => "Non c'è una copia principale locale.",
            ActionError::Unresolved => "Due copie dichiarano lo stesso brano: scegli prima la principale.",
            ActionError::NotAnUpdate => "Questo piano non è un aggiornamento.",
            ActionError::Locked => "Il brano è bloccato alla sua revisione: sbloccalo per aggiornarlo.",
            ActionError::Frozen => "Il progetto è congelato: scongelalo per aggiornare.",
            ActionError::Stale => "Il progetto è cambiato dopo aver preparato il piano.",
            ActionError::WrongProject => "Questo piano appartiene a un altro progetto.",
        };
        write!(f, "{text}")
    }
}
impl std::error::Error for ActionError {}

/// What the user asked for, as data to show before anything happens.
pub fn plan_action(action: PinnedAction, project: &Project, id: &OccurrenceId, catalog: &Catalog, store: &dyn RevisionStore) -> Result<ActionPlan, ActionError> {
    let o = project.occurrence(id).ok_or(ActionError::NotInProject)?;
    let pinned = match &o.pin {
        Pin::Revision(r) => r.clone(),
        Pin::Unversioned(_) => return Err(ActionError::NotVersioned),
        Pin::Missing => return Err(ActionError::PinnedRevisionMissing),
    };
    if !store.has(&o.composition, &pinned) {
        return Err(ActionError::PinnedRevisionMissing);
    }
    let path = match catalog.writable_primary(&o.composition) {
        Ok(Some(p)) => p,
        Ok(None) | Err(PrimaryError::Catalog(_) | PrimaryError::AlreadyPrimary | PrimaryError::NotACopy) => return Err(ActionError::NoPrimary),
        Err(PrimaryError::Unresolved) => return Err(ActionError::Unresolved),
    };
    let primary = primary_revision(catalog, &o.composition, &path);
    if primary.as_ref() == Some(&pinned) {
        return Err(ActionError::AlreadyCurrent);
    }
    match action {
        PinnedAction::Compare => Ok(ActionPlan::Compare { composition: o.composition.clone(), pinned, against: primary.ok_or(ActionError::NoPrimary)? }),
        PinnedAction::UpdateOccurrenceToPrimary => Ok(ActionPlan::Update { project: project.id.clone(), occurrence: id.clone(), composition: o.composition.clone(), from: pinned, to: primary.ok_or(ActionError::NoPrimary)? }),
        PinnedAction::AdoptPinnedAsNewBase => {
            let head = store.latest(&o.composition).map(|s| s.revision).or(primary).ok_or(ActionError::NoPrimary)?;
            Ok(ActionPlan::Adopt(AdoptPlan { composition: o.composition.clone(), pinned, on_top_of: head, creates_new_revision: true, rewrites_history: false }))
        }
    }
}

/// Repins the one occurrence of an update plan. The project passed in is not edited.
pub fn apply_occurrence_update(project: &Project, plan: &ActionPlan) -> Result<Project, ActionError> {
    let ActionPlan::Update { project: pid, occurrence, composition, from, to } = plan else { return Err(ActionError::NotAnUpdate) };
    if pid != &project.id {
        return Err(ActionError::WrongProject);
    }
    if project.frozen {
        return Err(ActionError::Frozen);
    }
    match project.occurrence(occurrence) {
        Some(o) if o.pin == Pin::Revision(from.clone()) && &o.composition == composition => {
            if o.locked {
                return Err(ActionError::Locked);
            }
        }
        _ => return Err(ActionError::Stale),
    }
    let mut next = project.clone();
    if let Some(o) = next.occurrences.iter_mut().find(|o| &o.id == occurrence) {
        o.pin = Pin::Revision(to.clone());
    }
    Ok(next)
}
