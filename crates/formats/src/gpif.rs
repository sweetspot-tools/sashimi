//! Guitar Pro 6/7/8 score document (GPIF XML).

use crate::Result;
use crate::limits::Budget;
use crate::model::*;
use roxmltree::{Document, Node, ParsingOptions};
use std::collections::HashMap;

fn child<'a, 'd>(n: Node<'a, 'd>, name: &str) -> Option<Node<'a, 'd>> {
    n.children().find(|c| c.has_tag_name(name))
}
fn path<'a, 'd>(n: Node<'a, 'd>, names: &[&str]) -> Option<Node<'a, 'd>> {
    names.iter().try_fold(n, |n, name| child(n, name))
}
fn text<'a>(n: Node<'a, '_>, names: &[&str]) -> Option<&'a str> {
    path(n, names)?.text().map(str::trim).filter(|s| !s.is_empty())
}
fn num<T: std::str::FromStr>(s: Option<&str>) -> Option<T> {
    s?.trim().parse().ok()
}
fn list<T: std::str::FromStr>(s: Option<&str>) -> Vec<T> {
    s.unwrap_or_default().split_whitespace().filter_map(|x| x.parse().ok()).collect()
}
fn prop<'a, 'd>(n: Node<'a, 'd>, name: &str) -> Option<Node<'a, 'd>> {
    child(n, "Properties")?.children().find(|p| p.attribute("name") == Some(name))
}
fn on(n: Node, name: &str) -> bool {
    prop(n, name).is_some_and(|p| child(p, "Enable").is_some())
}

type Index<'a, 'd> = HashMap<&'a str, Node<'a, 'd>>;
fn index<'a, 'd>(root: Node<'a, 'd>, name: &str) -> Index<'a, 'd> {
    child(root, name).map(|n| n.children().filter_map(|c| Some((c.attribute("id")?, c))).collect()).unwrap_or_default()
}

/// Written value as (duration, dots, tuplet); the flag marks a notation stand-in with exact timing.
fn rhythm(n: Node) -> Option<(u32, Option<u32>, Option<[u32; 2]>, bool)> {
    let (d, extra) = match text(n, &["NoteValue"])? {
        "Long" => (1, Some([1, 4])),
        "DoubleWhole" => (1, Some([1, 2])),
        "Whole" => (1, None),
        "Half" => (2, None),
        "Quarter" => (4, None),
        "Eighth" => (8, None),
        "16th" => (16, None),
        "32nd" => (32, None),
        "64th" => (64, None),
        "128th" => (64, Some([2, 1])),
        "256th" => (64, Some([4, 1])),
        _ => return None,
    };
    let dots = child(n, "AugmentationDot").and_then(|a| num(a.attribute("count"))).filter(|c| (1..=2).contains(c));
    let mut tup: Option<[u32; 2]> = extra;
    for t in ["PrimaryTuplet", "SecondaryTuplet"] {
        if let Some(t) = child(n, t)
            && let (Some(a), Some(b)) = (num::<u32>(t.attribute("num")), num::<u32>(t.attribute("den")))
            && (1..=64).contains(&a)
            && (1..=64).contains(&b)
        {
            let [x, y] = tup.unwrap_or([1, 1]);
            tup = Some([x * a, y * b]);
        }
    }
    Some((d, dots, tup.filter(|[a, b]| a != b), extra.is_some()))
}

fn percussion(n: Node, kit: &[i32]) -> Option<i32> {
    if let Some(e) = prop(n, "Element") {
        let e: usize = num(text(e, &["Element"]))?;
        let v: usize = num(prop(n, "Variation").and_then(|v| text(v, &["Variation"]))).unwrap_or(0);
        const KIT: [[i32; 3]; 17] = [
            [36, 36, 36], [38, 38, 37], [56, 56, 56], [56, 56, 56], [56, 56, 56], [43, 43, 43], [45, 45, 45], [47, 47, 47], [48, 48, 48],
            [50, 50, 50], [42, 46, 46], [44, 44, 44], [57, 57, 57], [49, 49, 49], [55, 55, 55], [52, 52, 52], [51, 51, 53],
        ];
        return KIT.get(e)?.get(v).copied();
    }
    let by_kit = num::<usize>(text(n, &["InstrumentArticulation"])).and_then(|i| kit.get(i).copied());
    let midi = num::<i32>(prop(n, "Midi").and_then(|p| text(p, &["Number"])));
    by_kit.or(midi).map(gm_drum)
}

