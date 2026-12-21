//! The cache of opened documents and the cancellation of long operations.

mod fixture;

use fixture::{gp5_minimal, song};
use sashimi_formats::cache::{Cache, CacheKey};
use sashimi_formats::gp5_write::Gp5Writer;
use sashimi_formats::limits::{Budget, Limits};
use sashimi_formats::model::Opened;
use sashimi_formats::model::Song;
use sashimi_formats::transaction::{Writer, commit_prepared_cancellable, prepare_cancellable};
use sashimi_formats::{CancelToken, open_budget, open_cancellable};
use std::io::Write;

fn key(n: usize) -> CacheKey {
    CacheKey { fingerprint: format!("fp{n}"), adapter: "sashimi.gp5".into(), adapter_version: "0.1.0".into(), schema: 1, options: String::new() }
}
fn doc() -> Opened {
    sashimi_formats::open(&gp5_minimal(b"")).unwrap()
}
fn zip_gp() -> Vec<u8> {
    let mut out = Vec::new();
    {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(&mut out));
        z.start_file("Content/score.gpif", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(b"<GPIF><Score><Title>T</Title><Artist>A</Artist></Score><MasterTrack><Tracks>0</Tracks></MasterTrack><Tracks><Track id=\"0\"><Name>T0</Name></Track></Tracks><MasterBars><MasterBar><Time>4/4</Time><Bars>0</Bars></MasterBar></MasterBars><Bars><Bar id=\"0\"><Voices>0 -1 -1 -1</Voices></Bar></Bars><Voices><Voice id=\"0\"><Beats>0</Beats></Voice></Voices><Beats><Beat id=\"0\"><Rhythm ref=\"0\"/><Notes>0</Notes></Beat></Beats><Notes><Note id=\"0\"><Properties><Property name=\"String\"><String>0</String></Property><Property name=\"Fret\"><Fret>3</Fret></Property></Properties></Note></Notes><Rhythms><Rhythm id=\"0\"><NoteValue>Quarter</NoteValue></Rhythm></Rhythms></GPIF>").unwrap();
        z.finish().unwrap();
    }
    out
}

#[test]
fn key_changes_with_adapter_version() {
    let a = key(1);
    let b = CacheKey { adapter_version: "0.2.0".into(), ..a.clone() };
    assert_ne!(a, b);
    let mut c = Cache::default();
    c.put(a.clone(), doc());
    assert!(c.get(&a, "fp1").is_some());
    assert!(c.get(&b, "fp1").is_none(), "another adapter version is another entry");
}

#[test]
fn every_part_of_the_key_separates_entries() {
    let a = key(1);
    let variants = [
        CacheKey { fingerprint: "other".into(), ..a.clone() },
        CacheKey { adapter: "sashimi.gpx".into(), ..a.clone() },
        CacheKey { schema: 2, ..a.clone() },
        CacheKey { options: "recovery".into(), ..a.clone() },
    ];
    let mut c = Cache::default();
    c.put(a.clone(), doc());
    for v in &variants {
        assert!(c.get(v, &v.fingerprint).is_none(), "{v:?}");
    }
    assert!(c.get(&a, "fp1").is_some());
}

#[test]
fn hit_revalidates_fingerprint() {
    let mut c = Cache::default();
    let d = doc();
    c.put(key(1), d.clone());
    let hit = c.get(&key(1), "fp1").unwrap();
    assert_eq!((hit.format, hit.song), (d.format.clone(), d.song.clone()));
    assert!(c.get(&key(1), "other").is_none(), "the file changed since it was cached");
    assert!(c.get(&key(2), "fp2").is_none());
}

#[test]
fn cache_is_bounded() {
    let mut c = Cache::default();
    for n in 0..1000 {
        c.put(key(n), doc());
    }
    assert!(c.len() <= 64, "{}", c.len());
    assert!(c.len() > 0);
    assert!(c.get(&key(999), "fp999").is_some(), "the newest stays");
    assert!(c.get(&key(0), "fp0").is_none(), "the oldest went first");
}

