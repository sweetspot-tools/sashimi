//! Single-writer application lock for a `.score` file, and detection of changes made by someone else.
//! The lock is a file in the application-state area named after the score's real path. It holds the pid of the owner.
//! A lock whose owner is gone is taken over. Linux only: liveness is read from `/proc`.

use crate::fsio::{Fingerprint, file_fingerprint, fingerprint, to_hex};
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// A lock file with no readable pid older than this is the leftover of a crash between creation and write.
const UNREADABLE_GRACE: Duration = Duration::from_secs(10);

pub struct Lock {
    path: PathBuf,
    pid: u32,
}

impl Drop for Lock {
    fn drop(&mut self) {
        // only remove a lock that is still ours: a takeover after a long stall must not be undone
        if read_pid(&self.path) == Some(self.pid) {
            let _ = fs::remove_file(&self.path);
        }
    }
}

pub enum Access {
    ReadWrite(Lock),
    /// Someone else holds the lock; `holder_pid` is 0 when it could not be read yet.
    ReadOnly { holder_pid: u32 },
}

/// Where the lock of a score lives. Symlinks are resolved so two names of one file share one lock.
pub fn lock_path(score: &Path, lock_dir: &Path) -> PathBuf {
    let real = fs::canonicalize(score).unwrap_or_else(|_| score.to_path_buf());
    let key = real.to_string_lossy();
    lock_dir.join(format!("{}.lock", &to_hex(&fingerprint(key.as_bytes()))[..32]))
}

/// The owner written in a lock file: `pid` and, when known, the start time of that process (field 22 of its `stat`).
fn read_owner(path: &Path) -> Option<(u32, Option<u64>)> {
    let text = fs::read_to_string(path).ok()?;
    let mut parts = text.split_whitespace();
    let pid = parts.next()?.parse().ok()?;
    Some((pid, parts.next().and_then(|t| t.parse().ok())))
}
fn read_pid(path: &Path) -> Option<u32> {
    read_owner(path).map(|(pid, _)| pid)
}

/// When a process started, in clock ticks since boot. The pid alone is not enough: a pid is reused after the process exits.
fn start_time(pid: u32) -> Option<u64> {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    // the command name sits in parentheses and may hold spaces: count fields after the last ")"
    let after = &stat[stat.rfind(')')? + 1..];
    after.split_whitespace().nth(19)?.parse().ok()
}

fn alive(pid: u32, started: Option<u64>) -> bool {
    match (Path::new(&format!("/proc/{pid}")).exists(), started) {
        (false, _) => false,
        (true, Some(then)) => start_time(pid) == Some(then),
        (true, None) => true,
    }
}

fn stale(path: &Path) -> bool {
    match read_owner(path) {
        Some((pid, started)) => !alive(pid, started),
        None => fs::metadata(path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| SystemTime::now().duration_since(t).ok())
            .is_some_and(|age| age > UNREADABLE_GRACE),
    }
}

pub fn acquire(score: &Path, lock_dir: &Path) -> io::Result<Access> {
    fs::create_dir_all(lock_dir)?;
    let path = lock_path(score, lock_dir);
    let pid = std::process::id();
    // two attempts: the second follows the removal of a stale lock
    for _ in 0..2 {
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => {
                let owner = match start_time(pid) {
                    Some(t) => format!("{pid} {t}"),
                    None => pid.to_string(),
                };
                f.write_all(owner.as_bytes())?;
                f.sync_all()?;
                return Ok(Access::ReadWrite(Lock { path, pid }));
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                if stale(&path) {
                    let _ = fs::remove_file(&path);
                    continue;
                }
                return Ok(Access::ReadOnly { holder_pid: read_pid(&path).unwrap_or(0) });
            }
            Err(e) => return Err(e),
        }
    }
    Ok(Access::ReadOnly { holder_pid: read_pid(&path).unwrap_or(0) })
}

/// True when the file no longer has the content last seen, or is gone.
pub fn changed_on_disk(path: &Path, known: Fingerprint) -> io::Result<bool> {
    Ok(file_fingerprint(path)? != Some(known))
}
