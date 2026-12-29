//! Suggestions from the tags of audio files in a folder the musician chose.
//!
//! Only tags are read: a file is opened, its tag blocks are parsed, and the audio itself is never decoded or read.
//! Symbolic links are never followed, so a link inside the folder cannot lead the scan anywhere else. What comes back
//! are suggestions with counts: nothing is stored here, and the app adds one to the profile only if the musician picks it.

use lofty::config::ParseOptions;
use lofty::prelude::*;
use lofty::probe::Probe;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{BufReader, Read, Seek};
use std::path::{Path, PathBuf};

/// At most this many audio files are looked at, so a huge library cannot keep the scan busy for long.
pub const MAX_FILES: usize = 20_000;
const MAX_DEPTH: usize = 12;
const MAX_NAME: usize = 80;
const AUDIO: &[&str] = &["mp3", "flac", "ogg", "oga", "opus", "m4a", "mp4", "aac", "wv", "ape", "mpc", "wav", "aiff", "aif"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TagSuggestion {
    /// `"artist"` or `"genre"`.
    pub kind: String,
    pub name: String,
    /// In how many files it appears.
    pub count: u32,
}

fn clean(s: &str) -> Option<String> {
    let t: String = s.trim().chars().take(MAX_NAME).collect();
    let t = t.trim().to_string();
    // a numeric ID3 genre code such as `(17)` says nothing to a person
    let code = t.trim_matches(|c: char| c == '(' || c == ')').chars().all(|c| c.is_ascii_digit());
    if t.is_empty() || code { None } else { Some(t) }
}

/// The artist and genres written in a file's tags, as `(kind, name)` pairs. The audio is not read.
pub fn read_tags<R: Read + Seek>(reader: R) -> Vec<(String, String)> {
    let options = ParseOptions::new().read_properties(false).read_cover_art(false);
    let probe = match Probe::new(BufReader::with_capacity(8 * 1024, reader)).options(options).guess_file_type() {
        Ok(p) => p,
        Err(_) => return Vec::new(),
    };
    let Ok(file) = probe.read() else { return Vec::new() };
    let mut out = Vec::new();
    for tag in file.tags() {
        let artist = tag.get_string(ItemKey::TrackArtist).or_else(|| tag.get_string(ItemKey::AlbumArtist));
        if let Some(a) = artist.and_then(clean) { out.push(("artist".to_string(), a)); }
        for g in tag.get_strings(ItemKey::Genre) {
            if let Some(g) = clean(g) { out.push(("genre".to_string(), g)); }
        }
    }
    out
}

fn is_audio(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).map(|e| AUDIO.contains(&e.to_ascii_lowercase().as_str())).unwrap_or(false)
}

/// Counts artists and genres over the audio files under `dir`, never following links. Each kind is cut to `limit`
/// entries, most frequent first, equal counts by name. A folder that cannot be read gives nothing.
pub fn scan(dir: &Path, limit: usize) -> Vec<TagSuggestion> {
    // a link given as the folder itself is not followed either
    match fs::symlink_metadata(dir) {
        Ok(m) if m.is_dir() => {}
        _ => return Vec::new(),
    }
    let mut seen: HashMap<(String, String), (String, u32)> = HashMap::new();
    let mut stack: Vec<(PathBuf, usize)> = vec![(dir.to_path_buf(), 0)];
    let mut files = 0usize;
    'walk: while let Some((d, depth)) = stack.pop() {
        let Ok(read) = fs::read_dir(&d) else { continue };
        let mut entries: Vec<_> = read.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let Ok(kind) = e.file_type() else { continue };
            let path = e.path();
            if kind.is_symlink() { continue; }
            if kind.is_dir() {
                if depth < MAX_DEPTH { stack.push((path, depth + 1)); }
                continue;
            }
            if !kind.is_file() || !is_audio(&path) { continue; }
            if files >= MAX_FILES { break 'walk; }
            files += 1;
            let Ok(f) = fs::File::open(&path) else { continue };
            let mut once: Vec<(String, String)> = Vec::new();
            for (k, n) in read_tags(f) {
                if !once.iter().any(|(k2, n2)| *k2 == k && n2.to_lowercase() == n.to_lowercase()) { once.push((k, n)); }
            }
            for (k, n) in once {
                let entry = seen.entry((k, n.to_lowercase())).or_insert((n, 0));
                entry.1 += 1;
            }
        }
    }
    let mut out: Vec<TagSuggestion> = seen.into_iter().map(|((kind, _), (name, count))| TagSuggestion { kind, name, count }).collect();
    out.sort_by(|a, b| a.kind.cmp(&b.kind).then(b.count.cmp(&a.count)).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    let mut kept: Vec<TagSuggestion> = Vec::new();
    for s in out {
        if kept.iter().filter(|k| k.kind == s.kind).count() < limit { kept.push(s); }
    }
    kept
}
