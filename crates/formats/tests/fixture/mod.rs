//! Deterministic inputs for the format tests. Real scores are private; these are built byte by byte.
#![allow(dead_code)]

fn i32le(out: &mut Vec<u8>, v: i32) {
    out.extend_from_slice(&v.to_le_bytes());
}

/// Length-prefixed string as the gp5 reader expects: size including the length byte, the length byte, the text.
fn string(out: &mut Vec<u8>, s: &str) {
    i32le(out, s.len() as i32 + 1);
    out.push(s.len() as u8);
    out.extend_from_slice(s.as_bytes());
}

/// Fixed-width field: a length byte then `size` bytes, padded with zeros.
fn fixed(out: &mut Vec<u8>, s: &str, size: usize) {
    out.push(s.len() as u8);
    let mut b = s.as_bytes().to_vec();
    b.resize(size, 0);
    out.extend_from_slice(&b);
}

/// A one-bar, one-track, empty Guitar Pro 5.10 file. `lyrics` fills the first lyrics block, which Sashimi does not read.
pub fn gp5_minimal(lyrics: &[u8]) -> Vec<u8> {
    gp5_with("5.10", lyrics, [4, 4])
}

/// The same file under another version header and time signature. The body keeps the 5.10 layout.
pub fn gp5_with(version: &str, lyrics: &[u8], ts: [u8; 2]) -> Vec<u8> {
    gp5_build(version, lyrics, ts, &Blocks::default())
}

/// Content for the blocks of a gp5 file that Sashimi does not model.
#[derive(Default, Clone)]
pub struct Blocks {
    pub subtitle: &'static str,
    pub notice: &'static str,
    pub album: &'static str,
    /// First byte of the master effects block, and the page header text.
    pub master: u8,
    pub page_text: &'static str,
    /// First byte of the track's instrument block, and its first name.
    pub instrument: u8,
    pub instrument_name: &'static str,
    /// The track's MIDI port and channel, when they are not the ordinary 1 and 1.
    pub port: Option<i32>,
    pub channel: Option<i32>,
}

pub fn gp5_build(version: &str, lyrics: &[u8], ts: [u8; 2], b: &Blocks) -> Vec<u8> {
    let mut o = Vec::new();
    fixed(&mut o, &format!("FICHIER GUITAR PRO v{version}"), 30);
    string(&mut o, "Titolo");
    string(&mut o, b.subtitle);
    string(&mut o, "Artista");
    string(&mut o, b.album);
    for _ in 0..5 {
        string(&mut o, "");
    }
    i32le(&mut o, if b.notice.is_empty() { 0 } else { 1 }); // notices
    if !b.notice.is_empty() {
        string(&mut o, b.notice);
    }
    i32le(&mut o, 0);
    for i in 0..5 {
        i32le(&mut o, 0);
        let text: &[u8] = if i == 0 { lyrics } else { b"" };
        i32le(&mut o, text.len() as i32);
        o.extend_from_slice(text);
    }
    o.push(b.master);
    o.extend_from_slice(&[0; 18]);
    o.extend_from_slice(&[0; 30]);
    string(&mut o, b.page_text);
    for _ in 0..10 {
        string(&mut o, "");
    }
    i32le(&mut o, 120); // tempo
    o.push(0);
    o.push(0); // key
    i32le(&mut o, 0);
    for _ in 0..64 {
        i32le(&mut o, 27); // program
        o.extend_from_slice(&[13, 8]);
        o.extend_from_slice(&[0; 6]);
    }
    o.extend_from_slice(&[0; 38]);
    i32le(&mut o, 0);
    i32le(&mut o, 1); // bars
    i32le(&mut o, 1); // tracks
    // bar 0: time signature 4/4 given, no repeats
    o.push(3);
    o.extend_from_slice(&ts);
    o.extend_from_slice(&[0; 4]);
    o.push(0);
    o.push(0);
    // track 0
    o.push(0);
    o.push(0);
    fixed(&mut o, "Chitarra", 40);
    i32le(&mut o, 6);
    for s in [64, 59, 55, 50, 45, 40, 0] {
        i32le(&mut o, s);
    }
    i32le(&mut o, b.port.unwrap_or(1)); // port
    i32le(&mut o, b.channel.unwrap_or(1)); // channel
    o.extend_from_slice(&[0; 8]);
    i32le(&mut o, 0); // capo
    o.extend_from_slice(&[10, 20, 30, 0]);
    o.push(b.instrument);
    o.extend_from_slice(&[0; 48]);
    string(&mut o, b.instrument_name);
    string(&mut o, "");
    o.push(0);
    // bar 0, track 0: two empty voices
    i32le(&mut o, 0);
    i32le(&mut o, 0);
    o
}