struct TrackInfo {
    track: Track,
    kit: Vec<i32>,
    chords: HashMap<String, String>,
    dynamic: Option<&'static str>,
    stand_in: bool,
}

fn track(n: Node, colour: usize) -> TrackInfo {
    let staff = path(n, &["Staves", "Staff"]);
    let holder = staff.unwrap_or(n);
    let tuning: Vec<i32> = list(prop(holder, "Tuning").and_then(|p| text(p, &["Pitches"])));
    let set = text(n, &["InstrumentSet", "Type"]).unwrap_or_default();
    let program = num(text(n, &["GeneralMidi", "Program"])).or_else(|| {
        n.descendants().find(|d| d.has_tag_name("Program")).and_then(|p| num(p.text()))
    });
    let channel: Option<i32> = num(text(n, &["GeneralMidi", "PrimaryChannel"]).or_else(|| text(n, &["MidiConnection", "PrimaryChannel"])));
    let drums = set == "drumKit" || child(n, "GeneralMidi").and_then(|g| g.attribute("table")) == Some("Percussion") || (channel == Some(9) && tuning.iter().all(|p| *p == 0));
    let (kind, stand_in) = if drums { ("drums", false) } else { kind_of(program.unwrap_or(if set.contains("ass") { 33 } else { 27 })) };
    let octave: i32 = num(text(n, &["Transpose", "Octave"])).or_else(|| num::<i32>(text(n, &["PartSounding", "TranspositionPitch"])).map(|p| p / 12)).unwrap_or(0);
    let rgb: Vec<u8> = list(text(n, &["Color"]));
    const PALETTE: [&str; 6] = ["#7b5cc4", "#d9705a", "#3f8fb5", "#c99a2e", "#4d9a6a", "#b8578f"];
    // Guitar Pro gives most tracks the same red: only deliberate colours are kept.
    let color = match rgb[..] {
        [r, g, b] if [r, g, b] != [255, 0, 0] => format!("#{r:02x}{g:02x}{b:02x}"),
        _ => PALETTE[colour % PALETTE.len()].into(),
    };
    let strings: Vec<i32> = if drums { vec![0; 10] } else if tuning.is_empty() { vec![64, 59, 55, 50, 45, 40] } else { tuning.into_iter().rev().collect() };
    let kit = path(n, &["InstrumentSet", "Elements"])
        .map(|e| {
            e.descendants().filter(|a| a.has_tag_name("Articulation"))
                .map(|a| num(text(a, &["OutputMidiNumber"])).unwrap_or(38))
                .collect()
        })
        .unwrap_or_default();
    let mut chords = HashMap::new();
    for item in n.descendants().filter(|d| d.has_tag_name("Item")) {
        if let (Some(id), Some(name)) = (item.attribute("id"), item.attribute("name")) {
            chords.insert(id.to_owned(), name.to_owned());
        }
    }
    TrackInfo {
        track: Track {
            name: text(n, &["Name"]).unwrap_or("Traccia").to_owned(),
            kind: kind.into(),
            strings,
            capo: num(prop(holder, "CapoFret").and_then(|p| text(p, &["Fret"]))).unwrap_or(0),
            clef: (if drums { "P" } else if octave < 0 { "G8" } else { "G" }).into(),
            color,
            show: "both".into(),
            volume: 80,
            pan: 0,
            mute: text(n, &["PlaybackState"]) == Some("Mute"),
            solo: text(n, &["PlaybackState"]) == Some("Solo"),
            visible: true,
            bars: Vec::new(),
            ..Default::default()
        },
        kit,
        chords,
        dynamic: None,
        stand_in,
    }
}

const DYNAMICS: [(&str, &str); 8] = [("PPP", "ppp"), ("PP", "pp"), ("P", "p"), ("MP", "mp"), ("MF", "mf"), ("F", "f"), ("FF", "ff"), ("FFF", "fff")];

