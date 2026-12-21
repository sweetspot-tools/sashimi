//! The two-phase verified write: `prepare` builds and checks a candidate without touching any file, so the caller can show what would be lost;
//! `commit_prepared` replaces the destination only if nobody else changed it meanwhile.

use sashimi_formats::Result;
use sashimi_formats::fsio::{WriteError, fingerprint};
use sashimi_formats::model::{Bar, Song};
use sashimi_formats::transaction::{Writer, commit_prepared, prepare};
use std::cell::{Cell, RefCell};
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-write-{}-{}", name, std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}
fn song(bars: usize) -> Song {
    Song { title: "Prova".into(), bars: (0..bars).map(|_| Bar { ts: [4, 4], ..Default::default() }).collect(), ..Default::default() }
}

/// "bars:N" in, the same out. `keep` bars of the song survive a write; `declared` says whether the writer admits it.
struct Fake {
    keep: Option<usize>,
    declared: bool,
    truncate: bool,
    reread_calls: Cell<u32>,
    reread_fails_after: Option<u32>,
    reject: bool,
    second_read_differs: bool,
    steps: RefCell<Vec<&'static str>>,
}
impl Fake {
    fn new() -> Fake {
        Fake { keep: None, declared: true, truncate: false, reread_calls: Cell::new(0), reread_fails_after: None, reject: false, second_read_differs: false, steps: RefCell::new(Vec::new()) }
    }
}
impl Writer for Fake {
    fn serialize(&self, s: &Song) -> Result<Vec<u8>> {
        self.steps.borrow_mut().push("serialize");
        let n = self.keep.unwrap_or(s.bars.len()).min(s.bars.len());
        let mut b = format!("bars:{n}").into_bytes();
        if self.truncate {
            b.truncate(3);
        }
        Ok(b)
    }
    fn reread(&self, bytes: &[u8]) -> Result<Song> {
        self.steps.borrow_mut().push("reread");
        let call = self.reread_calls.get() + 1;
        self.reread_calls.set(call);
        if self.reread_fails_after.is_some_and(|n| call > n) {
            return Err("rilettura non riuscita".into());
        }
        let n: usize = std::str::from_utf8(bytes).map_err(|_| "no")?.strip_prefix("bars:").ok_or("il file è troncato")?.parse().map_err(|_| "no")?;
        Ok(song(if self.second_read_differs && call > 1 { n + 1 } else { n }))
    }
    fn expected(&self, s: &Song) -> Song {
        match self.keep {
            Some(k) if self.declared => song(k.min(s.bars.len())),
            _ => s.clone(),
        }
    }
    fn validate(&self, _reread: &Song) -> Result<()> {
        if self.reject { Err("il file riletto non è valido".into()) } else { Ok(()) }
    }
}

#[test]
fn corrupt_output_is_rejected() {
    let mut w = Fake::new();
    w.truncate = true;
    let err = prepare(&w, &song(3)).unwrap_err();
    assert!(err.contains("troncato") || err.contains("rilett"), "{err}");
}

#[test]
fn a_candidate_carries_what_the_file_would_read_back_as() {
    let w = Fake::new();
    let c = prepare(&w, &song(3)).unwrap();
    assert_eq!(c.bytes, b"bars:3");
    assert_eq!(c.reread, song(3));
    assert_eq!(c.fingerprint, fingerprint(b"bars:3"));
    assert_eq!(*w.steps.borrow(), ["serialize", "reread"]);
}

#[test]
fn injected_writer_defect_is_visible_in_reread() {
    // a writer that keeps two bars of three and says so: the candidate exists, and differs from the song
    let mut w = Fake::new();
    w.keep = Some(2);
    let s = song(3);
    let c = prepare(&w, &s).unwrap();
    assert_ne!(c.reread, s);
    assert_eq!(c.reread, song(2));
}

#[test]
fn an_undeclared_defect_aborts() {
    let mut w = Fake::new();
    w.keep = Some(2);
    w.declared = false;
    let err = prepare(&w, &song(3)).unwrap_err();
    assert!(err.contains("promesso"), "{err}");
}

#[test]
fn an_invalid_reread_aborts() {
    let mut w = Fake::new();
    w.reject = true;
    assert!(prepare(&w, &song(2)).unwrap_err().contains("non è valido"));
}

