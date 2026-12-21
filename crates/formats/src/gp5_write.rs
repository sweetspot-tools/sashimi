//! Experimental same-version writer for Guitar Pro 5.10 (`.gp5`).
//!
//! Provenance decision (spec 008, certification policy): this writer is clean-room. It was written from the byte layout that this
//! crate's own reader consumes, as documented by `tests/fixture/mod.rs`, and from no other implementation of the format.
//! It emits only what that reader can read back, and it is experimental until the original application has opened its output.
//!
//! What it holds: titles, bars (time signature, key, tempo, repeats, endings, section, double bar, coda and segno signs), up to
//! 60 plucked tracks of electric, acoustic or bass kind, two voices, durations with one dot or a regular tuplet, beat text, strum
//! and hand strokes, dynamics, and notes with tie, dead, ghost, accent, hammer-on, let ring, staccato, palm mute, slight vibrato,
//! slides and harmonics. Everything else is left out and is therefore absent from the re-read song, which is how the loss is reported.
//! `project` is the single statement of what a write keeps: `expected` returns it, and `serialize` writes exactly it.

use crate::Result;
use crate::gp5::{CP1252_HI, latin, propagate_endings};
use crate::model::*;
use crate::transaction::Writer;

pub struct Gp5Writer;

/// Blocks of the file this crate does not model. A same-family write puts back what an opened file had there, and a fresh write
/// puts the default. They are kept as raw bytes: the first byte of an opaque payload names the kind.
pub(crate) const SUBTITLE: u8 = 1;
pub(crate) const META: u8 = 2;
pub(crate) const LYRICS: u8 = 3;
pub(crate) const PAGE: u8 = 4;
pub(crate) const TRACK: u8 = 5;

const DYNAMICS: [&str; 8] = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"];
const PALETTE: [&str; 6] = ["#7b5cc4", "#d9705a", "#3f8fb5", "#c99a2e", "#4d9a6a", "#b8578f"];
/// Mixer slots: four ports of sixteen channels. Channel 10 of each port is the drum channel and is never given to a pitched track.
const SLOTS: usize = 64;

fn cp1252(c: char) -> u8 {
    match c as u32 {
        0..=0x7f | 0xa0..=0xff => c as u8,
        _ => CP1252_HI.iter().position(|h| *h == c).map_or(b'?', |i| 0x80 + i as u8),
    }
}

/// The text as this format keeps it: Windows-1252, at most `max` bytes, trimmed. Characters it cannot hold become `?`.
fn text(s: &str, max: usize) -> String {
    let mut b: Vec<u8> = s.chars().map(cp1252).collect();
    b.truncate(max);
    latin(&b)
}

fn tempo(t: f64) -> f64 {
    (t.round() as i64).clamp(10, 1000) as f64
}
/// The mixer stores volume and pan in sixteen steps; the reader maps them back to percent.
fn volume16(v: u32) -> u32 {
    ((v as f64 * 16.0 / 100.0).round() as u32).min(16)
}
fn pan16(p: i32) -> i32 {
    ((p as f64 * 8.0 / 100.0).round() as i32 + 8).clamp(0, 16)
}

fn rgb(color: &str) -> Option<[u8; 3]> {
    let h = color.strip_prefix('#')?;
    if h.len() != 6 || !h.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let v = u32::from_str_radix(h, 16).ok()?;
    Some([(v >> 16) as u8, (v >> 8) as u8, v as u8])
}

fn program_of(kind: &str) -> Result<i32> {
    match kind {
        "electric" => Ok(27),
        "acoustic" => Ok(25),
        "bass" => Ok(33),
        "drums" => Err("Le tracce di batteria non si possono ancora scrivere in .gp5.".into()),
        "keys" => Err("Le tracce di pianoforte non si possono ancora scrivere in .gp5.".into()),
        k => Err(format!("Il tipo di traccia «{k}» non si può scrivere in .gp5.")),
    }
}

/// An ending is written only on the first bar of a run; the reader extends it to the bars that follow.
fn ending_written(bars: &[Bar], i: usize) -> bool {
    !bars[i].ending.is_empty() && !(i > 0 && bars[i - 1].ending == bars[i].ending && bars[i - 1].repeat_end.is_none())
}

