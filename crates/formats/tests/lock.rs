use sashimi_formats::fsio::fingerprint;
use sashimi_formats::lock::{acquire, changed_on_disk, lock_path, Access};
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-lock-{}-{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn second_opener_is_read_only() {
    let d = dir("second");
    let score = d.join("a.score");
    fs::write(&score, b"x").unwrap();
    let first = acquire(&score, &d.join("locks")).unwrap();
    assert!(matches!(first, Access::ReadWrite(_)));
    match acquire(&score, &d.join("locks")).unwrap() {
        Access::ReadOnly { holder_pid } => assert_eq!(holder_pid, std::process::id()),
        Access::ReadWrite(_) => panic!("a second opener must not get the lock"),
    }
}

#[test]
fn lock_released_on_drop() {
    let d = dir("drop");
    let score = d.join("a.score");
    fs::write(&score, b"x").unwrap();
    let first = acquire(&score, &d.join("locks")).unwrap();
    drop(first);
    assert!(matches!(acquire(&score, &d.join("locks")).unwrap(), Access::ReadWrite(_)));
}

#[test]
fn stale_lock_of_dead_process_is_taken_over() {
    let d = dir("stale");
    let score = d.join("a.score");
    fs::write(&score, b"x").unwrap();
    let locks = d.join("locks");
    let mut child = Command::new("true").spawn().unwrap();
    let dead = child.id();
    child.wait().unwrap();
    fs::create_dir_all(&locks).unwrap();
    fs::write(lock_path(&score, &locks), dead.to_string()).unwrap();
    assert!(matches!(acquire(&score, &locks).unwrap(), Access::ReadWrite(_)));
}

#[test]
fn the_same_file_under_another_name_shares_the_lock() {
    let d = dir("alias");
    let score = d.join("a.score");
    fs::write(&score, b"x").unwrap();
    let link = d.join("b.score");
    std::os::unix::fs::symlink(&score, &link).unwrap();
    let _held = acquire(&score, &d.join("locks")).unwrap();
    assert!(matches!(acquire(&link, &d.join("locks")).unwrap(), Access::ReadOnly { .. }));
}

#[test]
fn changed_on_disk_detects_foreign_write() {
    let d = dir("changed");
    let score = d.join("a.score");
    fs::write(&score, b"one").unwrap();
    let known = fingerprint(b"one");
    assert!(!changed_on_disk(&score, known).unwrap());
    fs::write(&score, b"two").unwrap();
    assert!(changed_on_disk(&score, known).unwrap());
    fs::remove_file(&score).unwrap();
    assert!(changed_on_disk(&score, known).unwrap(), "a vanished file counts as changed");
}

#[test]
fn a_lock_whose_pid_was_reused_by_another_process_is_taken_over() {
    let d = dir("reused");
    let score = d.join("a.score");
    fs::write(&score, b"x").unwrap();
    let locks = d.join("locks");
    fs::create_dir_all(&locks).unwrap();
    // our own pid is alive, but the lock was written by a process that started at another time: the pid was reused
    fs::write(lock_path(&score, &locks), format!("{} 1", std::process::id())).unwrap();
    assert!(matches!(acquire(&score, &locks).unwrap(), Access::ReadWrite(_)));
}

#[test]
fn a_lock_we_wrote_ourselves_still_holds() {
    let d = dir("own");
    let score = d.join("a.score");
    fs::write(&score, b"x").unwrap();
    let _held = acquire(&score, &d.join("locks")).unwrap();
    assert!(matches!(acquire(&score, &d.join("locks")).unwrap(), Access::ReadOnly { .. }));
}

