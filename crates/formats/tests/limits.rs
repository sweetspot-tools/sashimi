//! Resource ceilings: a hostile or accidental file stops at a ceiling with a clear error, never with a hang or an allocation spiral.

use sashimi_formats::limits::Limits;
use sashimi_formats::model::Report;
use sashimi_formats::open_with;
use std::io::Write;
use std::time::Duration;

fn zip_gpif(xml: &str) -> Vec<u8> {
    let mut out = Vec::new();
    {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(&mut out));
        z.start_file("Content/score.gpif", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(xml.as_bytes()).unwrap();
        z.finish().unwrap();
    }
    out
}

/// `tracks` one-bar tracks with one note each.
fn gp(tracks: usize) -> Vec<u8> {
    let order: Vec<String> = (0..tracks).map(|i| i.to_string()).collect();
    let track_list: String = (0..tracks).map(|i| format!("<Track id=\"{i}\"><Name>T{i}</Name></Track>")).collect();
    let bars: String = (0..tracks).map(|i| format!("<Bar id=\"{i}\"><Voices>0 -1 -1 -1</Voices></Bar>")).collect();
    let master_bars = (0..1).map(|_| format!("<MasterBar><Time>4/4</Time><Bars>{}</Bars></MasterBar>", order.join(" "))).collect::<String>();
    zip_gpif(&format!(
        "<GPIF><Score><Title>T</Title><Artist>A</Artist></Score><MasterTrack><Tracks>{}</Tracks></MasterTrack>\
         <Tracks>{track_list}</Tracks><MasterBars>{master_bars}</MasterBars><Bars>{bars}</Bars>\
         <Voices><Voice id=\"0\"><Beats>0</Beats></Voice></Voices><Beats><Beat id=\"0\"><Rhythm ref=\"0\"/><Notes>0</Notes></Beat></Beats>\
         <Notes><Note id=\"0\"><Properties><Property name=\"String\"><String>0</String></Property><Property name=\"Fret\"><Fret>3</Fret></Property></Properties></Note></Notes>\
         <Rhythms><Rhythm id=\"0\"><NoteValue>Quarter</NoteValue></Rhythm></Rhythms></GPIF>",
        order.join(" ")
    ))
}

#[test]
fn legit_archive_opens_under_default_limits() {
    assert!(open_with(&gp(2), &Limits::default()).is_ok());
    assert!(sashimi_formats::open(&gp(2)).is_ok());
}

#[test]
fn rejects_expansion_ratio_bomb() {
    // a few KiB of deflate that expands to 8 MiB: far under the byte cap, far over the ratio
    let xml = format!("<GPIF><!--{}--></GPIF>", "a".repeat(8 * 1024 * 1024));
    let z = zip_gpif(&xml);
    assert!(z.len() < 64 * 1024, "the fixture must be small, is {}", z.len());
    let err = open_with(&z, &Limits::default()).unwrap_err();
    assert!(err.contains("espansione"), "{err}");
}

#[test]
fn ratio_is_configurable() {
    let xml = format!("<GPIF><!--{}--></GPIF>", "a".repeat(1024 * 1024));
    let z = zip_gpif(&xml);
    let loose = Limits { max_expansion_ratio: 100_000, ..Limits::default() };
    // not an expansion error: the document is simply not a score
    let err = open_with(&z, &loose).unwrap_err();
    assert!(!err.contains("espansione"), "{err}");
}

#[test]
fn max_bytes_is_configurable() {
    let err = open_with(&gp(1), &Limits { max_bytes: 10, ..Limits::default() }).unwrap_err();
    assert!(err.contains("troppo grande"), "{err}");
}

#[test]
fn diagnostics_are_capped() {
    let mut r = Report::default();
    for i in 0..10_000 {
        r.approx(&format!("problema {i}"), Some([0, i]));
    }
    let v = r.finish();
    assert!(v.len() <= 501, "{}", v.len());
    let last = v.last().unwrap();
    assert!(last.what.contains("altri"), "{}", last.what);
    // the summary stands for every issue it folded: nothing disappears from the count
    assert_eq!(v.iter().map(|i| i.count).sum::<usize>(), 10_000);
}

#[test]
fn few_diagnostics_are_not_summarized() {
    let mut r = Report::default();
    for i in 0..3 {
        r.missing(&format!("problema {i}"), None);
    }
    let v = r.finish();
    assert_eq!(v.len(), 3);
    assert!(v.iter().all(|i| !i.what.contains("altri")));
}

#[test]
fn deadline_stops_parse() {
    let err = open_with(&gp(1), &Limits { deadline: Duration::ZERO, ..Limits::default() }).unwrap_err();
    assert!(err.contains("tempo"), "{err}");
    assert!(open_with(&gp(1), &Limits { deadline: Duration::from_secs(30), ..Limits::default() }).is_ok());
}

#[test]
fn entity_cap() {
    let err = open_with(&gp(6), &Limits { max_entities: 5, ..Limits::default() }).unwrap_err();
    assert!(err.contains("entità"), "{err}");
    assert!(open_with(&gp(6), &Limits::default()).is_ok());
}

#[test]
fn deep_nesting_is_refused() {
    let xml = format!("<GPIF>{}{}</GPIF>", "<a>".repeat(100), "</a>".repeat(100));
    let z = zip_gpif(&xml);
    let err = open_with(&z, &Limits::default()).unwrap_err();
    assert!(err.contains("annidamento"), "{err}");
    let err = open_with(&z, &Limits { max_recursion: 200, ..Limits::default() }).unwrap_err();
    assert!(!err.contains("annidamento"), "{err}");
}

