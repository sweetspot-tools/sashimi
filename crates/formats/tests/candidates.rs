//! Candidates held between "build and check" and "place": the write the application reviews is the write it commits.

mod fixture;

use fixture::song;
use sashimi_formats::CancelToken;
use sashimi_formats::candidates::{CandidateStore, writer_for};
use sashimi_formats::fsio::{WriteError, fingerprint, to_hex};

fn dir(tag: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-cand-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}
fn live() -> CancelToken {
    CancelToken::new()
}

#[test]
fn a_writer_exists_only_for_a_family_the_manifest_says_writes() {
    assert!(writer_for("gp5", "5.10").is_some());
    for (f, v) in [("gp5", "5.00"), ("gp5", "6"), ("gpx", "6"), ("gp", "7"), ("score", "1"), ("", ""), ("nope", "1")] {
        assert!(writer_for(f, v).is_none(), "{f} {v}");
    }
}

#[test]
fn prepare_returns_what_the_file_would_read_back_as_and_touches_no_file() {
    let d = dir("prepare");
    let mut store = CandidateStore::default();
    let s = song();
    let info = store.prepare(&s, "gp5", "5.10", &live()).unwrap();
    assert_eq!(info.reread, s, "the fixture song is already in the form the writer keeps");
    assert_eq!(info.fingerprint.len(), 64);
    assert!(info.bytes > 0);
    assert!(!info.token.is_empty());
    assert_eq!(store.len(), 1);
    assert_eq!(std::fs::read_dir(&d).unwrap().count(), 0);
}

#[test]
fn what_the_writer_drops_shows_in_the_reread_song() {
    let mut s = song();
    s.tracks[0].bars[0][0][0].tremolo = Some(4);
    let mut store = CandidateStore::default();
    let info = store.prepare(&s, "gp5", "5.10", &live()).unwrap();
    assert_ne!(info.reread, s);
    assert_eq!(info.reread.tracks[0].bars[0][0][0].tremolo, None);
}

#[test]
fn commit_places_the_reviewed_bytes_and_a_token_is_used_once() {
    let d = dir("commit");
    let dest = d.join("out.gp5");
    let mut store = CandidateStore::default();
    let info = store.prepare(&song(), "gp5", "5.10", &live()).unwrap();
    let fp = store.commit(&info.token, &dest, None, &live()).unwrap();
    let on_disk = std::fs::read(&dest).unwrap();
    assert_eq!(to_hex(&fp), info.fingerprint);
    assert_eq!(to_hex(&fingerprint(&on_disk)), info.fingerprint, "the bytes placed are the bytes that were reviewed");
    assert_eq!(on_disk.len(), info.bytes);
    assert_eq!(store.len(), 0);
    let again = store.commit(&info.token, &dest, None, &live());
    assert!(matches!(again, Err(WriteError::Verify(m)) if m.contains("candidato")), "a token is spent once");
}

#[test]
fn a_changed_destination_is_not_overwritten() {
    let d = dir("changed");
    let dest = d.join("out.gp5");
    std::fs::write(&dest, b"someone else's work").unwrap();
    let mut store = CandidateStore::default();
    let info = store.prepare(&song(), "gp5", "5.10", &live()).unwrap();
    let r = store.commit(&info.token, &dest, Some(fingerprint(b"what I last saw")), &live());
    assert!(matches!(r, Err(WriteError::DestinationChanged)), "{r:?}");
    assert_eq!(std::fs::read(&dest).unwrap(), b"someone else's work");
    // the right fingerprint lets the same kind of write through
    let info = store.prepare(&song(), "gp5", "5.10", &live()).unwrap();
    store.commit(&info.token, &dest, Some(fingerprint(b"someone else's work")), &live()).unwrap();
}

#[test]
fn a_cancelled_commit_leaves_the_destination_and_no_temporary() {
    let d = dir("cancel");
    let dest = d.join("out.gp5");
    std::fs::write(&dest, b"before").unwrap();
    let mut store = CandidateStore::default();
    let info = store.prepare(&song(), "gp5", "5.10", &live()).unwrap();
    let t = CancelToken::new();
    t.cancel();
    assert!(matches!(store.commit(&info.token, &dest, None, &t), Err(WriteError::Cancelled)));
    assert_eq!(std::fs::read(&dest).unwrap(), b"before");
    assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1);
    assert!(store.prepare(&song(), "gp5", "5.10", &t).unwrap_err().contains("Annullato"));
}

