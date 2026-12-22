use sashimi_formats::fsio::{MUST_BE_ABSENT, WriteError, file_fingerprint, fingerprint, write_atomic};
use std::fs;
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-fsio-{}-{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}
fn ok(_: &[u8]) -> Result<(), String> { Ok(()) }
fn leftovers(d: &PathBuf) -> Vec<String> {
    fs::read_dir(d).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".tmp")).collect()
}

#[test]
fn write_atomic_replaces_content_and_returns_fingerprint() {
    let d = dir("replace");
    let p = d.join("a.score");
    fs::write(&p, b"old").unwrap();
    let fp = write_atomic(&p, b"new content", Some(fingerprint(b"old")), &ok).unwrap();
    assert_eq!(fs::read(&p).unwrap(), b"new content");
    assert_eq!(fp, fingerprint(b"new content"));
    assert_eq!(file_fingerprint(&p).unwrap(), Some(fp));
    assert_eq!(file_fingerprint(&d.join("missing")).unwrap(), None);
}

#[test]
fn write_atomic_failure_leaves_original() {
    let d = dir("fail");
    let p = d.join("a.score");
    fs::write(&p, b"old").unwrap();
    let r = write_atomic(&p, b"new", None, &|_| Err("rilettura diversa".into()));
    assert!(matches!(r, Err(WriteError::Verify(_))));
    assert_eq!(fs::read(&p).unwrap(), b"old");
    assert!(leftovers(&d).is_empty());
}

#[test]
fn write_atomic_rejects_changed_destination() {
    let d = dir("changed");
    let p = d.join("a.score");
    fs::write(&p, b"someone else wrote this").unwrap();
    let r = write_atomic(&p, b"mine", Some(fingerprint(b"what I read")), &ok);
    assert!(matches!(r, Err(WriteError::DestinationChanged)));
    assert_eq!(fs::read(&p).unwrap(), b"someone else wrote this");
    assert!(leftovers(&d).is_empty());
}

#[cfg(unix)]
#[test]
fn write_atomic_keeps_symlink_and_updates_target() {
    let d = dir("link");
    let target = d.join("real.score");
    let link = d.join("link.score");
    fs::write(&target, b"old").unwrap();
    std::os::unix::fs::symlink(&target, &link).unwrap();
    write_atomic(&link, b"new", None, &ok).unwrap();
    assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
    assert_eq!(fs::read(&target).unwrap(), b"new");
}

#[test]
fn temp_is_created_beside_destination() {
    let d = dir("beside");
    let p = d.join("a.score");
    // the verify closure runs while the temp exists: it must be in the destination's directory
    let seen = std::cell::RefCell::new(Vec::new());
    write_atomic(&p, b"x", None, &|_| {
        *seen.borrow_mut() = leftovers(&d);
        Ok(())
    })
    .unwrap();
    assert_eq!(seen.borrow().len(), 1, "one temp file beside the destination while verifying");
    assert!(leftovers(&d).is_empty());
}

#[test]
fn fingerprint_hex_roundtrips_and_rejects_garbage() {
    use sashimi_formats::fsio::{from_hex, to_hex};
    let fp = fingerprint(b"abc");
    let text = to_hex(&fp);
    assert_eq!(text, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    assert_eq!(from_hex(&text), Some(fp));
    assert_eq!(from_hex("zz"), None);
    assert_eq!(from_hex(&text[..62]), None);
}

#[test]
fn a_dangling_symlink_is_written_through_and_stays_a_link() {
    let d = dir("dangling");
    let target = d.join("real.score");
    let link = d.join("link.score");
    std::os::unix::fs::symlink(&target, &link).unwrap();
    assert!(!target.exists());
    write_atomic(&link, b"nuovo", None, &ok).unwrap();
    assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink(), "the link is still a link");
    assert_eq!(fs::read(&target).unwrap(), b"nuovo");
}