fn note(n: Node, t: &TrackInfo, rep: &mut Report, at: Option<[usize; 2]>, used: usize) -> Option<Note> {
    let strings = t.track.strings.len();
    let (s, f) = if t.track.kind == "drums" {
        (used, percussion(n, &t.kit)?)
    } else {
        let s: usize = num(prop(n, "String").and_then(|p| text(p, &["String"])))?;
        (strings.checked_sub(s + 1)?, num(prop(n, "Fret").and_then(|p| text(p, &["Fret"])))?)
    };
    if s >= strings {
        return None;
    }
    let mut o = Note { s, f, ..Default::default() };
    o.tie = child(n, "Tie").is_some_and(|t| t.attribute("destination") == Some("true".into()));
    o.dead = on(n, "Muted");
    o.ghost = child(n, "AntiAccent").is_some();
    o.let_ring = child(n, "LetRing").is_some();
    o.palm_mute = on(n, "PalmMuted");
    o.hopo = on(n, "HopoOrigin");
    o.trill = child(n, "Trill").is_some();
    if o.trill {
        rep.approx("Trilli: si vede il segno, non la nota ausiliaria", at);
    }
    let acc: u32 = num(text(n, &["Accent"])).unwrap_or(0);
    o.staccato = acc & 1 != 0;
    o.accent = if acc & 4 != 0 { Some("heavy".into()) } else if acc & 8 != 0 { Some("accent".into()) } else { None };
    if acc & 16 != 0 {
        rep.missing("Tenuto", at);
    }
    o.vibrato = match text(n, &["Vibrato"]) {
        Some("Slight") => Some("slight".into()),
        Some("Wide") => Some("wide".into()),
        _ => None,
    };
    let slide: u32 = num(prop(n, "Slide").and_then(|p| text(p, &["Flags"]))).unwrap_or(0);
    o.slide = slides(slide, rep, at).map(String::from);
    if on(n, "Bended") {
        let v = |name: &str| num::<f64>(prop(n, name).and_then(|p| text(p, &["Float"]))).unwrap_or(0.0);
        let (a, m, z) = (v("BendOriginValue"), v("BendMiddleValue"), v("BendDestinationValue"));
        o.bend = bend(&[a, m, z], 25.0, rep, at);
    }
    if on(n, "Harmonic") {
        o.harmonic = match prop(n, "HarmonicType").and_then(|p| text(p, &["HType"])) {
            Some("Natural") | None => Some("natural".into()),
            Some("Pinch") => Some("pinch".into()),
            Some("Tap") => Some("tap".into()),
            Some("Semi") => Some("semi".into()),
            Some(k) => {
                if k != "Artificial" {
                    rep.approx("Armonici di altro tipo mostrati come artificiali", at);
                }
                Some("artificial".into())
            }
        };
    }
    for (tag, what) in [("Ornament", "Abbellimenti (mordenti, gruppetti)"), ("LeftFingering", "Diteggiatura"), ("RightFingering", "Diteggiatura")] {
        if child(n, tag).is_some() {
            rep.missing(what, at);
        }
    }
    Some(o)
}

pub fn slides(flags: u32, rep: &mut Report, at: Option<[usize; 2]>) -> Option<&'static str> {
    if flags.count_ones() > 1 {
        rep.approx("Slide combinati: ne resta uno per nota", at);
    }
    if flags & 8 != 0 || flags & 32 != 0 {
        rep.approx("Direzione di alcuni slide in entrata o in uscita", at);
    }
    match flags {
        f if f & 1 != 0 => Some("shift".into()),
        f if f & 2 != 0 => Some("legato".into()),
        f if f & 12 != 0 => Some("out".into()),
        f if f & 48 != 0 => Some("in".into()),
        _ => None,
    }
}