#[test]
fn an_unknown_family_or_an_unwritable_song_is_refused_and_nothing_is_held() {
    let mut store = CandidateStore::default();
    assert!(store.prepare(&song(), "gpx", "6", &live()).unwrap_err().contains("scrittore"));
    assert!(store.prepare(&song(), "gp5", "5.00", &live()).is_err());
    let mut drums = song();
    drums.tracks[0].kind = "drums".into();
    assert!(store.prepare(&drums, "gp5", "5.10", &live()).is_err());
    assert_eq!(store.len(), 0);
}

#[test]
fn an_unknown_token_is_an_error_not_a_panic() {
    let d = dir("unknown");
    let mut store = CandidateStore::default();
    for t in ["", "nope", "0"] {
        assert!(store.commit(t, &d.join("x.gp5"), None, &live()).is_err());
    }
    assert!(!d.join("x.gp5").exists());
}

#[test]
fn the_store_is_bounded_and_forgets_the_oldest() {
    let d = dir("bound");
    let mut store = CandidateStore::default();
    let first = store.prepare(&song(), "gp5", "5.10", &live()).unwrap();
    let mut last = first.token.clone();
    for _ in 0..20 {
        last = store.prepare(&song(), "gp5", "5.10", &live()).unwrap().token;
    }
    assert!(store.len() <= 8, "{}", store.len());
    assert!(store.commit(&first.token, &d.join("a.gp5"), None, &live()).is_err(), "the oldest is gone");
    store.commit(&last, &d.join("b.gp5"), None, &live()).unwrap();
    // two prepares of the same song get different tokens
    let (a, b) = (store.prepare(&song(), "gp5", "5.10", &live()).unwrap(), store.prepare(&song(), "gp5", "5.10", &live()).unwrap());
    assert_ne!(a.token, b.token);
}

#[test]
fn opaque_blocks_travel_in_the_song_the_application_sends() {
    let o = sashimi_formats::open(&fixture::gp5_build("5.10", b"testo", [4, 4], &fixture::Blocks { subtitle: "Sotto", ..Default::default() })).unwrap();
    let mut s = o.song.clone();
    s.extra.insert("opaque".into(), serde_json::to_value(&o.opaque).unwrap());
    let mut store = CandidateStore::default();
    let info = store.prepare(&s, "gp5", "5.10", &live()).unwrap();
    let d = dir("opaque");
    store.commit(&info.token, &d.join("o.gp5"), None, &live()).unwrap();
    assert!(String::from_utf8_lossy(&std::fs::read(d.join("o.gp5")).unwrap()).contains("Sotto"));
}

#[test]
fn the_reread_lists_the_blocks_the_file_kept_so_the_comparison_can_tell_kept_from_dropped() {
    let o = sashimi_formats::open(&fixture::gp5_build("5.10", b"testo", [4, 4], &fixture::Blocks { subtitle: "Sotto", ..Default::default() })).unwrap();
    assert!(!o.opaque.is_empty());
    let mut s = o.song.clone();
    s.extra.insert("opaque".into(), serde_json::to_value(&o.opaque).unwrap());
    let info = CandidateStore::default().prepare(&s, "gp5", "5.10", &live()).unwrap();
    let list = info.reread.extra.get("opaque").and_then(|v| v.as_array()).expect("the reread lists the blocks it found");
    assert_eq!(list.len(), o.opaque.len());
    for (e, a) in list.iter().zip(&o.opaque) {
        assert_eq!(e["payload"], a.payload.as_str());
        assert_eq!(e["track"], a.track);
    }
    // without blocks the reread has no list
    assert!(CandidateStore::default().prepare(&song(), "gp5", "5.10", &live()).unwrap().reread.extra.get("opaque").is_none());
    // blocks that were not sent are not in the file: the reread says so by having none
    let mut bare = o.song.clone();
    bare.extra.remove("opaque");
    assert!(CandidateStore::default().prepare(&bare, "gp5", "5.10", &live()).unwrap().reread.extra.get("opaque").is_none());
}
