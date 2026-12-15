use sashimi_formats::fsio::{WriteError, fingerprint};
use sashimi_formats::native::{save_score, unpack};
use std::fs;
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-save-{}-{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}
const SONG: &str = r#"{"title":"Prova","artist":"","bars":[],"tracks":[]}"#;

#[test]
fn save_creates_a_verified_score_and_reports_what_it_wrote() {
    let d = dir("new");
    let p = d.join("a.score");
    let saved = save_score(&p, None, SONG, &[], None).unwrap();
    let bytes = fs::read(&p).unwrap();
    assert_eq!(saved.fingerprint, fingerprint(&bytes));
    let doc = unpack(&bytes).unwrap();
    assert_eq!(doc.current, SONG);
    assert_eq!(doc.id, saved.identity);
    assert!(!saved.identity.is_empty());
}

#[test]
fn identity_is_kept_when_given_and_new_documents_get_distinct_ones() {
    let d = dir("identity");
    let a = save_score(&d.join("a.score"), Some("keep-me"), SONG, &[], None).unwrap();
    assert_eq!(a.identity, "keep-me");
    let b = save_score(&d.join("b.score"), None, SONG, &[], None).unwrap();
    let c = save_score(&d.join("c.score"), None, SONG, &[], None).unwrap();
    assert_ne!(b.identity, c.identity);
}

#[test]
fn saving_over_a_file_checks_the_fingerprint_last_seen() {
    let d = dir("expected");
    let p = d.join("a.score");
    let first = save_score(&p, None, SONG, &[], None).unwrap();
    let second = save_score(&p, Some(&first.identity), r#"{"title":"Due","artist":"","bars":[],"tracks":[]}"#, &[], Some(first.fingerprint)).unwrap();
    assert_ne!(first.fingerprint, second.fingerprint);
    // someone else changes the file; the next save with the old fingerprint must not overwrite it
    fs::write(&p, b"changed elsewhere").unwrap();
    let r = save_score(&p, Some(&first.identity), SONG, &[], Some(second.fingerprint));
    assert!(matches!(r, Err(WriteError::DestinationChanged)));
    assert_eq!(fs::read(&p).unwrap(), b"changed elsewhere");
}

#[test]
fn an_unreadable_current_state_is_never_written() {
    let d = dir("bad");
    let p = d.join("a.score");
    assert!(matches!(save_score(&p, None, "not json", &[], None), Err(WriteError::Verify(_))));
    assert!(!p.exists());
    let leftovers: Vec<_> = fs::read_dir(&d).unwrap().collect();
    assert!(leftovers.is_empty());
}
