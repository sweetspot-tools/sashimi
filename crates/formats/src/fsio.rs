//! Atomic, verified, fingerprint-checked file replacement.
//! A failed write never touches the previous file and never leaves a temporary behind.

use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

pub type Fingerprint = [u8; 32];

#[derive(Debug)]
pub enum WriteError {
    /// Re-reading what was written did not give back what was meant to be written.
    Verify(String),
    /// The destination no longer has the content the caller last saw.
    DestinationChanged,
    /// Asked to stop before the replace: the destination is as it was.
    Cancelled,
    Io(io::Error),
}
impl From<io::Error> for WriteError {
    fn from(e: io::Error) -> Self {
        WriteError::Io(e)
    }
}
impl std::fmt::Display for WriteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            WriteError::Verify(m) => write!(f, "Verifica non riuscita: {m}"),
            WriteError::DestinationChanged => write!(f, "Il file è cambiato dopo l'ultima lettura."),
            WriteError::Cancelled => write!(f, "{}", crate::CANCELLED),
            WriteError::Io(e) => write!(f, "{e}"),
        }
    }
}

pub fn fingerprint(bytes: &[u8]) -> Fingerprint {
    Sha256::digest(bytes).into()
}

/// What `write_atomic` is given as `expected` to say "no file may exist at the destination": the write creates it, or fails with
/// `DestinationChanged`, and a file that appears between the caller's check and the write is never replaced. It is not the hash of any
/// content (a SHA-256 of all ones cannot be found), so it can never be mistaken for the fingerprint of a real file.
pub const MUST_BE_ABSENT: Fingerprint = [0xff; 32];

/// Fingerprint of a file's content; `None` when the file does not exist.
pub fn file_fingerprint(path: &Path) -> io::Result<Option<Fingerprint>> {
    let mut f = match File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    let mut h = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(Some(h.finalize().into()))
}

/// Removes the temporary file on every exit path, including a panic in `verify`.
struct Temp(PathBuf, bool);
impl Drop for Temp {
    fn drop(&mut self) {
        if self.1 {
            let _ = fs::remove_file(&self.0);
        }
    }
}

/// A link that points nowhere: the path it leads to, so the file is created there and the link stays. At most eight hops.
fn follow_dangling(dest: &Path) -> Result<PathBuf, WriteError> {
    let mut at = dest.to_path_buf();
    for _ in 0..8 {
        match fs::symlink_metadata(&at) {
            Ok(m) if m.file_type().is_symlink() => {
                let to = fs::read_link(&at)?;
                at = if to.is_absolute() { to } else { at.parent().unwrap_or(Path::new(".")).join(to) };
            }
            _ => break,
        }
    }
    // the directory may itself be reached through links: resolve what exists of it
    match (at.parent().map(fs::canonicalize), at.file_name()) {
        (Some(Ok(dir)), Some(name)) => Ok(dir.join(name)),
        _ => Ok(at),
    }
}

