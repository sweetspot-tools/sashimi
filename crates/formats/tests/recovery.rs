use sashimi_formats::native::NativeDoc;
use sashimi_formats::quota::{Category, Candidate};
use sashimi_formats::recovery::{Policy, Ring};
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, UNIX_EPOCH};

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-rec-{}-{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&d);
    d
}
fn doc(n: u32) -> NativeDoc {
    NativeDoc::new("rec-1", format!(r#"{{"title":"v{n}","artist":"","bars":[],"tracks":[]}}"#))
}
fn at(secs: u64) -> std::time::SystemTime {
    UNIX_EPOCH + Duration::from_secs(secs)
}
const DAY: u64 = 24 * 3600;

#[test]
fn defaults_are_two_minutes_three_states_thirty_days() {
    let p = Policy::default();
    assert_eq!((p.interval_s, p.slots, p.retention_days), (120, 3, 30));
}

#[test]
fn keeps_three_rotating_states() {
    let mut ring = Ring::open(&dir("rotate"), Policy::default()).unwrap();
    for i in 1..=4 {
        ring.capture(&doc(i), at(1000 + u64::from(i))).unwrap();
    }
    let pending = ring.pending(at(2000));
    assert_eq!(pending.len(), 3);
    // newest first, and the oldest of the four is gone
    let titles: Vec<String> = pending.iter().map(|s| ring.load(s).unwrap().current).collect();
    assert!(titles[0].contains("v4") && titles[1].contains("v3") && titles[2].contains("v2"));
}

#[test]
fn entries_survive_until_closure_after_clean_save() {
    let mut ring = Ring::open(&dir("closure"), Policy::default()).unwrap();
    ring.capture(&doc(1), at(1000)).unwrap();
    ring.on_verified_save().unwrap();
    assert_eq!(ring.pending(at(1001)).len(), 1, "a clean save alone keeps the states: a crash before closure must still find them");
    ring.on_closure().unwrap();
    assert!(ring.pending(at(1002)).is_empty());
}

#[test]
fn closure_before_the_save_deletes_nothing_until_the_save() {
    let mut ring = Ring::open(&dir("order"), Policy::default()).unwrap();
    ring.capture(&doc(1), at(1000)).unwrap();
    ring.on_closure().unwrap();
    assert_eq!(ring.pending(at(1001)).len(), 1, "closing with unsaved work keeps the states");
    ring.on_verified_save().unwrap();
    assert!(ring.pending(at(1002)).is_empty());
}

#[test]
fn new_work_after_a_save_protects_the_states_again() {
    let mut ring = Ring::open(&dir("again"), Policy::default()).unwrap();
    ring.capture(&doc(1), at(1000)).unwrap();
    ring.on_verified_save().unwrap();
    ring.capture(&doc(2), at(1200)).unwrap();
    ring.on_closure().unwrap();
    assert_eq!(ring.pending(at(1300)).len(), 2, "a capture after the save means unsaved work: closure alone must not delete it");
}

#[test]
fn leftovers_are_offered_on_reopen() {
    let d = dir("leftover");
    {
        let mut ring = Ring::open(&d, Policy::default()).unwrap();
        ring.capture(&doc(1), at(1000)).unwrap();
        ring.capture(&doc(2), at(1200)).unwrap();
    } // abnormal termination: no save, no closure
    let ring = Ring::open(&d, Policy::default()).unwrap();
    let pending = ring.pending(at(5000));
    assert_eq!(pending.len(), 2);
    assert!(pending[0].captured > pending[1].captured);
    assert!(ring.load(&pending[0]).unwrap().current.contains("v2"));
}

#[test]
fn purge_after_30_days_only() {
    let mut ring = Ring::open(&dir("purge"), Policy::default()).unwrap();
    ring.capture(&doc(1), at(1000)).unwrap();
    assert_eq!(ring.purge_expired(at(1000 + 29 * DAY)), 0);
    assert_eq!(ring.pending(at(1000 + 29 * DAY)).len(), 1);
    assert_eq!(ring.purge_expired(at(1000 + 31 * DAY)), 1);
    assert!(ring.pending(at(1000 + 31 * DAY)).is_empty());
}

#[test]
fn recovery_is_never_a_revision() {
    let d = dir("norevision");
    let mut ring = Ring::open(&d, Policy::default()).unwrap();
    ring.capture(&doc(1), at(1000)).unwrap();
    // recovery states are not documents: their files cannot be mistaken for `.score` files or history entries
    let names: Vec<String> = fs::read_dir(&d).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert!(names.iter().all(|n| n.ends_with(".recovery")), "{names:?}");
}

#[test]
fn slots_count_as_use_but_are_never_eviction_candidates() {
    let mut ring = Ring::open(&dir("quota"), Policy::default()).unwrap();
    ring.capture(&doc(1), at(1000)).unwrap();
    let list: Vec<Candidate> = ring.candidates(at(1001));
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].category, Category::Recovery);
    assert!(list[0].size > 0);
    assert!(sashimi_formats::quota::plan_eviction(&list, 1).is_empty());
}

