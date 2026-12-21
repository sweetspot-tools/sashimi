//! The experimental gp5 writer: what it writes reads back as the song it promised, and what it cannot hold is absent, not invented.

mod fixture;

use fixture::{beat, note, song, track};
use sashimi_formats::detect::{Detection, detect};
use sashimi_formats::gp5_write::{Gp5Writer, project};
use sashimi_formats::manifest::{Capability, family};
use sashimi_formats::model::{Level, Song};
use sashimi_formats::profile::{Family, FormatId, capabilities};
use sashimi_formats::transaction::{Writer, prepare};

fn written(s: &Song) -> Vec<u8> {
    Gp5Writer.serialize(s).unwrap_or_else(|e| panic!("{e}"))
}

#[test]
fn gp5_roundtrip_of_supported_subset() {
    let s = song();
    let c = prepare(&Gp5Writer, &s).unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(c.reread, s);
}

#[test]
fn the_written_file_opens_cleanly_as_gp5_5_10() {
    let bytes = written(&song());
    match detect(&bytes, Some("gp5")) {
        Detection::Single(c) => assert_eq!((c.family, c.version.as_str()), ("gp5", "5.10")),
        d => panic!("{d:?}"),
    }
    let o = sashimi_formats::open(&bytes).unwrap();
    assert!(matches!(o.level, Level::Normal));
    assert!(o.issues.is_empty(), "{:?}", o.issues);
    assert!(o.format.contains("5.10"));
}

#[test]
fn unsupported_feature_is_reported_not_silent() {
    let mut s = song();
    s.tracks[0].bars[0][0][1].notes[0].bend = Some(4);
    s.tracks[0].bars[0][0][4].notes[0].trill = true;
    s.tracks[0].bars[0][0][0].chord = Some("Am".into());
    let c = prepare(&Gp5Writer, &s).unwrap();
    assert_ne!(c.reread, s);
    assert_eq!(c.reread.tracks[0].bars[0][0][1].notes[0].bend, None);
    assert!(!c.reread.tracks[0].bars[0][0][4].notes[0].trill);
    assert_eq!(c.reread.tracks[0].bars[0][0][0].chord, None);
    // and everything else is untouched
    assert_eq!(c.reread.tracks[0].bars[0][0][2], s.tracks[0].bars[0][0][2]);
}

#[test]
fn registry_marks_gp5_writer_experimental() {
    let f = family("gp5", Some("5.10")).unwrap();
    assert!(f.writable());
    assert!(!f.certified());
    assert!(f.experimental);
    assert!(f.can(Capability::ValidateReread) && f.can(Capability::LossAnalysis));
    // 5.00 and the other families stay read-only
    assert!(!family("gp5", Some("5.00")).unwrap().writable());
    assert!(!family("gpx", None).unwrap().writable());
    assert!(!family("gp", None).unwrap().writable());
}

#[test]
fn an_experimental_writer_is_never_the_implicit_save_target() {
    let c = capabilities(&FormatId { family: Family::Gp5, version: "5.10".into() });
    assert!(!c.write_same, "Save must not pick an experimental writer");
    assert!(c.validate_by_reread && c.loss_analysis);
}

#[test]
fn what_the_writer_promises_is_what_the_file_reads_back_as() {
    // not in canonical form on purpose: uppercase colour, default volume, no dynamic, a tie that disagrees with its string
    let mut s = song();
    s.tracks[0].color = "#3F8FB5".into();
    s.tracks[0].volume = 80;
    s.tracks[0].bars[0][0][0].dynamic = None;
    s.tracks[0].bars[0][0][3].notes[0].f = 9;
    s.bars[0].tempo = Some(96.5);
    let p = project(&s).unwrap();
    assert_ne!(p, s);
    assert_eq!(p.tracks[0].color, "#3f8fb5");
    assert_eq!(p.tracks[0].volume, 81);
    assert_eq!(p.tracks[0].bars[0][0][0].dynamic.as_deref(), Some("f"), "the first note of a track reads as the file's default dynamic");
    assert_eq!(p.tracks[0].bars[0][0][3].notes[0].f, 7, "a tie sounds the fret it is tied to");
    assert_eq!(p.bars[0].tempo, Some(97.0));
    assert_eq!(project(&p).unwrap(), p, "projecting twice changes nothing");
    let c = prepare(&Gp5Writer, &s).unwrap();
    assert_eq!(c.reread, p);
    assert_eq!(Gp5Writer.expected(&s), p);
}

#[test]
fn a_run_of_ending_bars_is_written_once_and_read_back_whole() {
    let mut s = song();
    // bars 1 and 2 share ending 1, the repeat sign closes bar 2, bar 3 is ending 2
    s.bars[1].repeat_end = None;
    s.bars[1].ending = vec![1];
    s.bars[2].repeat_end = Some(2);
    s.bars[2].ending = vec![1];
    s.bars.push(fixture::bar([4, 4]));
    s.bars[3].ending = vec![2];
    s.bars[3].double = false;
    s.bars[3].sign = None;
    s.bars[3].key = 2;
    s.bars[4].key = 2;
    for t in &mut s.tracks {
        t.bars.push(vec![vec![]]);
    }
    let c = prepare(&Gp5Writer, &s).unwrap();
    assert_eq!(c.reread.bars[1].ending, vec![1]);
    assert_eq!(c.reread.bars[2].ending, vec![1]);
    assert_eq!(c.reread.bars[3].ending, vec![2]);
    assert_eq!(c.reread.bars[2].repeat_end, Some(2));
}

