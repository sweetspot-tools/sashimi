//! The native `.score` container: a zip with `meta.json`, `current.json` and `opaque.json`.
//! Input is untrusted. Nothing is ever extracted to disk, every read is bounded, and names are matched against an allow-list.
//!
//! Versioned documents add two entries, fixed by the storage prototype (`examples/history_proto.rs`, 200 edits, window 4 + current):
//! `history/pack`, a git pack of the retained revisions stored without zip compression because a pack is already zlib-compressed
//! (deflating it again saved 65 bytes of 20 kB), and `history/meta.json` with the head, the shallow boundary (the oldest commit
//! kept, whose parents are not in the pack) and the pack's SHA-256. A reader hashes the pack before it parses it, and never
//! treats the entries as a repository: no configuration, hook or filter in the file is ever read, run or extracted.
//! Measured: 204,896 bytes in all (184,798 without history, 19,703 for five revisions), save p95 51 ms with git as the measuring tool.
//! `current.json` stays uncompressed so opening is a direct read; it is most of the file.

use crate::history::{self, History, Incoming};
use crate::{MAX_BYTES, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::io::{Cursor, Read, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipArchive, ZipWriter};

/// Schema written by this version of Sashimi.
pub const SCHEMA: u32 = 1;
/// Archive entries accepted.
pub const MAX_ENTRIES: usize = 64;
/// Nesting accepted in any JSON entry.
pub const MAX_JSON_DEPTH: usize = 128;

const META: &str = "meta.json";
const CURRENT: &str = "current.json";
const OPAQUE: &str = "opaque.json";
const HISTORY_META: &str = "history/meta.json";
const HISTORY_PACK: &str = "history/pack";

/// Source data Sashimi could not interpret, kept for a conservative round trip.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpaqueEntry {
    pub source: String,
    pub track: usize,
    /// Identity of the track the block was bound to, so it follows the track when tracks are moved. Absent in older files.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub track_id: Option<String>,
    pub bar: usize,
    pub bar_hash: String,
    pub payload: String,
    pub valid: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NativeDoc {
    pub id: String,
    pub schema: u32,
    /// Canonical JSON of the song, kept as text: an invalid provisional state survives byte for byte.
    pub current: String,
    pub opaque: Vec<OpaqueEntry>,
    /// Reserved for entries added by later schema steps. The allow-list keeps it empty for now.
    pub extra: BTreeMap<String, Vec<u8>>,
    /// `Some` for a versioned document. An ordinary save keeps it; only an explicit operation removes it.
    pub history: Option<History>,
}
impl NativeDoc {
    /// Adds a revision of the current state. `Ok(None)` when it equals the head's. Fails on an unversioned document.
    pub fn commit(&mut self, kind: crate::history::Kind) -> Result<Option<crate::history::RevisionId>> {
        let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let state = self.current.clone();
        self.history.as_mut().ok_or("Questo documento non ha una cronologia.")?.commit_state(&state, kind, None, secs)
    }

    /// Applies the retention rules to the history. Does nothing to an unversioned document.
    pub fn compact(&mut self, w: &crate::history::Window, tips_and_merge: &[String]) -> Result<()> {
        match self.history.as_mut() {
            Some(h) => h.compact(w, tips_and_merge),
            None => Ok(()),
        }
    }

    pub fn new(id: impl Into<String>, current: impl Into<String>) -> Self {
        NativeDoc { id: id.into(), schema: SCHEMA, current: current.into(), ..Default::default() }
    }
}

#[derive(Serialize, Deserialize)]
struct Meta {
    id: String,
    schema: u32,
}

fn options() -> SimpleFileOptions {
    // fixed timestamp and permissions: the same document always packs to the same bytes
    SimpleFileOptions::default().compression_method(CompressionMethod::Stored).last_modified_time(DateTime::default()).unix_permissions(0o644)
}

/// Deterministic: sorted entries, fixed timestamps, no compression of the current state.
pub fn pack(doc: &NativeDoc) -> Result<Vec<u8>> {
    let meta = serde_json::to_vec(&Meta { id: doc.id.clone(), schema: doc.schema }).map_err(|e| e.to_string())?;
    let opaque = serde_json::to_vec(&doc.opaque).map_err(|e| e.to_string())?;
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in [(CURRENT, doc.current.as_bytes()), (META, &meta[..]), (OPAQUE, &opaque[..])] {
        z.start_file(name, options()).map_err(|e| e.to_string())?;
        z.write_all(data).map_err(|e| e.to_string())?;
    }
    if let Some(h) = &doc.history {
        let meta = serde_json::to_vec(&h.meta).map_err(|e| e.to_string())?;
        // a pack is already compressed: stored, not deflated again
        for (name, data) in [(HISTORY_META, &meta[..]), (HISTORY_PACK, &h.pack[..])] {
            z.start_file(name, options()).map_err(|e| e.to_string())?;
            z.write_all(data).map_err(|e| e.to_string())?;
        }
    }
    Ok(z.finish().map_err(|e| e.to_string())?.into_inner())
}

fn depth_ok(text: &[u8]) -> bool {
    let (mut depth, mut in_str, mut esc) = (0usize, false, false);
    for &c in text {
        if in_str {
            if esc {
                esc = false;
            } else if c == b'\\' {
                esc = true;
            } else if c == b'"' {
                in_str = false;
            }
            continue;
        }
        match c {
            b'"' => in_str = true,
            b'[' | b'{' => {
                depth += 1;
                if depth > MAX_JSON_DEPTH {
                    return false;
                }
            }
            b']' | b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    true
}

const DAMAGED: &str = "Il file .score è danneggiato.";

/// Names listed by the central directory, read here because the zip reader silently merges two entries of one name.
fn central_names(bytes: &[u8]) -> Result<Vec<Vec<u8>>> {
    let le16 = |at: usize| bytes.get(at..at + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize);
    let le32 = |at: usize| bytes.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize);
    // the end record sits in the last 64 KiB: 22 bytes plus a comment of at most 65535
    let from = bytes.len().saturating_sub(22 + 65535);
    let end = (from..bytes.len().saturating_sub(21)).rev().find(|&i| bytes[i..i + 4] == *b"PK\x05\x06").ok_or(DAMAGED)?;
    let count = le16(end + 10).ok_or(DAMAGED)?;
    if count > MAX_ENTRIES {
        return Err("Il file .score contiene troppe voci.".into());
    }
    let mut at = le32(end + 16).ok_or(DAMAGED)?;
    let mut names = Vec::with_capacity(count);
    for _ in 0..count {
        if bytes.get(at..at + 4) != Some(b"PK\x01\x02") {
            return Err(DAMAGED.into());
        }
        let (n, m, k) = (le16(at + 28).ok_or(DAMAGED)?, le16(at + 30).ok_or(DAMAGED)?, le16(at + 32).ok_or(DAMAGED)?);
        names.push(bytes.get(at + 46..at + 46 + n).ok_or(DAMAGED)?.to_vec());
        at += 46 + n + m + k;
    }
    Ok(names)
}

/// Bounded, validating. A document of a newer schema is refused with a message, never half read.
pub fn unpack(bytes: &[u8]) -> Result<NativeDoc> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Il file è troppo grande per essere una partitura.".into());
    }
    let listed = central_names(bytes)?;
    if listed.iter().collect::<HashSet<_>>().len() != listed.len() {
        return Err("Il file .score contiene due voci con lo stesso nome.".into());
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| DAMAGED)?;
    if zip.len() > MAX_ENTRIES {
        return Err("Il file .score contiene troppe voci.".into());
    }
    let (mut seen, mut budget) = (HashSet::new(), MAX_BYTES);
    let (mut meta, mut current, mut opaque) = (None, None, None);
    let (mut history_meta, mut history_pack) = (None, None);
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|_| DAMAGED)?;
        let name = f.name().map_err(|_| DAMAGED)?.into_owned();
        if !seen.insert(name.clone()) {
            return Err("Il file .score contiene due voci con lo stesso nome.".into());
        }
        if f.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err("Il file .score contiene un collegamento simbolico, non ammesso.".into());
        }
        if name.starts_with('/') || name.contains("..") || name.contains('\\') {
            return Err(format!("Il file .score contiene una voce non ammessa: «{}».", name.escape_default()));
        }
        // Anything else under history/ (hooks, configuration, filters of an embedded repository) is never read, run or extracted.
        if name.starts_with("history/") && !matches!(name.as_str(), HISTORY_META | HISTORY_PACK) {
            continue;
        }
        if !matches!(name.as_str(), META | CURRENT | OPAQUE | HISTORY_META | HISTORY_PACK) {
            return Err(format!("Il file .score contiene una voce non ammessa: «{}».", name.escape_default()));
        }
        // the declared size is checked first, so a bomb is never allocated; the read is capped anyway because the header can lie
        if f.size() > budget {
            return Err("Il contenuto del file .score supera la dimensione massima.".into());
        }
        let mut data = Vec::new();
        f.by_ref().take(budget + 1).read_to_end(&mut data).map_err(|_| DAMAGED)?;
        if data.len() as u64 > budget {
            return Err("Il contenuto del file .score supera la dimensione massima.".into());
        }
        budget -= data.len() as u64;
        match name.as_str() {
            META => meta = Some(data),
            CURRENT => current = Some(data),
            HISTORY_META => history_meta = Some(data),
            HISTORY_PACK => history_pack = Some(data),
            _ => opaque = Some(data),
        }
    }
    let meta: Meta = serde_json::from_slice(&meta.ok_or(DAMAGED)?).map_err(|_| DAMAGED)?;
    if meta.schema > SCHEMA {
        return Err(format!("Questo file è stato creato da una versione più recente di Sashimi (formato {}): aggiorna Sashimi per aprirlo.", meta.schema));
    }
    if meta.schema == 0 {
        return Err(DAMAGED.into());
    }
    let current = current.ok_or("Il file .score non contiene lo stato corrente.")?;
    if !depth_ok(&current) {
        return Err("Lo stato corrente ha un annidamento troppo profondo.".into());
    }
    serde_json::from_slice::<serde::de::IgnoredAny>(&current).map_err(|_| "Lo stato corrente non è JSON valido.")?;
    let current = String::from_utf8(current).map_err(|_| "Lo stato corrente non è testo UTF-8 valido.")?;
    let opaque = match opaque {
        Some(o) if depth_ok(&o) => serde_json::from_slice(&o).map_err(|_| DAMAGED)?,
        Some(_) => return Err("I dati opachi hanno un annidamento troppo profondo.".into()),
        None => Vec::new(),
    };
    let history = match (history_meta, history_pack) {
        (None, None) => None,
        (Some(m), Some(p)) if depth_ok(&m) => Some(History::from_parts(serde_json::from_slice::<history::Meta>(&m).map_err(|_| DAMAGED)?, p)?),
        _ => return Err(DAMAGED.into()),
    };
    Ok(NativeDoc { id: meta.id, schema: meta.schema, current, opaque, extra: BTreeMap::new(), history })
}