#[test]
fn reread_uses_fresh_adapter() {
    let w = Fake::new();
    let a = prepare(&w, &song(3)).unwrap();
    let b = prepare(&w, &song(3)).unwrap();
    assert_eq!(a.fingerprint, b.fingerprint);
    // the song comes from the bytes alone
    assert_eq!(a.reread, w.reread(&a.bytes).unwrap());
}

#[test]
fn preparing_touches_no_file() {
    let d = dir("pure");
    let _ = prepare(&Fake::new(), &song(3)).unwrap();
    assert_eq!(std::fs::read_dir(&d).unwrap().count(), 0);
}

#[test]
fn commit_replaces_the_destination_and_returns_its_fingerprint() {
    let d = dir("ok");
    let dest = d.join("a.out");
    std::fs::write(&dest, b"old").unwrap();
    let w = Fake::new();
    let c = prepare(&w, &song(3)).unwrap();
    let fp = commit_prepared(&c, &w, &dest, Some(fingerprint(b"old"))).unwrap();
    assert_eq!(fp, c.fingerprint);
    assert_eq!(std::fs::read(&dest).unwrap(), b"bars:3");
}

#[test]
fn commit_refuses_changed_destination() {
    let d = dir("changed");
    let dest = d.join("a.out");
    std::fs::write(&dest, b"old").unwrap();
    let w = Fake::new();
    let c = prepare(&w, &song(3)).unwrap();
    // someone else edits the file between the candidate and the replace
    std::fs::write(&dest, b"edited elsewhere").unwrap();
    let err = commit_prepared(&c, &w, &dest, Some(fingerprint(b"old"))).unwrap_err();
    assert!(matches!(err, WriteError::DestinationChanged), "{err}");
    assert_eq!(std::fs::read(&dest).unwrap(), b"edited elsewhere");
    assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1, "no temporary is left behind");
}

#[test]
fn commit_failure_leaves_destination_intact() {
    let d = dir("fail");
    // the destination is a directory: the final rename cannot succeed, and nothing else may change
    let dest = d.join("target");
    std::fs::create_dir(&dest).unwrap();
    std::fs::write(dest.join("keep.txt"), b"keep").unwrap();
    let w = Fake::new();
    let c = prepare(&w, &song(3)).unwrap();
    assert!(commit_prepared(&c, &w, &dest, None).is_err());
    assert_eq!(std::fs::read(dest.join("keep.txt")).unwrap(), b"keep");
    assert!(std::fs::read_dir(&d).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".tmp")), "no temporary remains");
}

#[cfg(unix)]
#[test]
fn commit_is_atomic() {
    use std::os::unix::fs::MetadataExt;
    let d = dir("atomic");
    let dest = d.join("a.out");
    std::fs::write(&dest, b"old").unwrap();
    let before = std::fs::metadata(&dest).unwrap().ino();
    let w = Fake::new();
    let c = prepare(&w, &song(2)).unwrap();
    commit_prepared(&c, &w, &dest, None).unwrap();
    assert_ne!(std::fs::metadata(&dest).unwrap().ino(), before, "replaced by rename, not rewritten in place");
    assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1);
}

#[test]
fn the_written_file_is_read_back_once_more_before_it_replaces_anything() {
    let d = dir("recheck");
    let dest = d.join("a.out");
    std::fs::write(&dest, b"old").unwrap();
    let mut w = Fake::new();
    let c = prepare(&w, &song(3)).unwrap();
    // the preparation read the bytes once; the commit must read the temporary file again, and if that fails the old file stays
    w.reread_fails_after = Some(1);
    let err = commit_prepared(&c, &w, &dest, None).unwrap_err();
    assert!(matches!(err, WriteError::Verify(_)), "{err}");
    assert_eq!(std::fs::read(&dest).unwrap(), b"old");
}

#[test]
fn a_file_that_reads_back_differently_from_the_candidate_is_not_placed() {
    let d = dir("differs");
    let dest = d.join("a.out");
    std::fs::write(&dest, b"old").unwrap();
    let mut w = Fake::new();
    let c = prepare(&w, &song(3)).unwrap();
    w.second_read_differs = true;
    assert!(matches!(commit_prepared(&c, &w, &dest, None), Err(WriteError::Verify(_))));
    assert_eq!(std::fs::read(&dest).unwrap(), b"old");
}

#[test]
fn commit_places_a_declared_lossy_write() {
    use sashimi_formats::transaction::commit;
    let d = dir("lossy-commit");
    let dest = d.join("a.out");
    let mut w = Fake::new();
    w.keep = Some(2);
    commit(&w, &song(3), &dest, None).unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), b"bars:2");
}
