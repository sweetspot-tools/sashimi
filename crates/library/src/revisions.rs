//! Where an occurrence stands against the revisions that exist, what is newer, and how a project moves to a newer revision: only
//! when asked, only after a plan the user could read, and never by fetching. Nothing in this module is called by a refresh.

use crate::catalog::{Availability, Catalog};
use crate::duplicates::PrimaryError;
use crate::identity::{CompositionId, RevisionId};
use crate::manifest::{ManifestError, to_manifest};
use crate::project::{NamedVersion, NamedVersionId, OccurrenceId, Pin, Project, ProjectId, ProjectSnapshot};
use std::path::PathBuf;

/// What the history knows about one revision, enough to decide whether it is worth looking at.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RevisionSummary {
    pub revision: RevisionId,
    pub author: Option<String>,
    pub summary: String,
}

/// The history of compositions, as the revision layer (spec 005) answers it. A fetch makes it learn about newer revisions; it never
/// touches a project.
pub trait RevisionStore {
    fn latest(&self, composition: &CompositionId) -> Option<RevisionSummary>;
    /// Can this revision still be served? A pinned revision that fails this is an integrity problem.
    fn has(&self, composition: &CompositionId, revision: &RevisionId) -> bool;
    /// Is `candidate` strictly later than `than` in the history of the composition? Different is not newer.
    fn is_newer(&self, composition: &CompositionId, candidate: &RevisionId, than: &RevisionId) -> bool;
}

/// A pin that points at something that cannot be found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MissingPinned {
    pub composition: CompositionId,
    pub pin: Pin,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OccurrenceState {
    /// The composition has a writable local file. Whether it is the pinned revision is for `open_mode` to say.
    Local(PathBuf),
    RemoteOnly,
    /// The composition is known but its files are not reachable now (an unmounted volume, a deleted file). The pin is kept.
    Unavailable,
    /// The pinned revision or content cannot be found. Never replaced by the newest.
    Integrity(MissingPinned),
    /// Two copies claim the composition and none was chosen as primary.
    Unresolved,
}

