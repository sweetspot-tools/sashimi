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
    i32le(&mut o, 1); // port
    i32le(&mut o, 1); // channel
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
