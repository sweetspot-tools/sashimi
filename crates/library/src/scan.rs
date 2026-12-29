//! Authorized roots and the scanner. Nothing is scanned because it exists: a root is scanned after the user authorized it,
//! within bounds, without following a loop, and without ever writing to a document.

use crate::catalog::{Availability, Catalog, CatalogError, RootId, path_bytes, path_from};
use crate::resolve::{Applied, stat};
use crate::probe::DocumentProbe;
use rusqlite::{OptionalExtension, params};
use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

const EXTENSIONS: [&str; 4] = ["score", "gp", "gpx", "gp5"];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Root {
    pub id: RootId,
    pub path: PathBuf,
    pub device: u64,
    pub exclusions: Vec<String>,
    pub recursive: bool,
    pub online: bool,
}

#[derive(Clone, Debug)]
pub struct ScanLimits {
    pub max_depth: u32,
    pub max_files: u64,
    pub max_file_bytes: u64,
}
impl Default for ScanLimits {
    fn default() -> Self {
        ScanLimits { max_depth: 32, max_files: 500_000, max_file_bytes: sashimi_formats::MAX_BYTES }
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct ScanReport {
    pub added: u64,
    pub updated: u64,
    pub unchanged: u64,
    /// A file that left its path and was found at another one.
    pub moved: u64,
    /// A missing or stale mapping replaced by a file with the same identity.
    pub repaired: u64,
    /// Files whose identity another accessible file already declares.
    pub duplicates: u64,
    pub skipped_excluded: u64,
    /// Files the user took out of the library: a scan does not add them back.
    pub skipped_removed: u64,
    pub unreadable: Vec<(PathBuf, String)>,
    pub truncated: bool,
    pub root_offline: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ScanError {
    NotAuthorized,
    Catalog(CatalogError),
}
impl From<CatalogError> for ScanError {
    fn from(e: CatalogError) -> Self {
        ScanError::Catalog(e)
    }
}
impl std::fmt::Display for ScanError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ScanError::NotAuthorized => write!(f, "Questa cartella non è autorizzata: la scansione parte solo dopo la tua conferma."),
            ScanError::Catalog(e) => write!(f, "{e}"),
        }
    }
}
impl std::error::Error for ScanError {}

/// Which device a path lives on. A removable volume that is gone leaves its mount point on another device, or none at all.
pub trait DeviceLookup {
    fn device(&self, path: &Path) -> io::Result<u64>;
}
pub struct SystemDevices;
impl DeviceLookup for SystemDevices {
    fn device(&self, path: &Path) -> io::Result<u64> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            Ok(fs::metadata(path)?.dev())
        }
        #[cfg(not(unix))]
        {
            fs::metadata(path).map(|_| 0)
        }
    }
}

pub struct ScanEnv<'a> {
    pub devices: &'a dyn DeviceLookup,
    /// Seconds since the epoch, for `last_seen`.
    pub now: i64,
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

impl Catalog {
    /// Authorizes a folder for scanning. Authorizing is not scanning. The same folder twice is the same root.
    pub fn authorize_root(&mut self, path: &Path) -> Result<RootId, CatalogError> {
        self.authorize_root_with(path, &SystemDevices)
    }

