//! Ranked format detection. Content decides; the extension may add an agreeing line of evidence and never changes the ranking.
//! Detection reads the first bytes and the names of archive entries. Nothing is ever extracted.

use crate::profile::{self, Family};
use std::io::Cursor;

/// Bytes of a file that detection looks at directly. Archives are read through their central directory only.
pub const HEAD_BYTES: usize = 64 * 1024;
/// Archive entries whose names are inspected.
const MAX_ENTRY_NAMES: usize = 4096;

/// Below this a candidate is a guess: it is reported, never trusted silently.
pub const TRUSTED: u8 = 50;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Candidate {
    pub adapter: &'static str,
    pub family: &'static str,
    pub version: String,
    /// 0 to 100.
    pub confidence: u8,
    pub evidence: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Detection {
    Single(Candidate),
    /// Several adapters claim the content; the caller must not pick one silently. Sorted by confidence, highest first.
    Ambiguous(Vec<Candidate>),
    /// The content is recognized as a container Sashimi cannot look into, with the reason.
    Inaccessible(String),
    Unknown,
}

/// A detector beyond the built-in table, registered by a certified or test adapter.
pub trait Probe {
    fn probe(&self, bytes: &[u8]) -> Option<Candidate>;
}

pub fn detect(bytes: &[u8], extension: Option<&str>) -> Detection {
    with_adapters(bytes, extension, &[])
}

pub fn with_adapters(bytes: &[u8], extension: Option<&str>, extra: &[&dyn Probe]) -> Detection {
    let head = &bytes[..bytes.len().min(HEAD_BYTES)];
    let mut found: Vec<Candidate> = Vec::new();
    let mut inaccessible = None;
    if bytes.starts_with(b"PK\x03\x04") {
        match zip_kind(bytes) {
            Zip::Candidate(c) => found.push(c),
            Zip::Encrypted(why) => inaccessible = Some(why),
            Zip::Other => {}
        }
    } else if let Some(id) = profile::detect(head) {
        found.push(builtin(id, head));
    }
    found.extend(extra.iter().filter_map(|p| p.probe(head)));
    if let Some(ext) = extension {
        for c in &mut found {
            if agrees(ext, c.family) {
                c.evidence.push(format!("extension agrees (.{})", ext.trim_start_matches('.').to_ascii_lowercase()));
            }
        }
    }
    found.sort_by_key(|c| std::cmp::Reverse(c.confidence));
    match (found.len(), inaccessible) {
        (0, Some(why)) => Detection::Inaccessible(why),
        (0, None) => Detection::Unknown,
        (1, _) => Detection::Single(found.remove(0)),
        _ => Detection::Ambiguous(found),
    }
}

fn agrees(ext: &str, family: &str) -> bool {
    ext.trim_start_matches('.').eq_ignore_ascii_case(family)
}

fn builtin(id: profile::FormatId, head: &[u8]) -> Candidate {
    match id.family {
        Family::Gp5 => {
            let known = matches!(id.version.as_str(), "5.00" | "5.10");
            let (confidence, note) = if known {
                (95, format!("version v{}", id.version))
            } else if id.version.starts_with("5.") {
                (40, format!("unknown minor version v{}", id.version))
            } else {
                (20, format!("unsupported version v{}", id.version))
            };
            Candidate {
                adapter: "sashimi.gp5",
                family: "gp5",
                version: id.version,
                confidence,
                evidence: vec!["signature FICHIER GUITAR PRO at offset 1".into(), note],
            }
        }
        Family::Gpx => Candidate {
            adapter: "sashimi.gpx",
            family: "gpx",
            version: id.version,
            confidence: 90,
            evidence: vec![format!("signature {} at offset 0", String::from_utf8_lossy(&head[..4]))],
        },
        // a zip is classified by `zip_kind`, never by `profile::detect`, but the table may answer for it
        Family::Gp | Family::Score => Candidate { adapter: "sashimi.zip", family: id.family.as_str(), version: id.version, confidence: 30, evidence: vec!["archive signature".into()] },
    }
}

enum Zip {
    Candidate(Candidate),
    Encrypted(String),
    Other,
}

fn zip_kind(bytes: &[u8]) -> Zip {
    let encrypted = |why: &str| Zip::Encrypted(format!("L'archivio è cifrato ({why}): Sashimi non può leggerlo."));
    let Ok(mut z) = zip::ZipArchive::new(Cursor::new(bytes)) else {
        // no central directory: the first local header still says whether the first entry is encrypted
        return if bytes.get(6).is_some_and(|f| f & 1 == 1) { encrypted("intestazione locale") } else { Zip::Other };
    };
    let (mut score, mut meta) = (false, false);
    for i in 0..z.len().min(MAX_ENTRY_NAMES) {
        let Ok(entry) = z.by_index_raw(i) else { continue };
        let Ok(name) = entry.name().map(|n| n.into_owned()) else { continue };
        let wanted = name == "Content/score.gpif" || name == "meta.json";
        if wanted && entry.encrypted() {
            return encrypted(&name);
        }
        score |= name == "Content/score.gpif";
        meta |= name == "meta.json";
    }
    // a native document is told apart by its schema, which `peek_schema` reads from at most 4 KiB of `meta.json`
    if meta {
        if let Some(schema) = crate::native::peek_schema(bytes) {
            return Zip::Candidate(Candidate {
                adapter: "sashimi.score",
                family: "score",
                version: schema.to_string(),
                confidence: 100,
                evidence: vec![format!("archive entry meta.json with schema {schema}")],
            });
        }
    }
    if score {
        return Zip::Candidate(Candidate { adapter: "sashimi.gp", family: "gp", version: "7".into(), confidence: 90, evidence: vec!["archive entry Content/score.gpif".into()] });
    }
    Zip::Other
}
