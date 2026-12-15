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
            WriteError::Io(e) => write!(f, "{e}"),
        }
    }
}

pub fn fingerprint(bytes: &[u8]) -> Fingerprint {
    Sha256::digest(bytes).into()
}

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

/// Replaces `dest` with `bytes`. The temporary lives beside the resolved destination so the rename never crosses a filesystem.
/// `expected` is the fingerprint the caller last saw (`None` for "do not check"). `verify` gets the bytes re-read from the temporary.
pub fn write_atomic(
    dest: &Path,
    bytes: &[u8],
    expected: Option<Fingerprint>,
    verify: &dyn Fn(&[u8]) -> Result<(), String>,
) -> Result<Fingerprint, WriteError> {
    // a symlink is followed: the link stays, its target changes
    let real = match fs::canonicalize(dest) {
        Ok(p) => p,
        Err(e) if e.kind() == io::ErrorKind::NotFound => dest.to_path_buf(),
        Err(e) => return Err(e.into()),
    };
    let dir = real.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let name = real.file_name().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "percorso senza nome di file"))?;
    let tmp = dir.join(format!(".{}.{}.tmp", name.to_string_lossy(), std::process::id()));
    let mut guard = Temp(tmp.clone(), true);
    {
        let mut f = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    let back = fs::read(&tmp)?;
    if back != bytes {
        return Err(WriteError::Verify("il file temporaneo non coincide con ciò che si doveva scrivere".into()));
    }
    verify(&back).map_err(WriteError::Verify)?;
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
    // the rename is only durable once the directory entry is
    #[cfg(unix)]
    if let Ok(d) = File::open(dir) {
        let _ = d.sync_all();
    }
    Ok(fingerprint(bytes))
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