/// The schema a `.score` container declares, read without unpacking it. `None` when the bytes are not a native container.
pub fn peek_schema(bytes: &[u8]) -> Option<u32> {
    let mut zip = ZipArchive::new(Cursor::new(bytes)).ok()?;
    let f = zip.by_name(META).ok()?;
    let mut data = Vec::new();
    f.take(4096).read_to_end(&mut data).ok()?;
    serde_json::from_slice::<Meta>(&data).ok().map(|m| m.schema)
}

/// A document written to disk: where, the fingerprint of the bytes, and the identity it carries.
#[derive(Debug)]
pub struct Saved {
    pub path: std::path::PathBuf,
    pub fingerprint: crate::fsio::Fingerprint,
    pub identity: String,
}

/// A fresh document identity: unique per call within and across processes, with no personal data in it.
pub fn new_identity(seed: &str) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let text = format!("{seed}|{now}|{}|{}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed));
    crate::fsio::to_hex(&crate::fsio::fingerprint(text.as_bytes()))[..32].to_string()
}

/// Writes `doc` as it is: packed, re-read and compared before it replaces anything. `expected` guards a file that changed since it was seen.
pub fn write_doc(dest: &std::path::Path, doc: &NativeDoc, expected: Option<crate::fsio::Fingerprint>) -> std::result::Result<crate::fsio::Fingerprint, crate::fsio::WriteError> {
    use crate::fsio::{WriteError, write_atomic};
    let bytes = pack(doc).map_err(WriteError::Verify)?;
    write_atomic(dest, &bytes, expected, &|written| {
        let back = unpack(written)?;
        if back == *doc { Ok(()) } else { Err("il documento riletto non coincide con quello da scrivere".into()) }
    })
}

