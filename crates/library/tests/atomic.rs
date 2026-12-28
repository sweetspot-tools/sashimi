use sashimi_library::atomic::{Stop, Transaction, atomic_write, atomic_write_verified, recover};
use std::fs;
use std::path::{Path, PathBuf};

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-atomic-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}
fn tmps(d: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![d.to_path_buf()];
    while let Some(p) = stack.pop() {
        for e in fs::read_dir(&p).unwrap() {
            let e = e.unwrap();
            if e.path().is_dir() {
                stack.push(e.path());
            } else if e.file_name().to_string_lossy().ends_with(".tmp") {
                out.push(e.file_name().to_string_lossy().into_owned());
            }
        }
    }
    out
}
fn seeded(name: &str) -> PathBuf {
    let d = dir(name);
    fs::write(d.join("a.json"), b"old a").unwrap();
    fs::write(d.join("b.json"), b"old b").unwrap();
    d
}
fn two(d: &Path, stop: Option<Stop>) -> std::io::Result<()> {
    let mut t = Transaction::begin(d)?;
    t.put("a.json", b"new a".to_vec())?;
    t.put("b.json", b"new b".to_vec())?;
    if let Some(s) = stop {
        t = t.stop_at(s);
    }
    t.commit()
}
fn state(d: &Path) -> (Vec<u8>, Vec<u8>) {
    (fs::read(d.join("a.json")).unwrap(), fs::read(d.join("b.json")).unwrap())
}

#[test]
fn a_commit_that_finishes_replaces_both_files() {
    let d = seeded("ok");
    two(&d, None).unwrap();
    assert_eq!(state(&d), (b"new a".to_vec(), b"new b".to_vec()));
    assert!(tmps(&d).is_empty());
    assert!(!d.join("txn.json").exists());
}

#[test]
fn commit_is_all_or_nothing() {
    // a failure after the first of two renames: recovery finishes the second one
    let d = seeded("half");
    assert!(two(&d, Some(Stop::AfterRenames(1))).is_err());
    let report = recover(&d).unwrap();
    assert_eq!(state(&d), (b"new a".to_vec(), b"new b".to_vec()));
    assert!(report.journal_found);
    assert!(tmps(&d).is_empty());
    assert!(!d.join("txn.json").exists());
    // a failure before the journal exists: nothing was decided, both stay old and the temporaries go
    let d = seeded("early");
    assert!(two(&d, Some(Stop::BeforeJournal)).is_err());
    recover(&d).unwrap();
    assert_eq!(state(&d), (b"old a".to_vec(), b"old b".to_vec()));
    assert!(tmps(&d).is_empty());
    // a failure before any rename but after the journal: recovery applies both
    let d = seeded("journaled");
    assert!(two(&d, Some(Stop::AfterRenames(0))).is_err());
    recover(&d).unwrap();
    assert_eq!(state(&d), (b"new a".to_vec(), b"new b".to_vec()));
}

#[test]
fn recovery_twice_changes_nothing_more() {
    let d = seeded("twice");
    assert!(two(&d, Some(Stop::AfterRenames(1))).is_err());
    recover(&d).unwrap();
    let after = state(&d);
    let report = recover(&d).unwrap();
    assert_eq!(state(&d), after);
    assert!(!report.journal_found);
}

#[test]
fn recover_removes_stale_tmp() {
    let d = dir("stale");
    fs::create_dir_all(d.join("sub")).unwrap();
    fs::write(d.join(".a.json.123.0.tmp"), b"half").unwrap();
    fs::write(d.join("sub/.b.json.9.1.tmp"), b"half").unwrap();
    fs::write(d.join("keep.json"), b"mine").unwrap();
    let report = recover(&d).unwrap();
    assert_eq!(report.removed_tmp.len(), 2);
    assert!(tmps(&d).is_empty());
    assert_eq!(fs::read(d.join("keep.json")).unwrap(), b"mine");
}

#[test]
fn atomic_write_keeps_old_on_failure() {
    let d = dir("keep");
    let p = d.join("x.json");
    atomic_write(&p, b"old").unwrap();
    let err = atomic_write_verified(&p, b"new", &|_| Err("no".into()));
    assert!(err.is_err());
    assert_eq!(fs::read(&p).unwrap(), b"old");
    assert!(tmps(&d).is_empty());
    atomic_write(&p, b"new").unwrap();
    assert_eq!(fs::read(&p).unwrap(), b"new");
}

#[test]
fn a_target_outside_the_directory_is_refused() {
    let d = dir("escape");
    let mut t = Transaction::begin(&d).unwrap();
    for bad in ["../x.json", "/etc/x.json", "a/../../x.json", "", ".", "a//b"] {
        assert!(t.put(bad, b"x".to_vec()).is_err(), "{bad}");
    }
    assert!(t.put("sub/ok.json", b"x".to_vec()).is_ok());
    t.commit().unwrap();
    assert_eq!(fs::read(d.join("sub/ok.json")).unwrap(), b"x");
}

#[test]
fn a_journal_that_points_outside_the_directory_is_not_followed() {
    let d = dir("hostile");
    let outside = dir("hostile-outside");
    fs::write(outside.join("victim.json"), b"mine").unwrap();
    fs::write(d.join(".x.tmp"), b"planted").unwrap();
    let journal = format!(r#"{{"v":1,"pairs":[{{"tmp":".x.tmp","target":"../{}/victim.json"}}]}}"#, outside.file_name().unwrap().to_string_lossy());
    fs::write(d.join("txn.json"), journal).unwrap();
    assert!(recover(&d).is_err());
    assert_eq!(fs::read(outside.join("victim.json")).unwrap(), b"mine");
}

#[test]
fn a_new_transaction_will_not_begin_over_an_unfinished_one() {
    let d = seeded("unfinished");
    assert!(two(&d, Some(Stop::AfterRenames(1))).is_err());
    assert!(Transaction::begin(&d).is_err());
    recover(&d).unwrap();
    assert!(Transaction::begin(&d).is_ok());
}
