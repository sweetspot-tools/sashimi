//! Native working copies of external files, kept in the persistent application-state area, never in a discardable cache.
//! Nothing here chooses between the external file and the native state: it reports how they relate and the user decides.

use crate::fsio::{Fingerprint, WriteError, fingerprint, from_hex, to_hex, write_atomic};
use crate::native::{NativeDoc, pack, unpack};
use serde::{Deserialize, Serialize};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// How a working copy is associated to its source: identity where there is one, otherwise the path.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Key {
    pub identity: Option<String>,
    pub path: PathBuf,
    /// Fingerprint of the external file the native state was last in step with.
    pub source_fp: Fingerprint,
    pub source_rev: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Protection {
    /// Regenerable from the external file: evictable.
    Clean,
    /// Holds changes found nowhere else: never deleted automatically.
    Exclusive,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub key: Key,
    pub native_fp: Fingerprint,
    pub protection: Protection,
    pub size: u64,
    pub last_used: SystemTime,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Relation {
    /// The native state is the external file as it was read.
    Unchanged,
    /// The external file is as it was, the native state has more.
    NativeNewer,
    /// Only the external file changed and the native state has nothing of its own.
    ExternalChanged,
    /// Both changed: the user compares, nothing is chosen for them.
    BothChanged,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rec {
    id: String,
    identity: Option<String>,
    path: String,
    source_fp: String,
    source_rev: Option<String>,
    native_fp: String,
    protection: Protection,
    size: u64,
    last_used: u64,
}
#[derive(Serialize, Deserialize, Default)]
struct Index {
    entries: Vec<Rec>,
}

pub struct Store {
    dir: PathBuf,
}

fn bad(msg: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg.to_owned())
}
fn id_of(identity: Option<&str>, path: &Path) -> String {
    let text = match identity {
        Some(i) => format!("id:{i}"),
        None => format!("path:{}", path.to_string_lossy()),
    };
    to_hex(&fingerprint(text.as_bytes()))[..32].to_string()
}
/// Stable identifier of an entry: its identity when it has one, otherwise its path.
pub fn entry_id(key: &Key) -> String {
    id_of(key.identity.as_deref(), &key.path)
}
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}
fn entry_of(r: &Rec) -> Option<Entry> {
    Some(Entry {
        key: Key { identity: r.identity.clone(), path: PathBuf::from(&r.path), source_fp: from_hex(&r.source_fp)?, source_rev: r.source_rev.clone() },
        native_fp: from_hex(&r.native_fp)?,
        protection: r.protection,
        size: r.size,
        last_used: UNIX_EPOCH + Duration::from_secs(r.last_used),
    })
}

impl Store {
    /// Opens or creates the store. A damaged index is an error: it is never silently rebuilt over what it describes.
    pub fn open(dir: &Path) -> io::Result<Store> {
        std::fs::create_dir_all(dir)?;
        let store = Store { dir: dir.to_path_buf() };
        store.index()?;
        Ok(store)
    }