/// Keeps the widest point of the curve; anything but a plain rise is an approximation.
pub fn bend(points: &[f64], per_quarter_tone: f64, rep: &mut Report, at: Option<[usize; 2]>) -> Option<i32> {
    let top = points.iter().cloned().fold(0.0, f64::max);
    let plain = points.windows(2).all(|w| w[0] <= w[1]) && points.first().is_none_or(|p| *p == 0.0);
    if !plain || points.iter().any(|p| *p < 0.0) {
        rep.approx("Forma dei bend (prebend, rilasci): resta l'ampiezza massima", at);
    }
    Some((top / per_quarter_tone).round() as i32).filter(|q| *q > 0)
}

pub fn parse(xml: &str, format: &str, budget: &Budget) -> Result<Opened> {
    let opt = ParsingOptions { allow_dtd: false, nodes_limit: u32::try_from(budget.limits.max_entities).unwrap_or(u32::MAX) };
    let doc = Document::parse_with_options(xml, opt).map_err(|e| match e {
        roxmltree::Error::NodesLimitReached => "Il file contiene troppe entità: supera il limite di lettura.".to_owned(),
        e => format!("La partitura non è leggibile: {e}."),
    })?;
    budget.check()?;
    // an element nested deeper than the ceiling is not a score: refuse it before any recursion can follow it
    let max_depth = budget.limits.max_recursion;
    if doc.descendants().any(|n| n.is_element() && n.ancestors().nth(max_depth).is_some()) {
        return Err("Il file ha un annidamento troppo profondo: supera il limite di lettura.".into());
    }
    let root = doc.root_element();
    if !root.has_tag_name("GPIF") {
        return Err("Il documento non è una partitura di Guitar Pro.".into());
    }
    let mut rep = Report::default();
    let (bars, voices, beats, notes, rhythms, track_ix) =
        (index(root, "Bars"), index(root, "Voices"), index(root, "Beats"), index(root, "Notes"), index(root, "Rhythms"), index(root, "Tracks"));

    let order: Vec<&str> = text(root, &["MasterTrack", "Tracks"]).unwrap_or_default().split_whitespace().collect();
    let mut infos = Vec::new();
    let mut columns = Vec::new(); // a track with several staves occupies several bar columns
    for id in order {
        budget.check()?;
        let n = *track_ix.get(id).ok_or("Il file cita una traccia inesistente.")?;
        let staves = child(n, "Staves").map_or(1, |s| s.children().filter(|c| c.has_tag_name("Staff")).count().max(1));
        infos.push(track(n, infos.len()));
        columns.push(staves);
        let here = Some([infos.len() - 1, 0]);
        if staves > 1 {
            rep.missing("Secondo rigo delle tracce a doppio pentagramma", here);
        }
        if n.descendants().any(|d| d.has_tag_name("Line") && text(d, &["Text"]).is_some()) {
            rep.missing("Testo cantato", here);
        }
        if infos.last().is_some_and(|i| i.stand_in) {
            rep.approx("Timbro: lo strumento originale suona come chitarra acustica", here);
        }
    }
    let masters: Vec<Node> = child(root, "MasterBars").map(|m| m.children().filter(|c| c.has_tag_name("MasterBar")).collect()).unwrap_or_default();
    let mut out: Vec<Bar> = Vec::new();
    let mut damaged: Vec<[usize; 2]> = Vec::new();

    for (m, mb) in masters.iter().enumerate() {
        budget.check()?;
        let ts: Vec<u32> = text(*mb, &["Time"]).unwrap_or("4/4").split('/').filter_map(|x| x.parse().ok()).collect();
        let [n, d] = ts[..] else { return Err(format!("Tempo non valido alla battuta {}.", m + 1)) };
        let mut bar = Bar { ts: [n, d], key: num::<i32>(text(*mb, &["Key", "AccidentalCount"])).unwrap_or(0).clamp(-7, 7), ..Default::default() };
        if let Some(s) = child(*mb, "Section") {
            let parts: Vec<&str> = ["Letter", "Text"].iter().filter_map(|k| text(s, &[k])).collect();
            bar.section = Some(parts.join(" ")).filter(|s| !s.is_empty());
        }
        if let Some(r) = child(*mb, "Repeat") {
            bar.repeat_start = r.attribute("start") == Some("true".into());
            if r.attribute("end") == Some("true".into()) {
                bar.repeat_end = Some(num(r.attribute("count")).unwrap_or(2).clamp(2, 99));
            }
        }
        bar.ending = list(text(*mb, &["AlternateEndings"]));
        bar.double = child(*mb, "DoubleBar").is_some();
        let here = Some([0, m]);
        if text(*mb, &["TripletFeel"]).is_some_and(|t| t != "NoTripletFeel") {
            rep.missing("Andamento terzinato (swing)", here);
        }
        if child(*mb, "FreeTime").is_some() {
            rep.missing("Battute a tempo libero", here);
        }
        for dir in child(*mb, "Directions").into_iter().flat_map(|d| d.children().filter(Node::is_element)) {
            match (dir.tag_name().name(), dir.text()) {
                ("Target", Some("Segno")) => bar.sign = Some("segno".into()),
                ("Target", Some("Coda")) => bar.sign = Some("coda".into()),
                _ => rep.missing("Salti (Da Capo, Dal Segno, Fine)", here),
            }
        }
        let fermatas: Vec<f64> = path(*mb, &["Fermatas"]).into_iter().flat_map(|f| f.children().filter(|c| c.has_tag_name("Fermata")))
            .filter_map(|f| {
                let (a, b) = text(f, &["Offset"])?.split_once('/')?;
                Some(a.parse::<f64>().ok()? / b.parse::<f64>().ok()?)
            })
            .collect();
        out.push(bar);

        let ids: Vec<&str> = text(*mb, &["Bars"]).unwrap_or_default().split_whitespace().collect();
        let mut col = 0;
        for (ti, info) in infos.iter_mut().enumerate() {
            let wanted = ids.get(col).copied();
            let src = wanted.and_then(|i| bars.get(i)).copied();
            col += columns[ti];
            let at = Some([ti, m]);
            let mut vs: Vec<Vec<Beat>> = Vec::new();
            // A reference that leads nowhere damages this bar only: it is left empty, never rebuilt from guesses.
            let mut hurt = wanted.is_some() && src.is_none();
            if let Some(b) = src {
                if let Some(c) = text(b, &["Clef"]).filter(|_| info.track.kind != "drums") {
                    let low = info.track.clef.ends_with('8');
                    let clef = match (c, low) {
                        ("F4", true) => "F8",
                        ("F4", false) => "F",
                        (_, true) => "G8",
                        _ => "G",
                    };
                    if m == 0 { info.track.clef = clef.into() } else if clef != info.track.clef.as_str() { rep.approx("Cambi di chiave durante il brano", at) }
                    if !["G2", "F4"].contains(&c) { rep.approx("Chiavi diverse da violino e basso", at) }
                }
                if child(b, "SimileMark").is_some() { rep.missing("Segni di ripetizione di battuta", at) }
                if child(b, "Ottavia").is_some() { rep.missing("Indicazioni di ottava (8va, 8vb)", at) }
                for v in text(b, &["Voices"]).unwrap_or_default().split_whitespace().take(4) {
                    let mut seq = Vec::new();
                    match voices.get(v) {
                        Some(v) => if read_voice(budget, *v, &beats, &notes, &rhythms, info, &mut rep, at, &fermatas, &mut seq).is_err() {
                            // a broken reference damages this bar; the clock, Cancel and the ceiling end the whole read
                            budget.check()?;
                            budget.within()?;
                            hurt = true;
                        },
                        // -1 is how the format says "no voice here"
                        None => hurt |= v != "-1",
                    }
                    vs.push(seq);
                }
            }
            if hurt {
                vs.clear();
                damaged.push([ti, m]);
                rep.damaged("Battute danneggiate: lasciate vuote", at);
            }
            while vs.len() > 1 && vs.last().is_some_and(Vec::is_empty) { vs.pop(); }
            // a voice holding a single full rest adds nothing next to written ones
            if vs.is_empty() { vs.push(Vec::new()); }
            info.track.bars.push(vs);
        }
    }

    for a in path(root, &["MasterTrack", "Automations"]).into_iter().flat_map(|a| a.children().filter(|c| c.has_tag_name("Automation"))) {
        let at: usize = num(text(a, &["Bar"])).unwrap_or(0);
        if text(a, &["Type"]) != Some("Tempo") { continue }
        let v: Vec<f64> = list(text(a, &["Value"]));
        let unit = match v.get(1).copied().unwrap_or(2.0) as i32 { 1 => 0.5, 3 => 1.5, 4 => 2.0, 5 => 3.0, _ => 1.0 };
        let (Some(bpm), Some(bar)) = (v.first().map(|b| b * unit).filter(|b| (10.0..=1000.0).contains(b)), out.get_mut(at)) else { continue };
        let pos: f64 = num(text(a, &["Position"])).unwrap_or(0.0);
        if text(a, &["Linear"]) == Some("true".into()) { rep.approx("Accelerandi e rallentandi graduali: il tempo cambia di colpo", Some([0, at])) }
        if pos > 0.0 {
            // the interchange keeps tempo at bar starts: snap to the nearest one
            rep.approx("Cambi di velocità a metà battuta: spostati all'inizio della battuta più vicina", Some([0, at]));
            let to = if pos >= 0.5 { at + 1 } else { at };
            if let Some(b) = out.get_mut(to) { b.tempo.get_or_insert(bpm); }
        } else { bar.tempo = Some(bpm) }
    }
    if let Some(b) = out.first_mut() { b.tempo.get_or_insert(120.0); }
    if path(root, &["MasterTrack", "Anacrusis"]).is_some() { rep.approx("Anacrusi: la prima battuta appare incompleta", Some([0, 0])) }

    let artist = text(root, &["Score", "Artist"]).unwrap_or_default().to_owned();
    let title = text(root, &["Score", "Title"]).unwrap_or_default().to_owned();
    let infos_len = infos.len();
    let mut tracks: Vec<Track> = infos.into_iter().map(|i| i.track).collect();
    for (i, t) in tracks.iter_mut().enumerate().filter(|(_, t)| t.kind == "keys") {
        to_keys(t);
        rep.approx("Pianoforte: solo pentagramma, senza corde e tasti", Some([i, 0]));
    }
    for t in tracks.iter_mut().filter(|t| t.kind == "drums") {
        // drum rows are only slots for simultaneous hits: keep the usual six unless more are needed
        let rows = t.bars.iter().flatten().flatten().flat_map(|b| &b.notes).map(|n| n.s + 1).max().unwrap_or(0);
        t.strings.truncate(rows.max(6));
    }
    // Bounded damage only: bar count and timing are established above, and no more than a quarter of the bars may be hurt.
    let level = if damaged.is_empty() { Level::Normal } else { Level::Recovery };
    if damaged.len() * 4 > out.len() * infos_len {
        return Err("Il file è danneggiato in troppe battute per essere aperto, nemmeno in modalità di recupero.".into());
    }
    Ok(Opened { song: Song { title, artist, bars: out, tracks, ..Default::default() }, format: format.into(), issues: rep.finish_capped(budget.limits.max_diagnostics), level, damaged, provenance: Default::default(), recovery_reason: None, opaque: Vec::new() })
}

