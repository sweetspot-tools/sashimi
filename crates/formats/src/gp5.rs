//! Guitar Pro 5 binary documents.

use crate::Result;
use crate::gp5_write::{LYRICS, META, PAGE, SUBTITLE, TRACK, default_block};
use crate::gpif::{bend, slides};
use crate::model::*;

struct Rd<'a> {
    d: &'a [u8],
    p: usize,
}

impl<'a> Rd<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let end = self.p.checked_add(n).ok_or("Dimensione non valida.")?;
        let s = self.d.get(self.p..end).ok_or_else(|| format!("Il file .gp5 è interrotto o danneggiato (posizione {}).", self.p))?;
        self.p = end;
        Ok(s)
    }
    fn skip(&mut self, n: usize) -> Result<()> {
        self.take(n).map(|_| ())
    }
    fn u8(&mut self) -> Result<u8> {
        Ok(self.take(1)?[0])
    }
    fn i8(&mut self) -> Result<i32> {
        Ok(self.u8()? as i8 as i32)
    }
    fn i32(&mut self) -> Result<i32> {
        let b = self.take(4)?;
        Ok(i32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }
    /// One length byte, then a fixed-size field.
    fn fixed(&mut self, size: usize) -> Result<String> {
        let n = self.u8()? as usize;
        let b = self.take(size)?;
        Ok(latin(&b[..n.min(size)]))
    }
    /// Field size (plus one) as integer, then a length byte and the text.
    fn string(&mut self) -> Result<String> {
        let size = self.i32()?;
        let n = self.u8()? as usize;
        let b = self.take(usize::try_from(size.saturating_sub(1)).unwrap_or(0))?;
        Ok(latin(&b[..n.min(b.len())]))
    }
}

/// The characters of Windows-1252 at bytes 0x80 to 0x9f.
pub(crate) const CP1252_HI: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ',
    '\u{9d}', 'ž', 'Ÿ',
];

/// Windows-1252, the encoding these files use.
pub(crate) fn latin(b: &[u8]) -> String {
    let s: String = b.iter().map(|c| if (0x80..0xa0).contains(c) { CP1252_HI[(*c - 0x80) as usize] } else { *c as char }).collect();
    s.trim().to_owned()
}

/// Last plucked fret and dynamic, carried along each track.
struct Ctx {
    v510: bool,
    frets: [i32; 7],
    dynamic: i32,
    drums: bool,
}

