//! Which composition a file is. A path is only where it was last seen: the identity inside the file (or, for an external document,
//! its content) decides, so renames, moves between roots and swapped names keep each identity with its content.
//! Nothing here deletes an item, and a second accessible file with a known identity is never taken for a move.

use crate::catalog::{Availability, Catalog, CatalogError, CopyRole, DuplicateId, Item, ItemId, PathMapping, RootId};
use crate::identity::fingerprint;
use crate::probe::{DocumentProbe, Probe, read_capped};
use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Applied {
    /// An identity the catalog had never seen.
    New(ItemId),
    /// The file the item lived in is gone and this one has its identity: the mapping follows it.
    Moved { item: ItemId, from: PathBuf },
    /// A mapping that was missing, or no longer held its identity, is replaced by this file.
    Repaired(ItemId),
    Unchanged(ItemId),
    /// Another accessible file already declares this identity. Both stay mapped; nothing is chosen.
    Duplicate(DuplicateId),
}

fn sql(e: io::Error) -> CatalogError {
    CatalogError::Sql(e.to_string())
}

/// Modification time (nanoseconds since the epoch) and size, as the catalog records them.
pub(crate) fn stat(path: &Path) -> io::Result<(i64, u64)> {
    let m = fs::metadata(path)?;
    let ns = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos() as i64).unwrap_or(0);
    Ok((ns, m.len()))
}

fn system_now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// What a recorded path holds now.
enum Holds {
    /// Not there any more.
    Gone,
    /// Still the content that was recorded, or the same content as the file being applied.
    Same,
    /// A file that is something else now.
    Other,
}

fn holds(m: &PathMapping, incoming: &crate::identity::Fingerprint) -> Holds {
    match fs::symlink_metadata(&m.path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Holds::Gone,
        // a path that cannot be inspected is not evidence that the file left
        Err(_) => Holds::Same,
        Ok(_) => match fs::File::open(&m.path).and_then(|mut f| read_capped(&mut f, sashimi_formats::MAX_BYTES)) {
            Ok(bytes) if bytes.len() as u64 <= sashimi_formats::MAX_BYTES => {
                let now = fingerprint(&bytes);
                if now == m.probe_fingerprint || now == *incoming { Holds::Same } else { Holds::Other }
            }
            _ => Holds::Same,
        },
    }
}

impl Catalog {
    /// Records which revision the file at `path` is, when the file itself cannot say (a score exported from a project holds the state
    /// and no history). The file is exactly that revision, so it is clean.
    pub fn note_revision(&mut self, path: &Path, revision: &crate::identity::RevisionId) -> Result<(), CatalogError> {
        let Some(mut item) = self.item_by_live_path(path)? else { return Ok(()) };
        for m in item.paths.iter_mut().filter(|m| m.path == path) {
            m.revision = Some(revision.clone());
            m.modified = crate::probe::ModifiedState::Clean;
        }
        self.upsert_item(item)?;
        Ok(())
    }

    pub fn apply_probe(&mut self, path: &Path, root: Option<RootId>, p: Probe) -> Result<Applied, CatalogError> {
        self.apply_probe_at(path, root, p, system_now())
    }

    pub fn apply_probe_at(&mut self, path: &Path, root: Option<RootId>, p: Probe, now: i64) -> Result<Applied, CatalogError> {
        self.apply_probe_checked(path, root, p, now, None)
    }

