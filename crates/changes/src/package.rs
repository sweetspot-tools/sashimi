//! The `.scorec` change package (Spec 005, "Portable change packages").
//!
//! Reading is bounded and validating: the byte size, the entry count, the declared uncompressed size and the number of changes are
//! checked before anything is decompressed or parsed, entry names are matched against an allowlist, every operation is matched against
//! the closed set the editor knows, and every identity a change refers to must resolve inside the package. Writing is deterministic:
//! fixed entry order, fixed timestamps and canonical key order, so one package is always the same bytes.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::{Cursor, Read, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipArchive, ZipWriter};

/// Schema written, and the newest schema read.
pub const SCHEMA: u32 = 1;
const FORMAT: &str = "sashimi-scorec";
const MANIFEST: &str = "manifest.json";
const CHANGES: &str = "changes.json";
const COMMENTS: &str = "comments.json";
const CONTEXT: &str = "context.json";
const ENTRIES: [&str; 4] = [MANIFEST, CHANGES, COMMENTS, CONTEXT];
/// What a change may do, and to what. A package naming anything else is refused whole.
const KINDS: [&str; 4] = ["add", "remove", "replace", "move"];
const SCOPES: [&str; 5] = ["note", "beat", "bar", "track", "meta"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// The package file.
    pub max_bytes: u64,
    /// Entries in the archive.
    pub max_entries: usize,
    /// The sum of the sizes the archive declares for its entries.
    pub max_uncompressed: u64,
    /// Changes in one proposal.
    pub max_changes: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Limits { max_bytes: 32 << 20, max_entries: 16, max_uncompressed: 128 << 20, max_changes: 100_000 }
    }
}

/// An author as the package states it. Not verified: trust is decided by the recipient, never read from here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Declared {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
}

/// One author revision grouped into the proposal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RevisionRef {
    pub id: String,
    pub parent: Option<String>,
    pub at: i64,
    pub author: Declared,
    pub summary: String,
}

/// What the changes apply to: a revision the recipient may have, or the fingerprint of the content for one that has no history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Base {
    Revision(String),
    Fingerprint(String),
}

/// A signature as the file carries it: the signer's public key and the signature, both in hexadecimal. A package that was read has
/// had its signature checked against its own content, so a signature that is present is valid for that content; whether the
/// signer is someone the reader knows is decided later.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PackageSignature {
    pub key: String,
    pub sig: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Package {
    pub identity: String,
    pub base: Base,
    pub revisions: Vec<RevisionRef>,
    pub changes: Vec<Value>,
    pub comments: Vec<Value>,
    pub author: Declared,
    pub context: Value,
    /// Present when the package answers a proposal: decisions, notes and the resulting revision. Never the whole score.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply: Option<Value>,
    /// Present when the author signed the package. Never a secret: only the public key and the signature.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signature: Option<PackageSignature>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub enum PackageError {
    TooLarge,
    TooManyEntries,
    UnknownOperation(String),
    DanglingReference(String),
    ForbiddenEntry(String),
    Malformed(String),
    /// A signature that does not match the content it travels with.
    BadSignature,
}

impl std::fmt::Display for PackageError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PackageError::TooLarge => write!(f, "Il pacchetto supera la dimensione massima."),
            PackageError::TooManyEntries => write!(f, "Il pacchetto contiene troppe voci."),
            PackageError::UnknownOperation(op) => write!(f, "Il pacchetto contiene un'operazione sconosciuta: «{}».", op.escape_default()),
            PackageError::DanglingReference(id) => write!(f, "Il pacchetto cita qualcosa che non contiene: «{}».", id.escape_default()),
            PackageError::ForbiddenEntry(name) => write!(f, "Il pacchetto contiene una voce non ammessa: «{}».", name.escape_default()),
            PackageError::BadSignature => write!(f, "La firma del pacchetto non corrisponde al suo contenuto."),
            PackageError::Malformed(why) => write!(f, "Il pacchetto è danneggiato: {why}."),
        }
    }
}

impl std::error::Error for PackageError {}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    format: String,
    schema: u32,
    identity: String,
    base: Base,
    author: Declared,
    revisions: Vec<RevisionRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reply: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    signature: Option<PackageSignature>,
}

fn malformed<T: std::fmt::Display>(why: T) -> PackageError {
    PackageError::Malformed(why.to_string())
}

/// Keys in sorted order at every depth, whatever order the map type keeps.
fn canonical(v: Value) -> Value {
    match v {
        Value::Array(a) => Value::Array(a.into_iter().map(canonical).collect()),
        Value::Object(o) => {
            let mut entries: Vec<_> = o.into_iter().collect();
            entries.sort_by(|a, b| a.0.cmp(&b.0));
            Value::Object(entries.into_iter().map(|(k, v)| (k, canonical(v))).collect::<Map<_, _>>())
        }
        other => other,
    }
}