pub fn parse(bytes: &[u8], budget: &crate::limits::Budget) -> Result<Opened> {
    let mut r = Rd { d: bytes, p: 0 };
    let version = r.fixed(30)?;
    let tag = version.rsplit(' ').next().unwrap_or_default();
    // a newer minor of the same major is read with the rules of the newest known one, after the same bounded checks, and says so
    let future = tag.starts_with("v5.") && !matches!(tag, "v5.00" | "v5.10");
    let v510 = match tag {
        "v5.00" => false,
        "v5.10" => true,
        _ if future => true,
        _ => return Err(format!("«{version}» non è ancora supportato: per ora Sashimi legge .gp5, .gpx e .gp.")),
    };
    let mut rep = Report::default();
    if future {
        rep.approx(&format!("Versione {} del formato non riconosciuta: letta con le regole della 5.10", &tag[1..]), None);
    }
    // blocks the reader does not model are kept as raw bytes, bound to the first bar, for a same-family write to put back
    let mut raw: Vec<(u8, usize, usize, usize)> = Vec::new();
    let title = r.string()?;
    let at = r.p;
    r.string()?;
    raw.push((SUBTITLE, 0, at, r.p));
    let artist = r.string()?;
    let at = r.p;
    for _ in 0..6 {
        r.string()?;
    }
    let notices = r.i32()?;
    if !(0..=10_000).contains(&notices) {
        return Err("L'intestazione del file .gp5 è danneggiata.".into());
    }
    for _ in 0..notices {
        r.string()?;
    }
    raw.push((META, 0, at, r.p));
    let at = r.p;
    r.i32()?;
    for _ in 0..5 {
        r.i32()?;
        let n = r.i32()?;
        if r.take(usize::try_from(n).map_err(|_| "Testo non valido nel file .gp5.")?)?.iter().any(|b| !b.is_ascii_whitespace()) {
            rep.missing("Testo cantato", None);
        }
    }
    raw.push((LYRICS, 0, at, r.p));
    let at = r.p;
    if v510 {
        r.skip(19)?;
    }
    r.skip(30)?; // page geometry and header flags
    for _ in 0..10 {
        r.string()?;
    }
    r.string()?;
    raw.push((PAGE, 0, at, r.p));
    let tempo = r.i32()?;
    if v510 {
        r.skip(1)?;
    }
    let mut key = r.i8()?;
    r.i32()?;
    let mut programs = Vec::new();
    for _ in 0..64 {
        let program = r.i32()?;
        let (vol, pan) = (r.i8()?, r.i8()?);
        r.skip(6)?;
        programs.push((program, vol, pan));
    }
    let dirs: Vec<i16> = r.take(38)?.chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect();
    r.i32()?;
    let (nb, nt) = (r.i32()?, r.i32()?);
    if !(1..=20_000).contains(&nb) || !(1..=256).contains(&nt) {
        return Err("Il file .gp5 dichiara un numero di battute o tracce non valido.".into());
    }

    let mut bars: Vec<Bar> = Vec::new();
    let mut ts = [4, 4];
    budget.entities(nb as usize)?;
    for m in 0..nb as usize {
        budget.check()?;
        if m > 0 {
            r.skip(1)?;
        }
        let flags = r.u8()?;
        if flags & 1 != 0 {
            ts[0] = r.u8()? as u32;
        }
        if flags & 2 != 0 {
            ts[1] = r.u8()? as u32;
        }
        let mut bar = Bar { ts, repeat_start: flags & 4 != 0, double: flags & 0x80 != 0, ..Default::default() };
        if flags & 8 != 0 {
            bar.repeat_end = Some((r.u8()? as u32).clamp(2, 99));
        }
        if flags & 0x20 != 0 {
            bar.section = Some(r.string()?).filter(|s| !s.is_empty());
            r.skip(4)?;
        }
        if flags & 0x10 != 0 {
            let mask = r.u8()?;
            bar.ending = (0..8).filter(|i| mask >> i & 1 != 0).map(|i| i + 1).collect();
        }
        if flags & 0x40 != 0 {
            key = r.i8()?;
            r.skip(1)?;
        }
        if flags & 3 != 0 {
            r.skip(4)?;
        }
        if flags & 0x10 == 0 {
            r.skip(1)?;
        }
        if r.u8()? != 0 {
            rep.missing("Andamento terzinato (swing)", Some([0, m]));
        }
        bar.key = key.clamp(-7, 7);
        bars.push(bar);
    }
    bars[0].tempo = Some(tempo.clamp(10, 1000) as f64);
    propagate_endings(&mut bars);
    for (i, d) in dirs.iter().enumerate().filter(|(_, d)| **d > 0) {
        let Some(bar) = bars.get_mut(*d as usize - 1) else { continue };
        match i {
            0 => bar.sign = Some("coda".into()),
            2 => bar.sign = Some("segno".into()),
            _ => rep.missing("Salti (Da Capo, Dal Segno, Fine)", Some([0, *d as usize - 1])),
        }
    }

    let mut tracks: Vec<Track> = Vec::new();
    let mut ctx: Vec<Ctx> = Vec::new();
    budget.entities(nt as usize)?;
    for i in 0..nt as usize {
        budget.check()?;
        if i == 0 || !v510 {
            r.skip(1)?;
        }
        let flags = r.u8()?;
        let name = r.fixed(40)?;
        let n = r.i32()?;
        if !(1..=7).contains(&n) {
            return Err(format!("La traccia {} dichiara {n} corde.", i + 1));
        }
        let mut strings = Vec::new();
        for _ in 0..7 {
            strings.push(r.i32()?.clamp(0, 127));
        }
        strings.truncate(n as usize);
        let port = r.i32()?;
        let channel = r.i32()?;
        r.skip(8)?;
        let capo = r.i32()?.clamp(0, 24);
        let c = r.take(4)?;
        let color = if c[..3] == [255, 0, 0] { ["#7b5cc4", "#d9705a", "#3f8fb5", "#c99a2e", "#4d9a6a", "#b8578f"][i % 6].into() } else { format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]) };
        let at = r.p;
        r.skip(if v510 { 49 } else { 44 })?;
        if v510 {
            r.string()?;
            r.string()?;
            raw.push((TRACK, i, at, r.p));
        }
        let drums = flags & 1 != 0 || channel == 10;
        let slot = usize::try_from((i64::from(port) - 1) * 16 + i64::from(channel) - 1).ok().and_then(|c| programs.get(c)).copied().unwrap_or((27, 13, 8));
        let (kind, stand_in) = if drums { ("drums", false) } else { kind_of(slot.0) };
        if stand_in {
            rep.approx("Timbro: lo strumento originale suona come chitarra acustica", Some([i, 0]));
        }
        let low = kind == "bass" || strings.iter().max().is_some_and(|s| *s < 50);
        tracks.push(Track {
            name: if name.is_empty() { format!("Traccia {}", i + 1) } else { name },
            kind: kind.into(),
            strings: if drums { vec![0; strings.len()] } else { strings },
            capo: if drums { 0 } else { capo },
            clef: (if drums { "P" } else if low { "F8" } else { "G8" }).into(),
            color,
            show: "both".into(),
            volume: (slot.1.clamp(0, 16) as u32 * 100 / 16).min(100),
            pan: (slot.2.clamp(0, 16) - 8) * 100 / 8,
            mute: flags & 0x20 != 0,
            solo: flags & 0x10 != 0,
            visible: true,
            bars: Vec::new(),
            ..Default::default()
        });
        ctx.push(Ctx { v510, frets: [0; 7], dynamic: 0, drums });
    }
    r.skip(if v510 { 1 } else { 2 })?;

    for m in 0..bars.len() {
        for t in 0..tracks.len() {
            budget.check()?;
            let at = Some([t, m]);
            let mut voices = Vec::new();
            for _ in 0..2 {
                let n = r.i32()?;
                if !(0..=1024).contains(&n) {
                    return Err(format!("Il file .gp5 è danneggiato alla battuta {}, traccia {}.", m + 1, t + 1));
                }
                let mut v = Vec::new();
                for _ in 0..n {
                    let (b, empty, bpm) = beat(&mut r, &mut ctx[t], tracks[t].strings.len(), &mut rep, at)
                        .map_err(|e| format!("{e} Battuta {}, traccia «{}».", m + 1, tracks[t].name))?;
                    if let Some(bpm) = bpm {
                        if v.is_empty() {
                            bars[m].tempo = Some(bpm);
                        } else {
                            rep.approx("Cambi di velocità a metà battuta: spostati alla battuta successiva", at);
                            if let Some(b) = bars.get_mut(m + 1) {
                                b.tempo.get_or_insert(bpm);
                            }
                        }
                    }
                    if !empty {
                        v.push(b);
                    }
                }
                if v.len() == 1 && v[0].d == 1 && v[0].notes.is_empty() && v[0].text.is_none() {
                    v.clear();
                }
                voices.push(v);
            }
            if voices[1].is_empty() {
                voices.pop();
            }
            tracks[t].bars.push(voices);
            // the very last marker may be absent
            if r.p < bytes.len() {
                r.skip(1)?;
            }
        }
    }
    for (i, t) in tracks.iter_mut().enumerate().filter(|(_, t)| t.kind == "keys") {
        to_keys(t);
        rep.approx("Pianoforte: solo pentagramma, senza corde e tasti", Some([i, 0]));
    }
    // only the 5.10 layout is captured, and only what differs from what a fresh write puts there
    let opaque: Vec<_> = if v510 && !future {
        raw.iter()
            .filter(|(kind, _, from, to)| bytes[*from..*to] != default_block(*kind)[..])
            .map(|(kind, track, from, to)| crate::native::OpaqueEntry {
                source: "gp5@5.10".into(),
                track: *track,
                track_id: None,
                bar: 0,
                bar_hash: String::new(),
                payload: crate::b64::encode(&[&[*kind][..], &bytes[*from..*to]].concat()),
                valid: true,
            })
            .collect()
    } else {
        Vec::new()
    };
    Ok(Opened { song: Song { title, artist, bars, tracks, ..Default::default() }, format: if future { format!("Guitar Pro 5 (.gp5, {} non riconosciuta)", &tag[1..]) } else { format!("Guitar Pro 5 (.gp5, {})", if v510 { "5.10" } else { "5.00" }) }, issues: rep.finish_capped(budget.limits.max_diagnostics), level: if future { Level::Recovery } else { Level::Normal }, damaged: Vec::new(), provenance: Default::default(), opaque, recovery_reason: future.then(|| format!("La versione {} non è riconosciuta: il file è stato letto con cautela e si può salvare solo in un file nuovo.", &tag[1..])) })
}

