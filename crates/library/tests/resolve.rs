use sashimi_library::catalog::{Availability, Catalog, CopyRole, Item, ItemId, RootId};
use sashimi_library::probe::{DocumentProbe, ExternalProbe, HeaderProbe, Probe, ProbeError};
use sashimi_library::resolve::Applied;
use sashimi_library::scan::{ScanEnv, ScanLimits, SystemDevices, scan, scan_with};
use std::cell::Cell;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

#[path = "../../formats/tests/fixture/mod.rs"]
mod fixture;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-resolve-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
fn song(path: &Path, id: &str, rev: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!(r#"{{"id":"{id}","rev":"{rev}","title":"Song {id}"}}"#)).unwrap();
    // file systems stamp times coarsely: two files written together can share a time, and a scan trusts time and size
    static TICK: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let at = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000 + TICK.fetch_add(1, std::sync::atomic::Ordering::SeqCst));
    fs::File::options().write(true).open(path).unwrap().set_modified(at).unwrap();
}
struct Counting(Cell<u32>);
impl DocumentProbe for Counting {
    fn probe(&self, path: &Path) -> Result<Probe, ProbeError> {
        self.0.set(self.0.get() + 1);
        HeaderProbe.probe(path)
    }
}
fn setup(name: &str) -> (Catalog, PathBuf) {
    let base = dir(name);
    let lib = base.join("lib");
    fs::create_dir_all(&lib).unwrap();
    (Catalog::open(&base.join("catalog")).unwrap(), lib)
}
fn run(cat: &mut Catalog, root: RootId) -> sashimi_library::scan::ScanReport {
    scan(cat, root, &HeaderProbe, &ScanLimits::default()).unwrap()
}
fn live(i: &Item) -> Vec<PathBuf> {
    i.paths.iter().filter(|p| !p.missing).map(|p| p.path.clone()).collect()
}
fn by_title(c: &Catalog, title: &str) -> Item {
    c.items().unwrap().into_iter().find(|i| i.meta.title == title).unwrap_or_else(|| panic!("no item titled {title}"))
}