struct Replay {
    frets: [i32; 7],
    dynamic: i32,
}

fn plan_beat(b: &Beat, strings: usize, st: &mut Replay) -> Result<Beat> {
    if !matches!(b.d, 1 | 2 | 4 | 8 | 16 | 32 | 64) {
        return Err(format!("Una durata di 1/{} non si può scrivere in .gp5.", b.d));
    }
    let tup = match b.tup {
        None => None,
        Some([3, 2]) => Some([3, 2]),
        Some([n @ 5..=7, 4]) => Some([n, 4]),
        Some([n @ 9..=13, 8]) => Some([n, 8]),
        Some([n, m]) => return Err(format!("Il gruppo irregolare {n}:{m} non si può scrivere in .gp5.")),
    };
    let mut notes: Vec<Note> = Vec::new();
    for n in &b.notes {
        if n.s >= strings.min(7) {
            return Err("Una nota è su una corda che la traccia non ha.".into());
        }
        if notes.iter().any(|m| m.s == n.s) {
            return Err("Due note sulla stessa corda nello stesso movimento non si possono scrivere in .gp5.".into());
        }
        let mut f = n.f.clamp(0, 99);
        if n.tie && !n.dead {
            f = st.frets[n.s];
        }
        st.frets[n.s] = f;
        notes.push(Note {
            s: n.s,
            f,
            tie: n.tie,
            dead: n.dead && !n.tie,
            ghost: n.ghost,
            accent: n.accent.clone().filter(|a| a == "heavy" || a == "accent"),
            staccato: n.staccato,
            let_ring: n.let_ring,
            palm_mute: n.palm_mute,
            hopo: n.hopo,
            slide: n.slide.clone().filter(|s| matches!(s.as_str(), "shift" | "legato" | "out" | "in")),
            vibrato: n.vibrato.as_ref().map(|_| "slight".to_owned()),
            harmonic: n.harmonic.clone().filter(|h| matches!(h.as_str(), "natural" | "artificial" | "tap" | "pinch" | "semi")),
            ..Default::default()
        });
    }
    notes.sort_by(|a, b| b.s.cmp(&a.s));
    // what the reader does with a dynamic: it marks a beat only when the value differs from the previous one, and the first
    // note of a track without one reads as the file's default
    let dynamic = if notes.is_empty() {
        None
    } else {
        let asked = b.dynamic.as_deref().and_then(|d| DYNAMICS.iter().position(|x| *x == d)).map(|i| i as i32 + 1);
        let value = asked.unwrap_or(if st.dynamic != 0 { st.dynamic } else { 6 });
        let changed = value != st.dynamic;
        st.dynamic = value;
        changed.then(|| DYNAMICS[value as usize - 1].to_owned())
    };
    Ok(Beat {
        d: b.d,
        dots: b.dots.filter(|n| *n > 0).map(|_| 1),
        tup,
        notes,
        dynamic,
        text: b.text.as_deref().map(|t| text(t, 255)).filter(|t| !t.is_empty()),
        stroke: b.stroke.clone().filter(|s| s == "up" || s == "down"),
        hand: b.hand.clone().filter(|h| matches!(h.as_str(), "tap" | "slap" | "pop")),
        ..Default::default()
    })
}