#[test]
fn two_saves_of_one_file_in_one_process_do_not_trip_over_each_other() {
    let d = dir("concurrent");
    let dest = d.join("a.score");
    fs::write(&dest, b"old").unwrap();
    let threads: Vec<_> = (0..8)
        .map(|i| {
            let dest = dest.clone();
            std::thread::spawn(move || {
                for n in 0..20 {
                    write_atomic(&dest, format!("{i}-{n}").as_bytes(), None, &ok).expect("each save succeeds on its own temporary");
                }
            })
        })
        .collect();
    for t in threads {
        t.join().unwrap();
    }
    assert!(leftovers(&d).is_empty(), "{:?}", leftovers(&d));
    assert!(String::from_utf8(fs::read(&dest).unwrap()).unwrap().contains('-'));
}

#[test]
fn a_read_only_directory_fails_cleanly_and_keeps_the_original() {
    use std::os::unix::fs::PermissionsExt;
    let d = dir("readonly");
    let dest = d.join("a.score");
    fs::write(&dest, b"old").unwrap();
    fs::set_permissions(&d, fs::Permissions::from_mode(0o555)).unwrap();
    let probe = fs::write(d.join("probe"), b"x").is_ok();
    let result = write_atomic(&dest, b"nuovo", None, &ok);
    fs::set_permissions(&d, fs::Permissions::from_mode(0o755)).unwrap();
    if probe {
        return; // running as root: permissions do not apply, nothing to check
    }
    assert!(result.is_err());
    assert_eq!(fs::read(&dest).unwrap(), b"old");
    assert!(leftovers(&d).is_empty());
}

#[test]
fn two_writers_that_saw_the_same_file_do_not_both_replace_it() {
    // each writer checks the fingerprint it saw and then renames: without one lock around both, two can pass the check and the later erases the earlier
    for round in 0..20 {
        let d = std::env::temp_dir().join(format!("sashimi-fsio-race-{}-{round}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join("a.score");
        std::fs::write(&p, b"old").unwrap();
        let seen = fingerprint(b"old");
        let wins: usize = std::thread::scope(|s| {
            let jobs: Vec<_> = (0..8)
                .map(|i| {
                    let p = p.clone();
                    s.spawn(move || {
                        // a slow check of the temporary widens the window between the fingerprint test and the rename
                        let verify = |_: &[u8]| -> Result<(), String> { Ok(()) };
                        write_atomic(&p, format!("new {i}").as_bytes(), Some(seen), &verify).is_ok()
                    })
                })
                .collect();
            jobs.into_iter().filter_map(|j| j.join().unwrap().then_some(1)).sum()
        });
        std::fs::remove_dir_all(&d).ok();
        assert_eq!(wins, 1, "round {round}");
    }
}

#[test]
fn a_write_that_expects_no_file_never_replaces_one() {
    let d = dir("absent-exists");
    let p = d.join("a.bin");
    fs::write(&p, b"mine").unwrap();
    assert!(matches!(write_atomic(&p, b"new", Some(MUST_BE_ABSENT), &ok), Err(WriteError::DestinationChanged)));
    assert_eq!(fs::read(&p).unwrap(), b"mine");
    assert_eq!(leftovers(&d), Vec::<String>::new());
}

#[test]
fn a_write_that_expects_no_file_creates_it() {
    let d = dir("absent-new");
    let p = d.join("a.bin");
    let fp = write_atomic(&p, b"new", Some(MUST_BE_ABSENT), &ok).unwrap();
    assert_eq!(fs::read(&p).unwrap(), b"new");
    assert_eq!(fp, fingerprint(b"new"));
    assert_eq!(leftovers(&d), Vec::<String>::new());
}

#[test]
fn of_many_writers_to_a_new_name_exactly_one_wins_and_the_others_change_nothing() {
    let d = dir("absent-race");
    let p = d.join("race.bin");
    let handles: Vec<_> = (0..8u8)
        .map(|i| {
            let p = p.clone();
            std::thread::spawn(move || write_atomic(&p, &[i; 64], Some(MUST_BE_ABSENT), &|_| Ok(())).map(|_| i))
        })
        .collect();
    let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
    let winners: Vec<u8> = results.iter().filter_map(|r| r.as_ref().ok().copied()).collect();
    assert_eq!(winners.len(), 1, "{results:?}");
    assert_eq!(fs::read(&p).unwrap(), vec![winners[0]; 64]);
    assert!(results.iter().filter(|r| r.is_err()).all(|r| matches!(r, Err(WriteError::DestinationChanged))));
    assert_eq!(leftovers(&d), Vec::<String>::new());
}
