use sashimi_library::catalog::{Availability, Catalog, RootId};
use sashimi_library::probe::{DocumentProbe, HeaderProbe, Probe, ProbeError};
use sashimi_library::scan::{DeviceLookup, ScanEnv, ScanError, ScanLimits, scan, scan_with};
use std::cell::Cell;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-scan-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
fn song(path: &Path, id: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!(r#"{{"id":"{id}","rev":"r1","title":"Song {id}"}}"#)).unwrap();
}
struct Counting(Cell<u32>);
impl DocumentProbe for Counting {
    fn probe(&self, path: &Path) -> Result<Probe, ProbeError> {
        self.0.set(self.0.get() + 1);
        HeaderProbe.probe(path)
    }
}
fn counting() -> Counting {
    Counting(Cell::new(0))
}
fn catalog(name: &str) -> (Catalog, PathBuf) {
    let base = dir(name);
    let cat = Catalog::open(&base.join("catalog")).unwrap();
    let lib = base.join("lib");
    fs::create_dir_all(&lib).unwrap();
    (cat, lib)
}
fn titles(c: &Catalog) -> Vec<String> {
    let mut t: Vec<String> = c.items().unwrap().into_iter().map(|i| i.meta.title).collect();
    t.sort();
    t
}
struct Elsewhere;
impl DeviceLookup for Elsewhere {
    fn device(&self, _: &Path) -> io::Result<u64> {
        Ok(u64::MAX - 7)
    }
}
struct Gone;
impl DeviceLookup for Gone {
    fn device(&self, _: &Path) -> io::Result<u64> {
        Err(io::Error::new(io::ErrorKind::NotFound, "no such device"))
    }
}

#[test]
fn no_scan_without_authorization() {
    let (mut cat, lib) = catalog("noauth");
    song(&lib.join("a.score"), "a");
    let probe = counting();
    assert_eq!(scan(&mut cat, RootId(42), &probe, &ScanLimits::default()).unwrap_err(), ScanError::NotAuthorized);
    assert_eq!(probe.0.get(), 0);
    assert_eq!(cat.item_count().unwrap(), 0);
    // only a folder can be authorized
    assert!(cat.authorize_root(&lib.join("a.score")).is_err());
    assert!(cat.authorize_root(&lib.join("missing")).is_err());
    // authorizing alone scans nothing
    cat.authorize_root(&lib).unwrap();
    assert_eq!(cat.item_count().unwrap(), 0);
}

#[test]
fn authorizing_twice_gives_the_same_root_and_roots_survive_reopen() {
    let (mut cat, lib) = catalog("roots");
    let a = cat.authorize_root(&lib).unwrap();
    assert_eq!(cat.authorize_root(&lib.join("../lib")).unwrap(), a);
    cat.set_exclusions(a, vec!["drafts".into()]).unwrap();
    let dir = cat.dir().to_path_buf();
    drop(cat);
    let cat = Catalog::open(&dir).unwrap();
    let r = cat.root(a).unwrap().unwrap();
    assert_eq!((r.path, r.exclusions, r.recursive, r.online), (lib, vec!["drafts".to_string()], true, true));
}

#[test]
fn scan_is_recursive_with_exclusions() {
    let (mut cat, lib) = catalog("recursive");
    song(&lib.join("a/b/c.score"), "c");
    song(&lib.join("a/skip/d.score"), "d");
    song(&lib.join("a/skip/deeper/f.score"), "f");
    song(&lib.join("a/e.score"), "e");
    song(&lib.join("drafts/g.score"), "g");
    song(&lib.join("a/b/drafts/h.score"), "h");
    fs::write(lib.join("a/notes.txt"), b"not a score").unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    cat.set_exclusions(root, vec!["a/skip/*".into(), "drafts".into()]).unwrap();
    let report = scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    assert_eq!(titles(&cat), vec!["Song c", "Song e"]);
    assert_eq!(report.added, 2);
    assert!(report.skipped_excluded >= 3, "{}", report.skipped_excluded);
    assert!(!report.truncated && !report.root_offline);
}

#[test]
fn a_root_that_is_not_recursive_reads_only_its_top_level() {
    let (mut cat, lib) = catalog("flat");
    song(&lib.join("top.score"), "top");
    song(&lib.join("sub/deep.score"), "deep");
    let root = cat.authorize_root(&lib).unwrap();
    cat.set_recursive(root, false).unwrap();
    scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    assert_eq!(titles(&cat), vec!["Song top"]);
}

#[cfg(unix)]
#[test]
fn symlink_loop_terminates() {
    let (mut cat, lib) = catalog("loop");
    song(&lib.join("a/one.score"), "one");
    std::os::unix::fs::symlink(lib.join("a"), lib.join("a/loop")).unwrap();
    std::os::unix::fs::symlink(&lib, lib.join("a/up")).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    let report = scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    assert!(!report.truncated);
    assert_eq!(titles(&cat), vec!["Song one"]);
}

#[cfg(unix)]
#[test]
fn permission_denied_dir_does_not_abort() {
    use std::os::unix::fs::PermissionsExt;
    let (mut cat, lib) = catalog("denied");
    song(&lib.join("ok/fine.score"), "fine");
    song(&lib.join("locked/secret.score"), "secret");
    song(&lib.join("zzz/after.score"), "after");
    fs::set_permissions(lib.join("locked"), fs::Permissions::from_mode(0o000)).unwrap();
    // a link that leads nowhere is the same kind of failure for a process allowed to read everything
    std::os::unix::fs::symlink(lib.join("nowhere"), lib.join("ok/dangling.score")).unwrap();
    let readable_anyway = fs::read_dir(lib.join("locked")).is_ok();
    let root = cat.authorize_root(&lib).unwrap();
    let report = scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    fs::set_permissions(lib.join("locked"), fs::Permissions::from_mode(0o755)).unwrap();
    let t = titles(&cat);
    assert!(t.contains(&"Song fine".to_string()) && t.contains(&"Song after".to_string()), "{t:?}");
    assert!(report.unreadable.iter().any(|(p, _)| p.ends_with("dangling.score")), "{:?}", report.unreadable);
    if !readable_anyway {
        assert!(report.unreadable.iter().any(|(p, _)| p.ends_with("locked")), "{:?}", report.unreadable);
    }
}

#[test]
fn unchanged_files_are_not_reprobed() {
    let (mut cat, lib) = catalog("incremental");
    for n in 0..5 {
        song(&lib.join(format!("s{n}.score")), &format!("s{n}"));
    }
    let root = cat.authorize_root(&lib).unwrap();
    let first = counting();
    let r1 = scan(&mut cat, root, &first, &ScanLimits::default()).unwrap();
    assert_eq!((r1.added, first.0.get()), (5, 5));
    let second = counting();
    let r2 = scan(&mut cat, root, &second, &ScanLimits::default()).unwrap();
    assert_eq!((second.0.get(), r2.unchanged, r2.added, r2.updated), (0, 5, 0, 0));
    // one file changes: only it is probed again
    fs::write(lib.join("s2.score"), r#"{"id":"s2","rev":"r2","title":"Song s2 renamed"}"#).unwrap();
    let third = counting();
    let r3 = scan(&mut cat, root, &third, &ScanLimits::default()).unwrap();
    assert_eq!((third.0.get(), r3.updated, r3.unchanged), (1, 1, 4));
    assert!(titles(&cat).contains(&"Song s2 renamed".to_string()));
}

#[test]
fn limits_bound_the_scan() {
    let (mut cat, lib) = catalog("limits");
    for n in 0..6 {
        song(&lib.join(format!("s{n}.score")), &format!("s{n}"));
    }
    let root = cat.authorize_root(&lib).unwrap();
    let report = scan(&mut cat, root, &counting(), &ScanLimits { max_files: 2, ..ScanLimits::default() }).unwrap();
    assert!(report.truncated);
    assert_eq!(cat.item_count().unwrap(), 2);
    // depth: a file below the ceiling is not read and the report says the scan was cut
    let (mut cat, lib) = catalog("depth");
    song(&lib.join("a/b/c/deep.score"), "deep");
    song(&lib.join("top.score"), "top");
    let root = cat.authorize_root(&lib).unwrap();
    let report = scan(&mut cat, root, &counting(), &ScanLimits { max_depth: 1, ..ScanLimits::default() }).unwrap();
    assert!(report.truncated);
    assert_eq!(titles(&cat), vec!["Song top"]);
}

#[test]
fn a_file_over_the_size_ceiling_is_reported_not_probed() {
    let (mut cat, lib) = catalog("size");
    song(&lib.join("small.score"), "small");
    fs::write(lib.join("large.score"), vec![b' '; 4096]).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    let probe = counting();
    let report = scan(&mut cat, root, &probe, &ScanLimits { max_file_bytes: 1024, ..ScanLimits::default() }).unwrap();
    assert_eq!(probe.0.get(), 1);
    assert!(report.unreadable.iter().any(|(p, _)| p.ends_with("large.score")));
    assert_eq!(titles(&cat), vec!["Song small"]);
}

#[test]
fn unmounted_root_marks_unavailable_not_removed() {
    let (mut cat, lib) = catalog("unmounted");
    song(&lib.join("a.score"), "a");
    song(&lib.join("sub/b.score"), "b");
    let root = cat.authorize_root(&lib).unwrap();
    scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    assert!(cat.items().unwrap().iter().all(|i| i.availability == Availability::Local));
    // the volume goes away and the mount point is left empty: its device is no longer the recorded one
    fs::remove_dir_all(lib.join("sub")).unwrap();
    fs::remove_file(lib.join("a.score")).unwrap();
    let env = ScanEnv { devices: &Elsewhere, now: 10 };
    let probe = counting();
    let report = scan_with(&mut cat, root, &probe, &ScanLimits::default(), &env).unwrap();
    assert!(report.root_offline);
    assert_eq!(probe.0.get(), 0);
    let items = cat.items().unwrap();
    assert_eq!(items.len(), 2);
    assert!(items.iter().all(|i| i.availability == Availability::Unavailable && i.paths.iter().all(|p| !p.missing)));
    assert_eq!(items.iter().map(|i| i.meta.title.clone()).collect::<Vec<_>>(), vec!["Song a", "Song b"]);
    assert!(!cat.root(root).unwrap().unwrap().online);
    // a device that cannot be read at all is the same thing
    let again = scan_with(&mut cat, root, &probe, &ScanLimits::default(), &ScanEnv { devices: &Gone, now: 11 }).unwrap();
    assert!(again.root_offline);
    assert_eq!(cat.item_count().unwrap(), 2);
}

#[test]
fn the_volume_returning_makes_its_items_available_again() {
    let (mut cat, lib) = catalog("remount");
    song(&lib.join("a.score"), "a");
    let root = cat.authorize_root(&lib).unwrap();
    scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    scan_with(&mut cat, root, &counting(), &ScanLimits::default(), &ScanEnv { devices: &Elsewhere, now: 5 }).unwrap();
    assert_eq!(cat.items().unwrap()[0].availability, Availability::Unavailable);
    let probe = counting();
    let report = scan(&mut cat, root, &probe, &ScanLimits::default()).unwrap();
    assert!(!report.root_offline);
    assert_eq!(probe.0.get(), 0, "the file did not change: it is not read again");
    assert_eq!(cat.items().unwrap()[0].availability, Availability::Local);
    assert!(cat.root(root).unwrap().unwrap().online);
}

#[test]
fn same_file_via_nested_roots_is_one_item() {
    let (mut cat, lib) = catalog("nested");
    song(&lib.join("sub/x.score"), "x");
    song(&lib.join("y.score"), "y");
    let outer = cat.authorize_root(&lib).unwrap();
    let inner = cat.authorize_root(&lib.join("sub")).unwrap();
    scan(&mut cat, outer, &counting(), &ScanLimits::default()).unwrap();
    scan(&mut cat, inner, &counting(), &ScanLimits::default()).unwrap();
    assert_eq!(cat.item_count().unwrap(), 2);
    assert!(cat.items().unwrap().iter().all(|i| i.paths.len() == 1));
    #[cfg(unix)]
    {
        // a link to a file that is already indexed adds no second item and no second path
        std::os::unix::fs::symlink(lib.join("sub/x.score"), lib.join("alias.score")).unwrap();
        let rescan = scan(&mut cat, outer, &counting(), &ScanLimits::default()).unwrap();
        assert_eq!((rescan.added, rescan.unchanged), (0, 2), "the alias is the same file, counted once");
        assert_eq!(cat.item_count().unwrap(), 2);
        let x = cat.items().unwrap().into_iter().find(|i| i.meta.title == "Song x").unwrap();
        assert_eq!(x.paths.len(), 1);
        assert_eq!(x.paths[0].path, lib.join("sub/x.score"));
    }
}

#[test]
fn scanning_never_writes_to_a_document() {
    let (mut cat, lib) = catalog("readonly");
    song(&lib.join("a.score"), "a");
    let before = (fs::read(lib.join("a.score")).unwrap(), fs::metadata(lib.join("a.score")).unwrap().modified().unwrap());
    let root = cat.authorize_root(&lib).unwrap();
    scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    assert_eq!(before, (fs::read(lib.join("a.score")).unwrap(), fs::metadata(lib.join("a.score")).unwrap().modified().unwrap()));
}

#[test]
fn a_probe_failure_is_reported_and_the_scan_goes_on() {
    let (mut cat, lib) = catalog("badfile");
    song(&lib.join("good.score"), "good");
    fs::write(lib.join("broken.score"), b"not json at all").unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    let report = scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    assert_eq!(titles(&cat), vec!["Song good"]);
    assert!(report.unreadable.iter().any(|(p, _)| p.ends_with("broken.score")));
}

#[cfg(unix)]
#[test]
fn a_link_named_like_a_score_that_points_at_something_else_is_not_read() {
    let (mut cat, lib) = catalog("evil-link");
    fs::write(lib.join("private.txt"), b"{\"id\":\"stolen\",\"title\":\"Private\"}").unwrap();
    std::os::unix::fs::symlink(lib.join("private.txt"), lib.join("innocent.score")).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    let probe = counting();
    scan(&mut cat, root, &probe, &ScanLimits::default()).unwrap();
    assert_eq!(probe.0.get(), 0);
    assert_eq!(cat.item_count().unwrap(), 0);
}

#[test]
fn exclusion_patterns_match_names_and_paths_as_documented() {
    let (mut cat, lib) = catalog("globs");
    for (p, id) in [("a/keep.score", "k"), ("a/old/x.score", "x"), ("b/old/y.score", "y"), ("b/tmp-1.score", "t1"), ("b/tmp-22.score", "t22"), ("c/deep/er/z.score", "z"), ("d/e/f.score", "f")] {
        song(&lib.join(p), id);
    }
    let root = cat.authorize_root(&lib).unwrap();
    // `old` is a name at any depth; `tmp-?.score` is one character; `c/**` is everything below c
    cat.set_exclusions(root, vec!["old".into(), "tmp-?.score".into(), "c/**".into(), "d?e/*".into()]).unwrap();
    scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    // `?` is one character and never a folder separator: "d?e/*" does not reach d/e
    assert_eq!(titles(&cat), vec!["Song f", "Song k", "Song t22"]);
}

#[test]
fn authorizing_a_folder_again_after_the_volume_came_back_under_another_device_number_brings_it_online() {
    let (mut cat, lib) = catalog("relearn");
    song(&lib.join("a.score"), "a");
    let root = cat.authorize_root(&lib).unwrap();
    scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    // replugged: same files, another device number. A scan alone cannot tell this from an empty mount point.
    let other = ScanEnv { devices: &Elsewhere, now: 20 };
    assert!(scan_with(&mut cat, root, &counting(), &ScanLimits::default(), &other).unwrap().root_offline);
    // the user authorizes the folder again, and the files it held are there: it is the same volume
    assert_eq!(cat.authorize_root_with(&lib, &Elsewhere).unwrap(), root);
    let report = scan_with(&mut cat, root, &counting(), &ScanLimits::default(), &other).unwrap();
    assert!(!report.root_offline);
    assert_eq!(cat.items().unwrap()[0].availability, Availability::Local);
}

#[test]
fn authorizing_an_empty_mount_point_again_does_not_adopt_the_wrong_device() {
    let (mut cat, lib) = catalog("no-relearn");
    song(&lib.join("a.score"), "a");
    let root = cat.authorize_root(&lib).unwrap();
    scan(&mut cat, root, &counting(), &ScanLimits::default()).unwrap();
    fs::remove_file(lib.join("a.score")).unwrap();
    let other = ScanEnv { devices: &Elsewhere, now: 20 };
    cat.authorize_root_with(&lib, &Elsewhere).unwrap();
    let report = scan_with(&mut cat, root, &counting(), &ScanLimits::default(), &other).unwrap();
    assert!(report.root_offline, "nothing it held is there: the volume is not back");
    assert_eq!(cat.items().unwrap()[0].availability, Availability::Unavailable);
    assert!(!cat.items().unwrap()[0].paths[0].missing);
}