fn plan_track(t: &Track, i: usize, bars: usize) -> Result<Track> {
    let program = program_of(&t.kind)?;
    if !(1..=7).contains(&t.strings.len()) {
        return Err(format!("La traccia «{}» ha {} corde: il formato ne ammette da 1 a 7.", t.name, t.strings.len()));
    }
    if t.bars.len() != bars {
        return Err(format!("La traccia «{}» non ha una battuta per ogni battuta del brano.", t.name));
    }
    let strings: Vec<i32> = t.strings.iter().map(|s| (*s).clamp(0, 127)).collect();
    let name = text(&t.name, 40);
    let low = program == 33 || strings.iter().max().is_some_and(|s| *s < 50);
    let mut st = Replay { frets: [0; 7], dynamic: 0 };
    let mut out = Vec::new();
    for voices in &t.bars {
        let mut planned: Vec<Vec<Beat>> = Vec::new();
        for v in voices.iter().take(2) {
            let mut beats = v.iter().map(|b| plan_beat(b, strings.len(), &mut st)).collect::<Result<Vec<_>>>()?;
            if beats.len() == 1 && beats[0].d == 1 && beats[0].notes.is_empty() && beats[0].text.is_none() {
                beats.clear();
            }
            planned.push(beats);
        }
        if planned.is_empty() {
            planned.push(Vec::new());
        }
        if planned.len() == 2 && planned[1].is_empty() {
            planned.pop();
        }
        out.push(planned);
    }
    Ok(Track {
        name: if name.is_empty() { format!("Traccia {}", i + 1) } else { name },
        kind: t.kind.clone(),
        strings,
        capo: t.capo.clamp(0, 24),
        clef: if low { "F8" } else { "G8" }.into(),
        color: rgb(&t.color).filter(|c| *c != [255, 0, 0]).map_or_else(|| PALETTE[i % 6].to_owned(), |c| format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])),
        show: "both".into(),
        volume: volume16(t.volume) * 100 / 16,
        pan: (pan16(t.pan) - 8) * 100 / 8,
        mute: t.mute,
        solo: t.solo,
        visible: true,
        bars: out,
        ..Default::default()
    })
}

/// What a write of `song` keeps, which is exactly what reading the written file gives back. Fails when the song holds something
/// the format cannot hold at all, such as a drum track or a 1/128 note.
pub fn project(song: &Song) -> Result<Song> {
    if song.bars.is_empty() || song.tracks.is_empty() {
        return Err("Un brano senza battute o senza tracce non si può scrivere.".into());
    }
    if song.tracks.len() > SLOTS - 4 {
        return Err(format!("Il formato ammette al massimo {} tracce.", SLOTS - 4));
    }
    let (mut coda, mut segno) = (false, false);
    let mut bars: Vec<Bar> = song
        .bars
        .iter()
        .enumerate()
        .map(|(i, b)| {
            let sign = match b.sign.as_deref() {
                Some("coda") if !coda => { coda = true; Some("coda".to_owned()) }
                Some("segno") if !segno => { segno = true; Some("segno".to_owned()) }
                _ => None,
            };
            let mut ending: Vec<u32> = b.ending.iter().copied().filter(|e| (1..=8).contains(e)).collect();
            ending.sort_unstable();
            ending.dedup();
            Bar {
                ts: [b.ts[0].clamp(1, 255), b.ts[1].clamp(1, 255)],
                key: b.key.clamp(-7, 7),
                section: b.section.as_deref().map(|s| text(s, 255)).filter(|s| !s.is_empty()),
                tempo: if i == 0 { Some(tempo(b.tempo.unwrap_or(120.0))) } else { b.tempo.map(tempo) },
                repeat_start: b.repeat_start,
                repeat_end: b.repeat_end.map(|n| n.clamp(2, 99)),
                ending,
                double: b.double,
                sign,
                ..Default::default()
            }
        })
        .collect();
    // keep an ending only where the file writes it, then let the reader extend it as it will
    let written: Vec<bool> = (0..bars.len()).map(|i| ending_written(&bars, i)).collect();
    for (b, w) in bars.iter_mut().zip(written) {
        if !w {
            b.ending.clear();
        }
    }
    propagate_endings(&mut bars);
    let tracks = song.tracks.iter().enumerate().map(|(i, t)| plan_track(t, i, bars.len())).collect::<Result<Vec<_>>>()?;
    Ok(Song { title: text(&song.title, 255), artist: text(&song.artist, 255), bars, tracks, ..Default::default() })
}

fn i32le(o: &mut Vec<u8>, v: i32) {
    o.extend_from_slice(&v.to_le_bytes());
}
fn bytes(s: &str, max: usize) -> Vec<u8> {
    let mut b: Vec<u8> = s.chars().map(cp1252).collect();
    b.truncate(max);
    b
}
/// Field size plus one, a length byte, then the text.
fn string(o: &mut Vec<u8>, s: &str) {
    let b = bytes(s, 255);
    i32le(o, b.len() as i32 + 1);
    o.push(b.len() as u8);
    o.extend_from_slice(&b);
}
/// A length byte, then a fixed-size field padded with zeros.
fn fixed(o: &mut Vec<u8>, s: &str, size: usize) {
    let mut b = bytes(s, size);
    o.push(b.len() as u8);
    b.resize(size, 0);
    o.extend_from_slice(&b);
}