pub fn resolve(project: &Project, id: &OccurrenceId, catalog: &Catalog, store: &dyn RevisionStore) -> OccurrenceState {
    let Some(o) = project.occurrence(id) else { return OccurrenceState::Unavailable };
    let missing = || OccurrenceState::Integrity(MissingPinned { composition: o.composition.clone(), pin: o.pin.clone() });
    if o.pin == Pin::Missing {
        return missing();
    }
    let item = match catalog.item_by_key(&o.composition.item_key()) {
        Ok(Some(item)) => item,
        Ok(None) | Err(_) if o.remote.is_some() => return OccurrenceState::RemoteOnly,
        Ok(None) | Err(_) if matches!(&o.pin, Pin::Revision(r) if !store.has(&o.composition, r)) => return missing(),
        _ => return OccurrenceState::Unavailable,
    };
    if let Pin::Revision(r) = &o.pin {
        // a revision can be served by the history, or be the very file the catalog holds: a package carries the state and not the history
        let held = item.paths.iter().any(|m| !m.missing && m.revision.as_ref() == Some(r));
        if item.availability != Availability::RemoteOnly && !held && !store.has(&o.composition, r) {
            return missing();
        }
    }
    if item.availability == Availability::RemoteOnly {
        return OccurrenceState::RemoteOnly;
    }
    let path = match catalog.writable_primary(&o.composition) {
        Ok(Some(path)) => path,
        Err(PrimaryError::Unresolved) => return OccurrenceState::Unresolved,
        _ => return if o.remote.is_some() && item.paths.iter().all(|m| m.missing) { OccurrenceState::RemoteOnly } else { OccurrenceState::Unavailable },
    };
    if item.availability == Availability::Unavailable {
        return OccurrenceState::Unavailable;
    }
    if let Pin::Unversioned(fp) = &o.pin {
        // with no history, the pin is the content: the file only is the pinned state while it still holds it
        if !item.paths.iter().any(|m| m.path == path && &m.probe_fingerprint == fp) {
            return missing();
        }
    }
    OccurrenceState::Local(path)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdateInfo {
    pub occurrence: OccurrenceId,
    pub pinned: RevisionId,
    pub latest: RevisionId,
    pub author: Option<String>,
    pub summary: String,
    pub locked: bool,
    pub frozen: bool,
}

/// What is newer than what the project pins. Reports only: locked occurrences and frozen projects are listed too, the lock stops
/// adopting a change and never hides it.
pub fn available_updates(project: &Project, store: &dyn RevisionStore) -> Vec<UpdateInfo> {
    let mut out = Vec::new();
    for o in &project.occurrences {
        let Pin::Revision(pinned) = &o.pin else { continue };
        let Some(latest) = store.latest(&o.composition) else { continue };
        if store.is_newer(&o.composition, &latest.revision, pinned) {
            out.push(UpdateInfo { occurrence: o.id.clone(), pinned: pinned.clone(), latest: latest.revision, author: latest.author, summary: latest.summary, locked: o.locked, frozen: project.frozen });
        }
    }
    out
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlannedUpdate {
    pub occurrence: OccurrenceId,
    pub composition: CompositionId,
    pub from: RevisionId,
    pub to: RevisionId,
    pub author: Option<String>,
    pub summary: String,
    pub locked: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SkipReason {
    NotInProject,
    /// Nothing newer than the pin, or nothing to compare it with.
    NoUpdate,
}

/// What an update would do, made to be shown. It can only be made by `plan_updates` and only be applied by `apply` to the state it
/// was made from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdatePlan {
    project: ProjectId,
    entries: Vec<PlannedUpdate>,
    skipped: Vec<(OccurrenceId, SkipReason)>,
}
impl UpdatePlan {
    pub fn entries(&self) -> &[PlannedUpdate] {
        &self.entries
    }
    pub fn skipped(&self) -> &[(OccurrenceId, SkipReason)] {
        &self.skipped
    }
    pub fn project(&self) -> &ProjectId {
        &self.project
    }
}

pub fn plan_updates(project: &Project, store: &dyn RevisionStore, selected: &[OccurrenceId]) -> UpdatePlan {
    let all = available_updates(project, store);
    let mut plan = UpdatePlan { project: project.id.clone(), entries: Vec::new(), skipped: Vec::new() };
    for id in selected {
        let Some(o) = project.occurrence(id) else {
            plan.skipped.push((id.clone(), SkipReason::NotInProject));
            continue;
        };
        match all.iter().find(|u| &u.occurrence == id) {
            Some(u) => plan.entries.push(PlannedUpdate { occurrence: id.clone(), composition: o.composition.clone(), from: u.pinned.clone(), to: u.latest.clone(), author: u.author.clone(), summary: u.summary.clone(), locked: o.locked }),
            None => plan.skipped.push((id.clone(), SkipReason::NoUpdate)),
        }
    }
    plan
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UpdateError {
    /// The plan was not confirmed after being shown.
    NotConfirmed,
    WrongProject,
    Frozen,
    /// These occurrences are locked: unlock them first. None of the plan was applied.
    Locked(Vec<OccurrenceId>),
    /// The occurrence is gone or pinned elsewhere than when the plan was made.
    Stale(OccurrenceId),
}
impl std::fmt::Display for UpdateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            UpdateError::NotConfirmed => write!(f, "L'aggiornamento va prima rivisto e confermato."),
            UpdateError::WrongProject => write!(f, "Questo piano appartiene a un altro progetto."),
            UpdateError::Frozen => write!(f, "Il progetto è congelato: scongelalo per aggiornare."),
            UpdateError::Locked(ids) => write!(f, "{} brani sono bloccati alla loro revisione: sbloccali per aggiornarli.", ids.len()),
            UpdateError::Stale(_) => write!(f, "Il progetto è cambiato dopo aver preparato il piano: preparalo di nuovo."),
        }
    }
}
impl std::error::Error for UpdateError {}