fn json_bytes<T: Serialize>(v: &T) -> Vec<u8> {
    // a value made of strings, numbers, lists and string-keyed maps always serializes
    serde_json::to_vec(&canonical(serde_json::to_value(v).expect("a package value serializes"))).expect("a package value serializes")
}

fn manifest_of(p: &Package, signed: bool) -> Manifest {
    Manifest {
        format: FORMAT.into(),
        schema: SCHEMA,
        identity: p.identity.clone(),
        base: p.base.clone(),
        author: p.author.clone(),
        revisions: p.revisions.clone(),
        reply: p.reply.clone(),
        signature: if signed { p.signature.clone() } else { None },
    }
}

fn parts_of(p: &Package, signed: bool) -> [(&'static str, Vec<u8>); 4] {
    [(MANIFEST, json_bytes(&manifest_of(p, signed))), (CHANGES, json_bytes(&p.changes)), (COMMENTS, json_bytes(&p.comments)), (CONTEXT, json_bytes(&p.context))]
}

/// What a signature covers: the four entries as `write_package` canonicalizes them, the signature itself left out, each with its
/// length so that no content can move from one entry to the next. The same content always has the same digest.
pub fn digest(p: &Package) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"sashimi-scorec-v1\0");
    for (_, data) in parts_of(p, false) {
        h.update((data.len() as u64).to_le_bytes());
        h.update(&data);
    }
    h.finalize().into()
}

/// Deterministic: fixed order and timestamps. Deflated, because JSON compresses well and a package is sent, not opened often.
pub fn write_package(p: &Package) -> Vec<u8> {
    let parts = parts_of(p, true);
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in parts {
        let options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .last_modified_time(DateTime::default())
            .unix_permissions(0o644)
            .large_file(data.len() as u64 >= u32::MAX as u64);
        z.start_file(name, options).expect("an in-memory archive accepts an entry");
        z.write_all(&data).expect("an in-memory archive accepts data");
    }
    z.finish().expect("an in-memory archive closes").into_inner()
}

/// Names listed by the central directory, read here because the zip reader can hide two entries of one name.
/// The entry count is checked before any entry is opened.
fn central_names(bytes: &[u8], max_entries: usize) -> Result<Vec<Vec<u8>>, PackageError> {
    let damaged = || malformed("archivio non valido");
    let le16 = |at: usize| bytes.get(at..at + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize);
    let le32 = |at: usize| bytes.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize);
    // the end record sits in the last 64 KiB: 22 bytes plus a comment of at most 65535
    let from = bytes.len().saturating_sub(22 + 65535);
    let end = (from..bytes.len().saturating_sub(21)).rev().find(|&i| bytes[i..i + 4] == *b"PK\x05\x06").ok_or_else(damaged)?;
    let count = le16(end + 10).ok_or_else(damaged)?;
    if count > max_entries {
        return Err(PackageError::TooManyEntries);
    }
    let mut at = le32(end + 16).ok_or_else(damaged)?;
    let mut names = Vec::with_capacity(count);
    for _ in 0..count {
        if bytes.get(at..at + 4) != Some(b"PK\x01\x02") {
            return Err(damaged());
        }
        let (n, m, k) = (le16(at + 28).ok_or_else(damaged)?, le16(at + 30).ok_or_else(damaged)?, le16(at + 32).ok_or_else(damaged)?);
        names.push(bytes.get(at + 46..at + 46 + n).ok_or_else(damaged)?.to_vec());
        at += 46 + n + m + k;
    }
    Ok(names)
}

fn parse<T: serde::de::DeserializeOwned>(name: &str, data: &[u8]) -> Result<T, PackageError> {
    // serde_json stops at a nesting of 128, so a package of brackets cannot exhaust the stack
    serde_json::from_slice(data).map_err(|e| malformed(format!("{name}: {e}")))
}

/// Every string found under an `id` key, at any depth.
fn collect_ids(v: &Value, into: &mut HashSet<String>) {
    match v {
        Value::Object(o) => {
            for (k, x) in o {
                match (k.as_str(), x) {
                    ("id", Value::String(s)) => {
                        into.insert(s.clone());
                    }
                    _ => collect_ids(x, into),
                }
            }
        }
        Value::Array(a) => a.iter().for_each(|x| collect_ids(x, into)),
        _ => {}
    }
}

fn text<'a>(change: &'a Value, key: &str) -> Result<&'a str, PackageError> {
    change.get(key).and_then(Value::as_str).ok_or_else(|| malformed(format!("una modifica non ha «{key}»")))
}