#[test]
fn an_ending_the_reader_cannot_extend_is_dropped_not_kept_wrong() {
    // two bars with ending 1 and no repeat sign after them: the file would mark only the first, so the second reads back unmarked
    let mut s = song();
    s.bars[1].repeat_end = None;
    s.bars[2].ending = vec![1];
    s.bars[1].ending = vec![1];
    let c = prepare(&Gp5Writer, &s).unwrap();
    assert_eq!(c.reread.bars[1].ending, vec![1]);
    assert!(c.reread.bars[2].ending.is_empty());
}

#[test]
fn text_is_kept_as_windows_1252_and_the_rest_becomes_a_question_mark() {
    let mut s = song();
    s.title = "Città €".into();
    s.artist = "日本".into();
    s.tracks[0].name = "Chitarra è".into();
    let c = prepare(&Gp5Writer, &s).unwrap();
    assert_eq!(c.reread.title, "Città €");
    assert_eq!(c.reread.artist, "??");
    assert_eq!(c.reread.tracks[0].name, "Chitarra è");
}

#[test]
fn a_song_the_format_cannot_hold_is_refused_with_a_reason() {
    let mut s = song();
    s.tracks[1].kind = "drums".into();
    assert!(Gp5Writer.serialize(&s).unwrap_err().contains("batteria"));
    let mut s = song();
    s.tracks[1].kind = "keys".into();
    assert!(Gp5Writer.serialize(&s).unwrap_err().contains("pianoforte"));
    let mut s = song();
    s.tracks[0].bars[0][0][0].d = 128;
    assert!(Gp5Writer.serialize(&s).unwrap_err().contains("durata"));
    let mut s = song();
    s.tracks[0].bars[0][0][1].tup = Some([7, 5]);
    assert!(Gp5Writer.serialize(&s).unwrap_err().contains("gruppo"));
    let mut s = song();
    s.tracks[0].bars[0][0][0].notes.push(note(0, 5));
    assert!(Gp5Writer.serialize(&s).unwrap_err().contains("stessa corda"));
    let mut s = song();
    s.tracks[0].bars[0][0][0].notes[0].s = 9;
    assert!(Gp5Writer.serialize(&s).unwrap_err().contains("corda"));
    let mut s = song();
    s.tracks[0].bars.pop();
    assert!(Gp5Writer.serialize(&s).unwrap_err().contains("battuta"));
    let empty = Song::default();
    assert!(Gp5Writer.serialize(&empty).is_err());
}

#[test]
fn many_tracks_get_distinct_mixer_slots_and_none_lands_on_a_drum_channel() {
    let mut s = song();
    let base = s.tracks[0].clone();
    s.tracks = (0..60).map(|i| fixture::track(&format!("T{i}"), "electric", &[64, 59, 55, 50, 45, 40], "#3f8fb5", base.bars.clone())).collect();
    let c = prepare(&Gp5Writer, &s).unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(c.reread.tracks.len(), 60);
    assert_eq!(c.reread.tracks[59].name, "T59");
    s.tracks.push(s.tracks[0].clone());
    assert!(Gp5Writer.serialize(&s).unwrap_err().contains("tracce"));
}

#[test]
fn pitched_kinds_come_back_as_the_same_kind() {
    let mut s = song();
    s.tracks[0].kind = "acoustic".into();
    let c = prepare(&Gp5Writer, &s).unwrap();
    assert_eq!(c.reread.tracks[0].kind, "acoustic");
    assert_eq!(c.reread.tracks[1].kind, "bass");
}

#[test]
fn a_song_without_dynamics_gets_the_default_on_its_first_note_only() {
    let mut s = song();
    for t in &mut s.tracks {
        for b in t.bars.iter_mut().flatten().flatten() {
            b.dynamic = None;
        }
    }
    let c = prepare(&Gp5Writer, &s).unwrap();
    let marks: Vec<_> = c.reread.tracks[0].bars.iter().flatten().flatten().filter(|b| b.dynamic.is_some()).collect();
    assert_eq!(marks.len(), 1);
    assert_eq!(marks[0].dynamic.as_deref(), Some("f"));
}

#[test]
fn a_dynamic_change_midway_is_kept() {
    let mut s = song();
    s.tracks[0].bars[1][0][1].dynamic = Some("pp".into());
    s.tracks[0].bars[3][0][0].dynamic = Some("fff".into());
    let c = prepare(&Gp5Writer, &s).unwrap();
    assert_eq!(c.reread.tracks[0].bars[1][0][1].dynamic.as_deref(), Some("pp"));
    assert_eq!(c.reread.tracks[0].bars[3][0][0].dynamic.as_deref(), Some("fff"));
}

