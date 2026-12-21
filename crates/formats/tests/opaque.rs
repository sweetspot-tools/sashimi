//! Data in a gp5 file that Sashimi does not model is kept as raw bytes, bound to the bars it came from, and a write to the same family
//! puts it back. Nothing is copied to another family, and nothing invalid is copied.

mod fixture;

use fixture::{Blocks, gp5_build, gp5_minimal, song};
use sashimi_formats::gp5_write::Gp5Writer;
use sashimi_formats::model::Song;
use sashimi_formats::transaction::{Writer, prepare};
use serde_json::json;

fn blocks() -> Blocks {
    Blocks { subtitle: "Sottotitolo", notice: "Nota dell'autore", album: "Album", master: 7, page_text: "Intestazione", instrument: 9, instrument_name: "Strumento RSE", ..Default::default() }
}
fn opened(b: &Blocks) -> sashimi_formats::model::Opened {
    sashimi_formats::open(&gp5_build("5.10", b"testo cantato", [4, 4], b)).unwrap()
}

#[test]
fn unread_gp5_blocks_are_kept_as_opaque() {
    let bytes = gp5_build("5.10", b"testo cantato", [4, 4], &blocks());
    let o = sashimi_formats::open(&bytes).unwrap();
    let kinds: Vec<u8> = o.opaque.iter().map(|e| sashimi_formats::b64_for_tests::decode(&e.payload).unwrap()[0]).collect();
    assert_eq!(kinds, [1, 2, 3, 4, 5], "subtitle, metadata, lyrics, page, instrument");
    let total: usize = o.opaque.iter().map(|e| sashimi_formats::b64_for_tests::decode(&e.payload).unwrap().len()).sum();
    assert!(total > 0 && total < bytes.len(), "kept {total} of {} bytes", bytes.len());
    for e in &o.opaque {
        assert_eq!((e.source.as_str(), e.bar, e.valid, e.bar_hash.as_str()), ("gp5@5.10", 0, true, ""));
    }
    assert!(o.opaque.iter().any(|e| sashimi_formats::b64_for_tests::decode(&e.payload).unwrap().windows(13).any(|w| w == b"testo cantato")));
}

#[test]
fn a_file_with_nothing_unmodelled_keeps_nothing() {
    assert!(sashimi_formats::open(&gp5_minimal(b"")).unwrap().opaque.is_empty());
}

#[test]
fn the_loaded_document_carries_them_to_the_interface() {
    let bytes = gp5_build("5.10", b"x", [4, 4], &blocks());
    let l = sashimi_formats::read(&bytes).unwrap();
    assert_eq!(l.opaque.len(), 5);
    let json = serde_json::to_value(&l).unwrap();
    assert_eq!(json["opaque"][0]["source"], "gp5@5.10");
    assert_eq!(json["opaque"][0]["barHash"], "");
}

/// The song as the interface sends it to be written: the model plus the opaque list it holds, in the song's extra fields.
fn sent(o: &sashimi_formats::model::Opened) -> Song {
    let mut s = o.song.clone();
    s.extra.insert("opaque".into(), serde_json::to_value(&o.opaque).unwrap());
    s
}

#[test]
fn a_same_family_write_puts_the_blocks_back() {
    let o = opened(&blocks());
    let written = Gp5Writer.serialize(&sent(&o)).unwrap();
    let back = sashimi_formats::open(&written).unwrap();
    assert_eq!(back.opaque, o.opaque, "every block comes back byte for byte");
    let text = String::from_utf8_lossy(&written);
    for t in ["Sottotitolo", "Nota dell'autore", "Album", "Intestazione", "Strumento RSE", "testo cantato"] {
        assert!(text.contains(t), "{t}");
    }
    assert_eq!(back.song, Gp5Writer.expected(&sent(&o)));
}

#[test]
fn without_the_blocks_the_write_has_the_defaults() {
    let o = opened(&blocks());
    let written = Gp5Writer.serialize(&o.song).unwrap();
    assert!(sashimi_formats::open(&written).unwrap().opaque.is_empty());
    assert!(!String::from_utf8_lossy(&written).contains("Sottotitolo"));
}

