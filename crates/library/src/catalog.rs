//! The local catalog: a cache that maps identities to paths and holds search metadata. It is never the authority for musical content:
//! deleting it loses nothing a file or a remote does not still say, and it never touches a document.

use crate::identity::{CompositionId, Fingerprint, ItemKey, RevisionId};
use crate::probe::{IndexedMeta, ModifiedState};
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

const SCHEMA_VERSION: u32 = 1;
/// A catalog row holds search metadata, never a musical payload.
pub const META_MAX_BYTES: usize = 16 * 1024;

pub fn schema_version() -> u32 {
    SCHEMA_VERSION
}

/// The catalog's own number for an item. Never reused.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct ItemId(pub i64);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Availability {
    Local,
    RemoteOnly,
    Offline,
    Unavailable,
}
impl Availability {
    fn as_str(self) -> &'static str {
        match self {
            Availability::Local => "local",
            Availability::RemoteOnly => "remote-only",
            Availability::Offline => "offline",
            Availability::Unavailable => "unavailable",
        }
    }
    fn parse(s: &str) -> Option<Availability> {
        Some(match s {
            "local" => Availability::Local,
            "remote-only" => Availability::RemoteOnly,
            "offline" => Availability::Offline,
            "unavailable" => Availability::Unavailable,
            _ => return None,
        })
    }
}

