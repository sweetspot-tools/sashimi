//! Transient interchange document, serialized for the interface.

use crate::Result;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

fn no(b: &bool) -> bool {
    !*b
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Note {
    /// String index, 0 = highest.
    pub s: usize,
    pub f: i32,
    #[serde(skip_serializing_if = "no")]
    pub tie: bool,
    #[serde(skip_serializing_if = "no")]
    pub dead: bool,
    #[serde(skip_serializing_if = "no")]
    pub ghost: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    #[serde(skip_serializing_if = "no")]
    pub staccato: bool,
    #[serde(skip_serializing_if = "no")]
    pub let_ring: bool,
    #[serde(skip_serializing_if = "no")]
    pub palm_mute: bool,
    #[serde(skip_serializing_if = "no")]
    pub hopo: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slide: Option<String>,
    /// Quarter tones.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bend: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vibrato: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub harmonic: Option<String>,
    #[serde(skip_serializing_if = "no")]
    pub trill: bool,
    /// Fields only Sashimi's own model knows (identities, links, comments): kept as they came, so a write never drops them.
    #[serde(flatten, skip_serializing_if = "serde_json::Map::is_empty")]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Beat {
    pub d: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dots: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tup: Option<[u32; 2]>,
    pub notes: Vec<Note>,
    #[serde(rename = "dyn", skip_serializing_if = "Option::is_none")]
    pub dynamic: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chord: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hand: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tremolo: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grace: Option<i32>,
    #[serde(skip_serializing_if = "no")]
    pub fermata: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hairpin: Option<String>,
    /// Fields only Sashimi's own model knows (identities, links, comments): kept as they came, so a write never drops them.
    #[serde(flatten, skip_serializing_if = "serde_json::Map::is_empty")]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Bar {
    pub ts: [u32; 2],
    pub key: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tempo: Option<f64>,
    #[serde(skip_serializing_if = "no")]
    pub repeat_start: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat_end: Option<u32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub ending: Vec<u32>,
    #[serde(skip_serializing_if = "no")]
    pub double: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sign: Option<String>,
    /// Fields only Sashimi's own model knows (identities, links, comments): kept as they came, so a write never drops them.
    #[serde(flatten, skip_serializing_if = "serde_json::Map::is_empty")]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Track {
    pub name: String,
    pub kind: String,
    /// MIDI open pitches, highest first.
    pub strings: Vec<i32>,
    pub capo: i32,
    pub clef: String,
    pub color: String,
    pub show: String,
    pub volume: u32,
    pub pan: i32,
    pub mute: bool,
    pub solo: bool,
    pub visible: bool,
    /// `[bar][voice][beat]`
    pub bars: Vec<Vec<Vec<Beat>>>,
    /// Fields only Sashimi's own model knows (identities, links, comments): kept as they came, so a write never drops them.
    #[serde(flatten, skip_serializing_if = "serde_json::Map::is_empty")]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Song {
    pub title: String,
    pub artist: String,
    pub bars: Vec<Bar>,
    pub tracks: Vec<Track>,
    /// Fields only Sashimi's own model knows (identities, links, comments): kept as they came, so a write never drops them.
    #[serde(flatten, skip_serializing_if = "serde_json::Map::is_empty")]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// How an adapter stands behind one part of the document it produced.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Default)]
#[serde(rename_all = "camelCase")]
pub enum Certainty {
    /// Read as the format states it.
    Exact,
    /// Read through a rule of the format that Sashimi applies.
    Interpreted,
    /// Shown in a simplified form.
    Approximated,
    /// Present in the source and not understood.
    #[default]
    Unknown,
    /// The source region is broken: nothing was read from it.
    Damaged,
    /// Not in the source: derived from its neighbors.
    Inferred,
}

/// Schema of the interchange document and of `Provenance`.
pub const PROVENANCE_SCHEMA: u32 = 1;

/// Where a document came from: which adapter read it, from what exact bytes, and on what evidence.
#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Provenance {
    pub adapter_id: String,
    pub adapter_version: String,
    pub family: String,
    pub version: String,
    /// SHA-256 of the source bytes, hex.
    pub fingerprint: String,
    pub evidence: Vec<String>,
    pub schema: u32,
}

#[derive(Serialize, Clone, Debug)]
pub struct Issue {
    /// `approx`: shown in a simplified form. `missing`: not shown at all.
    pub level: &'static str,
    /// How sure the adapter is about what it did with this part of the source.
    pub certainty: Certainty,
    pub what: String,
    pub count: usize,
    /// First occurrences as `[track, bar]`; empty for the whole document.
    pub at: Vec<[usize; 2]>,
}

/// How far a file could be trusted. `Refused` never travels with a song: the open call fails instead.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    #[default]
    Normal,
    /// Locally damaged but bounded: the damaged regions are left empty, never reconstructed, and the result is saved only to a new file.
    Recovery,
    Refused,
}