#[test]
fn the_summary_keeps_the_worst_folded_level() {
    let fed = |missing: bool| {
        let mut r = Report::default();
        for i in 0..600 {
            if missing { r.missing(&format!("m{i}"), None) } else { r.approx(&format!("a{i}"), None) }
        }
        r.finish().pop().unwrap().level
    };
    assert_eq!(fed(true), "missing");
    assert_eq!(fed(false), "approx");
}

/// One voice listing `beats` references to one beat, and `bars` master bars pointing at the one bar: small on disk, huge once the references are followed.
fn reference_bomb(beats: usize, bars: usize) -> Vec<u8> { reference_bomb_with(beats, bars, 0) }

/// The same, with each beat listing `notes` references to one note.
fn reference_bomb_with(beats: usize, bars: usize, notes: usize) -> Vec<u8> {
    let list = if notes == 0 { String::new() } else { format!("<Notes>{}</Notes>", "0 ".repeat(notes)) };
    let note_def = "<Notes><Note id=\"0\"><Properties><Property name=\"String\"><String>0</String></Property><Property name=\"Fret\"><Fret>3</Fret></Property></Properties></Note></Notes>";
    let voice = "0 ".repeat(beats);
    let mb = "<MasterBar><Time>4/4</Time><Bars>0</Bars></MasterBar>".repeat(bars);
    zip_gpif(&format!(
        "<GPIF><MasterTrack><Tracks>0</Tracks></MasterTrack><Tracks><Track id=\"0\"><Name>T0</Name></Track></Tracks><MasterBars>{mb}</MasterBars>\
         <Bars><Bar id=\"0\"><Voices>0</Voices></Bar></Bars><Voices><Voice id=\"0\"><Beats>{voice}</Beats></Voice></Voices>\
         <Beats><Beat id=\"0\"><Rhythm ref=\"0\"/>{list}</Beat></Beats>{note_def}<Rhythms><Rhythm id=\"0\"><NoteValue>Quarter</NoteValue></Rhythm></Rhythms></GPIF>"
    ))
}

#[test]
fn references_that_expand_past_the_entity_ceiling_are_refused_early() {
    // 60,000 beats in 2,000 bars is 120 million beats once followed
    let bomb = reference_bomb(60_000, 2_000);
    assert!(bomb.len() < 10_000, "{}", bomb.len());
    let t = std::time::Instant::now();
    let err = open_with(&bomb, &Limits::default()).unwrap_err();
    assert!(err.contains("entità"), "{err}");
    assert!(t.elapsed() < Duration::from_secs(10), "{:?}", t.elapsed());
}

#[test]
fn followed_references_count_against_the_ceiling_exactly() {
    // 3 beats a bar, 4 bars: 12 beats. A ceiling of 11 refuses, 12 opens.
    let f = reference_bomb(3, 4);
    assert!(open_with(&f, &Limits { max_expanded: 11, ..Limits::default() }).unwrap_err().contains("entità"));
    assert!(open_with(&f, &Limits { max_expanded: 12, ..Limits::default() }).is_ok());
}

#[test]
fn followed_note_references_count_too() {
    // 2 beats a bar, 3 bars, 2 note references a beat: 6 beats and 12 notes
    let f = reference_bomb_with(2, 3, 2);
    assert!(open_with(&f, &Limits { max_expanded: 17, ..Limits::default() }).unwrap_err().contains("entità"));
    assert!(open_with(&f, &Limits { max_expanded: 18, ..Limits::default() }).is_ok());
}

/// A BCFS container whose `score.gpif` entry claims `size` bytes and whose sector table lists the same sector `n` times.
fn repeated_sector_gpx(n: usize, size: u32) -> Vec<u8> {
    let sect = 0x1000;
    let mut fs = vec![0u8; sect];
    let mut e = vec![1u8, 0, 0, 0].repeat((0x94 + 4 * n) / 4 + sect / 4);
    e[0..4].copy_from_slice(&2u32.to_le_bytes());
    e[4..131].fill(0);
    e[4..14].copy_from_slice(b"score.gpif");
    e[0x8c..0x90].copy_from_slice(&size.to_le_bytes());
    fs.extend(e);
    let mut out = b"BCFS".to_vec();
    out.extend(fs);
    out
}

#[test]
fn a_gpx_entry_cannot_claim_more_than_its_container_holds() {
    // 1,000 table entries pointing at one sector: 4 MB declared out of a file of a few KB, under the size ceiling
    let f = repeated_sector_gpx(1_000, 1_000 * 0x1000);
    assert!(f.len() < 20_000, "{}", f.len());
    let t = std::time::Instant::now();
    let err = open_with(&f, &Limits::default()).unwrap_err();
    assert_eq!(err, "Il contenitore .gpx è danneggiato.", "refused before any sector is copied");
    assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
}

#[test]
fn a_gpx_entry_over_the_size_ceiling_is_refused_whatever_the_container() {
    let f = repeated_sector_gpx(64, 0x5000);
    let err = open_with(&f, &Limits { max_bytes: 0x4000, ..Limits::default() }).unwrap_err();
    assert!(err.contains("massima"), "{err}");
}

mod fixture;

#[test]
fn a_gp5_that_declares_more_bars_or_tracks_than_the_ceiling_is_refused() {
    let f = fixture::gp5_minimal(b"");
    assert!(open_with(&f, &Limits::default()).is_ok());
    // the file declares one bar and one track: a ceiling of zero refuses at the first count it reads
    let err = open_with(&f, &Limits { max_entities: 0, ..Limits::default() }).unwrap_err();
    assert!(err.contains("entità"), "{err}");
}