#[test]
fn scan_lists_leftovers_of_every_document_newest_first() {
    use sashimi_formats::recovery::{dir_for, discard, scan};
    let root = dir("scan");
    {
        let mut a = Ring::open(&dir_for(&root, "path:/m/a.gp5"), Policy::default()).unwrap();
        a.capture(&doc(1), at(1000)).unwrap();
        a.capture(&doc(2), at(1100)).unwrap();
        let mut b = Ring::open(&dir_for(&root, "untitled:xyz"), Policy::default()).unwrap();
        b.capture(&doc(3), at(2000)).unwrap();
    }
    let found = scan(&root, Policy::default(), at(3000));
    // one entry per document: its newest state, newest document first
    assert_eq!(found.len(), 2);
    assert_eq!(found[0].title, "v3");
    assert_eq!(found[1].title, "v2");
    assert_eq!(found[1].states, 2);
    assert!(found[0].captured_secs > found[1].captured_secs);
    // discarding one document leaves the other
    discard(&root, &found[0].dir).unwrap();
    assert_eq!(scan(&root, Policy::default(), at(3000)).len(), 1);
    // a name that escapes the root is refused
    assert!(discard(&root, "../elsewhere").is_err());
    assert!(scan(&dir("scan-missing"), Policy::default(), at(3000)).is_empty());
}

#[test]
fn two_launches_never_share_a_ring_for_one_document() {
    use sashimi_formats::recovery::scoped_key;
    let root = dir("launches");
    let (a, b) = (scoped_key("launch-a", "id:doc"), scoped_key("launch-b", "id:doc"));
    assert_ne!(sashimi_formats::recovery::dir_for(&root, &a), sashimi_formats::recovery::dir_for(&root, &b));
    let mut one = Ring::open(&sashimi_formats::recovery::dir_for(&root, &a), Policy::default()).unwrap();
    let mut two = Ring::open(&sashimi_formats::recovery::dir_for(&root, &b), Policy::default()).unwrap();
    one.capture(&doc(1), at(0)).unwrap();
    two.capture(&doc(2), at(10)).unwrap();
    one.on_verified_save().unwrap();
    one.on_closure().unwrap();
    assert_eq!(two.pending(at(20)).len(), 1, "closing one window leaves the other's states alone");
}

#[test]
fn a_ring_opened_again_after_closure_does_not_remember_the_closure() {
    let d = dir("reopen");
    let mut ring = Ring::open(&d, Policy::default()).unwrap();
    ring.capture(&doc(1), at(0)).unwrap();
    ring.on_closure().unwrap();
    drop(ring);
    // the document is opened again: its ring is made anew, so a save alone does not delete states of a document that is open
    let mut again = Ring::open(&d, Policy::default()).unwrap();
    again.on_verified_save().unwrap();
    assert_eq!(again.pending(at(10)).len(), 1);
}