fn validate_changes(changes: &[Value], context: &Value) -> Result<(), PackageError> {
    for c in changes {
        if !c.is_object() {
            return Err(malformed("una modifica non è un oggetto"));
        }
        text(c, "id")?;
        let (kind, scope) = (text(c, "kind")?, text(c, "scope")?);
        if !KINDS.contains(&kind) {
            return Err(PackageError::UnknownOperation(kind.into()));
        }
        if !SCOPES.contains(&scope) {
            return Err(PackageError::UnknownOperation(scope.into()));
        }
        text(c, "target")?;
    }
    // what the package can name: the content it carries as context, and what its own changes create
    let mut known = HashSet::new();
    collect_ids(context, &mut known);
    for c in changes {
        if let Some(after) = c.get("after") {
            collect_ids(after, &mut known);
        }
        if c["kind"] == "add" {
            known.insert(c["target"].as_str().unwrap_or_default().to_string());
        }
    }
    let resolves = |id: &str| id.starts_with('@') || known.contains(id);
    for c in changes {
        // the target of a song-level change is the song itself, except for a moved section, which names a bar
        let target = c["target"].as_str().unwrap_or_default();
        let refs = [
            (c["scope"] != "meta" || c["field"] == "position").then_some(target),
            c.get("barId").and_then(Value::as_str),
            c.get("trackId").and_then(Value::as_str),
            c.get("place").and_then(|p| p.get("parent")).and_then(Value::as_str),
        ];
        if let Some(id) = refs.into_iter().flatten().find(|id| !resolves(id)) {
            return Err(PackageError::DanglingReference(id.into()));
        }
    }
    Ok(())
}

/// Bounded and validating. Nothing is extracted to disk and nothing in the package is evaluated.
pub fn read_package(bytes: &[u8], limits: &Limits) -> Result<Package, PackageError> {
    if bytes.len() as u64 > limits.max_bytes {
        return Err(PackageError::TooLarge);
    }
    let listed = central_names(bytes, limits.max_entries)?;
    if listed.iter().collect::<HashSet<_>>().len() != listed.len() {
        return Err(malformed("due voci con lo stesso nome"));
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| malformed("archivio non valido"))?;
    if zip.len() > limits.max_entries {
        return Err(PackageError::TooManyEntries);
    }
    // first the names and the sizes the archive declares, with nothing read: a bomb is refused before it is decompressed
    let mut declared: u64 = 0;
    for i in 0..zip.len() {
        let f = zip.by_index_raw(i).map_err(|_| malformed("archivio non valido"))?;
        let name = f.name().map_err(|_| malformed("nome di voce non valido"))?.into_owned();
        let symlink = f.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000);
        // an entry is a plain file with one of the four names: anything else, a directory, a path, a link or a repository file, is refused
        if symlink || f.is_dir() || !ENTRIES.contains(&name.as_str()) {
            return Err(PackageError::ForbiddenEntry(name));
        }
        declared = declared.saturating_add(f.size());
    }
    if declared > limits.max_uncompressed {
        return Err(PackageError::TooLarge);
    }
    let mut budget = limits.max_uncompressed;
    let mut read = |zip: &mut ZipArchive<Cursor<&[u8]>>, name: &str| -> Result<Vec<u8>, PackageError> {
        let mut f = zip.by_name(name).map_err(|_| malformed(format!("manca «{name}»")))?;
        let mut data = Vec::new();
        // the header can lie about the size, so the read is capped as well
        f.by_ref().take(budget + 1).read_to_end(&mut data).map_err(|_| malformed(format!("«{name}» non si legge")))?;
        if data.len() as u64 > budget {
            return Err(PackageError::TooLarge);
        }
        budget -= data.len() as u64;
        Ok(data)
    };
    let manifest: Manifest = parse(MANIFEST, &read(&mut zip, MANIFEST)?)?;
    if manifest.format != FORMAT {
        return Err(malformed("non è un pacchetto Sashimi"));
    }
    if manifest.schema == 0 || manifest.schema > SCHEMA {
        return Err(malformed(format!("formato {} non supportato da questa versione", manifest.schema)));
    }
    if manifest.identity.is_empty() {
        return Err(malformed("manca l'identità della composizione"));
    }
    let changes: Vec<Value> = parse(CHANGES, &read(&mut zip, CHANGES)?)?;
    if changes.len() > limits.max_changes {
        return Err(PackageError::TooManyEntries);
    }
    let comments: Vec<Value> = parse(COMMENTS, &read(&mut zip, COMMENTS)?)?;
    if comments.iter().any(|c| !c.is_object()) {
        return Err(malformed("un commento non è un oggetto"));
    }
    let context: Value = parse(CONTEXT, &read(&mut zip, CONTEXT)?)?;
    if !context.is_object() {
        return Err(malformed("il contesto non è un oggetto"));
    }
    if manifest.reply.as_ref().is_some_and(|r| !r.is_object()) {
        return Err(malformed("la risposta non è un oggetto"));
    }
    validate_changes(&changes, &context)?;
    let package = Package { identity: manifest.identity, base: manifest.base, revisions: manifest.revisions, changes, comments, author: manifest.author, context, reply: manifest.reply, signature: manifest.signature };
    crate::sign::check_signature(&package)?;
    Ok(package)
}