    /// `authorize_root` with the device lookup given. Authorizing a known folder again, when its device is no longer the recorded one
    /// and a file it held is there, records the new device: removable volumes come back under another number. An empty mount point
    /// holds none of them, so it is never taken for the volume.
    pub fn authorize_root_with(&mut self, path: &Path, devices: &dyn DeviceLookup) -> Result<RootId, CatalogError> {
        let bad = |e: io::Error| CatalogError::Sql(format!("{}: {e}", path.display()));
        let canonical = fs::canonicalize(path).map_err(bad)?;
        if !canonical.is_dir() {
            return Err(CatalogError::Sql(format!("{} non è una cartella", path.display())));
        }
        let device = devices.device(&canonical).map_err(bad)?;
        if let Some(id) = self.conn.query_row("SELECT id FROM roots WHERE path = ?1", [path_bytes(&canonical)], |r| r.get::<_, i64>(0)).optional()? {
            let root = RootId(id);
            let recorded = self.root(root)?.map(|r| r.device);
            if recorded.is_some_and(|d| d != device) && self.items_with_live_path_under(root)?.iter().any(|i| i.paths.iter().any(|m| m.root == Some(root) && !m.missing && m.path.is_file())) {
                self.conn.execute("UPDATE roots SET device = ?1 WHERE id = ?2", params![device as i64, id])?;
            }
            return Ok(root);
        }
        self.conn.execute("INSERT INTO roots(path, device, exclusions, recursive, online) VALUES (?1,?2,'[]',1,1)", params![path_bytes(&canonical), device as i64])?;
        Ok(RootId(self.conn.last_insert_rowid()))
    }

    pub fn root(&self, id: RootId) -> Result<Option<Root>, CatalogError> {
        Ok(self.roots_where("WHERE id = ?1", params![id.0])?.pop())
    }

    pub fn roots(&self) -> Result<Vec<Root>, CatalogError> {
        self.roots_where("ORDER BY id", [])
    }

    fn roots_where(&self, clause: &str, args: impl rusqlite::Params) -> Result<Vec<Root>, CatalogError> {
        let mut st = self.conn.prepare(&format!("SELECT id, path, device, exclusions, recursive, online FROM roots {clause}"))?;
        let rows = st.query_map(args, |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?, r.get::<_, bool>(4)?, r.get::<_, bool>(5)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (id, path, device, exclusions, recursive, online) = row?;
            out.push(Root { id: RootId(id), path: path_from(path), device: device as u64, exclusions: serde_json::from_str(&exclusions).map_err(|e| CatalogError::Sql(e.to_string()))?, recursive, online });
        }
        Ok(out)
    }

    pub fn set_exclusions(&mut self, id: RootId, patterns: Vec<String>) -> Result<(), CatalogError> {
        let text = serde_json::to_string(&patterns).map_err(|e| CatalogError::Sql(e.to_string()))?;
        match self.conn.execute("UPDATE roots SET exclusions = ?2 WHERE id = ?1", params![id.0, text])? {
            0 => Err(CatalogError::NotFound),
            _ => Ok(()),
        }
    }

    pub fn set_recursive(&mut self, id: RootId, recursive: bool) -> Result<(), CatalogError> {
        match self.conn.execute("UPDATE roots SET recursive = ?2 WHERE id = ?1", params![id.0, recursive])? {
            0 => Err(CatalogError::NotFound),
            _ => Ok(()),
        }
    }

    fn set_root_online(&mut self, id: RootId, online: bool) -> Result<(), CatalogError> {
        self.conn.execute("UPDATE roots SET online = ?2 WHERE id = ?1", params![id.0, online])?;
        Ok(())
    }

    /// The items found under a root that cannot be reached now: still listed, searchable, and visibly unavailable. Nothing is deleted.
    fn mark_root_unavailable(&mut self, id: RootId) -> Result<(), CatalogError> {
        self.conn.execute("UPDATE items SET availability = 'unavailable' WHERE id IN (SELECT item FROM paths WHERE root = ?1)", [id.0])?;
        Ok(())
    }
}

