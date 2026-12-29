//! Private remotes: what the library may learn from them and what it never does. Access is limited to repositories the user
//! authorized; adding a remote project brings back its manifest and compact metadata and no song; a refresh updates metadata
//! and marks what it could not reach as stale. A remote can describe a project, it cannot decide anything for the user: no pin
//! of a local project is ever changed here.

use crate::atomic::atomic_write;
use crate::catalog::{Availability, Catalog, CatalogError, Item, ItemId};
use crate::identity::{CompositionId, ItemKey, RevisionId};
use crate::manifest::{ManifestError, save_project, validate};
use crate::probe::IndexedMeta;
use crate::project::{Project, ProjectId, RemoteRef, safe_id};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::path::Path;

/// A repository the library may talk to. There is no field for a secret: credentials live in the operating system's secure storage
/// and are used by the provider, never recorded here.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RemoteDescriptor {
    pub id: String,
    pub provider: String,
    pub url: String,
    pub authorized: bool,
}

fn valid_url(url: &str) -> Result<(), RemoteError> {
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("ssh://"));
    let ok = rest.is_some_and(|r| {
        let host = r.split('/').next().unwrap_or("");
        !host.is_empty() && !host.contains('@') && !r.contains(['?', '#']) && !url.chars().any(|c| c.is_whitespace() || c.is_control())
    });
    if ok && url.len() <= 2048 { Ok(()) } else { Err(RemoteError::Invalid("indirizzo del repository non valido: niente accessi, parametri o schemi diversi da https e ssh".into())) }
}

impl RemoteDescriptor {
    pub fn validate(&self) -> Result<(), RemoteError> {
        safe_id(&self.id).map_err(RemoteError::Invalid)?;
        if self.provider.is_empty() || self.provider.chars().count() > 64 {
            return Err(RemoteError::Invalid("fornitore non valido".into()));
        }
        valid_url(&self.url)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ManifestKind {
    Project,
    Composition,
}

/// An entry of a remote's catalog: something that exists there and could be added.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteManifest {
    pub remote: String,
    pub kind: ManifestKind,
    pub path: String,
    pub title: String,
}

/// The compact metadata a remote reports for one member, enough to list it without downloading it.
#[derive(Clone, Debug, PartialEq)]
pub struct MemberMeta {
    pub composition: CompositionId,
    pub meta: IndexedMeta,
}

/// What adding a remote project downloads: the project manifest (profile, groups, order, exact pins) and its members' metadata.
#[derive(Clone, Debug, PartialEq)]
pub struct ProjectManifest {
    pub project: Project,
    pub members: Vec<MemberMeta>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RemoteError {
    UnknownRemote,
    Unauthorized,
    NotFound,
    Offline(String),
    Invalid(String),
    Catalog(String),
}
impl std::fmt::Display for RemoteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RemoteError::UnknownRemote => write!(f, "Repository remoto sconosciuto."),
            RemoteError::Unauthorized => write!(f, "Non hai autorizzato questo repository."),
            RemoteError::NotFound => write!(f, "Non trovato sul repository remoto."),
            RemoteError::Offline(e) => write!(f, "Il repository remoto non risponde: {e}"),
            RemoteError::Invalid(e) => write!(f, "{e}"),
            RemoteError::Catalog(e) => write!(f, "{e}"),
        }
    }
}
impl std::error::Error for RemoteError {}
impl From<CatalogError> for RemoteError {
    fn from(e: CatalogError) -> Self {
        RemoteError::Catalog(e.to_string())
    }
}
impl From<rusqlite::Error> for RemoteError {
    fn from(e: rusqlite::Error) -> Self {
        RemoteError::Catalog(e.to_string())
    }
}