/// Only the first bar of an alternate ending is marked in the file: it lasts until its repeat sign.
pub(crate) fn propagate_endings(bars: &mut [Bar]) {
    for i in 1..bars.len() {
        if bars[i].ending.is_empty() && !bars[i].repeat_start && !bars[i - 1].ending.is_empty() && bars[i - 1].repeat_end.is_none() && bars[i..].iter().take_while(|b| !b.repeat_start && b.ending.is_empty()).any(|b| b.repeat_end.is_some()) {
            bars[i].ending = bars[i - 1].ending.clone();
        }
    }
}

type At = Option<[usize; 2]>;

fn beat(r: &mut Rd, c: &mut Ctx, strings: usize, rep: &mut Report, at: At) -> Result<(Beat, bool, Option<f64>)> {
    let flags = r.u8()?;
    let status = if flags & 0x40 != 0 { r.u8()? } else { 1 };
    let mut b = Beat::default();
    let d = r.i8()?;
    (b.d, b.tup) = match d {
        -2..=4 => (1 << (d + 2), None),
        5 => (64, Some([2, 1])),
        _ => return Err("Durata non valida nel file .gp5.".into()),
    };
    if flags & 1 != 0 {
        b.dots = Some(1);
    }
    if flags & 0x20 != 0 {
        let n = r.i32()?;
        b.tup = match n {
            3 => Some([3, 2]),
            5..=7 => Some([n as u32, 4]),
            9..=13 => Some([n as u32, 8]),
            _ => return Err(format!("Gruppo irregolare non valido nel file .gp5: {n}.")),
        };
    }
    if flags & 2 != 0 {
        b.chord = chord(r)?;
    }
    if flags & 4 != 0 {
        b.text = Some(r.string()?).filter(|s| !s.is_empty());
    }
    if flags & 8 != 0 {
        beat_effects(r, &mut b, rep, at)?;
    }
    let bpm = if flags & 0x10 != 0 { mix(r, c.v510, rep, at)? } else { None };
    let mask = r.u8()?;
    for i in (0..7).rev() {
        if mask >> i & 1 == 0 {
            continue;
        }
        let s = 6 - i;
        let n = note(r, c, s, &mut b, rep, at)?;
        if s < strings { b.notes.push(n) } else { rep.missing("Note su corde inesistenti", at) }
    }
    b.notes.reverse();
    let lo = r.u8()?;
    let hi = r.u8()?;
    if hi & 8 != 0 {
        r.skip(1)?;
    }
    if lo & 0x10 != 0 || lo & 0x20 != 0 {
        rep.missing("Indicazioni di ottava (8va, 8vb)", at);
    }
    Ok((b, status == 0, bpm))
}