    /// `siblings` reads another mapped file of the same identity that changed since it was indexed. A changed file is evidence that the
    /// identity left it only when it now declares a different one; without a probe, or when it cannot be read, it is still a copy.
    pub fn apply_probe_checked(&mut self, path: &Path, root: Option<RootId>, p: Probe, now: i64, siblings: Option<&dyn crate::probe::DocumentProbe>) -> Result<Applied, CatalogError> {
        let (mtime, size) = stat(path).map_err(sql)?;
        let mut fresh = PathMapping { path: path.to_path_buf(), role: CopyRole::Unclassified, revision: p.revision.clone(), modified: p.modified_state, declared: None, root, mtime, size, probe_fingerprint: p.content.clone(), missing: false };

        // 1. the path may have held another identity: that item no longer lives here
        if let Some(mut x) = self.item_by_live_path(path)? {
            // a copy that was given a new identity still declares the old one until its file is rewritten: that is not a change
            let still_declares = x.paths.iter().any(|m| m.path == path && m.declared.as_ref() == Some(&p.key));
            if x.key == p.key || still_declares {
                if let Some(m) = x.paths.iter_mut().find(|m| m.path == path) {
                    // the same bytes are the same revision, even when the file cannot say which
                    if fresh.revision.is_none() && m.probe_fingerprint == fresh.probe_fingerprint {
                        fresh.revision = m.revision.clone();
                        fresh.modified = m.modified;
                    }
                    fresh.root = root.or(m.root);
                    fresh.role = m.role;
                    fresh.declared = if x.key == p.key { None } else { m.declared.clone() };
                    *m = fresh;
                }
                x.meta = p.meta;
                x.availability = Availability::Local;
                x.last_seen = now;
                let id = x.id;
                self.upsert_item(x)?;
                return Ok(Applied::Unchanged(id));
            }
            for m in x.paths.iter_mut().filter(|m| m.path == path) {
                m.missing = true;
            }
            if x.paths.iter().all(|m| m.missing) {
                x.availability = Availability::Unavailable;
            }
            self.upsert_item(x)?;
        }

        // 2. the identity may be known already
        let Some(mut y) = self.item_by_key(&p.key)? else {
            let mut item = Item::new(p.key, p.meta);
            item.paths.push(fresh);
            item.last_seen = now;
            item.created = now;
            return Ok(Applied::New(self.upsert_item(item)?));
        };
        let had_mapping_here = y.paths.iter().any(|m| m.path == path);
        let mut another_copy_holds = false;
        let mut gone_from: Option<PathBuf> = None;
        let mut gone: HashSet<PathBuf> = HashSet::new();
        let mut gone_role: Option<CopyRole> = None;
        let here_role = y.paths.iter().find(|m| m.path == path).map(|m| m.role);
        for m in y.paths.iter_mut().filter(|m| m.path != path && !m.missing) {
            match holds(m, &p.content) {
                Holds::Same => another_copy_holds = true,
                Holds::Gone => {
                    gone_from.get_or_insert_with(|| m.path.clone());
                    gone_role.get_or_insert(m.role);
                    gone.insert(m.path.clone());
                }
                Holds::Other => match siblings.map(|s| s.probe(&m.path)) {
                    Some(Ok(q)) if q.key != p.key => m.missing = true,
                    _ => another_copy_holds = true,
                },
            }
        }
        y.paths.retain(|m| m.path != path);
        // a file that comes back, or a primary that was renamed, keeps the role the user gave that copy
        fresh.role = here_role.or(gone_role).unwrap_or(CopyRole::Unclassified);
        if !another_copy_holds {
            // the identity now lives here: what it was mapped to before is replaced
            y.paths.clear();
        } else {
            // other copies stay exactly as they are; a path that vanished while this file arrived is the one it was moved from
            y.paths.retain(|m| !gone.contains(&m.path));
        }
        y.paths.push(fresh);
        y.meta = p.meta;
        y.availability = Availability::Local;
        y.last_seen = now;
        let id = y.id;
        self.upsert_item(y)?;
        Ok(if had_mapping_here {
            Applied::Repaired(id)
        } else if let Some(from) = gone_from {
            Applied::Moved { item: id, from }
        } else if another_copy_holds {
            Applied::Duplicate(DuplicateId(id))
        } else {
            Applied::Repaired(id)
        })
    }

    /// After a full walk of an online root: a mapping that was not seen and whose file is really gone is marked missing.
    /// A file that exists but was not visited (excluded, unreadable folder) is left alone. Nothing is deleted.
    pub fn reconcile_missing(&mut self, root: RootId, seen: &HashSet<PathBuf>) -> Result<(), CatalogError> {
        for mut item in self.items_with_live_path_under(root)? {
            let mut changed = false;
            for m in item.paths.iter_mut().filter(|m| m.root == Some(root) && !m.missing && !seen.contains(&m.path)) {
                if matches!(fs::symlink_metadata(&m.path), Err(e) if e.kind() == io::ErrorKind::NotFound) {
                    m.missing = true;
                    changed = true;
                }
            }
            if changed {
                if item.paths.iter().all(|m| m.missing) {
                    item.availability = Availability::Unavailable;
                }
                self.upsert_item(item)?;
            }
        }
        Ok(())
    }

    /// Files added by hand belong to no folder, so no scan would notice one leave: this looks at each of them. Same rule as a scan:
    /// only a file that is really gone is marked missing, and nothing is deleted.
    pub fn reconcile_individuals(&mut self) -> Result<(), CatalogError> {
        for mut item in self.items_with_live_individual_path()? {
            let mut changed = false;
            for m in item.paths.iter_mut().filter(|m| m.root.is_none() && !m.missing) {
                if matches!(fs::symlink_metadata(&m.path), Err(e) if e.kind() == io::ErrorKind::NotFound) {
                    m.missing = true;
                    changed = true;
                }
            }
            if changed {
                if item.paths.iter().all(|m| m.missing) {
                    item.availability = Availability::Unavailable;
                }
                self.upsert_item(item)?;
            }
        }
        Ok(())
    }

    /// Adds one file the user opened, wherever it is. Its folder is not scanned.
    pub fn add_individual(&mut self, path: &Path, probe: &dyn DocumentProbe) -> Result<ItemId, CatalogError> {
        let canonical = fs::canonicalize(path).map_err(sql)?;
        let p = probe.probe(&canonical).map_err(|e| CatalogError::Sql(e.to_string()))?;
        // adding a file by hand is the user's own decision: it overrides an earlier removal of that file
        self.unignore(&canonical)?;
        let root = self.roots()?.into_iter().filter(|r| canonical.starts_with(&r.path)).max_by_key(|r| r.path.components().count()).map(|r| r.id);
        Ok(match self.apply_probe(&canonical, root, p)? {
            Applied::New(id) | Applied::Repaired(id) | Applied::Unchanged(id) | Applied::Moved { item: id, .. } => id,
            Applied::Duplicate(DuplicateId(id)) => id,
        })
    }
}