#[test]
fn the_byte_budget_bounds_it_too() {
    let one = Cache::size_of(&doc());
    assert!(one > 0);
    let mut c = Cache::with_limits(64, one * 3);
    for n in 0..10 {
        c.put(key(n), doc());
    }
    assert_eq!(c.len(), 3);
    assert!(c.bytes() <= one * 3);
    // a document larger than the whole budget is not kept, and does not evict what is there
    let mut small = Cache::with_limits(64, one - 1);
    small.put(key(1), doc());
    assert_eq!(small.len(), 0);
    let mut c = Cache::with_limits(64, one * 2);
    c.put(key(1), doc());
    let mut big = doc();
    big.song.title = "x".repeat(one * 3);
    c.put(key(2), big);
    assert!(c.get(&key(1), "fp1").is_some());
    assert_eq!(c.len(), 1);
}

#[test]
fn putting_the_same_key_replaces_without_growing() {
    let mut c = Cache::default();
    c.put(key(1), doc());
    let mut d = doc();
    d.song.title = "Un titolo molto più lungo del precedente, per cambiare la misura".into();
    let size = Cache::size_of(&d);
    assert_ne!(size, c.bytes());
    c.put(key(1), d);
    assert_eq!(c.len(), 1);
    assert_eq!(c.bytes(), size, "the old size is given back");
    assert!(c.get(&key(1), "fp1").unwrap().song.title.starts_with("Un titolo molto"));
    c.clear();
    assert_eq!((c.len(), c.bytes()), (0, 0));
}

#[test]
fn cancel_before_start_returns_annullato() {
    let t = CancelToken::new();
    t.cancel();
    assert!(t.is_cancelled());
    for bytes in [gp5_minimal(b""), zip_gp()] {
        let e = open_cancellable(&bytes, &Limits::default(), &t).unwrap_err();
        assert!(e.contains("Annullato"), "{e}");
    }
    let live = CancelToken::new();
    assert!(open_cancellable(&gp5_minimal(b""), &Limits::default(), &live).is_ok());
    assert!(!live.is_cancelled());
}

#[test]
fn a_token_cancelled_before_start_wins_over_every_other_error() {
    let t = CancelToken::new();
    t.cancel();
    assert_eq!(open_cancellable(b"not a score at all", &Limits::default(), &t).unwrap_err(), "Annullato.");
    assert_eq!(open_cancellable(&[], &Limits::default(), &t).unwrap_err(), "Annullato.");
}

#[test]
fn a_clone_of_the_token_cancels_the_original() {
    let t = CancelToken::new();
    let c = t.clone();
    c.cancel();
    assert!(t.is_cancelled());
}

#[test]
fn the_parsers_look_at_the_token_while_they_read() {
    // `open_budget` has no check at the door: only the parsers' own checks, at each bar and track, can stop it
    for (name, bytes) in [("gp5", gp5_minimal(b"")), ("gp", zip_gp())] {
        let t = CancelToken::new();
        t.cancel();
        let budget = Budget::with_cancel(&Limits::default(), t);
        let e = open_budget(&bytes, &budget).unwrap_err();
        assert!(e.contains("Annullato"), "{name}: {e}");
        assert!(open_budget(&bytes, &Budget::new(&Limits::default())).is_ok(), "{name}");
    }
}

#[test]
fn the_deadline_message_is_still_the_deadline_message() {
    let limits = Limits { deadline: std::time::Duration::ZERO, ..Limits::default() };
    let e = open_cancellable(&gp5_minimal(b""), &limits, &CancelToken::new()).unwrap_err();
    assert!(e.contains("tempo"), "{e}");
}

fn dir(tag: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-cache-{tag}-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d
}
fn leftovers(d: &std::path::Path) -> Vec<String> {
    std::fs::read_dir(d).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".tmp")).collect()
}