#[test]
fn a_single_bar_single_track_song_writes() {
    let s = Song { title: "x".into(), bars: vec![fixture::bar([4, 4])], tracks: vec![track("T", "electric", &[64, 59, 55, 50, 45, 40], "#3f8fb5", vec![vec![vec![]]])], ..Default::default() };
    let mut want = s.clone();
    want.bars[0].tempo = Some(120.0);
    let c = prepare(&Gp5Writer, &s).unwrap();
    assert_eq!(c.reread, want);
    let _ = beat(4, vec![]);
}

fn round_trips(s: &Song) -> Song {
    let c = prepare(&Gp5Writer, s).unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(c.reread, project(s).unwrap());
    c.reread
}

#[test]
fn every_tuplet_slide_harmonic_hand_and_stroke_the_reader_knows_is_written() {
    let mut s = song();
    // one beat per variant on the first string, so no tie or string clash
    let variants: Vec<(Option<[u32; 2]>, Option<&str>, Option<&str>, Option<&str>, Option<&str>)> = vec![
        (Some([5, 4]), Some("legato"), Some("artificial"), Some("tap"), Some("up")),
        (Some([9, 8]), Some("out"), Some("tap"), Some("pop"), Some("down")),
        (Some([13, 8]), Some("in"), Some("pinch"), None, None),
        (Some([6, 4]), None, Some("semi"), None, None),
    ];
    let beats: Vec<_> = variants
        .iter()
        .map(|(tup, slide, harm, hand, stroke)| {
            let mut n = note(0, 2);
            n.slide = slide.map(Into::into);
            n.harmonic = harm.map(Into::into);
            let mut b = beat(16, vec![n]);
            b.tup = *tup;
            b.hand = hand.map(Into::into);
            b.stroke = stroke.map(Into::into);
            b
        })
        .collect();
    s.tracks[0].bars[0] = vec![beats.clone()];
    let back = round_trips(&s);
    for (a, b) in beats.iter().zip(&back.tracks[0].bars[0][0]) {
        assert_eq!((a.tup, &a.hand, &a.stroke), (b.tup, &b.hand, &b.stroke));
        assert_eq!((&a.notes[0].slide, &a.notes[0].harmonic), (&b.notes[0].slide, &b.notes[0].harmonic));
    }
}

#[test]
fn coda_and_segno_keep_their_bars_and_a_second_one_is_dropped() {
    let mut s = song();
    s.bars[1].sign = Some("segno".into());
    s.bars[2].sign = Some("coda".into());
    let back = round_trips(&s);
    assert_eq!(back.bars[1].sign.as_deref(), Some("segno"));
    assert_eq!(back.bars[2].sign.as_deref(), Some("coda"));
    assert_eq!(back.bars[3].sign, None, "only the first coda is kept");
}

#[test]
fn a_tempo_change_on_an_empty_bar_and_on_a_full_bar_are_both_kept() {
    let mut s = song();
    s.bars[2].tempo = Some(60.0);
    s.bars[3].tempo = Some(200.4);
    let back = round_trips(&s);
    assert_eq!((back.bars[1].tempo, back.bars[2].tempo, back.bars[3].tempo), (Some(90.0), Some(60.0), Some(200.0)));
    assert_eq!(back.bars[0].tempo, Some(120.0));
}

#[test]
fn a_bar_without_a_tempo_change_stays_without_one() {
    let mut s = song();
    s.bars[1].tempo = None;
    let back = round_trips(&s);
    assert_eq!(back.bars[1].tempo, None);
}

#[test]
fn mixer_values_are_kept_to_the_step_the_format_has() {
    let mut s = song();
    s.tracks[1].pan = 30;
    s.tracks[1].volume = 100;
    s.tracks[0].pan = -100;
    s.tracks[0].volume = 0;
    let back = round_trips(&s);
    assert_eq!((back.tracks[1].pan, back.tracks[1].volume), (25, 100));
    assert_eq!((back.tracks[0].pan, back.tracks[0].volume), (-100, 0));
}

#[test]
fn the_clef_follows_the_tuning_and_the_kind() {
    let mut s = song();
    s.tracks[0].strings = vec![47, 42, 38, 33];
    s.tracks[0].bars.iter_mut().flatten().flatten().for_each(|b| b.notes.retain(|n| n.s < 4));
    s.tracks[1].strings = vec![64, 59, 55, 50];
    assert_eq!(round_trips(&s).tracks.iter().map(|t| t.clef.as_str()).collect::<Vec<_>>(), ["F8", "F8"]);
}

#[test]
fn an_explicit_whole_rest_is_the_same_as_an_empty_voice() {
    let mut s = song();
    s.tracks[0].bars[2] = vec![vec![beat(1, vec![])]];
    let back = round_trips(&s);
    assert_eq!(back.tracks[0].bars[2], vec![Vec::<sashimi_formats::model::Beat>::new()]);
}
