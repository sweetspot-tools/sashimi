//! Rotating crash-recovery states for one document, kept in the persistent application-state area.
//! They are not revisions: the files carry their own extension and no history code reads them.

use crate::fsio::{WriteError, write_atomic};
use crate::native::{NativeDoc, pack, unpack};
use crate::quota::{Candidate, Category};
use crate::workcopy::Protection;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Policy {
    /// Seconds of changed work before a state is captured.
    pub interval_s: u64,
    /// States kept per document.
    pub slots: usize,
    /// Days that leftovers of an abnormal termination are kept.
    pub retention_days: u32,
}
impl Default for Policy {
    fn default() -> Self {
        Policy { interval_s: 120, slots: 3, retention_days: 30 }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Slot {
    pub n: u64,
    pub captured: SystemTime,
    pub size: u64,
    pub path: PathBuf,
}

pub struct Ring {
    dir: PathBuf,
    policy: Policy,
    saved: bool,
    closed: bool,
}

fn bad(e: WriteError) -> io::Error {
    match e {
        WriteError::Io(e) => e,
        other => io::Error::new(io::ErrorKind::InvalidData, other.to_string()),
    }
}

impl Ring {
    pub fn open(dir: &Path, policy: Policy) -> io::Result<Ring> {
        std::fs::create_dir_all(dir)?;
        Ok(Ring { dir: dir.to_path_buf(), policy, saved: false, closed: false })
    }

    fn slots(&self) -> Vec<Slot> {
        let mut out: Vec<Slot> = std::fs::read_dir(&self.dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                let stem = name.strip_suffix(".recovery")?;
                let (n, secs) = stem.split_once('-')?;
                Some(Slot { n: n.parse().ok()?, captured: UNIX_EPOCH + Duration::from_secs(secs.parse().ok()?), size: e.metadata().ok()?.len(), path: e.path() })
            })
            .collect();
        out.sort_by(|a, b| b.n.cmp(&a.n));
        out
    }
    fn expired(&self, s: &Slot, now: SystemTime) -> bool {
        now.duration_since(s.captured).is_ok_and(|age| age > Duration::from_secs(u64::from(self.policy.retention_days) * 24 * 3600))
    }
    fn clear(&self) -> io::Result<()> {
        for s in self.slots() {
            std::fs::remove_file(s.path)?;
        }
        Ok(())
    }
    /// Deletion happens only once the document is both saved cleanly and closed.
    fn settle(&mut self) -> io::Result<()> {
        if self.saved && self.closed { self.clear() } else { Ok(()) }
    }

    /// Records the current state and drops the oldest beyond the slot count. New work means the document is unsaved again.
    pub fn capture(&mut self, doc: &NativeDoc, now: SystemTime) -> io::Result<()> {
        let n = self.slots().first().map_or(1, |s| s.n + 1);
        let secs = now.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let bytes = pack(doc).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        write_atomic(&self.dir.join(format!("{n:010}-{secs}.recovery")), &bytes, None, &|b| unpack(b).map(|_| ())).map_err(bad)?;
        for old in self.slots().into_iter().skip(self.policy.slots) {
            std::fs::remove_file(old.path)?;
        }
        self.saved = false;
        self.closed = false;
        Ok(())
    }
    pub fn on_verified_save(&mut self) -> io::Result<()> {
        self.saved = true;
        self.settle()
    }
    pub fn on_closure(&mut self) -> io::Result<()> {
        self.closed = true;
        self.settle()
    }

    /// States left behind, newest first, not yet past their retention.
    pub fn pending(&self, now: SystemTime) -> Vec<Slot> {
        self.slots().into_iter().filter(|s| !self.expired(s, now)).collect()
    }
    /// Deletes what is past its retention; returns how many.
    pub fn purge_expired(&mut self, now: SystemTime) -> usize {
        self.slots().into_iter().filter(|s| self.expired(s, now)).filter(|s| std::fs::remove_file(&s.path).is_ok()).count()
    }
    pub fn load(&self, slot: &Slot) -> io::Result<NativeDoc> {
        unpack(&std::fs::read(&slot.path)?).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
    }
    /// The states as storage-quota candidates: they count as use but are never evicted.
    pub fn candidates(&self, now: SystemTime) -> Vec<Candidate> {
        self.pending(now)
            .into_iter()
            .map(|s| Candidate {
                id: format!("{}/{:010}", self.dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), s.n),
                category: Category::Recovery,
                size: s.size,
                last_used: s.captured,
                protection: Protection::Clean,
                regenerable: false,
                unsynchronized: false,
                active_recovery: true,
            })
            .collect()
    }
}

/// A document key made private to one launch of the application. Two windows or two launches that open copies of one document
/// (same identity) must not share a ring: closing one would delete the other's states, and rotation would push them out.
pub fn scoped_key(launch: &str, key: &str) -> String {
    format!("{launch}|{key}")
}

/// Directory of the ring that belongs to a document key (identity, path or session): a hash, so a key never names a path.
pub fn dir_for(root: &Path, key: &str) -> PathBuf {
    root.join(&crate::fsio::to_hex(&crate::fsio::fingerprint(key.as_bytes()))[..32])
}

/// What a document left behind: its newest state and how many there are.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pending {
    /// Name of the ring directory under the root.
    pub dir: String,
    pub n: u64,
    pub states: usize,
    pub captured_secs: u64,
    pub title: String,
}

/// Leftovers of every document under `root`, newest document first. Unreadable rings are skipped, never deleted.
pub fn scan(root: &Path, policy: Policy, now: SystemTime) -> Vec<Pending> {
    let mut out: Vec<Pending> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let ring = Ring::open(&e.path(), policy).ok()?;
            let slots = ring.pending(now);
            let newest = slots.first()?;
            let title = ring.load(newest).ok().and_then(|d| serde_json::from_str::<serde_json::Value>(&d.current).ok()).and_then(|v| v["title"].as_str().map(str::to_owned)).unwrap_or_default();
            Some(Pending { dir: e.file_name().to_string_lossy().into_owned(), n: newest.n, states: slots.len(), captured_secs: newest.captured.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0), title })
        })
        .collect();
    out.sort_by(|a, b| b.captured_secs.cmp(&a.captured_secs));
    out
}

/// Removes every state of one document, after the user chose to discard them. The name must be a plain directory name under `root`.
pub fn discard(root: &Path, dir: &str) -> io::Result<()> {
    if dir.is_empty() || dir.contains(['/', '\\']) || dir == "." || dir == ".." {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "nome di cartella non valido"));
    }
    match std::fs::remove_dir_all(root.join(dir)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}
