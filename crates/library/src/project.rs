//! A project: an ordered, grouped list of occurrences. An occurrence is a place in the project that points to a composition at an
//! exact pinned revision. It carries its own notes and fields and never a copy of the song, so the same song can appear twice with
//! two different meanings, and everything here is keyed by occurrence, never by composition.

use crate::identity::{CompositionId, Fingerprint, RevisionId};
use crate::profile::{FieldValue, ProfileDef};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

pub const SCHEMA: u32 = 1;
const ID_MAX: usize = 64;

/// An identifier that ends up in a path or is looked up by text: short, plain, and unable to leave a folder.
pub(crate) fn safe_id(s: &str) -> Result<(), String> {
    let reserved = ["con", "prn", "aux", "nul"].contains(&s.to_ascii_lowercase().as_str()) || (s.len() == 4 && matches!(&s.to_ascii_lowercase()[..3], "com" | "lpt") && s.as_bytes()[3].is_ascii_digit());
    let ok = !s.is_empty() && s.len() <= ID_MAX && !s.starts_with('.') && !s.ends_with('.') && !reserved && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if ok { Ok(()) } else { Err(format!("identificatore non valido: {s:?}")) }
}

macro_rules! id_type {
    ($(#[$doc:meta])* $name:ident) => {
        $(#[$doc])*
        #[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
        #[serde(try_from = "String", into = "String")]
        pub struct $name(pub String);
        impl $name {
            pub fn new() -> $name {
                $name(Uuid::new_v4().to_string())
            }
            pub fn parse(s: &str) -> Result<$name, String> {
                safe_id(s)?;
                Ok($name(s.to_string()))
            }
        }
        impl Default for $name {
            fn default() -> Self {
                Self::new()
            }
        }
        impl TryFrom<String> for $name {
            type Error = String;
            fn try_from(s: String) -> Result<Self, String> {
                safe_id(&s)?;
                Ok($name(s))
            }
        }
        impl From<$name> for String {
            fn from(v: $name) -> String {
                v.0
            }
        }
    };
}
id_type!(ProjectId);
id_type!(OccurrenceId);
id_type!(GroupId);
id_type!(NamedVersionId);

/// What an occurrence points at. There is no "latest": a pin always names exactly one state, or says plainly that it has none.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, tag = "kind", content = "value", rename_all = "snake_case")]
pub enum Pin {
    Revision(RevisionId),
    /// A composition with no history: pinned by the fingerprint of its content.
    Unversioned(Fingerprint),
    /// The composition is gone or the pin was never recorded. Shown as an integrity problem, never replaced by the newest.
    Missing,
}

/// Where a remote project or composition lives: the id of a configured remote and a path inside it. No address with a login, no key.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RemoteRef {
    pub remote: String,
    pub path: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Occurrence {
    pub id: OccurrenceId,
    pub composition: CompositionId,
    pub pin: Pin,
    #[serde(default)]
    pub remote: Option<RemoteRef>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub group: Option<GroupId>,
    #[serde(default)]
    pub locked: bool,
    #[serde(default)]
    pub offline: bool,
    #[serde(default)]
    pub fields: BTreeMap<String, FieldValue>,
}

impl Occurrence {
    pub fn new(composition: CompositionId, pin: Pin) -> Occurrence {
        Occurrence { id: OccurrenceId::new(), composition, pin, remote: None, title: None, notes: String::new(), group: None, locked: false, offline: false, fields: BTreeMap::new() }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Group {
    pub id: GroupId,
    pub name: String,
    #[serde(default)]
    pub fields: BTreeMap<String, FieldValue>,
}

/// A named, immutable snapshot of a project: its metadata and every occurrence with the exact revision it was pinned to. Continuing
/// work makes a later project state; the snapshot never moves. It holds no earlier snapshots.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NamedVersion {
    pub id: NamedVersionId,
    pub name: String,
    pub created_at: i64,
    pub snapshot: ProjectSnapshot,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectSnapshot {
    pub name: String,
    pub profile: ProfileDef,
    pub groups: Vec<Group>,
    pub occurrences: Vec<Occurrence>,
    pub shared_tags: BTreeSet<String>,
    pub fields: BTreeMap<String, FieldValue>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Project {
    pub id: ProjectId,
    pub name: String,
    pub profile: ProfileDef,
    #[serde(default)]
    pub groups: Vec<Group>,
    #[serde(default)]
    pub occurrences: Vec<Occurrence>,
    #[serde(default)]
    pub frozen: bool,
    /// Tags that belong to the project and travel with it. Personal labels never appear here.
    #[serde(default)]
    pub shared_tags: BTreeSet<String>,
    #[serde(default)]
    pub versions: Vec<NamedVersion>,
    /// Values of the profile's project-scope fields.
    #[serde(default)]
    pub fields: BTreeMap<String, FieldValue>,
    /// Backed by a private metadata repository: every member is a native versioned composition pinned to a real revision. Turned on
    /// only by `versioning::enable_versioning`.
    #[serde(default)]
    pub versioned: bool,
    pub schema: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProjectError {
    NoSuchOccurrence,
    NoSuchGroup,
    DuplicateOccurrence,
    IndexOutOfRange,
    /// A versioned project never takes in an unversioned member or gives it made-up history.
    UnversionedInVersionedProject,
}
impl std::fmt::Display for ProjectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ProjectError::NoSuchOccurrence => write!(f, "Il brano non è in questo progetto."),
            ProjectError::NoSuchGroup => write!(f, "Il gruppo non esiste in questo progetto."),
            ProjectError::DuplicateOccurrence => write!(f, "Questa occorrenza è già nel progetto."),
            ProjectError::IndexOutOfRange => write!(f, "Posizione fuori dall'elenco."),
            ProjectError::UnversionedInVersionedProject => write!(f, "Un progetto con versioni accetta solo composizioni già versionate."),
        }
    }
}
impl std::error::Error for ProjectError {}

impl Project {
    pub fn new(name: &str) -> Project {
        Project { id: ProjectId::new(), name: name.into(), profile: ProfileDef::generic(), groups: Vec::new(), occurrences: Vec::new(), frozen: false, shared_tags: BTreeSet::new(), versions: Vec::new(), fields: BTreeMap::new(), versioned: false, schema: SCHEMA }
    }

    /// A new project that starts from one of the curated profiles.
    pub fn from_template(name: &str, template: &str) -> Option<Project> {
        let mut p = Project::new(name);
        p.profile = crate::profile::builtin_profile(template)?;
        Some(p)
    }

    pub fn occurrence(&self, id: &OccurrenceId) -> Option<&Occurrence> {
        self.occurrences.iter().find(|o| &o.id == id)
    }

    fn occurrence_mut(&mut self, id: &OccurrenceId) -> Result<&mut Occurrence, ProjectError> {
        self.occurrences.iter_mut().find(|o| &o.id == id).ok_or(ProjectError::NoSuchOccurrence)
    }

    /// Adds at the end. An occurrence whose id is already taken gets a fresh one: the same song twice is two occurrences.
    pub fn add_occurrence(&mut self, mut o: Occurrence) -> OccurrenceId {
        while self.occurrence(&o.id).is_some() {
            o.id = OccurrenceId::new();
        }
        let id = o.id.clone();
        self.occurrences.push(o);
        id
    }

    /// Adds an occurrence that must keep its id, as a restore does.
    pub fn try_add_occurrence(&mut self, o: Occurrence) -> Result<OccurrenceId, ProjectError> {
        if self.occurrence(&o.id).is_some() {
            return Err(ProjectError::DuplicateOccurrence);
        }
        if self.versioned && matches!(o.pin, Pin::Unversioned(_)) {
            return Err(ProjectError::UnversionedInVersionedProject);
        }
        let id = o.id.clone();
        self.occurrences.push(o);
        Ok(id)
    }

    /// Removes exactly this occurrence and returns it. Another occurrence of the same composition is not touched.
    pub fn remove_occurrence(&mut self, id: &OccurrenceId) -> Result<Occurrence, ProjectError> {
        let at = self.occurrences.iter().position(|o| &o.id == id).ok_or(ProjectError::NoSuchOccurrence)?;
        Ok(self.occurrences.remove(at))
    }

    /// Moves it so that it ends at index `to` of the new order. No other occurrence changes.
    pub fn move_occurrence(&mut self, id: &OccurrenceId, to: usize) -> Result<(), ProjectError> {
        let at = self.occurrences.iter().position(|o| &o.id == id).ok_or(ProjectError::NoSuchOccurrence)?;
        if to >= self.occurrences.len() {
            return Err(ProjectError::IndexOutOfRange);
        }
        let o = self.occurrences.remove(at);
        self.occurrences.insert(to, o);
        Ok(())
    }

    pub fn annotate(&mut self, id: &OccurrenceId, notes: &str) -> Result<(), ProjectError> {
        self.occurrence_mut(id)?.notes = notes.to_string();
        Ok(())
    }

    pub fn set_title(&mut self, id: &OccurrenceId, title: Option<String>) -> Result<(), ProjectError> {
        self.occurrence_mut(id)?.title = title;
        Ok(())
    }

    pub fn set_flags(&mut self, id: &OccurrenceId, locked: bool, offline: bool) -> Result<(), ProjectError> {
        let o = self.occurrence_mut(id)?;
        o.locked = locked;
        o.offline = offline;
        Ok(())
    }

    pub fn set_field(&mut self, id: &OccurrenceId, key: &str, value: FieldValue) -> Result<(), ProjectError> {
        self.occurrence_mut(id)?.fields.insert(key.to_string(), value);
        Ok(())
    }

    pub fn add_group(&mut self, name: &str) -> GroupId {
        let id = GroupId::new();
        self.groups.push(Group { id: id.clone(), name: name.into(), fields: BTreeMap::new() });
        id
    }

    pub fn set_group_field(&mut self, id: &GroupId, key: &str, value: FieldValue) -> Result<(), ProjectError> {
        self.groups.iter_mut().find(|g| &g.id == id).ok_or(ProjectError::NoSuchGroup)?.fields.insert(key.to_string(), value);
        Ok(())
    }

    pub fn set_group(&mut self, id: &OccurrenceId, group: Option<GroupId>) -> Result<(), ProjectError> {
        if let Some(g) = &group {
            if !self.groups.iter().any(|x| &x.id == g) {
                return Err(ProjectError::NoSuchGroup);
            }
        }
        self.occurrence_mut(id)?.group = group;
        Ok(())
    }

    /// Removes a group. Its occurrences stay in the project, ungrouped.
    pub fn remove_group(&mut self, id: &GroupId) -> Result<(), ProjectError> {
        let at = self.groups.iter().position(|g| &g.id == id).ok_or(ProjectError::NoSuchGroup)?;
        self.groups.remove(at);
        for o in self.occurrences.iter_mut().filter(|o| o.group.as_ref() == Some(id)) {
            o.group = None;
        }
        Ok(())
    }

    /// A project from the earlier reference style (a project repository pinning each composition by a submodule commit). The project
    /// keeps its identifier, so a remote that already knows it still does. A member with no recorded revision is pinned to nothing.
    pub fn from_legacy(l: crate::manifest::LegacyProject) -> Result<Project, crate::manifest::ManifestError> {
        let id = ProjectId::parse(&l.id).map_err(crate::manifest::ManifestError::Invalid)?;
        let mut p = Project::new(&l.name);
        p.id = id;
        p.versioned = true;
        for m in l.members {
            let pin = match m.revision {
                Some(r) => Pin::Revision(RevisionId(r)),
                None => Pin::Missing,
            };
            p.add_occurrence(Occurrence::new(CompositionId(m.composition), pin));
        }
        Ok(p)
    }
}
