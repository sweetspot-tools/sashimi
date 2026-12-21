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