#[test]
fn cancel_leaves_no_partial_document() {
    let d = dir("write");
    let dest = d.join("out.gp5");
    std::fs::write(&dest, b"the previous file").unwrap();
    let s = song();
    let t = CancelToken::new();
    t.cancel();
    // cancelled before the first stage
    let e = prepare_cancellable(&Gp5Writer, &s, &t).unwrap_err();
    assert!(e.contains("Annullato"), "{e}");
    // cancelled between preparing and replacing
    let c = prepare_cancellable(&Gp5Writer, &s, &CancelToken::new()).unwrap();
    let r = commit_prepared_cancellable(&c, &Gp5Writer, &dest, None, &t);
    assert!(matches!(r, Err(sashimi_formats::fsio::WriteError::Cancelled)), "{r:?}");
    assert_eq!(std::fs::read(&dest).unwrap(), b"the previous file", "the destination is untouched");
    assert!(leftovers(&d).is_empty(), "{:?}", leftovers(&d));
    // not cancelled: it writes
    commit_prepared_cancellable(&c, &Gp5Writer, &dest, None, &CancelToken::new()).unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), c.bytes);
    assert!(leftovers(&d).is_empty());
}

#[test]
fn a_cancel_that_arrives_after_the_replace_changes_nothing() {
    let d = dir("late");
    let dest = d.join("late.gp5");
    let c = prepare_cancellable(&Gp5Writer, &song(), &CancelToken::new()).unwrap();
    let t = CancelToken::new();
    commit_prepared_cancellable(&c, &Gp5Writer, &dest, None, &t).unwrap();
    t.cancel();
    assert_eq!(std::fs::read(&dest).unwrap(), c.bytes);
}

#[test]
fn a_cancelled_error_reads_as_annullato() {
    assert!(sashimi_formats::fsio::WriteError::Cancelled.to_string().contains("Annullato"));
}

/// A writer that asks to cancel from inside one stage, and records which stages ran.
struct Probe<'a> {
    at: &'a str,
    token: CancelToken,
    ran: std::cell::RefCell<Vec<&'static str>>,
}
impl Probe<'_> {
    fn stage(&self, name: &'static str) {
        self.ran.borrow_mut().push(name);
        if self.at == name {
            self.token.cancel();
        }
    }
}
impl Writer for Probe<'_> {
    fn serialize(&self, song: &Song) -> sashimi_formats::Result<Vec<u8>> {
        self.stage("serialize");
        Gp5Writer.serialize(song)
    }
    fn reread(&self, bytes: &[u8]) -> sashimi_formats::Result<Song> {
        self.stage("reread");
        Gp5Writer.reread(bytes)
    }
    fn expected(&self, song: &Song) -> Song {
        Gp5Writer.expected(song)
    }
    fn validate(&self, r: &Song) -> sashimi_formats::Result<()> {
        self.stage("validate");
        Gp5Writer.validate(r)
    }
}

#[test]
fn every_stage_boundary_is_a_cancel_point() {
    let s = song();
    // asked during a stage: the next stage does not start
    for (at, ran) in [("serialize", vec!["serialize"]), ("reread", vec!["serialize", "reread"]), ("validate", vec!["serialize", "reread", "validate"])] {
        let p = Probe { at, token: CancelToken::new(), ran: Default::default() };
        let e = prepare_cancellable(&p, &s, &p.token).unwrap_err();
        assert_eq!(e, "Annullato.", "{at}");
        assert_eq!(*p.ran.borrow(), ran, "{at}");
    }
    // asked before anything: nothing runs
    let p = Probe { at: "", token: CancelToken::new(), ran: Default::default() };
    p.token.cancel();
    assert!(prepare_cancellable(&p, &s, &p.token).is_err());
    assert!(p.ran.borrow().is_empty());
    // never asked: all three run
    let p = Probe { at: "", token: CancelToken::new(), ran: Default::default() };
    prepare_cancellable(&p, &s, &p.token).unwrap();
    assert_eq!(*p.ran.borrow(), ["serialize", "reread", "validate"]);
}

