//! Taking things out, in the five ways the interface distinguishes. Removing from the library never touches the musical file;
//! deleting the local primary goes through the operating-system trash; nothing here removes a remote, a project or modified content.

use crate::catalog::{Availability, Catalog, CatalogError, CopyRole, Item, ItemId, PersonalState};
use crate::duplicates::PrimaryError;
use crate::identity::ItemKey;
use crate::probe::ModifiedState;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::io;
use std::path::{Path, PathBuf};

pub const DEFAULT_QUARANTINE_DAYS: u32 = 30;
const DAY: i64 = 24 * 3600;

/// The operating-system trash. Production wires the `trash` crate; tests use a fake.
pub trait Trash {
    fn trash(&self, path: &Path) -> io::Result<()>;
}

/// What the catalog kept about an item that was removed from the library: its record, cached metadata, personal state and where its
/// file was. Never the musical file, and never anything bigger than the catalog already holds for an item.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuarantineRecord {
    pub item: Item,
    pub labels: PersonalState,
    #[serde(with = "paths_serde")]
    pub prior_paths: Vec<PathBuf>,
    pub removed_at: i64,
}

mod paths_serde {
    use crate::catalog::{path_bytes, path_from};
    use serde::{Deserialize, Deserializer, Serialize, Serializer};
    use std::path::PathBuf;

    pub fn serialize<S: Serializer>(paths: &[PathBuf], s: S) -> Result<S::Ok, S::Error> {
        paths.iter().map(|p| path_bytes(p)).collect::<Vec<_>>().serialize(s)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<PathBuf>, D::Error> {
        Ok(Vec::<Vec<u8>>::deserialize(d)?.into_iter().map(path_from).collect())
    }
}

impl QuarantineRecord {
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }
    pub fn from_json(text: &str) -> Result<QuarantineRecord, CatalogError> {
        serde_json::from_str(text).map_err(|e| CatalogError::Sql(e.to_string()))
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum QuarantineError {
    NotFound,
    NotInQuarantine,
    /// The item came back by other means (the user added the file again): there is nothing to restore.
    AlreadyInLibrary,
    /// The local copy holds changes, or nothing says it does not.
    HasLocalChanges,
    NotOffline,
    NoLocalFile,
    /// Two copies compete and none was chosen: which one to delete is not for the catalog to guess.
    Unresolved,
    Trash(String),
    Catalog(CatalogError),
}
impl From<CatalogError> for QuarantineError {
    fn from(e: CatalogError) -> Self {
        QuarantineError::Catalog(e)
    }
}
impl std::fmt::Display for QuarantineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            QuarantineError::NotFound => write!(f, "Elemento non trovato nella libreria."),
            QuarantineError::NotInQuarantine => write!(f, "L'elemento non è in quarantena."),
            QuarantineError::AlreadyInLibrary => write!(f, "L'elemento è già tornato nella libreria."),
            QuarantineError::HasLocalChanges => write!(f, "La copia locale ha modifiche non sincronizzate: non viene rimossa."),
            QuarantineError::NotOffline => write!(f, "L'elemento non è disponibile offline."),
            QuarantineError::NoLocalFile => write!(f, "Non c'è un file locale da eliminare."),
            QuarantineError::Unresolved => write!(f, "Due copie dichiarano la stessa composizione: scegli prima quale è la principale."),
            QuarantineError::Trash(e) => write!(f, "Il cestino non ha accettato il file: {e}"),
            QuarantineError::Catalog(e) => write!(f, "{e}"),
        }
    }
}
impl std::error::Error for QuarantineError {}

impl Catalog {
    /// Takes an item out of the library: its record, metadata, personal state and prior paths wait in quarantine. The file stays where
    /// it is, and scans do not add it back until the user opens or adds it again.
    pub fn remove_from_library(&mut self, id: ItemId, now: i64) -> Result<(), QuarantineError> {
        let item = self.item(id)?.ok_or(QuarantineError::NotFound)?;
        let record = QuarantineRecord { labels: self.personal(id)?, prior_paths: item.paths.iter().map(|m| m.path.clone()).collect(), item, removed_at: now };
        self.batch(|c| -> Result<(), CatalogError> {
            c.conn.execute("INSERT OR REPLACE INTO quarantine(item, removed_at, record) VALUES (?1,?2,?3)", params![id.0, now, record.to_json()])?;
            for p in &record.prior_paths {
                c.ignore(p)?;
            }
            c.conn.execute("DELETE FROM personal WHERE item = ?1", [id.0])?;
            c.conn.execute("DELETE FROM item_fts WHERE rowid = ?1", [id.0])?;
            c.conn.execute("DELETE FROM memberships WHERE item = ?1", [id.0])?;
            c.conn.execute("DELETE FROM items WHERE id = ?1", [id.0])?;
            Ok(())
        })??;
        Ok(())
    }

