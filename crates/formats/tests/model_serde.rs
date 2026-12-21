//! The interchange model both reads and writes: a song survives JSON unchanged, and fields only Sashimi's own model knows ride along untouched.

mod fixture;

use sashimi_formats::model::{Bar, Beat, Note, Song, Track};
use serde_json::json;

fn rich() -> Song {
    let note = |s, f| Note { s, f, ..Default::default() };
    let accented = Note { accent: Some("heavy".into()), slide: Some("shift".into()), harmonic: Some("natural".into()), bend: Some(4), tie: true, ..note(1, 5) };
    let beat = |notes: Vec<Note>| Beat { d: 8, notes, ..Default::default() };
    let tuplet = Beat { d: 8, tup: Some([3, 2]), notes: vec![note(0, 3)], dynamic: Some("mf".into()), stroke: Some("down".into()), hairpin: Some("cresc".into()), text: Some("ciao".into()), ..Default::default() };
    let bars = vec![
        Bar { ts: [4, 4], key: 0, tempo: Some(96.5), repeat_start: true, section: Some("A".into()), ..Default::default() },
        Bar { ts: [4, 4], key: 0, repeat_end: Some(2), ending: vec![1], ..Default::default() },
        Bar { ts: [3, 4], key: -2, ending: vec![2], double: true, sign: Some("coda".into()), ..Default::default() },
    ];
    let track = Track {
        name: "Chitarra".into(), kind: "electric".into(), strings: vec![64, 59, 55, 50, 45, 40], capo: 2, clef: "G8".into(), color: "#7b5cc4".into(), show: "both".into(),
        volume: 80, pan: -10, mute: false, solo: true, visible: true,
        bars: vec![vec![vec![beat(vec![accented, note(2, 0)]), tuplet]], vec![vec![beat(vec![note(0, 0)])]], vec![vec![]]],
        ..Default::default()
    };
    Song { title: "T".into(), artist: "A".into(), bars, tracks: vec![track], ..Default::default() }
}

#[test]
fn song_json_round_trip_is_identity() {
    let s = rich();
    let back: Song = serde_json::from_str(&serde_json::to_string(&s).unwrap()).unwrap();
    assert_eq!(back, s);
}

#[test]
fn an_opened_song_round_trips() {
    let o = sashimi_formats::open(&fixture::gp5_minimal(b"")).unwrap();
    let back: Song = serde_json::from_value(serde_json::to_value(&o.song).unwrap()).unwrap();
    assert_eq!(back, o.song);
}

#[test]
fn ts_only_fields_survive() {
    let raw = json!({
        "title": "T", "artist": "A", "comments": { "threads": [] },
        "bars": [{ "ts": [4, 4], "key": 0, "id": "b1", "link": "g1", "pickup": { "n": 1 }, "marker": "A" }],
        "tracks": [{
            "name": "C", "kind": "electric", "strings": [64], "capo": 0, "clef": "G", "color": "#fff", "show": "both", "volume": 80, "pan": 0,
            "mute": false, "solo": false, "visible": true, "id": "t1", "instrument": "x",
            "bars": [[[{ "d": 4, "id": "e1", "rest": false, "notes": [{ "s": 0, "f": 3, "flip": true, "id": "n1" }] }]]]
        }]
    });
    let s: Song = serde_json::from_value(raw.clone()).unwrap();
    assert_eq!(s.bars[0].extra["link"], "g1");
    assert_eq!(s.tracks[0].extra["instrument"], "x");
    assert_eq!(s.tracks[0].bars[0][0][0].notes[0].extra["flip"], true);
    assert_eq!(s.tracks[0].bars[0][0][0].extra["id"], "e1");
    assert_eq!(s.extra["comments"], json!({ "threads": [] }));
    assert_eq!(serde_json::to_value(&s).unwrap(), raw);
}

#[test]
fn extras_take_part_in_equality() {
    let mut a = rich();
    let b = rich();
    a.tracks[0].bars[0][0][0].notes[0].extra.insert("flip".into(), true.into());
    assert_ne!(a, b);
}

#[test]
fn a_value_outside_the_known_vocabulary_is_carried_not_rejected() {
    let raw = json!({ "s": 0, "f": 1, "accent": "future" });
    let n: Note = serde_json::from_value(raw.clone()).unwrap();
    assert_eq!(n.accent.as_deref(), Some("future"));
    assert_eq!(serde_json::to_value(&n).unwrap(), raw);
}

#[test]
fn absent_flags_are_false_and_stay_out_of_the_json() {
    let n: Note = serde_json::from_value(json!({ "s": 0, "f": 1 })).unwrap();
    assert!(!n.tie && !n.dead && !n.ghost);
    assert_eq!(serde_json::to_value(&n).unwrap(), json!({ "s": 0, "f": 1 }));
}

#[test]
fn json_keys_are_the_ones_the_interface_uses() {
    let s = rich();
    let v = serde_json::to_value(&s).unwrap();
    assert_eq!(v["bars"][0]["repeatStart"], true);
    assert_eq!(v["bars"][1]["repeatEnd"], 2);
    assert_eq!(v["tracks"][0]["bars"][0][0][1]["dyn"], "mf");
    let n = Note { let_ring: true, palm_mute: true, ..Default::default() };
    let v = serde_json::to_value(&n).unwrap();
    assert_eq!((v["letRing"].as_bool(), v["palmMute"].as_bool()), (Some(true), Some(true)));
}

#[test]
fn a_track_without_optional_parts_still_reads() {
    let t: Track = serde_json::from_value(json!({ "name": "x" })).unwrap();
    assert_eq!((t.name.as_str(), t.strings.len(), t.volume), ("x", 0, 0));
}