/// What a fresh write puts in each unmodelled block.
pub(crate) fn default_block(kind: u8) -> Vec<u8> {
    let mut o = Vec::new();
    match kind {
        SUBTITLE => string(&mut o, ""),
        META => {
            for _ in 0..6 {
                string(&mut o, "");
            }
            i32le(&mut o, 0); // notices
        }
        LYRICS => {
            i32le(&mut o, 0);
            for _ in 0..5 {
                i32le(&mut o, 0);
                i32le(&mut o, 0);
            }
        }
        PAGE => {
            o.extend_from_slice(&[0; 49]);
            for _ in 0..11 {
                string(&mut o, "");
            }
        }
        _ => {
            o.extend_from_slice(&[0; 49]);
            string(&mut o, "");
            string(&mut o, "");
        }
    }
    o
}

/// The unmodelled blocks a song carries from the file it was opened from (or from a native file that kept them): valid payloads of
/// this family and major version. These blocks sit at fixed places in the file (the song's, or one track's), so the bar they were anchored to
/// does not matter for writing: inserting a bar before it must not drop lyrics or page setup. Anything else is not copied.
fn kept(song: &Song) -> Vec<(u8, usize, Vec<u8>)> {
    let Some(list) = song.extra.get("opaque").and_then(|v| v.as_array()) else { return Vec::new() };
    let mut seen = std::collections::HashSet::new();
    list.iter()
        .filter_map(|e| {
            let src = e.get("source")?.as_str()?;
            let (family, version) = src.split_once('@')?;
            if family != "gp5" || version.split('.').next() != Some("5") || e.get("valid")?.as_bool()? != true {
                return None;
            }
            let raw = crate::b64::decode(e.get("payload")?.as_str()?)?;
            let (kind, body) = raw.split_first()?;
            // a payload is only trusted at the size its kind has when it is empty or longer: a truncated one would shift everything after it
            let track = e.get("track")?.as_u64()? as usize;
            (body.len() >= default_block(*kind).len() && seen.insert((*kind, track))).then(|| (*kind, track, body.to_vec()))
        })
        .collect()
}

fn write_mix(o: &mut Vec<u8>, bpm: f64) {
    o.extend_from_slice(&[0xff; 4]);
    o.extend_from_slice(&[0; 13]);
    o.extend_from_slice(&[0xff; 6]);
    string(o, "");
    i32le(o, bpm as i32);
    o.extend_from_slice(&[0, 0, 0, 0xff]);
    string(o, "");
    string(o, "");
}

fn write_note(o: &mut Vec<u8>, n: &Note, dynamic: i32) {
    let effects = n.hopo || n.let_ring || n.staccato || n.palm_mute || n.vibrato.is_some() || n.slide.is_some() || n.harmonic.is_some();
    let mut flags = 0x20 | 0x10;
    if n.accent.as_deref() == Some("heavy") {
        flags |= 2;
    } else if n.accent.is_some() {
        flags |= 0x40;
    }
    if n.ghost {
        flags |= 4;
    }
    if effects {
        flags |= 8;
    }
    o.push(flags);
    o.push(if n.tie { 2 } else if n.dead { 3 } else { 1 });
    o.push(dynamic as u8);
    o.push(n.f as u8);
    o.push(0);
    if effects {
        let a = if n.hopo { 2 } else { 0 } | if n.let_ring { 8 } else { 0 };
        let z = u8::from(n.staccato) | if n.palm_mute { 2 } else { 0 } | if n.slide.is_some() { 8 } else { 0 } | if n.harmonic.is_some() { 0x10 } else { 0 } | if n.vibrato.is_some() { 0x40 } else { 0 };
        o.extend_from_slice(&[a, z]);
        if let Some(s) = &n.slide {
            o.push(match s.as_str() { "shift" => 1, "legato" => 2, "out" => 4, _ => 16 });
        }
        match n.harmonic.as_deref() {
            Some("natural") => o.push(1),
            Some("artificial") => o.extend_from_slice(&[2, 0, 0, 0]),
            Some("tap") => o.extend_from_slice(&[3, 0]),
            Some("pinch") => o.push(4),
            Some("semi") => o.push(5),
            _ => {}
        }
    }
}