/// Replaces `dest` with `bytes`. The temporary lives beside the resolved destination so the rename never crosses a filesystem.
/// `expected` is the fingerprint the caller last saw (`None` for "do not check"). `verify` gets the bytes re-read from the temporary.
pub fn write_atomic(
    dest: &Path,
    bytes: &[u8],
    expected: Option<Fingerprint>,
    verify: &dyn Fn(&[u8]) -> Result<(), String>,
) -> Result<Fingerprint, WriteError> {
    // a symlink is followed: the link stays, its target changes, also when the target does not exist yet
    let real = match fs::canonicalize(dest) {
        Ok(p) => p,
        Err(e) if e.kind() == io::ErrorKind::NotFound => follow_dangling(dest)?,
        Err(e) => return Err(e.into()),
    };
    let dir = real.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let name = real.file_name().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "percorso senza nome di file"))?;
    // unique per call, so two saves of one file in one process never share a temporary
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let tmp = dir.join(format!(".{}.{}.{}.tmp", name.to_string_lossy(), std::process::id(), COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    let mut f = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
    // armed only once this call created the file: it must never delete a temporary that belongs to someone else
    let mut guard = Temp(tmp.clone(), true);
    {
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    drop(f);
    let back = fs::read(&tmp)?;
    if back != bytes {
        return Err(WriteError::Verify("il file temporaneo non coincide con ciò che si doveva scrivere".into()));
    }
    verify(&back).map_err(|m| if m == crate::CANCELLED { WriteError::Cancelled } else { WriteError::Verify(m) })?;
    // the check and the rename are one step: two writers that saw the same file must not both pass the check
    static REPLACING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _replacing = REPLACING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if expected == Some(MUST_BE_ABSENT) {
        // a hard link fails when the name is taken, and it does so in the same step that takes it: no window between the check and the write
        match fs::hard_link(&tmp, &real) {
            Ok(()) => {} // the temporary still exists as a second name for the same file: the guard removes it
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => return Err(WriteError::DestinationChanged),
            Err(_) => {
                // a file system without hard links: the check and the rename still happen under the same lock
                if fs::symlink_metadata(&real).is_ok() {
                    return Err(WriteError::DestinationChanged);
                }
                fs::rename(&tmp, &real)?;
                guard.1 = false;
            }
        }
    } else {
        if let Some(want) = expected {
            if file_fingerprint(&real)? != Some(want) {
                return Err(WriteError::DestinationChanged);
            }
        }
        if let Ok(meta) = fs::metadata(&real) {
            let _ = fs::set_permissions(&tmp, meta.permissions());
        }
        fs::rename(&tmp, &real)?;
        guard.1 = false;
    }
    // the rename is only durable once the directory entry is
    #[cfg(unix)]
    if let Ok(d) = File::open(dir) {
        let _ = d.sync_all();
    }
    Ok(fingerprint(bytes))
}

/// A Standard MIDI File that is whole: header, as many tracks as it declares, each closed by end-of-track, nothing after.
/// Used as the `verify` of a MIDI export, so a truncated or wrong buffer never replaces a good file.
pub fn check_midi(bytes: &[u8]) -> Result<(), String> {
    let word = |at: usize| bytes.get(at..at + 2).map(|b| u16::from_be_bytes([b[0], b[1]]));
    let long = |at: usize| bytes.get(at..at + 4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize);
    if bytes.get(..4) != Some(b"MThd") || long(4) != Some(6) {
        return Err("non è un file MIDI".into());
    }
    let (format, tracks, division) = (word(8).ok_or("intestazione troncata")?, word(10).ok_or("intestazione troncata")?, word(12).ok_or("intestazione troncata")?);
    if format > 2 || tracks == 0 || division == 0 {
        return Err("intestazione MIDI non valida".into());
    }
    let mut at = 14;
    for n in 0..tracks {
        if bytes.get(at..at + 4) != Some(b"MTrk") {
            return Err(format!("manca la traccia {}", n + 1));
        }
        let len = long(at + 4).ok_or("traccia troncata")?;
        let body = bytes.get(at + 8..at + 8 + len).ok_or_else(|| format!("la traccia {} è troncata", n + 1))?;
        if !body.ends_with(&[0xff, 0x2f, 0x00]) {
            return Err(format!("la traccia {} non finisce con la fine traccia", n + 1));
        }
        at += 8 + len;
    }
    if at != bytes.len() {
        return Err("byte in più dopo l'ultima traccia".into());
    }
    Ok(())
}

pub fn to_hex(fp: &Fingerprint) -> String {
    fp.iter().map(|b| format!("{b:02x}")).collect()
}

/// `None` unless the text is exactly 64 hexadecimal digits.
pub fn from_hex(text: &str) -> Option<Fingerprint> {
    if text.len() != 64 || !text.is_ascii() {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[2 * i..2 * i + 2], 16).ok()?;
    }
    Some(out)
}