/// Packs and writes a native document. The container is re-read and compared with what was meant to be written
/// before it replaces anything, and `expected` guards against a file that changed since it was last seen.
pub fn save_score(
    dest: &std::path::Path,
    identity: Option<&str>,
    current: &str,
    opaque: &[OpaqueEntry],
    expected: Option<crate::fsio::Fingerprint>,
) -> std::result::Result<Saved, crate::fsio::WriteError> {
    save_inner(dest, identity, current, opaque, expected, None).map(|(saved, _)| saved)
}

/// `save_score` for a document that keeps its history: the revisions the application holds are written into the history of the file
/// (a new document starts one), the four-revision window is applied, and the id of each incoming revision is given back (`None` for one
/// that made nothing or was dropped by the window) so that the application can follow the file.
pub fn save_score_versioned(
    dest: &std::path::Path,
    identity: Option<&str>,
    current: &str,
    opaque: &[OpaqueEntry],
    expected: Option<crate::fsio::Fingerprint>,
    incoming: &[Incoming],
) -> std::result::Result<(Saved, Kept), crate::fsio::WriteError> {
    save_inner(dest, identity, current, opaque, expected, Some(incoming)).map(|(saved, ids)| (saved, ids.unwrap_or_default()))
}

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Writes `incoming` into `history` and applies the window; the ids come back as the application knows them.
fn write_revisions(history: &mut History, incoming: &[Incoming]) -> Result<Kept> {
    let mut next = history.clone();
    let ids = next.sync_with(incoming, now_secs())?;
    next.compact(&history::Window::default(), &[])?;
    next.verify()?;
    let kept: HashSet<&String> = next.entries().iter().map(|e| &e.id).collect();
    let ids = ids.into_iter().map(|i| i.filter(|id| kept.contains(id))).collect();
    *history = next;
    Ok(ids)
}