/// Moves the pins of a reviewed plan, all or none. Returns the new project; the one passed in is not edited.
pub fn apply(project: &Project, plan: &UpdatePlan, confirmed: bool) -> Result<Project, UpdateError> {
    if !confirmed {
        return Err(UpdateError::NotConfirmed);
    }
    if plan.project != project.id {
        return Err(UpdateError::WrongProject);
    }
    if project.frozen {
        return Err(UpdateError::Frozen);
    }
    for e in &plan.entries {
        match project.occurrence(&e.occurrence) {
            Some(o) if o.pin == Pin::Revision(e.from.clone()) && o.composition == e.composition => {}
            _ => return Err(UpdateError::Stale(e.occurrence.clone())),
        }
    }
    let locked: Vec<_> = plan.entries.iter().filter(|e| project.occurrence(&e.occurrence).is_some_and(|o| o.locked)).map(|e| e.occurrence.clone()).collect();
    if !locked.is_empty() {
        return Err(UpdateError::Locked(locked));
    }
    let mut next = project.clone();
    for e in &plan.entries {
        if let Some(o) = next.occurrences.iter_mut().find(|o| o.id == e.occurrence) {
            o.pin = Pin::Revision(e.to.clone());
        }
    }
    Ok(next)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VersionError {
    BadName,
    DuplicateName,
    TooLarge,
    NotFound,
    /// A named version is never changed. Continue the project and name a later state.
    Immutable,
}
impl std::fmt::Display for VersionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            VersionError::BadName => write!(f, "Il nome della versione non è valido."),
            VersionError::DuplicateName => write!(f, "Esiste già una versione con questo nome."),
            VersionError::TooLarge => write!(f, "Il progetto è troppo grande per conservare un'altra versione."),
            VersionError::NotFound => write!(f, "Versione non trovata."),
            VersionError::Immutable => write!(f, "Una versione con nome non si modifica: continua il progetto e nomina uno stato successivo."),
        }
    }
}
impl std::error::Error for VersionError {}

/// Records the project as it is now: its metadata and every occurrence with its pin.
pub fn name_version(project: &mut Project, name: &str, now: i64) -> Result<NamedVersionId, VersionError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 256 {
        return Err(VersionError::BadName);
    }
    if project.versions.iter().any(|v| v.name == name) {
        return Err(VersionError::DuplicateName);
    }
    let id = NamedVersionId::new();
    project.versions.push(NamedVersion {
        id: id.clone(),
        name: name.to_string(),
        created_at: now,
        snapshot: ProjectSnapshot { name: project.name.clone(), profile: project.profile.clone(), groups: project.groups.clone(), occurrences: project.occurrences.clone(), shared_tags: project.shared_tags.clone(), fields: project.fields.clone() },
    });
    match to_manifest(project) {
        Ok(_) => Ok(id),
        Err(e) => {
            project.versions.pop();
            Err(match e {
                ManifestError::TooLarge => VersionError::TooLarge,
                _ => VersionError::BadName,
            })
        }
    }
}

/// What someone might try to change in a named version.
#[derive(Clone, Debug, PartialEq)]
pub enum NamedVersionEdit {
    Rename(String),
    Annotate(OccurrenceId, String),
    Repin(OccurrenceId, Pin),
}

/// Always refuses: it exists so every attempt to change a named version meets the same answer.
pub fn edit_named_version(project: &mut Project, id: &NamedVersionId, _edit: NamedVersionEdit) -> Result<(), VersionError> {
    if project.versions.iter().any(|v| &v.id == id) { Err(VersionError::Immutable) } else { Err(VersionError::NotFound) }
}
