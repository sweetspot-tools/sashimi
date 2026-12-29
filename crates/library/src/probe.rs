//! Reading a document just enough to index it. A probe never writes, and never reads past the ceiling.

use crate::identity::{CompositionId, Fingerprint, ItemKey, RevisionId, fingerprint};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::Path;

/// What the catalog caches for search. Never musical payload.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct IndexedMeta {
    pub title: String,
    pub subtitle: String,
    pub artist: String,
    pub credits: Vec<String>,
    pub instruments: Vec<String>,
    pub tunings: Vec<String>,
    pub track_count: u32,
    pub key: Option<String>,
    pub duration_ms: Option<u64>,
    pub tempo_summary: Option<String>,
    /// Tags that belong to the composition and travel with it. Personal labels are not here.
    pub shared_tags: Vec<String>,
    /// What downloading the composition would cost, as a remote reports it. Only remote-only items have it.
    pub estimated_bytes: Option<u64>,
}

/// Whether a file differs from the revision it was last saved as. External documents carry no such record.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ModifiedState {
    Clean,
    Modified,
    Unknown,
}

impl ModifiedState {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            ModifiedState::Clean => "clean",
            ModifiedState::Modified => "modified",
            ModifiedState::Unknown => "unknown",
        }
    }
    pub(crate) fn parse(s: &str) -> Option<ModifiedState> {
        Some(match s {
            "clean" => ModifiedState::Clean,
            "modified" => ModifiedState::Modified,
            "unknown" => ModifiedState::Unknown,
            _ => return None,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Probe {
    pub key: ItemKey,
    pub revision: Option<RevisionId>,
    pub meta: IndexedMeta,
    pub modified_state: ModifiedState,
    /// Fingerprint of the file's bytes: what the catalog compares to know a file did not change.
    pub content: Fingerprint,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProbeError {
    TooLarge,
    Unreadable(String),
}
impl std::fmt::Display for ProbeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ProbeError::TooLarge => write!(f, "Il file è troppo grande per essere indicizzato."),
            ProbeError::Unreadable(why) => write!(f, "{why}"),
        }
    }
}
impl std::error::Error for ProbeError {}

pub trait DocumentProbe {
    fn probe(&self, path: &Path) -> Result<Probe, ProbeError>;
}

/// Reads at most `limit + 1` bytes: one more than the ceiling is enough to know the source is over it.
pub fn read_capped(src: &mut dyn Read, limit: u64) -> std::io::Result<Vec<u8>> {
    let mut out = Vec::new();
    src.take(limit.saturating_add(1)).read_to_end(&mut out)?;
    Ok(out)
}

fn read_file(path: &Path) -> Result<Vec<u8>, ProbeError> {
    let mut f = std::fs::File::open(path).map_err(|e| ProbeError::Unreadable(format!("{}: {e}", path.display())))?;
    let bytes = read_capped(&mut f, sashimi_formats::MAX_BYTES).map_err(|e| ProbeError::Unreadable(format!("{}: {e}", path.display())))?;
    if bytes.len() as u64 > sashimi_formats::MAX_BYTES {
        return Err(ProbeError::TooLarge);
    }
    Ok(bytes)
}

/// Guitar Pro documents (`.gp`, `.gpx`, `.gp5`): indexed by content fingerprint only. It never assigns a composition identifier.
pub struct ExternalProbe;

impl DocumentProbe for ExternalProbe {
    fn probe(&self, path: &Path) -> Result<Probe, ProbeError> {
        let bytes = read_file(path)?;
        let opened = sashimi_formats::open(&bytes).map_err(ProbeError::Unreadable)?;
        let content = fingerprint(&bytes);
        let song = &opened.song;
        let mut instruments: Vec<String> = song.tracks.iter().map(|t| t.name.clone()).filter(|n| !n.is_empty()).collect();
        instruments.dedup();
        let mut tunings: Vec<String> = song.tracks.iter().filter(|t| !t.strings.is_empty()).map(|t| t.strings.iter().map(|s| s.to_string()).collect::<Vec<_>>().join(" ")).collect();
        tunings.sort();
        tunings.dedup();
        Ok(Probe {
            key: ItemKey::External(content.clone()),
            revision: None,
            meta: IndexedMeta { title: song.title.clone(), artist: song.artist.clone(), instruments, tunings, track_count: song.tracks.len() as u32, ..Default::default() },
            modified_state: ModifiedState::Unknown,
            content,
        })
    }
}

/// A test double for the `.score` probe: it reads a JSON header `{"id","rev","title"}` and nothing else.
pub struct HeaderProbe;

impl DocumentProbe for HeaderProbe {
    fn probe(&self, path: &Path) -> Result<Probe, ProbeError> {
        let bytes = read_file(path)?;
        let header: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| ProbeError::Unreadable(format!("{}: {e}", path.display())))?;
        let text = |k: &str| header.get(k).and_then(|v| v.as_str()).map(str::to_string);
        let id = text("id").ok_or_else(|| ProbeError::Unreadable(format!("{}: manca l'identità", path.display())))?;
        Ok(Probe {
            key: ItemKey::Native(CompositionId(id)),
            revision: text("rev").map(RevisionId),
            meta: IndexedMeta { title: text("title").unwrap_or_default(), ..Default::default() },
            modified_state: if header.get("modified").and_then(|v| v.as_bool()).unwrap_or(false) { ModifiedState::Modified } else { ModifiedState::Clean },
            content: fingerprint(&bytes),
        })
    }
}
