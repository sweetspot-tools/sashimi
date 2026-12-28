//! Turning a project into a versioned one. It is explicit and it is all or nothing: every member has to be a native composition that
//! the user has already versioned, through the save and history flows that belong to them. This module lists what is not, checks
//! again at the end, and only then moves the pins to the real baseline revisions. It never imports a file and never makes history.

use crate::catalog::Catalog;
use crate::identity::{CompositionId, ItemKey, RevisionId};
use crate::project::{OccurrenceId, Pin, Project, ProjectId};
use std::path::PathBuf;

/// What the history layer knows. Versioning a composition is done there, one member at a time; this only asks.
pub trait Versioner {
    fn is_native_versioned(&self, composition: &CompositionId) -> bool;
    /// The revision the user's versioning step created for a composition: the one a converted project pins.
    fn baseline_revision(&self, composition: &CompositionId) -> Option<RevisionId>;
    /// The native composition an external document was saved as, once it was.
    fn native_identity_of(&self, external: &CompositionId) -> Option<CompositionId>;
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NotVersionedReason {
    /// A native composition in a file that is not a `.score`: save it as one first.
    NotNative,
    /// A native `.score` that has no history yet.
    NotVersioned,
    /// An external-format document: it becomes native when saved as `.score`.
    External,
    /// There is nothing to version: the file is gone, unreachable, or was never recorded.
    Missing,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UnversionedMember {
    pub occurrence: OccurrenceId,
    /// The file the user has to save or version, when there is one.
    pub path: Option<PathBuf>,
    pub reason: NotVersionedReason,
}

/// The list shown before converting. Making it, and dropping it, change nothing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConversionPlan {
    pub project: ProjectId,
    pub unversioned: Vec<UnversionedMember>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Blocked {
    /// These members are still not versioned native compositions. The project was not changed.
    Members(Vec<UnversionedMember>),
    WrongProject,
}
impl std::fmt::Display for Blocked {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Blocked::Members(m) => write!(f, "{} composizioni vanno ancora salvate come .score e versionate prima di attivare le versioni del progetto.", m.len()),
            Blocked::WrongProject => write!(f, "Questo elenco appartiene a un altro progetto."),
        }
    }
}
impl std::error::Error for Blocked {}

fn is_score(path: &std::path::Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("score"))
}

/// Every member that is not yet a versioned native composition, with the reason and the file.
pub fn plan_versioning(project: &Project, catalog: &Catalog, versioner: &dyn Versioner) -> ConversionPlan {
    ConversionPlan { project: project.id.clone(), unversioned: unversioned_members(project, catalog, versioner) }
}

fn unversioned_members(project: &Project, catalog: &Catalog, versioner: &dyn Versioner) -> Vec<UnversionedMember> {
    let mut out = Vec::new();
    for o in &project.occurrences {
        let key = match o.composition.external_content() {
            Some(fp) => ItemKey::External(fp),
            None => ItemKey::Native(o.composition.clone()),
        };
        let item = catalog.item_by_key(&key).ok().flatten();
        // the file the user would act on: the writable primary when there is one, else any copy that still exists
        let path = item.as_ref().and_then(|i| {
            catalog.writable_primary(&o.composition).ok().flatten().or_else(|| i.paths.iter().find(|m| !m.missing).map(|m| m.path.clone()))
        });
        let reason = if matches!(o.pin, Pin::Missing) || path.is_none() {
            Some(NotVersionedReason::Missing)
        } else if o.composition.is_external() {
            // saved as `.score` since? then it is a native composition and the project can follow it
            match versioner.native_identity_of(&o.composition) {
                Some(native) if versioner.is_native_versioned(&native) => None,
                _ => Some(NotVersionedReason::External),
            }
        } else if !path.as_deref().is_some_and(is_score) {
            Some(NotVersionedReason::NotNative)
        } else if !versioner.is_native_versioned(&o.composition) {
            Some(NotVersionedReason::NotVersioned)
        } else {
            None
        };
        if let Some(reason) = reason {
            out.push(UnversionedMember { occurrence: o.id.clone(), path, reason });
        }
    }
    out
}

/// Makes the project versioned once every member is a versioned native composition. The pins move to the baseline revisions the
/// history layer reports; an external document's occurrence follows the composition it was saved as. All or nothing.
pub fn enable_versioning(project: &mut Project, plan: &ConversionPlan, versioner: &dyn Versioner) -> Result<(), Blocked> {
    if plan.project != project.id {
        return Err(Blocked::WrongProject);
    }
    // the plan is what the user saw: members added or changed since are checked again, not trusted
    let mut next = project.clone();
    let mut blocked = Vec::new();
    for (o, n) in project.occurrences.iter().zip(next.occurrences.iter_mut()) {
        let composition = if o.composition.is_external() { versioner.native_identity_of(&o.composition) } else { Some(o.composition.clone()) };
        let target = composition.filter(|c| versioner.is_native_versioned(c)).and_then(|c| versioner.baseline_revision(&c).map(|r| (c, r)));
        match (target, &o.pin) {
            // a member pinned to nothing is an integrity problem the conversion must not paper over
            (Some((c, revision)), pin) if !matches!(pin, Pin::Missing) => {
                n.composition = c;
                if matches!(pin, Pin::Unversioned(_)) {
                    n.pin = Pin::Revision(revision);
                }
            }
            _ => blocked.push(o.id.clone()),
        }
    }
    // a member the plan found missing blocks too, whatever the history says: there is no file to stand behind the conversion. Fixing
    // it means a new plan.
    let missing = |id: &OccurrenceId| plan.unversioned.iter().find(|m| &m.occurrence == id && m.reason == NotVersionedReason::Missing);
    let stuck: Vec<UnversionedMember> = project
        .occurrences
        .iter()
        .filter(|o| blocked.contains(&o.id) || missing(&o.id).is_some())
        .map(|o| missing(&o.id).cloned().unwrap_or_else(|| member_for(project, &o.id, versioner)))
        .collect();
    if !stuck.is_empty() {
        return Err(Blocked::Members(stuck));
    }
    next.versioned = true;
    *project = next;
    Ok(())
}

/// The reason a member still blocks, without the catalog: what the versioner says is all there is at this point.
fn member_for(project: &Project, id: &OccurrenceId, versioner: &dyn Versioner) -> UnversionedMember {
    let o = project.occurrence(id).expect("the id comes from this project");
    let reason = if matches!(o.pin, Pin::Missing) {
        NotVersionedReason::Missing
    } else if o.composition.is_external() && versioner.native_identity_of(&o.composition).is_none() {
        NotVersionedReason::External
    } else {
        NotVersionedReason::NotVersioned
    };
    UnversionedMember { occurrence: id.clone(), path: None, reason }
}