/// A glob over a path relative to the root, `/`-separated. `*` stays inside one name, `**` crosses folders, `?` is one character.
/// A pattern with no `/` matches a name at any depth.
fn glob(pattern: &str, text: &str) -> bool {
    #[derive(Clone, Copy, PartialEq)]
    enum T {
        Lit(u8),
        One,
        Star,
        Deep,
    }
    let mut toks = Vec::new();
    let p = pattern.as_bytes();
    let mut i = 0;
    while i < p.len() {
        match p[i] {
            b'*' if p.get(i + 1) == Some(&b'*') => {
                toks.push(T::Deep);
                i += 2;
            }
            b'*' => {
                toks.push(T::Star);
                i += 1;
            }
            b'?' => {
                toks.push(T::One);
                i += 1;
            }
            c => {
                toks.push(T::Lit(c));
                i += 1;
            }
        }
    }
    let t = text.as_bytes();
    // reach[j]: the tokens so far can produce t[..j]
    let mut reach = vec![false; t.len() + 1];
    reach[0] = true;
    for tok in toks {
        let mut next = vec![false; t.len() + 1];
        for j in 0..=t.len() {
            if !reach[j] {
                continue;
            }
            match tok {
                T::Lit(c) => {
                    if t.get(j) == Some(&c) {
                        next[j + 1] = true;
                    }
                }
                T::One => {
                    if t.get(j).is_some_and(|b| *b != b'/') {
                        next[j + 1] = true;
                    }
                }
                T::Star => {
                    next[j] = true;
                    let mut k = j;
                    while t.get(k).is_some_and(|b| *b != b'/') {
                        k += 1;
                        next[k] = true;
                    }
                }
                T::Deep => {
                    for slot in next.iter_mut().skip(j) {
                        *slot = true;
                    }
                }
            }
        }
        reach = next;
    }
    reach[t.len()]
}

fn excluded(patterns: &[String], rel: &str) -> bool {
    let name = rel.rsplit('/').next().unwrap_or(rel);
    patterns.iter().any(|p| if p.contains('/') { glob(p.trim_start_matches('/'), rel) } else { glob(p, name) })
}

fn supported(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| EXTENSIONS.iter().any(|x| e.eq_ignore_ascii_case(x)))
}

pub fn scan(cat: &mut Catalog, root: RootId, probe: &dyn DocumentProbe, limits: &ScanLimits) -> Result<ScanReport, ScanError> {
    scan_with(cat, root, probe, limits, &ScanEnv { devices: &SystemDevices, now: now() })
}

pub fn scan_with(cat: &mut Catalog, root_id: RootId, probe: &dyn DocumentProbe, limits: &ScanLimits, env: &ScanEnv) -> Result<ScanReport, ScanError> {
    let root = cat.root(root_id)?.ok_or(ScanError::NotAuthorized)?;
    let mut report = ScanReport::default();
    let reachable = root.path.is_dir() && env.devices.device(&root.path).is_ok_and(|d| d == root.device);
    if !reachable {
        cat.set_root_online(root_id, false)?;
        cat.mark_root_unavailable(root_id)?;
        report.root_offline = true;
        return Ok(report);
    }
    cat.set_root_online(root_id, true)?;
    cat.batch(|cat| walk(cat, &root, probe, limits, env, &mut report))??;
    Ok(report)
}