#[test]
fn an_invalidated_block_is_not_written() {
    let o = opened(&blocks());
    let mut s = sent(&o);
    let list = s.extra.get_mut("opaque").unwrap().as_array_mut().unwrap();
    for e in list.iter_mut() {
        if e["payload"] != json!(null) && sashimi_formats::b64_for_tests::decode(e["payload"].as_str().unwrap()).unwrap()[0] == 3 {
            e["valid"] = json!(false);
        }
    }
    let back = sashimi_formats::open(&Gp5Writer.serialize(&s).unwrap()).unwrap();
    let kinds: Vec<u8> = back.opaque.iter().map(|e| sashimi_formats::b64_for_tests::decode(&e.payload).unwrap()[0]).collect();
    assert_eq!(kinds, [1, 2, 4, 5], "the lyrics are gone, the rest stays");
    assert!(!String::from_utf8_lossy(&Gp5Writer.serialize(&s).unwrap()).contains("testo cantato"));
}

#[test]
fn another_family_or_major_version_is_never_copied() {
    for source in ["gpx@6", "gp@7", "score@1", "gp5@6.0", "gp5", "", "gpx@5.10", "score@5.0", "gp@5"] {
        let o = opened(&blocks());
        let mut s = sent(&o);
        for e in s.extra.get_mut("opaque").unwrap().as_array_mut().unwrap() {
            e["source"] = json!(source);
        }
        let written = Gp5Writer.serialize(&s).unwrap();
        assert!(sashimi_formats::open(&written).unwrap().opaque.is_empty(), "{source}");
    }
}

#[test]
fn a_block_that_moved_with_its_bar_is_still_written() {
    // song-level and track-level blocks live at fixed places in the file: inserting a bar before bar 0 moves their anchor, not them
    let o = opened(&blocks());
    let mut s = sent(&o);
    for e in s.extra.get_mut("opaque").unwrap().as_array_mut().unwrap() {
        e["bar"] = json!(2);
    }
    let back = sashimi_formats::open(&Gp5Writer.serialize(&s).unwrap()).unwrap();
    assert_eq!(back.opaque.len(), o.opaque.len());
    for (a, b) in back.opaque.iter().zip(&o.opaque) {
        assert_eq!((&a.payload, a.track), (&b.payload, b.track));
    }
}

#[test]
fn two_blocks_of_one_kind_for_one_track_write_one() {
    let o = opened(&blocks());
    let mut s = sent(&o);
    let list = s.extra.get_mut("opaque").unwrap().as_array_mut().unwrap();
    let copy = list.clone();
    list.extend(copy);
    let back = sashimi_formats::open(&Gp5Writer.serialize(&s).unwrap()).unwrap();
    assert_eq!(back.opaque, o.opaque);
}

#[test]
fn damaged_payloads_are_ignored_not_trusted() {
    let o = opened(&blocks());
    for bad in [json!("not base64!"), json!(""), json!("AQ=="), json!(7)] {
        let mut s = sent(&o);
        for e in s.extra.get_mut("opaque").unwrap().as_array_mut().unwrap() {
            e["payload"] = bad.clone();
        }
        let written = Gp5Writer.serialize(&s).unwrap_or_else(|e| panic!("{e}"));
        assert!(sashimi_formats::open(&written).unwrap().opaque.is_empty(), "{bad}");
    }
}

#[test]
fn the_instrument_block_follows_its_track() {
    // two tracks: only the second has instrument data, and it must come back on the second
    let mut s = song();
    let mut o = sashimi_formats::open(&Gp5Writer.serialize(&s).unwrap()).unwrap();
    assert!(o.opaque.is_empty());
    // 49 bytes then two empty strings, with a marker byte at the front
    let mut body = vec![0u8; 49];
    body[0] = 3;
    for _ in 0..2 {
        body.extend_from_slice(&[1, 0, 0, 0, 0]);
    }
    let mut payload = vec![5u8];
    payload.extend_from_slice(&body);
    let entry = json!({ "source": "gp5@5.10", "track": 1, "bar": 0, "barHash": "", "payload": sashimi_formats::b64_for_tests::encode(&payload), "valid": true });
    s.extra.insert("opaque".into(), json!([entry]));
    let written = Gp5Writer.serialize(&s).unwrap();
    o = sashimi_formats::open(&written).unwrap();
    assert_eq!(o.opaque.len(), 1);
    assert_eq!(o.opaque[0].track, 1);
    let c = prepare(&Gp5Writer, &s).unwrap();
    assert_eq!(c.reread, Gp5Writer.expected(&s));
}

#[test]
fn a_future_minor_version_keeps_nothing() {
    let o = sashimi_formats::open(&gp5_build("5.20", b"testo", [4, 4], &blocks())).unwrap();
    assert!(matches!(o.level, sashimi_formats::model::Level::Recovery));
    assert!(o.opaque.is_empty(), "a version this crate does not know cannot vouch for where its blocks start and end");
}