fn write_beat(o: &mut Vec<u8>, b: &Beat, dynamic: i32, bpm: Option<f64>) {
    let rest = b.notes.is_empty();
    let effects = b.hand.is_some() || b.stroke.is_some();
    let mut flags = 0;
    if b.dots.is_some() {
        flags |= 1;
    }
    if b.text.is_some() {
        flags |= 4;
    }
    if effects {
        flags |= 8;
    }
    if bpm.is_some() {
        flags |= 0x10;
    }
    if b.tup.is_some() {
        flags |= 0x20;
    }
    if rest {
        flags |= 0x40;
    }
    o.push(flags);
    if rest {
        o.push(2);
    }
    o.push(match b.d { 1 => -2i8, 2 => -1, 4 => 0, 8 => 1, 16 => 2, 32 => 3, _ => 4 } as u8);
    if let Some([n, _]) = b.tup {
        i32le(o, n as i32);
    }
    if let Some(t) = &b.text {
        string(o, t);
    }
    if effects {
        o.extend_from_slice(&[if b.hand.is_some() { 0x20 } else { 0 } | if b.stroke.is_some() { 0x40 } else { 0 }, 0]);
        if let Some(h) = &b.hand {
            o.push(match h.as_str() { "tap" => 1, "slap" => 2, _ => 3 });
        }
        if let Some(s) = &b.stroke {
            o.extend_from_slice(if s == "down" { &[3, 0] } else { &[0, 3] });
        }
    }
    if let Some(bpm) = bpm {
        write_mix(o, bpm);
    }
    let mut mask = 0u8;
    for n in &b.notes {
        mask |= 1 << (6 - n.s);
    }
    o.push(mask);
    // the file lists strings from the top, the model keeps them from the bottom
    for n in b.notes.iter().rev() {
        write_note(o, n, dynamic);
    }
    o.extend_from_slice(&[0, 0]);
}

/// Pitched tracks get the next free mixer slot that is not a drum channel.
fn slots(tracks: usize) -> Vec<usize> {
    (0..SLOTS).filter(|s| s % 16 != 9).take(tracks).collect()
}