    pub fn quarantined(&self, id: ItemId) -> Result<Option<QuarantineRecord>, CatalogError> {
        match self.conn.query_row("SELECT record FROM quarantine WHERE item = ?1", [id.0], |r| r.get::<_, String>(0)).optional()? {
            Some(text) => QuarantineRecord::from_json(&text).map(Some),
            None => Ok(None),
        }
    }

    /// Puts a quarantined item back with its number, labels and paths.
    pub fn restore(&mut self, id: ItemId) -> Result<(), QuarantineError> {
        let rec = self.quarantined(id)?.ok_or(QuarantineError::NotInQuarantine)?;
        if self.item_by_key(&rec.item.key)?.is_some() || self.item(id)?.is_some() {
            return Err(QuarantineError::AlreadyInLibrary);
        }
        self.batch(|c| -> Result<(), CatalogError> {
            c.insert_with_id(rec.item.clone())?;
            c.set_personal(id, rec.labels.clone())?;
            for p in &rec.prior_paths {
                c.unignore(p)?;
            }
            c.conn.execute("DELETE FROM quarantine WHERE item = ?1", [id.0])?;
            Ok(())
        })??;
        Ok(())
    }

    /// Forgets the records older than `days`. The files are not touched, and a file the user removed is still not added back by a scan.
    pub fn purge_expired(&mut self, now: i64, days: u32) -> Result<usize, CatalogError> {
        Ok(self.conn.execute("DELETE FROM quarantine WHERE removed_at + ?2 <= ?1", params![now, days as i64 * DAY])?)
    }

    pub fn purge_due(&mut self, now: i64) -> Result<usize, CatalogError> {
        let days = self.quarantine_days()?;
        self.purge_expired(now, days)
    }

    pub fn quarantine_days(&self) -> Result<u32, CatalogError> {
        Ok(self.setting("quarantine_days")?.and_then(|v| v.parse().ok()).unwrap_or(DEFAULT_QUARANTINE_DAYS))
    }

    pub fn set_quarantine_days(&mut self, days: u32) -> Result<(), CatalogError> {
        self.set_setting("quarantine_days", &days.to_string())
    }

    /// The one local file this item is edited in, or why there is none.
    fn local_primary(&self, item: &Item) -> Result<PathBuf, QuarantineError> {
        match &item.key {
            ItemKey::Native(c) => match self.writable_primary(c) {
                Ok(Some(p)) => Ok(p),
                Ok(None) => Err(QuarantineError::NoLocalFile),
                Err(PrimaryError::Unresolved) => Err(QuarantineError::Unresolved),
                Err(PrimaryError::Catalog(e)) => Err(e.into()),
                Err(_) => Err(QuarantineError::NoLocalFile),
            },
            ItemKey::External(_) => {
                let mut live = item.paths.iter().filter(|m| !m.missing && m.role != CopyRole::Backup);
                match (live.next(), live.next()) {
                    (Some(m), None) => Ok(m.path.clone()),
                    (Some(_), Some(_)) => Err(QuarantineError::Unresolved),
                    _ => Err(QuarantineError::NoLocalFile),
                }
            }
        }
    }

    /// Sends the primary file to the operating-system trash. The item, its remote reference and every project that names it stay.
    pub fn delete_local_primary(&mut self, id: ItemId, trash: &dyn Trash) -> Result<(), QuarantineError> {
        let mut item = self.item(id)?.ok_or(QuarantineError::NotFound)?;
        let path = self.local_primary(&item)?;
        trash.trash(&path).map_err(|e| QuarantineError::Trash(e.to_string()))?;
        for m in item.paths.iter_mut().filter(|m| m.path == path) {
            m.missing = true;
        }
        if item.paths.iter().all(|m| m.missing) {
            item.availability = Availability::Unavailable;
        }
        self.upsert_item(item)?;
        Ok(())
    }

    /// Removes a download kept for offline use, never one that holds changes. The remote reference stays and the item becomes remote-only.
    pub fn remove_offline(&mut self, id: ItemId, trash: &dyn Trash) -> Result<(), QuarantineError> {
        let mut item = self.item(id)?.ok_or(QuarantineError::NotFound)?;
        if item.availability != Availability::Offline {
            return Err(QuarantineError::NotOffline);
        }
        let path = self.local_primary(&item)?;
        if item.paths.iter().any(|m| m.path == path && m.modified != ModifiedState::Clean) {
            return Err(QuarantineError::HasLocalChanges);
        }
        trash.trash(&path).map_err(|e| QuarantineError::Trash(e.to_string()))?;
        item.paths.retain(|m| m.path != path);
        item.availability = Availability::RemoteOnly;
        self.upsert_item(item)?;
        Ok(())
    }
}