use sashimi_formats::model::{Bar, Beat, Note, Song, Track};

pub fn note(s: usize, f: i32) -> Note {
    Note { s, f, ..Default::default() }
}
pub fn beat(d: u32, notes: Vec<Note>) -> Beat {
    Beat { d, notes, ..Default::default() }
}
pub fn bar(ts: [u32; 2]) -> Bar {
    Bar { ts, ..Default::default() }
}
/// A pitched track in the exact form the gp5 reader gives back: sixteen-step mixer values, derived clef, default display.
pub fn track(name: &str, kind: &str, strings: &[i32], color: &str, bars: Vec<Vec<Vec<Beat>>>) -> Track {
    let low = kind == "bass" || strings.iter().max().is_some_and(|s| *s < 50);
    Track {
        name: name.into(),
        kind: kind.into(),
        strings: strings.to_vec(),
        clef: if low { "F8" } else { "G8" }.into(),
        color: color.into(),
        show: "both".into(),
        volume: 81,
        visible: true,
        bars,
        ..Default::default()
    }
}

/// Four bars and two tracks that exercise what the gp5 writer holds: a repeat with two endings, a tempo change, a time and key change,
/// a tuplet, a tie, dead and ghost notes, accents, slides, harmonics, two voices, text, a strum and a slap. Already in the canonical form,
/// so reading the written file gives back exactly this song.
pub fn song() -> Song {
    let mut bars = vec![bar([4, 4]), bar([3, 4]), bar([3, 4]), bar([4, 4])];
    bars[0].tempo = Some(120.0);
    bars[0].section = Some("A".into());
    bars[0].repeat_start = true;
    bars[1].key = 2;
    bars[1].tempo = Some(90.0);
    bars[1].repeat_end = Some(2);
    bars[1].ending = vec![1];
    bars[2].key = 2;
    bars[2].ending = vec![2];
    bars[3].key = 2;
    bars[3].ts = [4, 4];
    bars[3].double = true;
    bars[3].sign = Some("coda".into());

    let mut first = beat(4, vec![Note { accent: Some("heavy".into()), ..note(1, 3) }, Note { ghost: true, ..note(0, 0) }]);
    first.dynamic = Some("mf".into());
    first.text = Some("ciao".into());
    first.stroke = Some("down".into());
    first.dots = Some(1);
    let trip = |n: Note| Beat { tup: Some([3, 2]), ..beat(8, vec![n]) };
    let mut slap = beat(1, vec![note(4, 3)]);
    slap.hand = Some("slap".into());
    let lead = track(
        "Chitarra",
        "electric",
        &[64, 59, 55, 50, 45, 40],
        "#3f8fb5",
        vec![
            vec![vec![
                first,
                trip(Note { vibrato: Some("slight".into()), slide: Some("shift".into()), ..note(2, 5) }),
                trip(Note { harmonic: Some("natural".into()), ..note(2, 7) }),
                trip(Note { tie: true, ..note(2, 7) }),
                beat(4, vec![Note { dead: true, ..note(3, 2) }]),
            ]],
            vec![
                vec![beat(4, vec![]), beat(2, vec![Note { let_ring: true, palm_mute: true, staccato: true, hopo: true, ..note(0, 12) }])],
                vec![beat(1, vec![note(5, 0)])],
            ],
            vec![vec![]],
            vec![vec![slap]],
        ],
    );
    let mut low_first = beat(1, vec![note(0, 3)]);
    low_first.dynamic = Some("f".into());
    let mut bass = track("Basso", "bass", &[43, 38, 33, 28], "#d9705a", vec![vec![vec![low_first]], vec![vec![]], vec![vec![]], vec![vec![]]]);
    bass.volume = 75;
    bass.pan = -25;
    bass.mute = true;
    Song { title: "Prova".into(), artist: "Autore".into(), bars, tracks: vec![lead, bass], ..Default::default() }
}