impl Writer for Gp5Writer {
    fn serialize(&self, song: &Song) -> Result<Vec<u8>> {
        let p = project(song)?;
        let slot = slots(p.tracks.len());
        let kept = kept(song);
        let block = |kind: u8, track: usize| -> Vec<u8> {
            kept.iter().rev().find(|(k, t, _)| *k == kind && *t == track).map_or_else(|| default_block(kind), |(_, _, b)| b.clone())
        };
        let mut o = Vec::new();
        fixed(&mut o, "FICHIER GUITAR PRO v5.10", 30);
        string(&mut o, &p.title);
        o.extend(block(SUBTITLE, 0));
        string(&mut o, &p.artist);
        o.extend(block(META, 0));
        o.extend(block(LYRICS, 0));
        o.extend(block(PAGE, 0));
        i32le(&mut o, p.bars[0].tempo.unwrap_or(120.0) as i32);
        o.push(0);
        o.push(p.bars[0].key as i8 as u8);
        i32le(&mut o, 0);
        for s in 0..SLOTS {
            let (program, vol, pan) = match slot.iter().position(|x| *x == s) {
                Some(t) => (program_of(&p.tracks[t].kind)?, volume16(p.tracks[t].volume) as u8, pan16(p.tracks[t].pan) as u8),
                None => (27, 13, 8),
            };
            i32le(&mut o, program);
            o.extend_from_slice(&[vol, pan]);
            o.extend_from_slice(&[0; 6]);
        }
        let mut dirs = [0i16; 19];
        for (i, b) in p.bars.iter().enumerate() {
            match b.sign.as_deref() {
                Some("coda") => dirs[0] = i as i16 + 1,
                Some("segno") => dirs[2] = i as i16 + 1,
                _ => {}
            }
        }
        for d in dirs {
            o.extend_from_slice(&d.to_le_bytes());
        }
        i32le(&mut o, 0);
        i32le(&mut o, p.bars.len() as i32);
        i32le(&mut o, p.tracks.len() as i32);

        let (mut ts, mut key) = ([4, 4], p.bars[0].key);
        for (m, b) in p.bars.iter().enumerate() {
            if m > 0 {
                o.push(0);
            }
            let mut flags = 0u8;
            if b.ts[0] != ts[0] {
                flags |= 1;
            }
            if b.ts[1] != ts[1] {
                flags |= 2;
            }
            if b.repeat_start {
                flags |= 4;
            }
            if b.repeat_end.is_some() {
                flags |= 8;
            }
            let ending = ending_written(&p.bars, m);
            if ending {
                flags |= 0x10;
            }
            if b.section.is_some() {
                flags |= 0x20;
            }
            if b.key != key {
                flags |= 0x40;
            }
            if b.double {
                flags |= 0x80;
            }
            o.push(flags);
            if flags & 1 != 0 {
                o.push(b.ts[0] as u8);
            }
            if flags & 2 != 0 {
                o.push(b.ts[1] as u8);
            }
            if let Some(n) = b.repeat_end {
                o.push(n as u8);
            }
            if let Some(s) = &b.section {
                string(&mut o, s);
                o.extend_from_slice(&[0; 4]);
            }
            if ending {
                o.push(b.ending.iter().fold(0u8, |m, e| m | 1 << (e - 1)));
            }
            if flags & 0x40 != 0 {
                o.push(b.key as i8 as u8);
                o.push(0);
            }
            if flags & 3 != 0 {
                o.extend_from_slice(&[0; 4]);
            }
            if !ending {
                o.push(0);
            }
            o.push(0); // no triplet feel
            ts = b.ts;
            key = b.key;
        }

        for (i, t) in p.tracks.iter().enumerate() {
            if i == 0 {
                o.push(0);
            }
            o.push(if t.mute { 0x20 } else { 0 } | if t.solo { 0x10 } else { 0 });
            fixed(&mut o, &t.name, 40);
            i32le(&mut o, t.strings.len() as i32);
            for k in 0..7 {
                i32le(&mut o, t.strings.get(k).copied().unwrap_or(0));
            }
            i32le(&mut o, (slot[i] / 16) as i32 + 1);
            i32le(&mut o, (slot[i] % 16) as i32 + 1);
            o.extend_from_slice(&[0; 8]);
            i32le(&mut o, t.capo);
            let c = rgb(&t.color).unwrap_or([255, 0, 0]);
            o.extend_from_slice(&[c[0], c[1], c[2], 0]);
            o.extend(block(TRACK, i));
        }
        o.push(0);

        let mut dynamic = vec![0i32; p.tracks.len()];
        for m in 0..p.bars.len() {
            for (t, track) in p.tracks.iter().enumerate() {
                let voices = &track.bars[m];
                for v in 0..2 {
                    let beats: &[Beat] = voices.get(v).map_or(&[], |b| b.as_slice());
                    if beats.is_empty() && v == 0 {
                        // an empty voice is a whole rest, which the reader reads back as nothing
                        i32le(&mut o, 1);
                        let bpm = (t == 0 && m > 0).then_some(p.bars[m].tempo).flatten();
                        write_beat(&mut o, &Beat { d: 1, ..Default::default() }, 0, bpm);
                        continue;
                    }
                    i32le(&mut o, beats.len() as i32);
                    for (k, b) in beats.iter().enumerate() {
                        if let Some(d) = &b.dynamic {
                            dynamic[t] = DYNAMICS.iter().position(|x| x == d).map_or(dynamic[t], |i| i as i32 + 1);
                        }
                        let bpm = (t == 0 && v == 0 && k == 0 && m > 0).then_some(p.bars[m].tempo).flatten();
                        write_beat(&mut o, b, dynamic[t], bpm);
                    }
                }
                o.push(0);
            }
        }
        Ok(o)
    }

    fn reread(&self, bytes: &[u8]) -> Result<Song> {
        crate::open(bytes).map(|o| o.song)
    }

    fn expected(&self, song: &Song) -> Song {
        project(song).unwrap_or_else(|_| song.clone())
    }

    fn validate(&self, reread: &Song) -> Result<()> {
        reread.validate()
    }
}