fn chord(r: &mut Rd) -> Result<Option<String>> {
    let name = if r.u8()? & 1 == 0 {
        let name = r.string()?;
        if r.i32()? > 0 {
            r.skip(24)?;
        }
        name
    } else {
        r.skip(16)?;
        let name = r.fixed(21)?;
        r.skip(4 + 4 + 28 + 32)?;
        name
    };
    Ok(Some(name).filter(|s| !s.is_empty()))
}

fn curve(r: &mut Rd) -> Result<Vec<f64>> {
    r.skip(5)?;
    let n = r.i32()?;
    if !(0..=1000).contains(&n) {
        return Err("Bend non valido nel file .gp5.".into());
    }
    (0..n).map(|_| { r.i32()?; let v = r.i32()?; r.skip(1)?; Ok(v as f64) }).collect()
}

fn beat_effects(r: &mut Rd, b: &mut Beat, rep: &mut Report, at: At) -> Result<()> {
    let (a, z) = (r.u8()?, r.u8()?);
    if a & 0x10 != 0 {
        rep.missing("Dissolvenze", at);
    }
    if a & 2 != 0 {
        rep.missing("Vibrato con la leva", at);
    }
    if a & 0x20 != 0 {
        b.hand = match r.u8()? { 1 => Some("tap".into()), 2 => Some("slap".into()), 3 => Some("pop".into()), _ => None };
    }
    if z & 4 != 0 {
        curve(r)?;
        rep.missing("Leva del tremolo", at);
    }
    if a & 0x40 != 0 {
        // first byte: strum towards the treble strings (down), second: the opposite
        let (down, up) = (r.u8()?, r.u8()?);
        b.stroke = if up > 0 { Some("up".into()) } else if down > 0 { Some("down".into()) } else { None };
    }
    if z & 1 != 0 {
        rep.missing("Rasgueado", at);
    }
    if z & 2 != 0 {
        b.stroke = match r.u8()? { 1 => Some("up".into()), 2 => Some("down".into()), _ => b.stroke.take() };
    }
    Ok(())
}