/// What a local copy is to its composition. A copy nobody classified yet is `Unclassified`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum CopyRole {
    Primary,
    Replica,
    Backup,
    Unclassified,
}
impl CopyRole {
    fn as_str(self) -> &'static str {
        match self {
            CopyRole::Primary => "primary",
            CopyRole::Replica => "replica",
            CopyRole::Backup => "backup",
            CopyRole::Unclassified => "unclassified",
        }
    }
    fn parse(s: &str) -> Option<CopyRole> {
        Some(match s {
            "primary" => CopyRole::Primary,
            "replica" => CopyRole::Replica,
            "backup" => CopyRole::Backup,
            "unclassified" => CopyRole::Unclassified,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct RootId(pub i64);

/// A set of accessible files that declare one identity and wait for the user to classify them: named by the item they belong to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct DuplicateId(pub ItemId);

/// Where an item was last seen. A mapping never disappears on its own: an unseen file is marked `missing`.
/// The role belongs to the copy: one composition may have a primary, a replica and a backup at three paths.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PathMapping {
    #[serde(with = "path_serde")]
    pub path: PathBuf,
    pub role: CopyRole,
    /// The revision this file declared when it was last read.
    pub revision: Option<RevisionId>,
    pub modified: ModifiedState,
    /// The identity the file at this path still declares when the user gave the copy a new one and the file has not been rewritten yet.
    /// While it matches, a rescan does not undo the decision. It clears once the file declares the identity of its item.
    pub declared: Option<ItemKey>,
    pub root: Option<RootId>,
    /// Modification time in nanoseconds since the epoch: two files written in one second still tell apart.
    pub mtime: i64,
    pub size: u64,
    pub probe_fingerprint: Fingerprint,
    pub missing: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Item {
    /// `ItemId(0)` until the item is stored.
    pub id: ItemId,
    pub key: ItemKey,
    pub paths: Vec<PathMapping>,
    pub meta: IndexedMeta,
    pub availability: Availability,
    pub last_seen: i64,
    /// Remote metadata that a failed refresh could not renew.
    pub stale: bool,
    /// The composition this one was split from by "new identity". Informational: it never propagates anything.
    pub provenance: Option<CompositionId>,
    /// When the catalog first indexed it (seconds).
    pub created: i64,
    /// When the user last opened it (seconds).
    pub opened: Option<i64>,
    /// A newer revision exists remotely. Set by a refresh; it never changes anything a project pins.
    pub update_available: bool,
}
impl Item {
    pub fn new(key: ItemKey, meta: IndexedMeta) -> Item {
        Item { id: ItemId(0), key, paths: Vec::new(), meta, availability: Availability::Local, last_seen: 0, stale: false, provenance: None, created: 0, opened: None, update_available: false }
    }

    /// The copies that take part in search: present, and not set aside as an unindexed backup.
    pub fn indexed_paths(&self) -> impl Iterator<Item = &PathMapping> {
        self.paths.iter().filter(|m| !m.missing && m.role != CopyRole::Backup)
    }
}

/// A path as its bytes, so a record of a name that is not UTF-8 still reads back as the same path.
pub(crate) mod path_serde {
    use super::{path_bytes, path_from};
    use serde::{Deserialize, Deserializer, Serializer};
    use std::path::{Path, PathBuf};

    pub fn serialize<S: Serializer>(p: &Path, s: S) -> Result<S::Ok, S::Error> {
        s.collect_seq(path_bytes(p))
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<PathBuf, D::Error> {
        Ok(path_from(Vec::<u8>::deserialize(d)?))
    }
}

/// What the user keeps for themselves about an item. It lives in the catalog and goes nowhere else: not into a composition,
/// a project, a package or a collaborator's library.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PersonalState {
    pub labels: BTreeSet<String>,
    pub favorite: bool,
    pub note: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CatalogError {
    /// The file was written by a newer version: it is left exactly as it is.
    TooNew { found: u32, supported: u32 },
    MetaTooLarge,
    KeyExists(ItemId),
    NotFound,
    /// A query that cannot be evaluated, such as a text filter on a numeric field.
    BadQuery(String),
    Sql(String),
}
impl std::fmt::Display for CatalogError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CatalogError::TooNew { found, supported } => write!(f, "Il catalogo è di una versione più recente ({found}, questa legge fino alla {supported}): non è stato toccato."),
            CatalogError::MetaTooLarge => write!(f, "I metadati di un elemento superano il limite del catalogo."),
            CatalogError::KeyExists(_) => write!(f, "Esiste già un elemento con questa identità."),
            CatalogError::NotFound => write!(f, "Elemento non trovato nel catalogo."),
            CatalogError::BadQuery(why) => write!(f, "Ricerca non valida: {why}"),
            CatalogError::Sql(e) => write!(f, "Errore del catalogo: {e}"),
        }
    }
}
impl std::error::Error for CatalogError {}
impl From<rusqlite::Error> for CatalogError {
    fn from(e: rusqlite::Error) -> Self {
        CatalogError::Sql(e.to_string())
    }
}
pub type Result<T> = std::result::Result<T, CatalogError>;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  availability TEXT NOT NULL,
  last_seen INTEGER NOT NULL,
  stale INTEGER NOT NULL,
  meta TEXT NOT NULL,
  provenance TEXT,
  created INTEGER NOT NULL DEFAULT 0,
  opened INTEGER,
  update_available INTEGER NOT NULL DEFAULT 0
);
CREATE VIRTUAL TABLE IF NOT EXISTS item_fts USING fts5(title, subtitle, artist, credits, instruments, tunings, key, tempo, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS memberships(
  item INTEGER NOT NULL,
  project TEXT NOT NULL,
  PRIMARY KEY(item, project)
);
CREATE TABLE IF NOT EXISTS downloads(
  item INTEGER PRIMARY KEY,
  path BLOB NOT NULL,
  fingerprint TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS remotes(
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  url TEXT NOT NULL,
  authorized INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS project_remotes(
  project TEXT PRIMARY KEY,
  remote TEXT NOT NULL,
  path TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS collections(
  name TEXT PRIMARY KEY,
  query TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS paths(
  item INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  path BLOB NOT NULL,
  root INTEGER,
  mtime INTEGER NOT NULL,
  size INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  missing INTEGER NOT NULL,
  ord INTEGER NOT NULL,
  role TEXT NOT NULL,
  revision TEXT,
  modified TEXT NOT NULL,
  declared TEXT,
  PRIMARY KEY(item, path)
);
CREATE INDEX IF NOT EXISTS paths_by_path ON paths(path);
CREATE TABLE IF NOT EXISTS personal(
  item INTEGER PRIMARY KEY,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quarantine(
  item INTEGER PRIMARY KEY,
  removed_at INTEGER NOT NULL,
  record TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ignored(
  path BLOB PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS settings(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS roots(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path BLOB NOT NULL UNIQUE,
  device INTEGER NOT NULL,
  exclusions TEXT NOT NULL,
  recursive INTEGER NOT NULL,
  online INTEGER NOT NULL
);
";

/// The words search looks in. The index is rebuilt from the item, so it holds exactly the cached metadata and nothing personal.
fn index_text(conn: &Connection, id: i64, m: &IndexedMeta) -> Result<()> {
    conn.execute("DELETE FROM item_fts WHERE rowid = ?1", [id])?;
    conn.execute(
        "INSERT INTO item_fts(rowid, title, subtitle, artist, credits, instruments, tunings, key, tempo) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
        params![id, m.title, m.subtitle, m.artist, m.credits.join(" "), m.instruments.join(" "), m.tunings.join(" "), m.key.clone().unwrap_or_default(), m.tempo_summary.clone().unwrap_or_default()],
    )?;
    Ok(())
}

fn insert_paths(conn: &Connection, id: i64, paths: &[PathMapping]) -> Result<()> {
    for (ord, p) in paths.iter().enumerate() {
        conn.execute("INSERT INTO paths(item, path, root, mtime, size, fingerprint, missing, ord, role, revision, modified, declared) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)", params![id, path_bytes(&p.path), p.root.map(|r| r.0), p.mtime, p.size as i64, p.probe_fingerprint.0, p.missing, ord as i64, p.role.as_str(), p.revision.as_ref().map(|r| r.0.clone()), p.modified.as_str(), p.declared.as_ref().map(key_text)])?;
    }
    Ok(())
}

fn key_text(k: &ItemKey) -> String {
    match k {
        ItemKey::Native(id) => format!("n:{}", id.0),
        ItemKey::External(fp) => format!("e:{}", fp.0),
    }
}
fn key_parse(s: &str) -> Option<ItemKey> {
    match s.split_once(':')? {
        ("n", id) => Some(ItemKey::Native(CompositionId(id.to_string()))),
        ("e", fp) => Some(ItemKey::External(Fingerprint(fp.to_string()))),
        _ => None,
    }
}
/// A path as its raw bytes, so a name that is not valid UTF-8 still maps to the file it names.
pub(crate) fn path_bytes(p: &Path) -> Vec<u8> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        p.as_os_str().as_bytes().to_vec()
    }
    #[cfg(not(unix))]
    {
        p.to_string_lossy().into_owned().into_bytes()
    }
}
pub(crate) fn path_from(b: Vec<u8>) -> PathBuf {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStringExt;
        PathBuf::from(std::ffi::OsString::from_vec(b))
    }
    #[cfg(not(unix))]
    {
        PathBuf::from(String::from_utf8_lossy(&b).into_owned())
    }
}

pub struct Catalog {
    pub(crate) conn: Connection,
    dir: PathBuf,
    in_batch: bool,
}

impl Catalog {
    /// Opens or creates the catalog under `dir` (`catalog.db`). A database from a newer version is refused before anything is written.
    pub fn open(dir: &Path) -> Result<Catalog> {
        std::fs::create_dir_all(dir).map_err(|e| CatalogError::Sql(e.to_string()))?;
        let conn = Connection::open_with_flags(dir.join("catalog.db"), OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
        Self::init(conn, dir)
    }

    /// A catalog that lives in memory and writes nothing anywhere: where a rebuild is worked out before anything is committed.
    pub(crate) fn open_in_memory() -> Result<Catalog> {
        Self::init(Connection::open_in_memory()?, Path::new(""))
    }

    fn init(conn: Connection, dir: &Path) -> Result<Catalog> {
        let found: u32 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if found > SCHEMA_VERSION {
            return Err(CatalogError::TooNew { found, supported: SCHEMA_VERSION });
        }
        // one writer, no write-ahead log: the catalog is a single file that a copy or a delete handles whole
        conn.pragma_update(None, "foreign_keys", true)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        if found < SCHEMA_VERSION {
            conn.execute_batch(&format!("BEGIN; {SCHEMA} PRAGMA user_version = {SCHEMA_VERSION}; COMMIT;"))?;
        } else {
            conn.execute_batch(SCHEMA)?;
        }
        Ok(Catalog { conn, dir: dir.to_path_buf(), in_batch: false })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Runs `f` inside one transaction: a scan that stores thousands of items pays for one commit, not one per file.
    /// An interrupted batch is rolled back whole; the next scan simply does the work again.
    pub fn batch<R>(&mut self, f: impl FnOnce(&mut Catalog) -> R) -> Result<R> {
        if self.in_batch {
            return Ok(f(self));
        }
        self.conn.execute_batch("BEGIN")?;
        self.in_batch = true;
        let out = f(self);
        self.in_batch = false;
        self.conn.execute_batch("COMMIT")?;
        Ok(out)
    }

    /// `batch` that undoes everything when `f` fails: all or nothing.
    pub(crate) fn try_batch<R, E>(&mut self, f: impl FnOnce(&mut Catalog) -> std::result::Result<R, E>) -> Result<std::result::Result<R, E>> {
        if self.in_batch {
            return Ok(f(self));
        }
        self.conn.execute_batch("BEGIN")?;
        self.in_batch = true;
        let out = f(self);
        self.in_batch = false;
        self.conn.execute_batch(if out.is_ok() { "COMMIT" } else { "ROLLBACK" })?;
        Ok(out)
    }

    /// The item that has a mapping for exactly this path, live or missing (a live one first).
    pub fn item_by_path(&self, path: &Path) -> Result<Option<Item>> {
        self.load("WHERE id = (SELECT item FROM paths WHERE path = ?1 ORDER BY missing LIMIT 1)", params![path_bytes(path)]).map(|mut v| v.pop())
    }

    /// The item that lives at this path now: a mapping marked missing does not count.
    pub fn item_by_live_path(&self, path: &Path) -> Result<Option<Item>> {
        self.load("WHERE id = (SELECT item FROM paths WHERE path = ?1 AND missing = 0 LIMIT 1)", params![path_bytes(path)]).map(|mut v| v.pop())
    }

    pub(crate) fn items_with_live_individual_path(&self) -> Result<Vec<Item>> {
        self.load("WHERE id IN (SELECT item FROM paths WHERE root IS NULL AND missing = 0) ORDER BY id", [])
    }

    pub(crate) fn items_with_live_path_under(&self, root: RootId) -> Result<Vec<Item>> {
        self.load("WHERE id IN (SELECT item FROM paths WHERE root = ?1 AND missing = 0) ORDER BY id", params![root.0])
    }

    pub fn item_count(&self) -> Result<u64> {
        Ok(self.conn.query_row("SELECT COUNT(*) FROM items", [], |r| r.get::<_, i64>(0))? as u64)
    }

    /// Stores one item. `ItemId(0)` inserts (and refuses a key that is already known); any other id updates that item in place.
    pub fn upsert_item(&mut self, item: Item) -> Result<ItemId> {
        Ok(self.upsert_items(vec![item])?.remove(0))
    }

    /// Stores several items in one transaction: all or none.
    pub fn upsert_items(&mut self, items: Vec<Item>) -> Result<Vec<ItemId>> {
        // a savepoint nests inside a batch and is its own transaction outside one
        let tx = self.conn.savepoint()?;
        let mut ids = Vec::with_capacity(items.len());
        for item in &items {
            let meta = serde_json::to_string(&item.meta).map_err(|e| CatalogError::Sql(e.to_string()))?;
            if meta.len() > META_MAX_BYTES {
                return Err(CatalogError::MetaTooLarge);
            }
            let key = key_text(&item.key);
            let id = if item.id.0 == 0 {
                if let Some(existing) = tx.query_row("SELECT id FROM items WHERE key = ?1", [&key], |r| r.get::<_, i64>(0)).optional()? {
                    return Err(CatalogError::KeyExists(ItemId(existing)));
                }
                tx.execute("INSERT INTO items(key, availability, last_seen, stale, meta, provenance, created, opened, update_available) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)", params![key, item.availability.as_str(), item.last_seen, item.stale, meta, item.provenance.as_ref().map(|p| p.0.clone()), item.created, item.opened, item.update_available])?;
                tx.last_insert_rowid()
            } else {
                let n = tx.execute("UPDATE items SET key=?2, availability=?3, last_seen=?4, stale=?5, meta=?6, provenance=?7, created=?8, opened=?9, update_available=?10 WHERE id=?1", params![item.id.0, key, item.availability.as_str(), item.last_seen, item.stale, meta, item.provenance.as_ref().map(|p| p.0.clone()), item.created, item.opened, item.update_available])?;
                if n == 0 {
                    return Err(CatalogError::NotFound);
                }
                tx.execute("DELETE FROM paths WHERE item = ?1", [item.id.0])?;
                item.id.0
            };
            insert_paths(&tx, id, &item.paths)?;
            index_text(&tx, id, &item.meta)?;
            ids.push(ItemId(id));
        }
        tx.commit()?;
        Ok(ids)
    }

    /// Puts an item back under the number it had (a restore from quarantine). Refuses a number or an identity that is taken.
    pub(crate) fn insert_with_id(&mut self, item: Item) -> Result<()> {
        let meta = serde_json::to_string(&item.meta).map_err(|e| CatalogError::Sql(e.to_string()))?;
        let tx = self.conn.savepoint()?;
        tx.execute("INSERT INTO items(id, key, availability, last_seen, stale, meta, provenance, created, opened, update_available) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)", params![item.id.0, key_text(&item.key), item.availability.as_str(), item.last_seen, item.stale, meta, item.provenance.as_ref().map(|p| p.0.clone()), item.created, item.opened, item.update_available])?;
        insert_paths(&tx, item.id.0, &item.paths)?;
        index_text(&tx, item.id.0, &item.meta)?;
        tx.commit()?;
        Ok(())
    }

    /// The items a project lists, as recorded by `set_project_members`.
    pub(crate) fn project_members(&self, project: &str) -> Result<Vec<ItemId>> {
        let mut st = self.conn.prepare("SELECT item FROM memberships WHERE project = ?1 ORDER BY item")?;
        let rows = st.query_map([project], |r| r.get::<_, i64>(0))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(ItemId(row?));
        }
        Ok(out)
    }

    /// Records that newer revisions of an item exist elsewhere. Set by whoever compared the history; it changes no pin.
    pub fn set_update_available(&mut self, id: ItemId, value: bool) -> Result<()> {
        match self.conn.execute("UPDATE items SET update_available = ?2 WHERE id = ?1", params![id.0, value])? {
            0 => Err(CatalogError::NotFound),
            _ => Ok(()),
        }
    }

    /// Remembers when the user last opened an item.
    pub fn note_opened(&mut self, id: ItemId, now: i64) -> Result<()> {
        match self.conn.execute("UPDATE items SET opened = ?2 WHERE id = ?1", params![id.0, now])? {
            0 => Err(CatalogError::NotFound),
            _ => Ok(()),
        }
    }

    /// The items a project lists, as the catalog knows them for search. A project that lists fewer items lets go of the others.
    pub fn set_project_members(&mut self, project: &str, members: &[ItemId]) -> Result<()> {
        let tx = self.conn.savepoint()?;
        tx.execute("DELETE FROM memberships WHERE project = ?1", [project])?;
        for m in members {
            tx.execute("INSERT OR IGNORE INTO memberships(item, project) VALUES (?1,?2)", params![m.0, project])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn personal(&self, id: ItemId) -> Result<PersonalState> {
        match self.conn.query_row("SELECT data FROM personal WHERE item = ?1", [id.0], |r| r.get::<_, String>(0)).optional()? {
            Some(text) => serde_json::from_str(&text).map_err(|e| CatalogError::Sql(e.to_string())),
            None => Ok(PersonalState::default()),
        }
    }

    pub fn set_personal(&mut self, id: ItemId, state: PersonalState) -> Result<()> {
        if self.item(id)?.is_none() {
            return Err(CatalogError::NotFound);
        }
        let text = serde_json::to_string(&state).map_err(|e| CatalogError::Sql(e.to_string()))?;
        self.conn.execute("INSERT INTO personal(item, data) VALUES (?1,?2) ON CONFLICT(item) DO UPDATE SET data = excluded.data", params![id.0, text])?;
        Ok(())
    }

    /// A file the user took out of the library: scans leave it alone until the user adds it again.
    pub fn is_ignored(&self, path: &Path) -> Result<bool> {
        Ok(self.conn.query_row("SELECT 1 FROM ignored WHERE path = ?1", [path_bytes(path)], |_| Ok(())).optional()?.is_some())
    }

    pub(crate) fn ignore(&mut self, path: &Path) -> Result<()> {
        self.conn.execute("INSERT OR IGNORE INTO ignored(path) VALUES (?1)", [path_bytes(path)])?;
        Ok(())
    }

    pub(crate) fn unignore(&mut self, path: &Path) -> Result<()> {
        self.conn.execute("DELETE FROM ignored WHERE path = ?1", [path_bytes(path)])?;
        Ok(())
    }

    pub(crate) fn setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self.conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get::<_, String>(0)).optional()?)
    }

    pub(crate) fn set_setting(&mut self, key: &str, value: &str) -> Result<()> {
        self.conn.execute("INSERT INTO settings(key, value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![key, value])?;
        Ok(())
    }

    pub fn item(&self, id: ItemId) -> Result<Option<Item>> {
        self.load("WHERE id = ?1", params![id.0]).map(|mut v| v.pop())
    }

    pub fn item_by_key(&self, key: &ItemKey) -> Result<Option<Item>> {
        self.load("WHERE key = ?1", params![key_text(key)]).map(|mut v| v.pop())
    }

    /// Every item, in the order they were first stored.
    pub fn items(&self) -> Result<Vec<Item>> {
        self.load("ORDER BY id", [])
    }

    pub fn largest_meta_bytes(&self) -> Result<u64> {
        Ok(self.conn.query_row("SELECT COALESCE(MAX(LENGTH(meta)), 0) FROM items", [], |r| r.get::<_, i64>(0))? as u64)
    }

    fn load(&self, clause: &str, args: impl rusqlite::Params) -> Result<Vec<Item>> {
        let mut st = self.conn.prepare(&format!("SELECT id, key, availability, last_seen, stale, meta, provenance, created, opened, update_available FROM items {clause}"))?;
        let rows = st.query_map(args, |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, bool>(4)?, r.get::<_, String>(5)?, r.get::<_, Option<String>>(6)?, r.get::<_, i64>(7)?, r.get::<_, Option<i64>>(8)?, r.get::<_, bool>(9)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (id, key, availability, last_seen, stale, meta, provenance, created, opened, update_available) = row?;
            let bad = |what: &str| CatalogError::Sql(format!("riga del catalogo non valida: {what}"));
            let mut paths = Vec::new();
            let mut ps = self.conn.prepare("SELECT path, root, mtime, size, fingerprint, missing, role, revision, modified, declared FROM paths WHERE item = ?1 ORDER BY ord")?;
            let mapped = ps.query_map([id], |r| Ok((r.get::<_, Vec<u8>>(0)?, r.get::<_, Option<i64>>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?, r.get::<_, String>(4)?, r.get::<_, bool>(5)?, r.get::<_, String>(6)?, r.get::<_, Option<String>>(7)?, r.get::<_, String>(8)?, r.get::<_, Option<String>>(9)?)))?;
            for p in mapped {
                let (path, root, mtime, size, fp, missing, role, revision, modified, declared) = p?;
                paths.push(PathMapping {
                    path: path_from(path),
                    role: CopyRole::parse(&role).ok_or_else(|| bad("ruolo"))?,
                    revision: revision.map(RevisionId),
                    modified: ModifiedState::parse(&modified).ok_or_else(|| bad("stato"))?,
                    declared: match declared {
                        Some(d) => Some(key_parse(&d).ok_or_else(|| bad("identità dichiarata"))?),
                        None => None,
                    },
                    root: root.map(RootId),
                    mtime,
                    size: size as u64,
                    probe_fingerprint: Fingerprint(fp),
                    missing,
                });
            }
            out.push(Item {
                id: ItemId(id),
                key: key_parse(&key).ok_or_else(|| bad("identità"))?,
                paths,
                meta: serde_json::from_str(&meta).map_err(|_| bad("metadati"))?,
                availability: Availability::parse(&availability).ok_or_else(|| bad("disponibilità"))?,
                last_seen,
                stale,
                provenance: provenance.map(CompositionId),
                created,
                opened,
                update_available,
            });
        }
        Ok(out)
    }
}