// --- deterministic songs by feature -------------------------------------------------------------------------------------------

/// What a built song can contain. Each is already in the form the gp5 writer keeps, so a song built from any set of features is read back as itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Feature {
    Repeats,
    Tempo,
    TimeChange,
    KeyChange,
    Sections,
    Signs,
    Dotted,
    Ties,
    Tuplets,
    DeadGhost,
    Accents,
    Slides,
    Harmonics,
    TwoVoices,
    Text,
    Strum,
    Slap,
    Dynamics,
    SecondTrack,
}

impl Feature {
    pub const ALL: [Feature; 19] = [
        Feature::Repeats,
        Feature::Tempo,
        Feature::TimeChange,
        Feature::KeyChange,
        Feature::Sections,
        Feature::Signs,
        Feature::Dotted,
        Feature::Ties,
        Feature::Tuplets,
        Feature::DeadGhost,
        Feature::Accents,
        Feature::Slides,
        Feature::Harmonics,
        Feature::TwoVoices,
        Feature::Text,
        Feature::Strum,
        Feature::Slap,
        Feature::Dynamics,
        Feature::SecondTrack,
    ];
}

/// Four bars and a guitar track with the named features. The same features in any order give the same song.
pub fn song_with(features: &[Feature]) -> Song {
    let has = |f: Feature| features.contains(&f);
    let mut bars = vec![bar([4, 4]), bar([4, 4]), bar([4, 4]), bar([4, 4])];
    bars[0].tempo = Some(120.0);
    // voices of each bar of the guitar track
    let mut voices: Vec<Vec<Vec<Beat>>> = vec![vec![vec![]]; 4];
    for f in Feature::ALL.into_iter().filter(|f| has(*f)) {
        let first = &mut voices[0][0];
        match f {
            Feature::Repeats => {
                bars[0].repeat_start = true;
                bars[1].repeat_end = Some(2);
                bars[1].ending = vec![1];
                bars[2].ending = vec![2];
            }
            Feature::Tempo => bars[1].tempo = Some(90.0),
            Feature::TimeChange => {
                bars[1].ts = [3, 4];
                bars[2].ts = [3, 4];
            }
            Feature::KeyChange => bars.iter_mut().skip(1).for_each(|b| b.key = 2),
            Feature::Sections => bars[0].section = Some("A".into()),
            Feature::Signs => {
                bars[3].double = true;
                bars[3].sign = Some("coda".into());
            }
            Feature::Dotted => first.push(Beat { dots: Some(1), ..beat(4, vec![note(1, 3)]) }),
            Feature::Ties => {
                first.push(beat(4, vec![note(2, 7)]));
                first.push(beat(4, vec![Note { tie: true, ..note(2, 7) }]));
            }
            Feature::Tuplets => (0..3).for_each(|i| first.push(Beat { tup: Some([3, 2]), ..beat(8, vec![note(1, 5 + i)]) })),
            Feature::DeadGhost => {
                first.push(beat(4, vec![Note { dead: true, ..note(3, 2) }]));
                first.push(beat(4, vec![Note { ghost: true, ..note(0, 0) }]));
            }
            Feature::Accents => first.push(beat(4, vec![Note { accent: Some("heavy".into()), ..note(1, 3) }])),
            Feature::Slides => first.push(beat(4, vec![Note { vibrato: Some("slight".into()), slide: Some("shift".into()), ..note(2, 5) }])),
            Feature::Harmonics => first.push(beat(4, vec![Note { harmonic: Some("natural".into()), ..note(2, 7) }])),
            Feature::TwoVoices => voices[1] = vec![vec![beat(4, vec![]), beat(2, vec![note(0, 12)])], vec![beat(1, vec![note(5, 0)])]],
            Feature::Text => first.push(Beat { text: Some("ciao".into()), ..beat(4, vec![note(0, 1)]) }),
            Feature::Strum => first.push(Beat { stroke: Some("down".into()), ..beat(4, vec![note(1, 3), note(0, 3)]) }),
            Feature::Slap => voices[3] = vec![vec![Beat { hand: Some("slap".into()), ..beat(1, vec![note(4, 3)]) }]],
            Feature::Dynamics => voices[2] = vec![vec![Beat { dynamic: Some("pp".into()), ..beat(4, vec![note(0, 1)]) }]],
            Feature::SecondTrack => {}
        }
    }
    let mut lead = track("Chitarra", "electric", &[64, 59, 55, 50, 45, 40], "#3f8fb5", voices);
    mark_first_dynamic(&mut lead, if has(Feature::Dynamics) { "mf" } else { "f" });
    let mut tracks = vec![lead];
    if has(Feature::SecondTrack) {
        let mut low = track("Basso", "bass", &[43, 38, 33, 28], "#d9705a", vec![vec![vec![beat(1, vec![note(0, 3)])]], vec![vec![]], vec![vec![]], vec![vec![]]]);
        low.volume = 75;
        low.pan = -25;
        low.mute = true;
        mark_first_dynamic(&mut low, "f");
        tracks.push(low);
    }
    Song { title: "Prova".into(), artist: "Autore".into(), bars, tracks, ..Default::default() }
}