/// What a remote can be asked. The Git-backed provider is part of the history layer (spec 005); tests use `FakeRemote`.
pub trait RemoteProvider {
    fn catalog_manifests(&self, remote: &RemoteDescriptor) -> Result<Vec<RemoteManifest>, RemoteError>;
    fn fetch_project(&self, project: &RemoteRef) -> Result<ProjectManifest, RemoteError>;
    /// Delivers exactly this revision of a composition to `dest`.
    fn fetch_revision(&self, composition: &RemoteRef, revision: &RevisionId, dest: &Path) -> Result<(), RemoteError>;
    fn create_private_catalog(&self) -> Result<RemoteDescriptor, RemoteError>;
    /// Deletes what the owner holds at this reference: the composition and its history. `NotFound` means it is already gone.
    fn delete_owned(&self, at: &RemoteRef) -> Result<(), RemoteError>;
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RemoteAddError {
    UnknownRemote,
    NotAuthorized,
    AlreadyAdded(ProjectId),
    Remote(RemoteError),
    /// What the remote sent is not acceptable. Nothing of it was kept.
    Rejected(String),
    Catalog(CatalogError),
}
impl std::fmt::Display for RemoteAddError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RemoteAddError::UnknownRemote => write!(f, "Repository remoto sconosciuto."),
            RemoteAddError::NotAuthorized => write!(f, "Autorizza prima questo repository."),
            RemoteAddError::AlreadyAdded(id) => write!(f, "Il progetto {} è già nella libreria.", id.0),
            RemoteAddError::Remote(e) => write!(f, "{e}"),
            RemoteAddError::Rejected(why) => write!(f, "Il progetto remoto non è stato accettato: {why}"),
            RemoteAddError::Catalog(e) => write!(f, "{e}"),
        }
    }
}
impl std::error::Error for RemoteAddError {}
impl From<CatalogError> for RemoteAddError {
    fn from(e: CatalogError) -> Self {
        RemoteAddError::Catalog(e)
    }
}

#[derive(Debug, Default)]
pub struct Discovery {
    pub manifests: Vec<RemoteManifest>,
    pub skipped_unauthorized: usize,
    pub failed: Vec<(String, RemoteError)>,
}

#[derive(Debug, Default)]
pub struct RefreshReport {
    /// Remote-only items whose metadata was updated or whose stale mark was cleared.
    pub refreshed: usize,
    pub marked_stale: usize,
    pub skipped_unauthorized: usize,
    pub failed: Vec<(String, RemoteError)>,
}

impl Catalog {
    /// Records a repository. The user decides `authorized`; nothing a remote says can change it.
    pub fn add_remote(&mut self, d: RemoteDescriptor) -> Result<(), RemoteError> {
        d.validate()?;
        self.conn.execute("INSERT INTO remotes(id, provider, url, authorized) VALUES (?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, url = excluded.url, authorized = excluded.authorized", params![d.id, d.provider, d.url, d.authorized])?;
        Ok(())
    }

    pub fn set_remote_authorized(&mut self, id: &str, authorized: bool) -> Result<(), RemoteError> {
        match self.conn.execute("UPDATE remotes SET authorized = ?2 WHERE id = ?1", params![id, authorized])? {
            0 => Err(RemoteError::UnknownRemote),
            _ => Ok(()),
        }
    }

