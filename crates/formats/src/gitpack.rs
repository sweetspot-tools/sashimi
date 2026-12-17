//! A small, bounded reader and writer of git objects and packs, in process.
//! A pack is untrusted input: sizes, counts and delta chains are limited, the trailer and every object id are recomputed,
//! and nothing from it is ever treated as a repository: no configuration, hook, filter or binary is read or run.
//! Written packs hold whole objects only, sorted by id, so equal content gives equal bytes. Read packs may also hold deltas.

use crate::Result;
use flate2::Compression;
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use sha1::{Digest, Sha1};
use std::collections::BTreeMap;
use std::io::{Read, Write};

/// Objects accepted in one pack.
pub const MAX_OBJECTS: usize = 20_000;
/// Inflated size accepted for one object.
pub const MAX_OBJECT_BYTES: usize = 32 * 1024 * 1024;
/// Inflated size accepted for a whole pack.
pub const MAX_TOTAL_BYTES: usize = 64 * 1024 * 1024;
/// Chain of deltas accepted on one object.
const MAX_DELTA_DEPTH: usize = 64;

/// Forty lowercase hexadecimal characters.
pub type ObjectId = String;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ObjKind {
    Commit,
    Tree,
    Blob,
}
impl ObjKind {
    fn name(self) -> &'static str {
        match self {
            ObjKind::Commit => "commit",
            ObjKind::Tree => "tree",
            ObjKind::Blob => "blob",
        }
    }
    fn code(self) -> u8 {
        match self {
            ObjKind::Commit => 1,
            ObjKind::Tree => 2,
            ObjKind::Blob => 3,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Object {
    pub kind: ObjKind,
    pub data: Vec<u8>,
}
impl Object {
    pub fn id(&self) -> ObjectId {
        let mut h = Sha1::new();
        h.update(format!("{} {}\0", self.kind.name(), self.data.len()).as_bytes());
        h.update(&self.data);
        hex(&h.finalize())
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn unhex(text: &str) -> Option<[u8; 20]> {
    if text.len() != 40 || !text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return None;
    }
    let mut out = [0u8; 20];
    for (i, o) in out.iter_mut().enumerate() {
        *o = u8::from_str_radix(&text[2 * i..2 * i + 2], 16).ok()?;
    }
    Some(out)
}
pub fn is_id(text: &str) -> bool {
    unhex(text).is_some()
}

pub type Objects = BTreeMap<ObjectId, Object>;

pub fn insert(objects: &mut Objects, o: Object) -> ObjectId {
    let id = o.id();
    objects.insert(id.clone(), o);
    id
}

/// A tree holding one file, `name`, with the blob `blob`.
pub fn single_file_tree(name: &str, blob: &str) -> Result<Object> {
    tree_of(&[(name, blob)])
}

/// A tree of plain files, `(name, blob)`. Git keeps the entries ordered by name, so the caller gives them in that order.
pub fn tree_of(files: &[(&str, &str)]) -> Result<Object> {
    if files.windows(2).any(|w| w[0].0 >= w[1].0) {
        return Err("Le voci di un albero devono essere in ordine di nome.".into());
    }
    let mut data = Vec::new();
    for (name, blob) in files {
        let raw = unhex(blob).ok_or("Identificatore di oggetto non valido.")?;
        data.extend_from_slice(format!("100644 {name}\0").as_bytes());
        data.extend_from_slice(&raw);
    }
    Ok(Object { kind: ObjKind::Tree, data })
}

pub fn commit_object(tree: &str, parent: Option<&str>, secs: u64, message: &str) -> Object {
    let mut text = format!("tree {tree}\n");
    if let Some(p) = parent {
        text.push_str(&format!("parent {p}\n"));
    }
    let who = format!("Sashimi <sashimi@localhost> {secs} +0000");
    text.push_str(&format!("author {who}\ncommitter {who}\n\n{message}\n"));
    Object { kind: ObjKind::Commit, data: text.into_bytes() }
}

/// What a commit points at.
pub struct CommitLinks {
    pub tree: ObjectId,
    pub parents: Vec<ObjectId>,
}
pub fn commit_links(o: &Object) -> Result<CommitLinks> {
    if o.kind != ObjKind::Commit {
        return Err("L'oggetto non è una revisione.".into());
    }
    let text = std::str::from_utf8(&o.data).map_err(|_| "Revisione non valida.")?;
    let (mut tree, mut parents) = (None, Vec::new());
    for line in text.lines().take_while(|l| !l.is_empty()) {
        match line.split_once(' ') {
            Some(("tree", id)) if is_id(id) => tree = Some(id.to_owned()),
            Some(("parent", id)) if is_id(id) => parents.push(id.to_owned()),
            Some(("tree" | "parent", _)) => return Err("Revisione non valida.".into()),
            _ => {}
        }
    }
    Ok(CommitLinks { tree: tree.ok_or("Revisione senza stato.")?, parents })
}

/// `(name, blob id)` of every entry of a tree.
pub fn tree_entries(o: &Object) -> Result<Vec<(String, ObjectId)>> {
    if o.kind != ObjKind::Tree {
        return Err("L'oggetto non è un albero.".into());
    }
    let (mut out, mut rest) = (Vec::new(), &o.data[..]);
    while !rest.is_empty() {
        let nul = rest.iter().position(|b| *b == 0).ok_or("Albero non valido.")?;
        let head = std::str::from_utf8(&rest[..nul]).map_err(|_| "Albero non valido.")?;
        let (_, name) = head.split_once(' ').ok_or("Albero non valido.")?;
        let id = rest.get(nul + 1..nul + 21).ok_or("Albero non valido.")?;
        out.push((name.to_owned(), hex(id)));
        rest = &rest[nul + 21..];
    }
    Ok(out)
}

// ---- writing ----

fn pack_header(kind: u8, size: usize) -> Vec<u8> {
    let mut out = Vec::new();
    let mut byte = (kind << 4) | (size & 0x0f) as u8;
    let mut rest = size >> 4;
    while rest > 0 {
        out.push(byte | 0x80);
        byte = (rest & 0x7f) as u8;
        rest >>= 7;
    }
    out.push(byte);
    out
}

/// Deterministic: whole objects in id order, fixed compression level.
pub fn encode_pack(objects: &Objects) -> Result<Vec<u8>> {
    let mut out = b"PACK".to_vec();
    out.extend_from_slice(&2u32.to_be_bytes());
    out.extend_from_slice(&u32::try_from(objects.len()).map_err(|_| "Troppi oggetti.")?.to_be_bytes());
    for o in objects.values() {
        out.extend(pack_header(o.kind.code(), o.data.len()));
        let mut z = ZlibEncoder::new(Vec::new(), Compression::new(6));
        z.write_all(&o.data).map_err(|e| e.to_string())?;
        out.extend(z.finish().map_err(|e| e.to_string())?);
    }
    out.extend_from_slice(&Sha1::digest(&out));
    Ok(out)
}

// ---- reading ----

const BAD: &str = "La cronologia nel file è danneggiata.";

fn inflate(data: &[u8], size: usize, budget: &mut usize) -> Result<(Vec<u8>, usize)> {
    if size > MAX_OBJECT_BYTES || size > *budget {
        return Err("La cronologia nel file supera la dimensione massima.".into());
    }
    let mut z = ZlibDecoder::new(data);
    let mut out = Vec::with_capacity(size.min(1 << 20));
    z.by_ref().take(size as u64 + 1).read_to_end(&mut out).map_err(|_| BAD)?;
    if out.len() != size {
        return Err(BAD.into());
    }
    *budget -= size;
    Ok((out, z.total_in() as usize))
}

fn apply_delta(base: &[u8], delta: &[u8], budget: &mut usize) -> Result<Vec<u8>> {
    let mut at = 0;
    if varint(delta, &mut at)? != base.len() {
        return Err(BAD.into());
    }
    let size = varint(delta, &mut at)?;
    if size > MAX_OBJECT_BYTES || size > *budget {
        return Err("La cronologia nel file supera la dimensione massima.".into());
    }
    let mut out = Vec::with_capacity(size.min(1 << 20));
    while at < delta.len() {
        let op = delta[at];
        at += 1;
        if op & 0x80 != 0 {
            let (mut off, mut len) = (0usize, 0usize);
            for i in 0..4 {
                if op & (1 << i) != 0 {
                    off |= (*delta.get(at).ok_or(BAD)? as usize) << (8 * i);
                    at += 1;
                }
            }
            for i in 0..3 {
                if op & (0x10 << i) != 0 {
                    len |= (*delta.get(at).ok_or(BAD)? as usize) << (8 * i);
                    at += 1;
                }
            }
            if len == 0 {
                len = 0x10000;
            }
            out.extend_from_slice(base.get(off..off.checked_add(len).ok_or(BAD)?).ok_or(BAD)?);
        } else if op != 0 {
            out.extend_from_slice(delta.get(at..at + op as usize).ok_or(BAD)?);
            at += op as usize;
        } else {
            return Err(BAD.into());
        }
        if out.len() > size {
            return Err(BAD.into());
        }
    }
    if out.len() != size {
        return Err(BAD.into());
    }
    *budget -= size;
    Ok(out)
}
fn varint(bytes: &[u8], at: &mut usize) -> Result<usize> {
    let (mut value, mut shift) = (0usize, 0u32);
    loop {
        let b = *bytes.get(*at).ok_or(BAD)?;
        *at += 1;
        if shift > 56 {
            return Err(BAD.into());
        }
        value |= ((b & 0x7f) as usize) << shift;
        shift += 7;
        if b & 0x80 == 0 {
            return Ok(value);
        }
    }
}

enum Raw {
    Whole(ObjKind, Vec<u8>),
    OfsDelta(usize, Vec<u8>),
    RefDelta(ObjectId, Vec<u8>),
}

/// Parses and checks a pack: trailer, counts, sizes, deltas, and the id of every object, recomputed.
pub fn decode_pack(bytes: &[u8]) -> Result<Objects> {
    if bytes.len() < 32 || &bytes[..4] != b"PACK" || bytes[4..8] != 2u32.to_be_bytes() {
        return Err(BAD.into());
    }
    let (body, trailer) = bytes.split_at(bytes.len() - 20);
    if Sha1::digest(body)[..] != *trailer {
        return Err(BAD.into());
    }
    let count = u32::from_be_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize;
    if count > MAX_OBJECTS {
        return Err("La cronologia nel file contiene troppi oggetti.".into());
    }
    let (mut at, mut budget) = (12usize, MAX_TOTAL_BYTES);
    let mut raws: Vec<(usize, Raw)> = Vec::with_capacity(count);
    for _ in 0..count {
        let start = at;
        let first = *body.get(at).ok_or(BAD)?;
        at += 1;
        let kind = (first >> 4) & 7;
        let mut size = (first & 0x0f) as usize;
        let mut shift = 4;
        let mut more = first & 0x80 != 0;
        while more {
            let b = *body.get(at).ok_or(BAD)?;
            at += 1;
            if shift > 56 {
                return Err(BAD.into());
            }
            size |= ((b & 0x7f) as usize) << shift;
            shift += 7;
            more = b & 0x80 != 0;
        }
        let raw = match kind {
            1..=3 => {
                let (data, used) = inflate(body.get(at..).ok_or(BAD)?, size, &mut budget)?;
                at += used;
                Raw::Whole([ObjKind::Commit, ObjKind::Tree, ObjKind::Blob][kind as usize - 1], data)
            }
            6 => {
                // distance back to the base, big-endian with an offset per continuation
                let mut b = *body.get(at).ok_or(BAD)?;
                at += 1;
                let mut dist = (b & 0x7f) as usize;
                while b & 0x80 != 0 {
                    b = *body.get(at).ok_or(BAD)?;
                    at += 1;
                    dist = dist.checked_add(1).and_then(|d| d.checked_shl(7)).ok_or(BAD)? | (b & 0x7f) as usize;
                }
                let base = start.checked_sub(dist).ok_or(BAD)?;
                let (data, used) = inflate(body.get(at..).ok_or(BAD)?, size, &mut budget)?;
                at += used;
                Raw::OfsDelta(base, data)
            }
            7 => {
                let id = hex(body.get(at..at + 20).ok_or(BAD)?);
                at += 20;
                let (data, used) = inflate(body.get(at..).ok_or(BAD)?, size, &mut budget)?;
                at += used;
                Raw::RefDelta(id, data)
            }
            _ => return Err(BAD.into()),
        };
        raws.push((start, raw));
    }
    if at != body.len() {
        return Err(BAD.into());
    }

    // Resolve deltas: bases come before (offset) or anywhere (id); repeat until no progress, bounded by the chain depth.
    let mut resolved: BTreeMap<usize, Object> = BTreeMap::new();
    let mut by_id: Objects = BTreeMap::new();
    for (start, raw) in &raws {
        if let Raw::Whole(kind, data) = raw {
            let o = Object { kind: *kind, data: data.clone() };
            by_id.insert(o.id(), o.clone());
            resolved.insert(*start, o);
        }
    }
    for _ in 0..MAX_DELTA_DEPTH {
        let mut progress = false;
        for (start, raw) in &raws {
            if resolved.contains_key(start) {
                continue;
            }
            let (base, delta) = match raw {
                Raw::OfsDelta(at, d) => (resolved.get(at), d),
                Raw::RefDelta(id, d) => (by_id.get(id), d),
                Raw::Whole(..) => continue,
            };
            let Some(base) = base else { continue };
            let o = Object { kind: base.kind, data: apply_delta(&base.data, delta, &mut budget)? };
            by_id.insert(o.id(), o.clone());
            resolved.insert(*start, o);
            progress = true;
        }
        if !progress {
            break;
        }
    }
    if resolved.len() != raws.len() {
        return Err(BAD.into());
    }
    Ok(by_id)
}