#[allow(clippy::too_many_arguments)]
fn read_voice<'a>(budget: &Budget, v: Node<'a, '_>, beats: &Index<'a, '_>, notes: &Index<'a, '_>, rhythms: &Index<'a, '_>, info: &mut TrackInfo, rep: &mut Report, at: Option<[usize; 2]>, fermatas: &[f64], seq: &mut Vec<Beat>) -> Result<()> {
    let broken = || "Il file contiene riferimenti interni interrotti.".to_owned();
    let mut grace: Option<Note> = None;
    let mut pos = 0.0;
    for id in text(v, &["Beats"]).unwrap_or_default().split_whitespace() {
        budget.expand(1)?;
        if seq.len() % 1024 == 1023 { budget.check()? }
        let b = *beats.get(id).ok_or_else(broken)?;
        let r = child(b, "Rhythm").and_then(|r| r.attribute("ref")).and_then(|r| rhythms.get(r)).ok_or_else(broken)?;
        let (d, dots, tup, odd) = rhythm(*r).ok_or_else(broken)?;
        if odd { rep.approx("Durate oltre la semibiscroma o la semibreve: tempo esatto, grafia approssimata", at) }
        let mut beat = Beat { d, dots, tup, ..Default::default() };
        for id in text(b, &["Notes"]).unwrap_or_default().split_whitespace() {
            budget.expand(1)?;
            let n = *notes.get(id).ok_or_else(broken)?;
            match note(n, info, rep, at, beat.notes.len()) {
                Some(o) => {
                    if on(n, "Tapped") || on(n, "LeftHandTapped") { beat.hand = Some("tap".into()) }
                    if !beat.notes.iter().any(|x| x.s == o.s) { beat.notes.push(o) }
                }
                None => rep.missing("Note senza una posizione leggibile", at),
            }
        }
        beat.notes.sort_by_key(|n| std::cmp::Reverse(n.s));
        if child(b, "GraceNotes").is_some() {
            if grace.is_some() || beat.notes.len() > 1 { rep.approx("Acciaccature multiple: ne resta una", at) }
            grace = beat.notes.into_iter().next_back();
            continue;
        }
        if let Some(g) = grace.take() {
            match beat.notes.first() {
                Some(n) if n.s == g.s => beat.grace = Some(g.f),
                Some(_) => { beat.grace = Some(g.f); rep.approx("Acciaccature su una corda diversa dalla nota principale", at) }
                None => rep.missing("Acciaccature prima di una pausa", at),
            }
        }
        if let Some(dy) = text(b, &["Dynamic"]).and_then(|x| DYNAMICS.iter().find(|d| d.0 == x)).map(|d| d.1)
            && !beat.notes.is_empty() && info.dynamic != Some(dy)
        {
            info.dynamic = Some(dy);
            beat.dynamic = Some(dy.into());
        }
        beat.text = text(b, &["FreeText"]).map(str::to_owned);
        beat.chord = text(b, &["Chord"]).map(|c| info.chords.get(c).cloned().unwrap_or_else(|| c.to_owned()));
        let dir = |name: &str| prop(b, name).and_then(|p| text(p, &["Direction"]));
        beat.stroke = match dir("PickStroke").or(dir("Brush")).or(text(b, &["Arpeggio"])) { Some("Down") => Some("down".into()), Some("Up") => Some("up".into()), _ => None };
        if child(b, "Arpeggio").is_some() { rep.approx("Arpeggi mostrati come pennate", at) }
        if on(b, "Slapped") { beat.hand = Some("slap".into()) }
        if on(b, "Popped") { beat.hand = Some("pop".into()) }
        beat.tremolo = match text(b, &["Tremolo"]) { Some("1/2") => Some(1), Some("1/4") => Some(2), Some("1/8") => Some(3), _ => None };
        beat.hairpin = match text(b, &["Hairpin"]) { Some("Crescendo") => Some("cresc".into()), Some("Decrescendo") => Some("dim".into()), _ => None };
        beat.fermata = fermatas.iter().any(|f| (f * 4.0 - pos).abs() < 1e-6 || (f - pos).abs() < 1e-6);
        for (tag, what) in [("Whammy", "Leva del tremolo"), ("Fadding", "Dissolvenze"), ("Wah", "Wah"), ("Legato", "Legature di frase"), ("Timer", "Indicazioni di minutaggio")] {
            if child(b, tag).is_some() { rep.missing(what, at) }
        }
        if prop(b, "VibratoWTremBar").is_some() { rep.missing("Vibrato con la leva", at) }
        if prop(b, "Rasgueado").is_some() { rep.missing("Rasgueado", at) }
        let mut len = 4.0 / d as f64 * match dots { Some(1) => 1.5, Some(2) => 1.75, _ => 1.0 };
        if let Some([a, c]) = tup { len *= c as f64 / a as f64 }
        pos += len;
        seq.push(beat);
    }
    // A bar Guitar Pro fills with a lone full rest is simply empty here.
    if seq.len() == 1 && seq[0].d == 1 && seq[0].dots.is_none() && seq[0].notes.is_empty() && seq[0].text.is_none() { seq.clear() }
    Ok(())
}