    pub fn remotes(&self) -> Result<Vec<RemoteDescriptor>, RemoteError> {
        let mut st = self.conn.prepare("SELECT id, provider, url, authorized FROM remotes ORDER BY id")?;
        let rows = st.query_map([], |r| Ok(RemoteDescriptor { id: r.get(0)?, provider: r.get(1)?, url: r.get(2)?, authorized: r.get(3)? }))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    fn remote(&self, id: &str) -> Result<Option<RemoteDescriptor>, RemoteError> {
        Ok(self.remotes()?.into_iter().find(|r| r.id == id))
    }

    /// Asks the catalogs of the authorized repositories what they hold. The others are not contacted.
    pub fn discover(&self, provider: &dyn RemoteProvider) -> Discovery {
        let mut out = Discovery::default();
        let remotes = match self.remotes() {
            Ok(r) => r,
            Err(e) => {
                out.failed.push((String::new(), e));
                return out;
            }
        };
        for r in remotes {
            if !r.authorized {
                out.skipped_unauthorized += 1;
                continue;
            }
            match provider.catalog_manifests(&r) {
                Ok(mut m) => out.manifests.append(&mut m),
                Err(e) => out.failed.push((r.id, e)),
            }
        }
        out
    }

    /// Creates a private catalog repository. Only ever called because the user asked: nothing else in the library does.
    pub fn create_private_catalog(&mut self, provider: &dyn RemoteProvider) -> Result<RemoteDescriptor, RemoteError> {
        let mut made = provider.create_private_catalog()?;
        made.authorized = true;
        self.add_remote(made.clone())?;
        Ok(made)
    }

    /// Adds a remote project to the library: its manifest, profile, groups, order, exact pins and the members' compact metadata. No
    /// composition is downloaded. Members already on this computer are left exactly as they are.
    pub fn add_remote_project(&mut self, provider: &dyn RemoteProvider, from: &RemoteRef) -> Result<ProjectId, RemoteAddError> {
        let remote = self.remote(&from.remote).map_err(RemoteAddError::Remote)?.ok_or(RemoteAddError::UnknownRemote)?;
        if !remote.authorized {
            return Err(RemoteAddError::NotAuthorized);
        }
        if let Some(existing) = self.conn.query_row("SELECT project FROM project_remotes WHERE remote = ?1 AND path = ?2", params![from.remote, from.path], |r| r.get::<_, String>(0)).optional().map_err(CatalogError::from)? {
            return Err(RemoteAddError::AlreadyAdded(ProjectId(existing)));
        }
        let ProjectManifest { project, members } = provider.fetch_project(from).map_err(RemoteAddError::Remote)?;
        validate(&project).map_err(|e| RemoteAddError::Rejected(e.to_string()))?;
        let known: HashSet<String> = self.remotes().map_err(RemoteAddError::Remote)?.into_iter().filter(|r| r.authorized).map(|r| r.id).collect();
        if project.occurrences.iter().any(|o| o.remote.as_ref().is_some_and(|r| !known.contains(&r.remote))) {
            return Err(RemoteAddError::Rejected("un brano rimanda a un repository che non hai autorizzato".into()));
        }
        if crate::manifest::load_project(self.dir(), &project.id).is_ok() || self.conn.query_row("SELECT 1 FROM project_remotes WHERE project = ?1", [&project.id.0], |_| Ok(())).optional().map_err(CatalogError::from)?.is_some() {
            return Err(RemoteAddError::AlreadyAdded(project.id.clone()));
        }
        let by_composition: HashMap<&CompositionId, &IndexedMeta> = members.iter().map(|m| (&m.composition, &m.meta)).collect();
        let ids = self
            .batch(|c| -> Result<Vec<ItemId>, CatalogError> {
                let mut ids = Vec::new();
                let mut seen = HashSet::new();
                for o in &project.occurrences {
                    if !seen.insert(&o.composition) {
                        continue;
                    }
                    let key = ItemKey::Native(o.composition.clone());
                    match c.item_by_key(&key)? {
                        Some(existing) => ids.push(existing.id),
                        None => {
                            let meta = by_composition.get(&o.composition).map(|m| (*m).clone()).unwrap_or_default();
                            let mut item = Item::new(key, meta);
                            item.availability = Availability::RemoteOnly;
                            ids.push(c.upsert_item(item)?);
                        }
                    }
                }
                c.set_project_members(&project.id.0, &ids)?;
                Ok(ids)
            })?
            .map_err(|e| match e {
                CatalogError::MetaTooLarge => RemoteAddError::Rejected("i metadati di un brano sono troppo grandi".into()),
                other => RemoteAddError::Catalog(other),
            });
        let _ = ids?;
        if let Err(e) = save_project(self.dir(), &project) {
            self.set_project_members(&project.id.0, &[])?;
            return Err(RemoteAddError::Rejected(match e {
                ManifestError::Io(io) => io,
                other => other.to_string(),
            }));
        }
        self.conn.execute("INSERT INTO project_remotes(project, remote, path) VALUES (?1,?2,?3)", params![project.id.0, from.remote, from.path]).map_err(CatalogError::from)?;
        Ok(project.id)
    }

    /// Asks every authorized remote about the projects added from it. Metadata of remote-only items is updated; what could not be
    /// reached is marked stale and keeps its last known metadata. No project, pin or local item is changed.
    pub fn refresh(&mut self, provider: &dyn RemoteProvider) -> RefreshReport {
        let mut report = RefreshReport::default();
        let Ok(remotes) = self.remotes() else { return report };
        for r in remotes {
            if !r.authorized {
                report.skipped_unauthorized += 1;
                continue;
            }
            let Ok(projects) = self.projects_of(&r.id) else { continue };
            for (project, path) in projects {
                let answer = provider.fetch_project(&RemoteRef { remote: r.id.clone(), path }).and_then(|pm| {
                    if pm.project.id.0 != project {
                        Err(RemoteError::Invalid("il repository ha risposto con un altro progetto".into()))
                    } else {
                        validate(&pm.project).map(|_| pm).map_err(|e| RemoteError::Invalid(e.to_string()))
                    }
                });
                match answer {
                    Ok(pm) => {
                        for m in pm.members {
                            let Ok(Some(mut item)) = self.item_by_key(&ItemKey::Native(m.composition.clone())) else { continue };
                            if item.availability != Availability::RemoteOnly || (item.meta == m.meta && !item.stale) {
                                continue;
                            }
                            item.meta = m.meta;
                            item.stale = false;
                            if self.upsert_item(item).is_ok() {
                                report.refreshed += 1;
                            }
                        }
                    }
                    Err(e) => {
                        report.failed.push((r.id.clone(), e));
                        for id in self.project_members(&project).unwrap_or_default() {
                            if let Ok(Some(mut item)) = self.item(id) {
                                if item.availability == Availability::RemoteOnly && !item.stale {
                                    item.stale = true;
                                    if self.upsert_item(item).is_ok() {
                                        report.marked_stale += 1;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        report
    }

    fn projects_of(&self, remote: &str) -> Result<Vec<(String, String)>, RemoteError> {
        let mut st = self.conn.prepare("SELECT project, path FROM project_remotes WHERE remote = ?1 ORDER BY project")?;
        let rows = st.query_map([remote], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }
}

/// A remote that lives in memory, for tests: it counts what is asked of it and fails on demand.
#[derive(Default)]
pub struct FakeRemote {
    descriptors: Vec<RemoteDescriptor>,
    projects: RefCell<HashMap<(String, String), ProjectManifest>>,
    manifests: HashMap<String, Vec<RemoteManifest>>,
    revisions: HashMap<(String, String, String), Vec<u8>>,
    failing: RefCell<HashSet<String>>,
    truncating: RefCell<HashSet<String>>,
    fetched: RefCell<Vec<(String, String)>>,
    queried: RefCell<Vec<String>>,
    revision_fetches: Cell<usize>,
    catalogs_created: Cell<usize>,
    deleted: RefCell<Vec<RemoteRef>>,
}

impl FakeRemote {
    pub fn new() -> FakeRemote {
        FakeRemote::default()
    }
    pub fn with_descriptor(mut self, d: RemoteDescriptor) -> FakeRemote {
        self.descriptors.push(d);
        self
    }
    pub fn with_project(self, remote: &str, path: &str, pm: ProjectManifest) -> FakeRemote {
        self.set_project(remote, path, pm);
        self
    }
    pub fn with_manifests(mut self, remote: &str, m: Vec<RemoteManifest>) -> FakeRemote {
        self.manifests.insert(remote.to_string(), m);
        self
    }
    pub fn with_revision(mut self, remote: &str, path: &str, revision: &str, bytes: Vec<u8>) -> FakeRemote {
        self.revisions.insert((remote.to_string(), path.to_string(), revision.to_string()), bytes);
        self
    }
    pub fn set_project(&self, remote: &str, path: &str, pm: ProjectManifest) {
        self.projects.borrow_mut().insert((remote.to_string(), path.to_string()), pm);
    }
    pub fn fail(&self, remote: &str, failing: bool) {
        if failing {
            self.failing.borrow_mut().insert(remote.to_string());
        } else {
            self.failing.borrow_mut().remove(remote);
        }
    }
    /// Makes downloads from this remote write half of the file and then fail, as a dropped connection does.
    pub fn truncate_downloads(&self, remote: &str, on: bool) {
        if on {
            self.truncating.borrow_mut().insert(remote.to_string());
        } else {
            self.truncating.borrow_mut().remove(remote);
        }
    }
    /// The (path, revision) of every download asked for, in order.
    pub fn fetched(&self) -> Vec<(String, String)> {
        self.fetched.borrow().clone()
    }
    pub fn descriptor(&self, id: &str) -> RemoteDescriptor {
        self.descriptors.iter().find(|d| d.id == id).cloned().expect("a descriptor the test registered")
    }
    /// The remotes that were asked anything, in order.
    pub fn queried(&self) -> Vec<String> {
        self.queried.borrow().clone()
    }
    pub fn revision_fetches(&self) -> usize {
        self.revision_fetches.get()
    }
    /// The references that were deleted, in order.
    pub fn deleted(&self) -> Vec<RemoteRef> {
        self.deleted.borrow().clone()
    }
    pub fn catalogs_created(&self) -> usize {
        self.catalogs_created.get()
    }
    fn ask(&self, remote: &str) -> Result<(), RemoteError> {
        self.queried.borrow_mut().push(remote.to_string());
        if self.failing.borrow().contains(remote) { Err(RemoteError::Offline("simulated".into())) } else { Ok(()) }
    }
}

impl RemoteProvider for FakeRemote {
    fn delete_owned(&self, at: &RemoteRef) -> Result<(), RemoteError> {
        self.ask(&at.remote)?;
        if self.deleted.borrow().contains(at) {
            return Err(RemoteError::NotFound);
        }
        self.deleted.borrow_mut().push(at.clone());
        Ok(())
    }
    fn catalog_manifests(&self, remote: &RemoteDescriptor) -> Result<Vec<RemoteManifest>, RemoteError> {
        self.ask(&remote.id)?;
        Ok(self.manifests.get(&remote.id).cloned().unwrap_or_default())
    }
    fn fetch_project(&self, project: &RemoteRef) -> Result<ProjectManifest, RemoteError> {
        self.ask(&project.remote)?;
        self.projects.borrow().get(&(project.remote.clone(), project.path.clone())).cloned().ok_or(RemoteError::NotFound)
    }
    fn fetch_revision(&self, composition: &RemoteRef, revision: &RevisionId, dest: &Path) -> Result<(), RemoteError> {
        self.revision_fetches.set(self.revision_fetches.get() + 1);
        self.fetched.borrow_mut().push((composition.path.clone(), revision.0.clone()));
        self.ask(&composition.remote)?;
        let bytes = self.revisions.get(&(composition.remote.clone(), composition.path.clone(), revision.0.clone())).ok_or(RemoteError::NotFound)?;
        if self.truncating.borrow().contains(&composition.remote) {
            let _ = std::fs::write(dest, &bytes[..bytes.len() / 2]);
            return Err(RemoteError::Offline("connection dropped".into()));
        }
        atomic_write(dest, bytes).map_err(|e| RemoteError::Offline(e.to_string()))
    }
    fn create_private_catalog(&self) -> Result<RemoteDescriptor, RemoteError> {
        let n = self.catalogs_created.get() + 1;
        self.catalogs_created.set(n);
        Ok(RemoteDescriptor { id: format!("private-{n}"), provider: "fake".into(), url: format!("https://git.example.org/private-{n}.git"), authorized: false })
    }
}