fn walk(cat: &mut Catalog, root: &Root, probe: &dyn DocumentProbe, limits: &ScanLimits, env: &ScanEnv, report: &mut ScanReport) -> Result<(), CatalogError> {
    let mut visited: HashSet<PathBuf> = HashSet::new();
    visited.insert(fs::canonicalize(&root.path).unwrap_or_else(|_| root.path.clone()));
    let mut seen_paths: HashSet<PathBuf> = HashSet::new();
    let mut files = 0u64;
    let mut stack = vec![(root.path.clone(), 0u32, String::new())];
    while let Some((dir, depth, rel)) = stack.pop() {
        let mut entries = match fs::read_dir(&dir) {
            Ok(it) => it.filter_map(|e| match e {
                Ok(e) => Some(e),
                Err(e) => {
                    report.unreadable.push((dir.clone(), e.to_string()));
                    None
                }
            }).collect::<Vec<_>>(),
            Err(e) => {
                report.unreadable.push((dir.clone(), e.to_string()));
                continue;
            }
        };
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let path = entry.path();
            let rel_child = if rel.is_empty() { entry.file_name().to_string_lossy().into_owned() } else { format!("{rel}/{}", entry.file_name().to_string_lossy()) };
            let Ok(kind) = entry.file_type() else {
                report.unreadable.push((path, "tipo di file illeggibile".into()));
                continue;
            };
            let (is_dir, is_file) = if kind.is_symlink() {
                match fs::metadata(&path) {
                    Ok(m) => (m.is_dir(), m.is_file()),
                    Err(e) => {
                        if supported(&path) {
                            report.unreadable.push((path, e.to_string()));
                        }
                        continue;
                    }
                }
            } else {
                (kind.is_dir(), kind.is_file())
            };
            if is_dir {
                if !root.recursive {
                    continue;
                }
                if excluded(&root.exclusions, &rel_child) {
                    report.skipped_excluded += 1;
                    continue;
                }
                if depth + 1 > limits.max_depth {
                    report.truncated = true;
                    continue;
                }
                match fs::canonicalize(&path) {
                    Ok(canonical) => {
                        if visited.insert(canonical) {
                            stack.push((path, depth + 1, rel_child));
                        }
                    }
                    Err(e) => report.unreadable.push((path, e.to_string())),
                }
            } else if is_file && supported(&path) {
                if excluded(&root.exclusions, &rel_child) {
                    report.skipped_excluded += 1;
                    continue;
                }
                let canonical = match fs::canonicalize(&path) {
                    Ok(c) if supported(&c) => c,
                    Ok(_) => continue,
                    Err(e) => {
                        report.unreadable.push((path, e.to_string()));
                        continue;
                    }
                };
                if !seen_paths.insert(canonical.clone()) {
                    continue;
                }
                if cat.is_ignored(&canonical)? {
                    report.skipped_removed += 1;
                    continue;
                }
                files += 1;
                if files > limits.max_files {
                    report.truncated = true;
                    return Ok(());
                }
                ingest(cat, root.id, &canonical, probe, limits, env, report)?;
            }
        }
    }
    // only a walk that saw everything may say what is gone
    if !report.truncated {
        cat.reconcile_missing(root.id, &seen_paths)?;
    }
    Ok(())
}

/// One file found under a root. A file whose size and time are those recorded is not read again; anything else is probed
/// and its identity resolved in `resolve`.
fn ingest(cat: &mut Catalog, root: RootId, path: &Path, probe: &dyn DocumentProbe, limits: &ScanLimits, env: &ScanEnv, report: &mut ScanReport) -> Result<(), CatalogError> {
    let (mtime, size) = match stat(path) {
        Ok(s) => s,
        Err(e) => {
            report.unreadable.push((path.to_path_buf(), e.to_string()));
            return Ok(());
        }
    };
    if let Some(item) = cat.item_by_live_path(path)? {
        if item.paths.iter().any(|m| m.path == path && !m.missing && m.mtime == mtime && m.size == size) {
            if item.availability == Availability::Unavailable {
                let mut back = item;
                back.availability = Availability::Local;
                back.last_seen = env.now;
                cat.upsert_item(back)?;
            }
            report.unchanged += 1;
            return Ok(());
        }
    }
    if size > limits.max_file_bytes {
        report.unreadable.push((path.to_path_buf(), "il file supera il limite di dimensione per l'indicizzazione".into()));
        return Ok(());
    }
    let p = match probe.probe(path) {
        Ok(p) => p,
        Err(e) => {
            report.unreadable.push((path.to_path_buf(), e.to_string()));
            return Ok(());
        }
    };
    match cat.apply_probe_checked(path, Some(root), p, env.now, Some(probe))? {
        Applied::New(_) => report.added += 1,
        Applied::Unchanged(_) => report.updated += 1,
        Applied::Moved { .. } => report.moved += 1,
        Applied::Repaired(_) => report.repaired += 1,
        Applied::Duplicate(_) => report.duplicates += 1,
    }
    Ok(())
}