#[test]
fn rename_inside_root_keeps_identity_and_labels() {
    let (mut cat, lib) = setup("rename");
    song(&lib.join("old.score"), "a", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    let mut item = by_title(&cat, "Song a");
    let id = item.id;
    item.paths[0].role = CopyRole::Primary;
    cat.upsert_item(item).unwrap();
    fs::rename(lib.join("old.score"), lib.join("new name.score")).unwrap();
    let report = run(&mut cat, root);
    assert_eq!(report.moved, 1);
    assert_eq!(cat.item_count().unwrap(), 1);
    let item = cat.item(id).unwrap().unwrap();
    assert_eq!(live(&item), vec![lib.join("new name.score")]);
    assert_eq!(item.paths.len(), 1, "the old path is replaced, not kept beside the new one");
    assert_eq!(item.paths[0].role, CopyRole::Primary);
    assert_eq!(item.availability, Availability::Local);
}

#[test]
fn move_between_authorized_roots_keeps_identity() {
    let (mut cat, lib) = setup("between");
    let (one, two) = (lib.join("one"), lib.join("two"));
    fs::create_dir_all(&two).unwrap();
    song(&one.join("a.score"), "a", "r1");
    let (r1, r2) = (cat.authorize_root(&one).unwrap(), cat.authorize_root(&two).unwrap());
    run(&mut cat, r1);
    let id = by_title(&cat, "Song a").id;
    fs::rename(one.join("a.score"), two.join("a.score")).unwrap();
    // the second root is scanned first: the file is found before the old root notices it left
    let report = run(&mut cat, r2);
    assert_eq!(report.moved, 1);
    run(&mut cat, r1);
    let item = cat.item(id).unwrap().unwrap();
    assert_eq!(cat.item_count().unwrap(), 1);
    assert_eq!(live(&item), vec![two.join("a.score")]);
    assert_eq!(item.paths[0].root, Some(r2));
}

#[test]
fn missing_file_is_kept_without_expiry() {
    let (mut cat, lib) = setup("missing");
    song(&lib.join("a.score"), "a", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    let before = by_title(&cat, "Song a");
    fs::remove_file(lib.join("a.score")).unwrap();
    run(&mut cat, root);
    // ten years later the item is still there, with everything it knew
    let ten_years = 10 * 365 * 24 * 3600;
    scan_with(&mut cat, root, &HeaderProbe, &ScanLimits::default(), &ScanEnv { devices: &SystemDevices, now: before.last_seen + ten_years }).unwrap();
    let after = cat.item(before.id).unwrap().unwrap();
    assert_eq!(after.availability, Availability::Unavailable);
    assert_eq!(after.meta, before.meta);
    assert_eq!(after.key, before.key);
    assert_eq!(after.paths.len(), 1);
    assert!(after.paths[0].missing);
    assert_eq!(after.paths[0].path, lib.join("a.score"));
}

#[test]
fn matching_file_in_other_root_repairs_missing_mapping() {
    let (mut cat, lib) = setup("repair");
    let (one, two) = (lib.join("one"), lib.join("two"));
    fs::create_dir_all(&two).unwrap();
    song(&one.join("a.score"), "a", "r1");
    let (r1, r2) = (cat.authorize_root(&one).unwrap(), cat.authorize_root(&two).unwrap());
    run(&mut cat, r1);
    let id = by_title(&cat, "Song a").id;
    fs::remove_file(one.join("a.score")).unwrap();
    run(&mut cat, r1);
    assert!(cat.item(id).unwrap().unwrap().paths[0].missing);
    // the file turns up somewhere else
    song(&two.join("found.score"), "a", "r1");
    let probe = HeaderProbe.probe(&two.join("found.score")).unwrap();
    assert_eq!(cat.apply_probe(&two.join("found.score"), Some(r2), probe).unwrap(), Applied::Repaired(id));
    let item = cat.item(id).unwrap().unwrap();
    assert_eq!(cat.item_count().unwrap(), 1);
    assert_eq!(live(&item), vec![two.join("found.score")]);
    assert_eq!(item.paths.len(), 1);
    assert_eq!(item.availability, Availability::Local);
}

#[test]
fn swap_two_files_names_keeps_identities() {
    let (mut cat, lib) = setup("swap");
    song(&lib.join("first.score"), "a", "r1");
    song(&lib.join("second.score"), "b", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    let (a, b) = (by_title(&cat, "Song a").id, by_title(&cat, "Song b").id);
    fs::rename(lib.join("first.score"), lib.join("tmp.score")).unwrap();
    fs::rename(lib.join("second.score"), lib.join("first.score")).unwrap();
    fs::rename(lib.join("tmp.score"), lib.join("second.score")).unwrap();
    run(&mut cat, root);
    assert_eq!(cat.item_count().unwrap(), 2);
    let (ia, ib) = (cat.item(a).unwrap().unwrap(), cat.item(b).unwrap().unwrap());
    assert_eq!(live(&ia), vec![lib.join("second.score")]);
    assert_eq!(live(&ib), vec![lib.join("first.score")]);
    assert_eq!((ia.paths.len(), ib.paths.len()), (1, 1));
    assert!(ia.availability == Availability::Local && ib.availability == Availability::Local);
    // and the order they are visited in makes no difference
    run(&mut cat, root);
    assert_eq!(live(&cat.item(a).unwrap().unwrap()), vec![lib.join("second.score")]);
}

#[test]
fn a_rename_chain_in_one_rescan_keeps_each_identity_with_its_content() {
    let (mut cat, lib) = setup("chain");
    song(&lib.join("p1.score"), "x", "r1");
    song(&lib.join("p2.score"), "y", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    let (x, y) = (by_title(&cat, "Song x").id, by_title(&cat, "Song y").id);
    fs::rename(lib.join("p2.score"), lib.join("p3.score")).unwrap();
    fs::rename(lib.join("p1.score"), lib.join("p2.score")).unwrap();
    run(&mut cat, root);
    assert_eq!(cat.item_count().unwrap(), 2);
    assert_eq!(live(&cat.item(x).unwrap().unwrap()), vec![lib.join("p2.score")]);
    assert_eq!(live(&cat.item(y).unwrap().unwrap()), vec![lib.join("p3.score")]);
}

#[test]
fn external_item_follows_fingerprint_not_path() {
    let (mut cat, lib) = setup("external");
    fs::write(lib.join("tab.gp5"), fixture::gp5_minimal(b"")).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    scan(&mut cat, root, &ExternalProbe, &ScanLimits::default()).unwrap();
    let id = by_title(&cat, "Titolo").id;
    fs::rename(lib.join("tab.gp5"), lib.join("renamed.gp5")).unwrap();
    let report = scan(&mut cat, root, &ExternalProbe, &ScanLimits::default()).unwrap();
    assert_eq!(report.moved, 1);
    assert_eq!(cat.item_count().unwrap(), 1);
    assert_eq!(live(&cat.item(id).unwrap().unwrap()), vec![lib.join("renamed.gp5")]);
}

#[test]
fn edited_external_file_becomes_new_item_then_old_goes_missing() {
    let (mut cat, lib) = setup("edited");
    fs::write(lib.join("tab.gp5"), fixture::gp5_minimal(b"")).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    scan(&mut cat, root, &ExternalProbe, &ScanLimits::default()).unwrap();
    let old = by_title(&cat, "Titolo");
    // another program saves the file: its content, and so its only identity, changes
    fs::write(lib.join("tab.gp5"), fixture::gp5_minimal(b"some lyrics the format does not read")).unwrap();
    scan(&mut cat, root, &ExternalProbe, &ScanLimits::default()).unwrap();
    assert_eq!(cat.item_count().unwrap(), 2);
    let old_now = cat.item(old.id).unwrap().unwrap();
    assert!(old_now.paths[0].missing);
    assert_eq!(old_now.availability, Availability::Unavailable);
    let fresh = cat.items().unwrap().into_iter().find(|i| i.id != old.id).unwrap();
    assert_eq!(live(&fresh), vec![lib.join("tab.gp5")]);
    assert_ne!(fresh.key, old.key);
}

#[test]
fn a_native_file_that_now_declares_another_identity_releases_the_old_item() {
    let (mut cat, lib) = setup("reidentified");
    song(&lib.join("a.score"), "a", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    let old = by_title(&cat, "Song a").id;
    song(&lib.join("a.score"), "other", "r1");
    run(&mut cat, root);
    assert_eq!(cat.item_count().unwrap(), 2);
    assert!(cat.item(old).unwrap().unwrap().paths[0].missing);
    assert_eq!(live(&by_title(&cat, "Song other")), vec![lib.join("a.score")]);
}

#[test]
fn a_second_live_copy_is_a_duplicate_not_a_move() {
    let (mut cat, lib) = setup("copy");
    song(&lib.join("a.score"), "a", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    let id = by_title(&cat, "Song a").id;
    fs::copy(lib.join("a.score"), lib.join("copy of a.score")).unwrap();
    let report = run(&mut cat, root);
    assert_eq!((report.duplicates, report.moved), (1, 0));
    let item = cat.item(id).unwrap().unwrap();
    assert_eq!(cat.item_count().unwrap(), 1);
    let mut paths = live(&item);
    paths.sort();
    assert_eq!(paths, vec![lib.join("a.score"), lib.join("copy of a.score")]);
    // nothing is resolved by itself, and a rescan does not change that
    run(&mut cat, root);
    assert_eq!(live(&cat.item(id).unwrap().unwrap()).len(), 2);
    assert!(cat.item(id).unwrap().unwrap().paths.iter().all(|m| m.role == CopyRole::Unclassified));
}

#[test]
fn a_diverged_copy_with_the_same_identity_is_also_a_duplicate() {
    let (mut cat, lib) = setup("diverged");
    song(&lib.join("a.score"), "a", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    song(&lib.join("b.score"), "a", "r2");
    let probe = HeaderProbe.probe(&lib.join("b.score")).unwrap();
    let id = by_title(&cat, "Song a").id;
    assert_eq!(cat.apply_probe(&lib.join("b.score"), Some(root), probe).unwrap(), sashimi_library::resolve::Applied::Duplicate(sashimi_library::catalog::DuplicateId(id)));
}

#[test]
fn a_scan_that_was_cut_short_marks_nothing_missing() {
    let (mut cat, lib) = setup("truncated");
    for n in 0..4 {
        song(&lib.join(format!("s{n}.score")), &format!("s{n}"), "r1");
    }
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    let cut = scan(&mut cat, root, &HeaderProbe, &ScanLimits { max_files: 1, ..ScanLimits::default() }).unwrap();
    assert!(cut.truncated);
    assert!(cat.items().unwrap().iter().all(|i| i.paths.iter().all(|p| !p.missing) && i.availability == Availability::Local));
}

#[test]
fn reconcile_marks_only_files_that_are_really_gone() {
    let (mut cat, lib) = setup("reconcile");
    song(&lib.join("gone.score"), "g", "r1");
    song(&lib.join("excluded.score"), "e", "r1");
    song(&lib.join("kept.score"), "k", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    fs::remove_file(lib.join("gone.score")).unwrap();
    // a file that still exists but is no longer scanned (excluded now) is not "missing"
    cat.set_exclusions(root, vec!["excluded.score".into()]).unwrap();
    run(&mut cat, root);
    assert!(by_title(&cat, "Song g").paths[0].missing);
    assert!(!by_title(&cat, "Song e").paths[0].missing);
    assert!(!by_title(&cat, "Song k").paths[0].missing);
    let seen: HashSet<PathBuf> = HashSet::new();
    cat.reconcile_missing(root, &seen).unwrap();
    assert!(!by_title(&cat, "Song k").paths[0].missing, "kept.score exists on disk, so it is not missing whatever was seen");
}

#[test]
fn add_individual_outside_roots_creates_item_without_root() {
    let (mut cat, lib) = setup("individual");
    song(&lib.join("alone.score"), "a", "r1");
    song(&lib.join("neighbour.score"), "n", "r1");
    let probe = Counting(Cell::new(0));
    let id = cat.add_individual(&lib.join("alone.score"), &probe).unwrap();
    assert_eq!(probe.0.get(), 1);
    assert_eq!(cat.item_count().unwrap(), 1, "the parent folder is not scanned");
    let item = cat.item(id).unwrap().unwrap();
    assert_eq!(item.paths[0].root, None);
    assert!(cat.roots().unwrap().is_empty());
    // adding the same file again changes nothing
    assert_eq!(cat.add_individual(&lib.join("alone.score"), &probe).unwrap(), id);
    assert_eq!(cat.item_count().unwrap(), 1);
    assert_eq!(cat.item(id).unwrap().unwrap().paths.len(), 1);
    let _ = ItemId(0);
}

#[test]
fn an_individual_file_inside_an_authorized_folder_is_attributed_to_the_innermost_root() {
    let (mut cat, lib) = setup("inner-root");
    song(&lib.join("sub/x.score"), "x", "r1");
    let outer = cat.authorize_root(&lib).unwrap();
    let inner = cat.authorize_root(&lib.join("sub")).unwrap();
    let id = cat.add_individual(&lib.join("sub/x.score"), &HeaderProbe).unwrap();
    assert_eq!(cat.item(id).unwrap().unwrap().paths[0].root, Some(inner));
    assert_ne!(outer, inner);
}

#[test]
fn a_copy_of_a_file_edited_since_it_was_indexed_is_still_a_copy() {
    // the copy is visited first (its name sorts before the original) while the catalog still holds the original's old content
    let (mut cat, lib) = setup("edited-then-copied");
    song(&lib.join("original.score"), "a", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    let id = by_title(&cat, "Song a").id;
    song(&lib.join("original.score"), "a", "r2");
    fs::copy(lib.join("original.score"), lib.join("0 copy.score")).unwrap();
    let probe = HeaderProbe.probe(&lib.join("0 copy.score")).unwrap();
    assert_eq!(cat.apply_probe(&lib.join("0 copy.score"), Some(root), probe).unwrap(), Applied::Duplicate(sashimi_library::catalog::DuplicateId(id)));
}

#[test]
fn a_file_that_arrives_as_a_sibling_vanishes_is_that_siblings_move_and_the_other_copy_stays() {
    let (mut cat, lib, root) = {
        let (cat, lib) = setup("move-beside-a-copy");
        let mut cat = cat;
        let root = cat.authorize_root(&lib).unwrap();
        (cat, lib, root)
    };
    song(&lib.join("a.score"), "a", "r1");
    fs::copy(lib.join("a.score"), lib.join("b.score")).unwrap();
    run(&mut cat, root);
    let id = by_title(&cat, "Song a").id;
    assert_eq!(live(&cat.item(id).unwrap().unwrap()).len(), 2);
    fs::rename(lib.join("b.score"), lib.join("c.score")).unwrap();
    let probe = HeaderProbe.probe(&lib.join("c.score")).unwrap();
    assert_eq!(cat.apply_probe(&lib.join("c.score"), Some(root), probe).unwrap(), Applied::Moved { item: id, from: lib.join("b.score") });
    let item = cat.item(id).unwrap().unwrap();
    let mut live_now = live(&item);
    live_now.sort();
    assert_eq!(live_now, vec![lib.join("a.score"), lib.join("c.score")]);
    assert_eq!(item.paths.len(), 2, "the vanished path is replaced by the new one, not kept");
}

#[test]
fn re_applying_a_file_without_a_root_keeps_the_root_it_was_found_under() {
    let (mut cat, lib) = setup("keep-root");
    song(&lib.join("a.score"), "a", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    song(&lib.join("a.score"), "a", "r2");
    let probe = HeaderProbe.probe(&lib.join("a.score")).unwrap();
    cat.apply_probe(&lib.join("a.score"), None, probe).unwrap();
    assert_eq!(by_title(&cat, "Song a").paths[0].root, Some(root));
}

#[test]
fn a_file_added_by_hand_that_leaves_is_noticed_without_any_folder_scan() {
    let (mut cat, lib) = setup("individual-gone");
    song(&lib.join("alone.score"), "a", "r1");
    song(&lib.join("stays.score"), "s", "r1");
    let gone = cat.add_individual(&lib.join("alone.score"), &HeaderProbe).unwrap();
    let stays = cat.add_individual(&lib.join("stays.score"), &HeaderProbe).unwrap();
    fs::remove_file(lib.join("alone.score")).unwrap();
    cat.reconcile_individuals().unwrap();
    let item = cat.item(gone).unwrap().unwrap();
    assert!(item.paths[0].missing);
    assert_eq!(item.availability, Availability::Unavailable);
    assert_eq!(item.meta.title, "Song a");
    assert_eq!(cat.item(stays).unwrap().unwrap().availability, Availability::Local);
}

#[test]
fn a_copy_of_a_song_that_was_edited_since_indexing_is_a_duplicate_not_a_replacement() {
    let base = dir("edited-original");
    let (lib, backup) = (base.join("lib"), base.join("backup"));
    let mut cat = Catalog::open(&base.join("catalog")).unwrap();
    song(&lib.join("a.score"), "a", "r1");
    let r1 = cat.authorize_root(&lib).unwrap();
    run(&mut cat, r1);
    let mut item = by_title(&cat, "Song a");
    let id = item.id;
    item.paths[0].role = CopyRole::Primary;
    cat.upsert_item(item).unwrap();
    // the user copies the file, then keeps editing the original: the catalog was never told about the save
    fs::create_dir_all(&backup).unwrap();
    fs::copy(lib.join("a.score"), backup.join("a-copy.score")).unwrap();
    fs::write(lib.join("a.score"), r#"{"id":"a","rev":"r2","title":"Song a","edited":true}"#).unwrap();
    let r2 = cat.authorize_root(&backup).unwrap();
    let report = run(&mut cat, r2);
    assert_eq!((report.duplicates, report.repaired), (1, 0));
    let item = cat.item(id).unwrap().unwrap();
    assert_eq!(live(&item).len(), 2, "both files are still mapped");
    assert!(item.paths.iter().any(|m| m.path == lib.join("a.score") && m.role == CopyRole::Primary && !m.missing), "the primary stays where it was");
    assert_eq!(cat.duplicates().unwrap().len(), 1, "the new copy waits for the user to classify it");
    assert_eq!(cat.writable_primary(&sashimi_library::identity::CompositionId("a".into())), Ok(Some(lib.join("a.score"))));
}

#[test]
fn a_file_that_now_holds_another_identity_still_stops_being_a_copy() {
    // the same rule that keeps a swap correct: only a changed file that declares something else has left the identity
    let (mut cat, lib) = setup("changed-identity");
    song(&lib.join("a.score"), "a", "r1");
    let root = cat.authorize_root(&lib).unwrap();
    run(&mut cat, root);
    let id = by_title(&cat, "Song a").id;
    song(&lib.join("a.score"), "z", "r1");
    song(&lib.join("elsewhere.score"), "a", "r1");
    run(&mut cat, root);
    let item = cat.item(id).unwrap().unwrap();
    assert_eq!(live(&item), vec![lib.join("elsewhere.score")]);
}