/// The reader marks the first beat with notes in a track with its dynamic, so the canonical form carries it.
fn mark_first_dynamic(t: &mut Track, value: &str) {
    if let Some(b) = t.bars.iter_mut().flatten().flatten().find(|b| !b.notes.is_empty()) {
        b.dynamic = Some(value.into());
    }
}

/// Deterministic damage: a truncation or a few changed bytes, chosen by `seed`. The result always differs from `bytes` unless it is empty.
pub fn corrupt(bytes: &[u8], seed: u64) -> Vec<u8> {
    if bytes.is_empty() {
        return Vec::new();
    }
    let mut s = seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ 0x2545_f491_4f6c_dd1d;
    let mut next = move || {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        s as usize
    };
    if next() % 3 == 0 {
        return bytes[..next() % bytes.len()].to_vec();
    }
    let mut c = bytes.to_vec();
    for _ in 0..1 + next() % 4 {
        let i = next() % c.len();
        c[i] ^= 1 + (next() % 255) as u8;
    }
    if c == bytes {
        c[0] ^= 1;
    }
    c
}

// --- the private corpus -------------------------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Expected {
    Open,
    Recover,
    Refuse,
}

impl Expected {
    pub fn as_str(self) -> &'static str {
        match self {
            Expected::Open => "open",
            Expected::Recover => "recover",
            Expected::Refuse => "refuse",
        }
    }
    fn parse(s: &str) -> Option<Expected> {
        [Expected::Open, Expected::Recover, Expected::Refuse].into_iter().find(|e| e.as_str() == s)
    }
}

#[derive(Clone, Debug)]
pub struct Entry {
    pub file: String,
    pub sha256: String,
    pub family: String,
    pub version: String,
    pub expected: Expected,
}

