//! What a read knows about where its document came from, and how sure it is of each part.

mod fixture;

use sashimi_formats::fsio;
use sashimi_formats::model::{Certainty, Report};
use std::io::Write;

fn hex(bytes: &[u8]) -> String {
    fsio::to_hex(&fsio::fingerprint(bytes))
}

#[test]
fn the_minimal_fixture_opens() {
    let o = sashimi_formats::open(&fixture::gp5_minimal(b"")).unwrap();
    assert_eq!((o.song.bars.len(), o.song.tracks.len()), (1, 1));
}

#[test]
fn provenance_names_adapter_and_hashes_source() {
    let bytes = fixture::gp5_minimal(b"");
    let o = sashimi_formats::open(&bytes).unwrap();
    let p = &o.provenance;
    assert_eq!(p.adapter_id, "sashimi.gp5");
    assert_eq!((p.family.as_str(), p.version.as_str()), ("gp5", "5.10"));
    assert_eq!(p.fingerprint.len(), 64);
    assert_eq!(p.fingerprint, hex(&bytes));
    assert_eq!(p.schema, 1);
    assert!(!p.adapter_version.is_empty());
    assert!(p.evidence.iter().any(|e| e.contains("signature")), "{:?}", p.evidence);
}

#[test]
fn a_different_source_has_a_different_fingerprint() {
    let a = sashimi_formats::open(&fixture::gp5_minimal(b"")).unwrap().provenance.fingerprint;
    let b = sashimi_formats::open(&fixture::gp5_minimal(b"x")).unwrap().provenance.fingerprint;
    assert_ne!(a, b);
}

#[test]
fn unread_gp5_regions_are_unknown_not_dropped() {
    let o = sashimi_formats::open(&fixture::gp5_minimal(b"la la la")).unwrap();
    let i = o.issues.iter().find(|i| i.what.contains("Testo cantato")).expect("the lyrics block is reported, not dropped");
    assert_eq!(i.certainty, Certainty::Unknown);
}

#[test]
fn whitespace_only_blocks_are_not_reported() {
    let o = sashimi_formats::open(&fixture::gp5_minimal(b"   \n")).unwrap();
    assert!(o.issues.iter().all(|i| !i.what.contains("Testo cantato")));
}

#[test]
fn report_levels_carry_their_certainty() {
    let mut r = Report::default();
    r.approx("a", None);
    r.missing("m", None);
    r.damaged("d", Some([0, 1]));
    let v = r.finish();
    let by = |w: &str| v.iter().find(|i| i.what == w).unwrap();
    assert_eq!(by("a").certainty, Certainty::Approximated);
    assert_eq!(by("m").certainty, Certainty::Unknown);
    assert_eq!(by("d").certainty, Certainty::Damaged);
    assert_eq!(by("d").level, "missing");
}

#[test]
fn certainty_serializes_in_camel_case() {
    assert_eq!(serde_json::to_string(&Certainty::Approximated).unwrap(), "\"approximated\"");
    assert_eq!(serde_json::to_string(&Certainty::Inferred).unwrap(), "\"inferred\"");
}

#[test]
fn damaged_bars_are_damaged_not_unknown() {
    let masters: String = (0..8).map(|i| format!("<MasterBar><Time>4/4</Time><Bars>{i}</Bars></MasterBar>")).collect();
    let bars: String = (0..8).map(|i| format!("<Bar id=\"{i}\"><Voices>{} -1 -1 -1</Voices></Bar>", if i == 1 { 99 } else { 0 })).collect();
    let xml = format!(
        "<GPIF><Score><Title>T</Title><Artist>A</Artist></Score><MasterTrack><Tracks>0</Tracks></MasterTrack>\
         <Tracks><Track id=\"0\"><Name>C</Name></Track></Tracks><MasterBars>{masters}</MasterBars><Bars>{bars}</Bars>\
         <Voices><Voice id=\"0\"><Beats>0</Beats></Voice></Voices><Beats><Beat id=\"0\"><Rhythm ref=\"0\"/><Notes>0</Notes></Beat></Beats>\
         <Notes><Note id=\"0\"><Properties><Property name=\"String\"><String>0</String></Property><Property name=\"Fret\"><Fret>3</Fret></Property></Properties></Note></Notes>\
         <Rhythms><Rhythm id=\"0\"><NoteValue>Quarter</NoteValue></Rhythm></Rhythms></GPIF>"
    );
    let mut z = Vec::new();
    {
        let mut w = zip::ZipWriter::new(std::io::Cursor::new(&mut z));
        w.start_file("Content/score.gpif", zip::write::SimpleFileOptions::default()).unwrap();
        w.write_all(xml.as_bytes()).unwrap();
        w.finish().unwrap();
    }
    let o = sashimi_formats::open(&z).unwrap();
    assert_eq!(o.provenance.adapter_id, "sashimi.gp");
    let i = o.issues.iter().find(|i| i.at == vec![[0, 1]]).expect("the damaged bar is listed");
    assert_eq!(i.certainty, Certainty::Damaged);
}

#[test]
fn read_carries_provenance_for_external_files_only() {
    let bytes = fixture::gp5_minimal(b"");
    let l = sashimi_formats::read(&bytes).unwrap();
    let p = l.provenance.expect("an external file has provenance");
    assert_eq!(p.adapter_id, "sashimi.gp5");
    let v = serde_json::to_value(&sashimi_formats::read(&bytes).unwrap()).unwrap();
    assert_eq!(v["provenance"]["adapterId"], "sashimi.gp5");
    assert_eq!(v["issues"].as_array().unwrap().len(), 0);
}