fn mix(r: &mut Rd, v510: bool, rep: &mut Report, at: At) -> Result<Option<f64>> {
    let instrument = r.i8()?;
    r.skip(16)?;
    let mut others = instrument >= 0;
    let mut set = 0;
    for _ in 0..6 {
        if r.i8()? >= 0 {
            set += 1;
        }
    }
    others |= set > 0;
    r.string()?;
    let tempo = r.i32()?;
    r.skip(set)?;
    if tempo >= 0 {
        if r.u8()? > 0 {
            rep.approx("Accelerandi e rallentandi graduali: il tempo cambia di colpo", at);
        }
        if v510 {
            r.skip(1)?;
        }
    }
    r.skip(1)?;
    if r.i8()? >= 0 {
        rep.missing("Wah", at);
    }
    if v510 {
        r.string()?;
        r.string()?;
    }
    if others {
        rep.missing("Cambi di suono, volume o effetti durante il brano", at);
    }
    Ok((tempo > 0).then_some(tempo.clamp(10, 1000) as f64))
}

fn note(r: &mut Rd, c: &mut Ctx, s: usize, b: &mut Beat, rep: &mut Report, at: At) -> Result<Note> {
    let flags = r.u8()?;
    let mut n = Note { s, ..Default::default() };
    let kind = if flags & 0x20 != 0 { r.u8()? } else { 1 };
    n.tie = kind == 2;
    n.dead = kind == 3;
    n.ghost = flags & 4 != 0;
    n.accent = if flags & 2 != 0 { Some("heavy".into()) } else if flags & 0x40 != 0 { Some("accent".into()) } else { None };
    let dynamic = if flags & 0x10 != 0 { r.i8()? } else { 6 };
    if dynamic != c.dynamic && (1..=8).contains(&dynamic) {
        c.dynamic = dynamic;
        b.dynamic = Some(["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"][dynamic as usize - 1].into());
    }
    if flags & 0x20 != 0 {
        let f = r.i8()?;
        n.f = if n.tie { c.frets[s] } else { f.clamp(0, 99) };
    }
    c.frets[s] = n.f;
    if c.drums {
        n.f = gm_drum(n.f);
    }
    if flags & 0x80 != 0 {
        r.skip(2)?;
        rep.missing("Diteggiatura", at);
    }
    if flags & 1 != 0 {
        r.skip(8)?;
    }
    r.skip(1)?;
    if flags & 8 != 0 {
        note_effects(r, &mut n, b, rep, at)?;
    }
    Ok(n)
}

fn note_effects(r: &mut Rd, n: &mut Note, b: &mut Beat, rep: &mut Report, at: At) -> Result<()> {
    let (a, z) = (r.u8()?, r.u8()?);
    n.hopo = a & 2 != 0;
    n.let_ring = a & 8 != 0;
    n.staccato = z & 1 != 0;
    n.palm_mute = z & 2 != 0;
    if z & 0x40 != 0 {
        n.vibrato = Some("slight".into());
    }
    if a & 1 != 0 {
        n.bend = bend(&curve(r)?, 25.0, rep, at);
    }
    if a & 0x10 != 0 {
        let fret = r.i8()?;
        r.skip(4)?;
        if b.grace.replace(fret.clamp(0, 99)).is_some() {
            rep.approx("Acciaccature multiple: ne resta una", at);
        }
    }
    if z & 4 != 0 {
        b.tremolo = Some((r.u8()? as u32).clamp(1, 3));
    }
    if z & 8 != 0 {
        n.slide = slides(r.u8()? as u32, rep, at).map(String::from);
    }
    if z & 0x10 != 0 {
        n.harmonic = match r.u8()? {
            1 => Some("natural".into()),
            2 => { r.skip(3)?; Some("artificial".into()) }
            3 => { r.skip(1)?; Some("tap".into()) }
            4 => Some("pinch".into()),
            5 => Some("semi".into()),
            _ => None,
        };
    }
    if z & 0x20 != 0 {
        r.skip(2)?;
        n.trill = true;
        rep.approx("Trilli: si vede il segno, non la nota ausiliaria", at);
    }
    Ok(())
}
