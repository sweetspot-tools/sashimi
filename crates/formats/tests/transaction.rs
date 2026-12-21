use sashimi_formats::Result;
use sashimi_formats::fsio::{WriteError, file_fingerprint, fingerprint};
use sashimi_formats::model::{Bar, Song};
use sashimi_formats::transaction::{Writer, commit};
use std::cell::RefCell;
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-tx-{}-{}", name, std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}
fn song(bars: usize) -> Song {
    Song { title: "Prova".into(), artist: String::new(), bars: (0..bars).map(|_| Bar { ts: [4, 4], ..Default::default() }).collect(), tracks: Vec::new(), ..Default::default() }
}

/// Writes "bars:N" and reads it back. Hooks let a test misbehave at each step.
struct Fake {
    reread_drops_a_bar: bool,
    touch_during_serialize: Option<PathBuf>,
    lossy: bool,
    fail_serialize: bool,
    steps: RefCell<Vec<&'static str>>,
}
impl Fake {
    fn new() -> Fake {
        Fake { reread_drops_a_bar: false, touch_during_serialize: None, lossy: false, fail_serialize: false, steps: RefCell::new(Vec::new()) }
    }
}
impl Writer for Fake {
    fn serialize(&self, s: &Song) -> Result<Vec<u8>> {
        self.steps.borrow_mut().push("serialize");
        if self.fail_serialize {
            return Err("il formato non può contenere questo brano".into());
        }
        if let Some(p) = &self.touch_during_serialize {
            std::fs::write(p, b"changed by someone else").unwrap();
        }
        Ok(format!("bars:{}", s.bars.len()).into_bytes())
    }
    fn reread(&self, bytes: &[u8]) -> Result<Song> {
        self.steps.borrow_mut().push("reread");
        let n: usize = std::str::from_utf8(bytes).map_err(|_| "no")?.strip_prefix("bars:").ok_or("no")?.parse().map_err(|_| "no")?;
        Ok(song(if self.reread_drops_a_bar { n.saturating_sub(1) } else { n }))
    }
    fn expected(&self, s: &Song) -> Song {
        // a writer that cannot hold the last bar says so, and the transaction checks against that
        if self.lossy { song(s.bars.len().saturating_sub(1)) } else { s.clone() }
    }
}

#[test]
fn reread_mismatch_aborts_and_keeps_destination() {
    let d = dir("mismatch");
    let dest = d.join("a.out");
    std::fs::write(&dest, b"old").unwrap();
    let mut w = Fake::new();
    w.reread_drops_a_bar = true;
    let err = commit(&w, &song(3), &dest, Some(fingerprint(b"old"))).unwrap_err();
    assert!(matches!(err, WriteError::Verify(_)), "{err}");
    assert_eq!(std::fs::read(&dest).unwrap(), b"old");
    assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1, "no temporary is left behind");
}

#[test]
fn source_fingerprint_changed_during_transaction_is_not_overwritten() {
    let d = dir("changed");
    let dest = d.join("a.out");
    std::fs::write(&dest, b"old").unwrap();
    let known = fingerprint(b"old");
    let mut w = Fake::new();
    w.touch_during_serialize = Some(dest.clone());
    let err = commit(&w, &song(3), &dest, Some(known)).unwrap_err();
    assert!(matches!(err, WriteError::DestinationChanged), "{err}");
    assert_eq!(std::fs::read(&dest).unwrap(), b"changed by someone else", "the other change survives");
}

#[test]
fn success_returns_fingerprint_of_final_destination() {
    let d = dir("ok");
    let dest = d.join("a.out");
    std::fs::write(&dest, b"old").unwrap();
    let w = Fake::new();
    let fp = commit(&w, &song(3), &dest, Some(fingerprint(b"old"))).unwrap();
    assert_eq!(Some(fp), file_fingerprint(&dest).unwrap());
    assert_eq!(std::fs::read(&dest).unwrap(), b"bars:3");
    // the candidate is read back once, and the file on disk once more before it replaces anything
    assert_eq!(*w.steps.borrow(), ["serialize", "reread", "reread"]);
}

#[test]
fn a_new_file_is_written_without_an_expected_fingerprint() {
    let d = dir("new");
    let dest = d.join("nuovo.out");
    commit(&Fake::new(), &song(2), &dest, None).unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), b"bars:2");
}

#[test]
fn a_lossy_writer_is_checked_against_what_it_declares() {
    let d = dir("lossy");
    let dest = d.join("a.out");
    let mut w = Fake::new();
    w.lossy = true;
    // serialize keeps three bars, the writer declares it keeps two: the transaction refuses a mismatch with that declaration
    assert!(matches!(commit(&w, &song(3), &dest, None), Err(WriteError::Verify(_))));
    assert!(!dest.exists());
}

#[test]
fn a_serialize_failure_writes_nothing() {
    let d = dir("fail");
    let dest = d.join("a.out");
    std::fs::write(&dest, b"old").unwrap();
    let mut w = Fake::new();
    w.fail_serialize = true;
    let err = commit(&w, &song(3), &dest, None).unwrap_err();
    assert!(err.to_string().contains("non può contenere"), "{err}");
    assert_eq!(std::fs::read(&dest).unwrap(), b"old");
}