/// Reads `<dir>/manifest.json`: a list of `{ file, sha256, family, version, expected }`. Each thing wrong with it is a message.
pub fn read_manifest(dir: &std::path::Path) -> (Vec<Entry>, Vec<String>) {
    let mut problems = Vec::new();
    let text = match std::fs::read_to_string(dir.join("manifest.json")) {
        Ok(t) => t,
        Err(e) => return (Vec::new(), vec![format!("manifest.json: not readable: {e}")]),
    };
    let Ok(serde_json::Value::Array(list)) = serde_json::from_str::<serde_json::Value>(&text) else {
        return (Vec::new(), vec!["manifest.json: not a JSON list".into()]);
    };
    let mut entries = Vec::new();
    for (i, v) in list.iter().enumerate() {
        let field = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_owned);
        let (Some(file), Some(sha256), Some(family), Some(version), Some(expected)) = (field("file"), field("sha256"), field("family"), field("version"), field("expected")) else {
            problems.push(format!("manifest.json entry {i}: needs file, sha256, family, version and expected"));
            continue;
        };
        let Some(exp) = Expected::parse(&expected) else {
            problems.push(format!("manifest.json entry {i} ({file}): expected must be open, recover or refuse, not {expected}"));
            continue;
        };
        entries.push(Entry { file, sha256, family, version, expected: exp });
    }
    (entries, problems)
}

/// Checks every sample in `dir` against its manifest entry: the hash, the format it is detected as, and whether it opens, recovers or is refused.
/// A file named in the manifest and absent is skipped (the corpus is private and may be partly present). A sample with no entry is a problem.
pub fn check_corpus(dir: &std::path::Path) -> Vec<String> {
    use sashimi_formats::model::Level;
    let (entries, mut problems) = read_manifest(dir);
    for e in &entries {
        if e.file.contains('/') || e.file.contains("..") {
            problems.push(format!("{}: the file name must not contain a path", e.file));
            continue;
        }
        let Ok(bytes) = std::fs::read(dir.join(&e.file)) else {
            eprintln!("skipped: {} is not present", e.file);
            continue;
        };
        let hash = sashimi_formats::fsio::to_hex(&sashimi_formats::fsio::fingerprint(&bytes));
        if hash != e.sha256 {
            problems.push(format!("{}: sha256 {hash} differs from the manifest's {}", e.file, e.sha256));
            continue;
        }
        if let Some(id) = sashimi_formats::profile::detect(&bytes) {
            if id.family.as_str() != e.family {
                problems.push(format!("{}: detected as {} but the manifest says {}", e.file, id.family.as_str(), e.family));
            }
        }
        let did = match sashimi_formats::open(&bytes) {
            Ok(o) if o.level == Level::Normal => Expected::Open,
            Ok(_) => Expected::Recover,
            Err(_) => Expected::Refuse,
        };
        if did != e.expected {
            problems.push(format!("{}: the manifest expects {} but it does {}", e.file, e.expected.as_str(), did.as_str()));
        }
    }
    let named: std::collections::BTreeSet<&str> = entries.iter().map(|e| e.file.as_str()).collect();
    for f in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = f.file_name().to_string_lossy().into_owned();
        if name != "manifest.json" && !name.starts_with('.') && f.path().is_file() && !named.contains(name.as_str()) {
            problems.push(format!("{name}: not in the manifest.json"));
        }
    }
    problems
}

// --- the certification gate ---------------------------------------------------------------------------------------------------

/// Families that claim every proof a certified writer needs without the evidence to back it: one file `<family>-<version>.json` in `dir`
/// that says which family and version it is for. A family still marked experimental cannot hold every proof either.
pub fn uncertified_claims(manifests: &[sashimi_formats::manifest::Manifest], dir: &std::path::Path) -> Vec<String> {
    let mut out = Vec::new();
    for m in manifests {
        for f in m.families.iter().filter(|f| f.certified()) {
            let who = format!("{} {} {}", m.id, f.family, f.version);
            if f.experimental {
                out.push(format!("{who}: dichiarato sperimentale (experimental) ma con tutte le prove: una cosa o l'altra"));
                continue;
            }
            let path = dir.join(format!("{}-{}.json", f.family, f.version));
            let evidence = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
            let says = |k: &str, want: &str| evidence.as_ref().and_then(|v| v.get(k)).and_then(|x| x.as_str()) == Some(want);
            if !(says("family", f.family) && says("version", f.version)) {
                out.push(format!("{who}: certificata senza prove in {}", path.display()));
            }
        }
    }
    out
}