#[test]
fn a_cancel_inside_the_verification_of_the_temporary_is_cancelled_not_a_failed_verify() {
    let d = dir("verify");
    let dest = d.join("v.gp5");
    std::fs::write(&dest, b"before").unwrap();
    let r = sashimi_formats::fsio::write_atomic(&dest, b"new", None, &|_| Err(sashimi_formats::CANCELLED.to_string()));
    assert!(matches!(r, Err(sashimi_formats::fsio::WriteError::Cancelled)), "{r:?}");
    let r = sashimi_formats::fsio::write_atomic(&dest, b"new", None, &|_| Err("altro".to_string()));
    assert!(matches!(r, Err(sashimi_formats::fsio::WriteError::Verify(m)) if m == "altro"));
    assert_eq!(std::fs::read(&dest).unwrap(), b"before");
    assert!(leftovers(&d).is_empty());
}

#[test]
fn a_second_read_of_the_same_bytes_comes_from_the_cache() {
    let bytes = gp5_minimal(b"");
    let mut c = Cache::default();
    let t = CancelToken::new();
    let first = sashimi_formats::read_cached(&bytes, &Limits::default(), &t, &mut c).unwrap();
    assert_eq!((c.len(), c.hits()), (1, 0));
    let second = sashimi_formats::read_cached(&bytes, &Limits::default(), &t, &mut c).unwrap();
    assert_eq!((c.len(), c.hits()), (1, 1), "the second read is a hit");
    assert_eq!(serde_json::to_value(&first).unwrap(), serde_json::to_value(&second).unwrap());
    // other bytes are another entry
    let other = sashimi_formats::read_cached(&fixture::gp5_with("5.10", b"", [3, 4]), &Limits::default(), &t, &mut c).unwrap();
    assert_eq!((c.len(), c.hits()), (2, 1));
    assert_ne!(serde_json::to_value(&other).unwrap(), serde_json::to_value(&first).unwrap());
}

#[test]
fn what_failed_or_was_cancelled_is_never_cached() {
    let mut c = Cache::default();
    assert!(sashimi_formats::read_cached(b"garbage", &Limits::default(), &CancelToken::new(), &mut c).is_err());
    let t = CancelToken::new();
    t.cancel();
    assert!(sashimi_formats::read_cached(&gp5_minimal(b""), &Limits::default(), &t, &mut c).is_err());
    assert_eq!(c.len(), 0);
}

#[test]
fn a_cancelled_token_stops_a_read_even_when_the_cache_has_it() {
    let bytes = gp5_minimal(b"");
    let mut c = Cache::default();
    sashimi_formats::read_cached(&bytes, &Limits::default(), &CancelToken::new(), &mut c).unwrap();
    let t = CancelToken::new();
    t.cancel();
    assert_eq!(sashimi_formats::read_cached(&bytes, &Limits::default(), &t, &mut c).unwrap_err(), "Annullato.");
}

#[test]
fn a_native_document_is_read_without_the_cache() {
    let d = dir("native");
    let p = d.join("n.score");
    let song = serde_json::to_string(&song()).unwrap();
    sashimi_formats::native::save_score(&p, None, &song, &[], None).unwrap();
    let bytes = std::fs::read(&p).unwrap();
    let mut c = Cache::default();
    sashimi_formats::read_cached(&bytes, &Limits::default(), &CancelToken::new(), &mut c).unwrap();
    assert_eq!(c.len(), 0);
}

#[test]
fn the_gp5_reader_looks_at_the_token_once_per_bar_and_track_of_the_body_too() {
    let bytes = gp5_minimal(b"");
    let budget = Budget::new(&Limits::default());
    let o = open_budget(&bytes, &budget).unwrap();
    let (bars, tracks) = (o.song.bars.len(), o.song.tracks.len());
    assert!(bars > 0 && tracks > 0);
    // the headers look once per bar and once per track; the body once for each bar of each track
    assert!(budget.checks() >= bars + tracks + bars * tracks, "{} checks for {bars} bars and {tracks} tracks", budget.checks());
}