/// One entry per incoming revision: the git id it was stored under, or `None` when it made nothing or was dropped.
pub type Kept = Vec<Option<String>>;

fn save_inner(
    dest: &std::path::Path,
    identity: Option<&str>,
    current: &str,
    opaque: &[OpaqueEntry],
    expected: Option<crate::fsio::Fingerprint>,
    incoming: Option<&[Incoming]>,
) -> std::result::Result<(Saved, Option<Kept>), crate::fsio::WriteError> {
    use crate::fsio::WriteError;
    let id = identity.map(str::to_owned).unwrap_or_else(|| new_identity(&dest.to_string_lossy()));
    // An ordinary save keeps the history of the file it replaces; a history that cannot be read stops the save instead of vanishing.
    // A new document (no identity) over a file that has a history would remove versioning as a side effect: refused.
    if identity.is_none()
        && std::fs::read(dest).is_ok_and(|old| old.len() as u64 <= MAX_BYTES && unpack(&old).is_ok_and(|p| p.history.is_some()))
    {
        return Err(WriteError::Verify("il file ha una cronologia: non può essere sostituito da un documento senza cronologia. Scegli un altro nome.".into()));
    }
    let mut history = match (identity, std::fs::read(dest)) {
        (Some(_), Ok(old)) if old.len() as u64 <= MAX_BYTES => match unpack(&old) {
            Ok(prev) if prev.id == id => prev.history,
            Ok(_) => None,
            Err(_) if old.windows(HISTORY_META.len()).any(|w| w == HISTORY_META.as_bytes()) => {
                return Err(WriteError::Verify("la cronologia già nel file non si può leggere: il file non è stato toccato".into()));
            }
            Err(_) => None,
        },
        _ => None,
    };
    let ids = match incoming {
        Some(list) => {
            let h = history.get_or_insert_with(|| History::empty(false));
            Some(write_revisions(h, list).map_err(WriteError::Verify)?)
        }
        None => None,
    };
    let doc = NativeDoc { id: id.clone(), schema: SCHEMA, current: current.to_owned(), opaque: opaque.to_vec(), extra: BTreeMap::new(), history };
    let fingerprint = write_doc(dest, &doc, expected)?;
    Ok((Saved { path: dest.to_path_buf(), fingerprint, identity: id }, ids))
}

/// Rewrites the history of an existing `.score` and leaves everything else of it as it is: the music of the file, its identity and what
/// it keeps besides. It turns versioning on for a file that had none. `expected` guards against a file that changed since it was read.
pub fn save_history(
    dest: &std::path::Path,
    incoming: &[Incoming],
    expected: Option<crate::fsio::Fingerprint>,
) -> std::result::Result<(crate::fsio::Fingerprint, Kept), crate::fsio::WriteError> {
    use crate::fsio::WriteError;
    let old = std::fs::read(dest).map_err(WriteError::Io)?;
    if old.len() as u64 > MAX_BYTES {
        return Err(WriteError::Verify("il file è troppo grande".into()));
    }
    let mut doc = unpack(&old).map_err(WriteError::Verify)?;
    let ids = write_revisions(doc.history.get_or_insert_with(|| History::empty(false)), incoming).map_err(WriteError::Verify)?;
    let fingerprint = write_doc(dest, &doc, expected)?;
    Ok((fingerprint, ids))
}