    fn index_path(&self) -> PathBuf {
        self.dir.join("index.json")
    }
    fn index(&self) -> io::Result<Index> {
        match std::fs::read(self.index_path()) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| bad("L'indice delle copie di lavoro è danneggiato.")),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Index::default()),
            Err(e) => Err(e),
        }
    }
    fn save_index(&self, index: &Index) -> io::Result<()> {
        let bytes = serde_json::to_vec(index).map_err(|e| bad(&e.to_string()))?;
        write_atomic(&self.index_path(), &bytes, None, &|_| Ok(())).map(|_| ()).map_err(|e| match e {
            WriteError::Io(e) => e,
            other => bad(&other.to_string()),
        })
    }

    /// Where the native container of an entry lives.
    pub fn data_path(&self, key: &Key) -> PathBuf {
        self.dir.join(format!("{}.score", id_of(key.identity.as_deref(), &key.path)))
    }

    /// Stores or replaces the native state for a source. The same identity at a new path follows the file.
    pub fn put(&self, key: &Key, doc: &NativeDoc, protection: Protection) -> io::Result<()> {
        let bytes = pack(doc).map_err(|e| bad(&e))?;
        write_atomic(&self.data_path(key), &bytes, None, &|b| unpack(b).map(|_| ())).map_err(|e| match e {
            WriteError::Io(e) => e,
            other => bad(&other.to_string()),
        })?;
        let mut index = self.index()?;
        let id = id_of(key.identity.as_deref(), &key.path);
        let rec = Rec {
            id: id.clone(),
            identity: key.identity.clone(),
            path: key.path.to_string_lossy().into_owned(),
            source_fp: to_hex(&key.source_fp),
            source_rev: key.source_rev.clone(),
            native_fp: to_hex(&fingerprint(&bytes)),
            protection,
            size: bytes.len() as u64,
            last_used: now(),
        };
        match index.entries.iter_mut().find(|r| r.id == id) {
            Some(old) => *old = rec,
            None => index.entries.push(rec),
        }
        self.save_index(&index)
    }

    pub fn entries(&self) -> Vec<Entry> {
        self.index().map(|i| i.entries.iter().filter_map(entry_of).collect()).unwrap_or_default()
    }

    /// The entry for a document: its identity first, then its path, never a path that belongs to another identity.
    pub fn find(&self, identity: Option<&str>, path: &Path) -> Option<Entry> {
        let index = self.index().ok()?;
        let by_identity = identity.and_then(|x| index.entries.iter().find(|r| r.identity.as_deref() == Some(x)));
        let found = by_identity.or_else(|| {
            index.entries.iter().find(|r| Path::new(&r.path) == path && (r.identity.is_none() || identity.is_none()))
        });
        found.and_then(entry_of)
    }

    /// How the native state and the external file stand now. Reports only: the caller offers a comparison when both changed.
    pub fn relation(&self, e: &Entry, current_source_fp: Fingerprint) -> Relation {
        match (current_source_fp == e.key.source_fp, e.protection) {
            (true, Protection::Clean) => Relation::Unchanged,
            (true, Protection::Exclusive) => Relation::NativeNewer,
            (false, Protection::Clean) => Relation::ExternalChanged,
            (false, Protection::Exclusive) => Relation::BothChanged,
        }
    }

    /// Reads the native state and marks it as used now.
    pub fn get(&self, key: &Key) -> io::Result<NativeDoc> {
        let doc = unpack(&std::fs::read(self.data_path(key))?).map_err(|e| bad(&e))?;
        let mut index = self.index()?;
        let id = id_of(key.identity.as_deref(), &key.path);
        if let Some(r) = index.entries.iter_mut().find(|r| r.id == id) {
            r.last_used = now();
            self.save_index(&index)?;
        }
        Ok(doc)
    }

    /// Removes an entry. One that holds changes found nowhere else needs `explicit_user_choice`.
    pub fn discard(&self, key: &Key, explicit_user_choice: bool) -> Result<(), String> {
        let mut index = self.index().map_err(|e| e.to_string())?;
        let id = id_of(key.identity.as_deref(), &key.path);
        let Some(pos) = index.entries.iter().position(|r| r.id == id) else { return Ok(()) };
        if index.entries[pos].protection == Protection::Exclusive && !explicit_user_choice {
            return Err("Questa copia di lavoro contiene modifiche che non esistono altrove: si scarta solo per scelta esplicita.".into());
        }
        index.entries.remove(pos);
        self.save_index(&index).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(self.data_path(key));
        Ok(())
    }

    /// Writes the native state as a permanent `.score` document. The working copy stays.
    pub fn convert_to_score(&self, key: &Key, dest: &Path) -> Result<(), WriteError> {
        let bytes = std::fs::read(self.data_path(key))?;
        write_atomic(dest, &bytes, None, &|b| unpack(b).map(|_| ()))?;
        Ok(())
    }
}
