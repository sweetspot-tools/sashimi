//! Atomic replacement of one file, and a journaled replacement of several files at once.
//! A failed write never touches what was there before; an interrupted transaction is finished or dropped by `recover`, never left half-applied.

use sashimi_formats::fsio::{WriteError, write_atomic};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

const JOURNAL: &str = "txn.json";
const JOURNAL_MAX: u64 = 1024 * 1024;
const WALK_DEPTH: u32 = 8;

fn io_of(e: WriteError) -> io::Error {
    match e {
        WriteError::Io(e) => e,
        other => io::Error::other(other.to_string()),
    }
}

/// Replaces `path` with `bytes` in one step: the old file stays whole until the new one is complete, verified and renamed over it.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    atomic_write_verified(path, bytes, &|_| Ok(()))
}

/// `atomic_write` that first hands the bytes read back from the temporary file to `verify`; a refusal keeps the old file.
pub fn atomic_write_verified(path: &Path, bytes: &[u8], verify: &dyn Fn(&[u8]) -> Result<(), String>) -> io::Result<()> {
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent)?;
    }
    write_atomic(path, bytes, None, verify).map(|_| ()).map_err(io_of)
}

/// A relative path made of plain names only: no `..`, no root, no empty part.
fn plain(rel: &str) -> io::Result<PathBuf> {
    let p = Path::new(rel);
    let ok = !rel.is_empty() && !rel.contains("//") && p.components().all(|c| matches!(c, Component::Normal(_))) && p.components().count() > 0;
    if ok { Ok(p.to_path_buf()) } else { Err(io::Error::new(io::ErrorKind::InvalidInput, format!("percorso non valido nella transazione: «{rel}»"))) }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Pair {
    tmp: String,
    target: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    v: u32,
    pairs: Vec<Pair>,
}

/// Where a transaction is made to stop: a hook for tests of the recovery path.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stop {
    /// After the temporaries are written and before the journal exists.
    BeforeJournal,
    /// After this many renames (the journal is already written).
    AfterRenames(usize),
}

/// Several files replaced as one unit under a directory. The journal is written once every temporary is complete: from that moment
/// the outcome is "all new", and `recover` finishes whatever an interruption left.
pub struct Transaction {
    dir: PathBuf,
    entries: Vec<(String, Vec<u8>)>,
    stop: Option<Stop>,
}

impl Transaction {
    /// Refuses to begin over an unfinished transaction: `recover` comes first.
    pub fn begin(dir: &Path) -> io::Result<Transaction> {
        fs::create_dir_all(dir)?;
        if dir.join(JOURNAL).exists() {
            return Err(io::Error::other("una transazione precedente non è stata completata: va prima recuperata"));
        }
        Ok(Transaction { dir: dir.to_path_buf(), entries: Vec::new(), stop: None })
    }

    /// Queues `bytes` for `rel`, a path relative to the directory. A second put of the same path replaces the first.
    pub fn put(&mut self, rel: &str, bytes: Vec<u8>) -> io::Result<()> {
        plain(rel)?;
        if rel == JOURNAL {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "il nome del giornale è riservato"));
        }
        match self.entries.iter_mut().find(|(r, _)| r == rel) {
            Some(slot) => slot.1 = bytes,
            None => self.entries.push((rel.to_string(), bytes)),
        }
        Ok(())
    }

    /// Test hook: fail at `stop` as a crash would, leaving the directory as it was at that moment.
    pub fn stop_at(mut self, stop: Stop) -> Transaction {
        self.stop = Some(stop);
        self
    }

    pub fn commit(self) -> io::Result<()> {
        let injected = || io::Error::other("interruzione simulata");
        let mut pairs = Vec::new();
        for (i, (rel, bytes)) in self.entries.iter().enumerate() {
            let target = self.dir.join(plain(rel)?);
            let name = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let tmp = target.with_file_name(format!(".{name}.txn{}-{i}.tmp", std::process::id()));
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut f = fs::File::create(&tmp)?;
            io::Write::write_all(&mut f, bytes)?;
            f.sync_all()?;
            let tmp_rel = tmp.strip_prefix(&self.dir).map_err(io::Error::other)?.to_string_lossy().replace('\\', "/");
            pairs.push(Pair { tmp: tmp_rel, target: rel.clone() });
        }
        if self.stop == Some(Stop::BeforeJournal) {
            return Err(injected());
        }
        let journal = serde_json::to_vec(&Journal { v: 1, pairs }).map_err(io::Error::other)?;
        atomic_write(&self.dir.join(JOURNAL), &journal)?;
        apply(&self.dir, &serde_json::from_slice::<Journal>(&journal).map_err(io::Error::other)?, self.stop.and_then(|s| if let Stop::AfterRenames(n) = s { Some(n) } else { None }))?;
        fs::remove_file(self.dir.join(JOURNAL))
    }
}

/// Renames every temporary still present over its target. `stop_after` is the test hook.
fn apply(dir: &Path, j: &Journal, stop_after: Option<usize>) -> io::Result<usize> {
    // everything is validated before the first rename: a hostile journal changes nothing
    let mut work = Vec::new();
    for p in &j.pairs {
        work.push((dir.join(plain(&p.tmp)?), dir.join(plain(&p.target)?)));
    }
    let mut renamed = 0;
    for (i, (tmp, target)) in work.iter().enumerate() {
        if stop_after == Some(i) {
            return Err(io::Error::other("interruzione simulata"));
        }
        if tmp.exists() {
            fs::rename(tmp, target)?;
            renamed += 1;
        }
    }
    #[cfg(unix)]
    for (_, target) in &work {
        if let Some(Ok(d)) = target.parent().map(fs::File::open) {
            let _ = d.sync_all();
        }
    }
    Ok(renamed)
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct RecoveryReport {
    pub journal_found: bool,
    pub rolled_forward: usize,
    pub removed_tmp: Vec<PathBuf>,
}

/// Finishes an interrupted transaction (the journal says what was decided) and removes temporaries nobody will finish.
/// Called when the application starts, before anything writes under `dir`.
pub fn recover(dir: &Path) -> io::Result<RecoveryReport> {
    let mut report = RecoveryReport::default();
    if !dir.is_dir() {
        return Ok(report);
    }
    let journal = dir.join(JOURNAL);
    if journal.exists() {
        report.journal_found = true;
        if fs::metadata(&journal)?.len() > JOURNAL_MAX {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "il giornale della transazione è troppo grande"));
        }
        let j: Journal = serde_json::from_slice(&fs::read(&journal)?).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, format!("giornale non valido: {e}")))?;
        if j.v != 1 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "giornale di una versione sconosciuta"));
        }
        report.rolled_forward = apply(dir, &j, None)?;
        fs::remove_file(&journal)?;
    }
    let mut stack = vec![(dir.to_path_buf(), 0u32)];
    while let Some((d, depth)) = stack.pop() {
        for entry in fs::read_dir(&d)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_dir() && depth < WALK_DEPTH {
                stack.push((entry.path(), depth + 1));
            } else if kind.is_file() && entry.file_name().to_string_lossy().ends_with(".tmp") {
                fs::remove_file(entry.path())?;
                report.removed_tmp.push(entry.path());
            }
        }
    }
    Ok(report)
}