#[derive(Serialize, Clone, Debug)]
pub struct Opened {
    pub song: Song,
    pub format: String,
    pub issues: Vec<Issue>,
    pub level: Level,
    /// Damaged regions as `[track, bar]`, empty at the normal level.
    pub damaged: Vec<[usize; 2]>,
    /// Filled in by `open_with`: the adapters leave it empty.
    pub provenance: Provenance,
    /// Why the document opened at the recovery level, when the cause is not damage (a recognized future version).
    pub recovery_reason: Option<String>,
    /// Source data the adapter could not interpret, bound to the bars it came from. Hashes are filled in by the interface.
    pub opaque: Vec<crate::native::OpaqueEntry>,
}

/// Collects everything the interchange document cannot carry exactly.
#[derive(Default)]
pub struct Report(BTreeMap<(&'static str, Certainty, String), (usize, Vec<[usize; 2]>)>);

impl Report {
    fn add(&mut self, level: &'static str, certainty: Certainty, what: &str, at: Option<[usize; 2]>) {
        let e = self.0.entry((level, certainty, what.to_owned())).or_default();
        e.0 += 1;
        if let Some(p) = at
            && e.1.len() < 100
            && e.1.last() != Some(&p)
        {
            e.1.push(p);
        }
    }
    pub fn approx(&mut self, what: &str, at: Option<[usize; 2]>) {
        self.add("approx", Certainty::Approximated, what, at);
    }
    pub fn missing(&mut self, what: &str, at: Option<[usize; 2]>) {
        self.add("missing", Certainty::Unknown, what, at);
    }
    /// A region of the source that could not be read at all.
    pub fn damaged(&mut self, what: &str, at: Option<[usize; 2]>) {
        self.add("missing", Certainty::Damaged, what, at);
    }
    pub fn finish(self) -> Vec<Issue> {
        self.finish_capped(crate::limits::Limits::default().max_diagnostics)
    }
    /// At most `max` issues plus one summary that folds the rest in, so a hostile file cannot flood the review pane.
    /// The worst folded level wins and the counts add up: nothing disappears from the totals.
    pub fn finish_capped(self, max: usize) -> Vec<Issue> {
        let mut v: Vec<_> = self.0.into_iter().map(|((level, certainty, what), (count, at))| Issue { level, certainty, what, count, at }).collect();
        v.sort_by_key(|i| (i.level == "approx", std::cmp::Reverse(i.count)));
        if v.len() > max {
            let rest = v.split_off(max);
            let level = if rest.iter().any(|i| i.level == "missing") { "missing" } else { "approx" };
            v.push(Issue { level, certainty: if level == "missing" { Certainty::Unknown } else { Certainty::Approximated }, what: format!("e altri {} problemi non elencati", rest.len()), count: rest.iter().map(|i| i.count).sum(), at: Vec::new() });
        }
        v
    }
}

impl Song {
    /// Structural invariants the rest of the application relies on.
    pub fn validate(&self) -> Result<()> {
        if self.bars.is_empty() || self.tracks.is_empty() {
            return Err("Il file non contiene battute o tracce.".into());
        }
        for b in &self.bars {
            if !(1..=64).contains(&b.ts[0]) || !b.ts[1].is_power_of_two() || b.ts[1] > 64 {
                return Err(format!("Il file contiene un tempo di battuta non valido: {}/{}.", b.ts[0], b.ts[1]));
            }
        }
        for t in &self.tracks {
            if t.bars.len() != self.bars.len() || t.strings.is_empty() {
                return Err(format!("La struttura della traccia «{}» è danneggiata.", t.name));
            }
            for beat in t.bars.iter().flatten().flatten() {
                if beat.notes.iter().any(|n| n.s >= t.strings.len() || !(0..=127).contains(&n.f)) {
                    return Err(format!("La traccia «{}» contiene note fuori dallo strumento.", t.name));
                }
            }
        }
        Ok(())
    }
}

/// Instrument family from a General MIDI program, and whether its sound is a stand-in.
pub fn kind_of(program: i32) -> (&'static str, bool) {
    match program {
        0..=7 => ("keys", false),
        24 | 25 => ("acoustic", false),
        26..=31 => ("electric", false),
        32..=39 => ("bass", false),
        _ => ("acoustic", true),
    }
}

/// Reduces extended percussion numbers to the General MIDI kit.
pub fn gm_drum(n: i32) -> i32 {
    match n {
        35 => 36,
        91 | 40 => 38,
        92 => 46,
        93 | 94 | 59 => 51,
        127 => 53,
        95 => 55,
        96 => 52,
        97 => 49,
        98 => 57,
        99 | 100 | 102 | 103 => 56,
        n => n,
    }
}

/// Keyboard parts have no strings: the fret becomes the MIDI pitch itself.
pub fn to_keys(t: &mut Track) {
    let (strings, capo) = (std::mem::replace(&mut t.strings, vec![0; 10]), std::mem::take(&mut t.capo));
    for b in t.bars.iter_mut().flatten().flatten() {
        for (i, n) in b.notes.iter_mut().enumerate() {
            n.f += strings.get(n.s).copied().unwrap_or(0) + capo;
            n.s = i.min(9);
        }
    }
    t.show = "staff".into();
    t.clef = if t.clef.starts_with('F') { "F" } else { "G" }.into();
}
