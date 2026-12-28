use sashimi_library::catalog::{Catalog, CopyRole, DuplicateId, Item, RootId};
use sashimi_library::duplicates::{Classification, PrimaryError};
use sashimi_library::identity::{CompositionId, ItemKey};
use sashimi_library::probe::{DocumentProbe, ExternalProbe, HeaderProbe, ModifiedState};
use sashimi_library::scan::{ScanLimits, scan};
use std::fs;
use std::path::{Path, PathBuf};

#[path = "../../formats/tests/fixture/mod.rs"]
mod fixture;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-dups-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
fn song(path: &Path, id: &str, rev: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!(r#"{{"id":"{id}","rev":"{rev}","title":"Song {id}"}}"#)).unwrap();
}
fn setup(name: &str) -> (Catalog, PathBuf, RootId) {
    let base = dir(name);
    let lib = base.join("lib");
    fs::create_dir_all(&lib).unwrap();
    let mut cat = Catalog::open(&base.join("catalog")).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    (cat, lib, root)
}
fn run(cat: &mut Catalog, root: RootId) {
    scan(cat, root, &HeaderProbe, &ScanLimits::default()).unwrap();
}
fn comp(id: &str) -> CompositionId {
    CompositionId(id.into())
}
fn item(cat: &Catalog, id: &str) -> Item {
    cat.item_by_key(&ItemKey::Native(comp(id))).unwrap().unwrap()
}
fn role_of(cat: &Catalog, id: &str, path: &Path) -> CopyRole {
    item(cat, id).paths.iter().find(|m| m.path == path).unwrap().role
}
/// Two accessible files with one identity, as a copy in the file manager makes them.
fn two_copies(name: &str) -> (Catalog, PathBuf, RootId, DuplicateId) {
    let (mut cat, lib, root) = setup(name);
    song(&lib.join("a.score"), "x", "r1");
    run(&mut cat, root);
    fs::copy(lib.join("a.score"), lib.join("b.score")).unwrap();
    run(&mut cat, root);
    let id = cat.duplicates().unwrap()[0].id;
    (cat, lib, root, id)
}
fn bytes(lib: &Path) -> Vec<(Vec<u8>, std::time::SystemTime)> {
    ["a.score", "b.score"].iter().map(|n| (fs::read(lib.join(n)).unwrap(), fs::metadata(lib.join(n)).unwrap().modified().unwrap())).collect()
}

#[test]
fn file_copy_in_file_manager_is_duplicate_not_move() {
    let (mut cat, lib, root) = setup("fm-copy");
    song(&lib.join("a.score"), "x", "r1");
    run(&mut cat, root);
    let before = item(&cat, "x").paths[0].clone();
    fs::copy(lib.join("a.score"), lib.join("b.score")).unwrap();
    run(&mut cat, root);
    let groups = cat.duplicates().unwrap();
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].composition, comp("x"));
    let mut paths: Vec<_> = groups[0].copies.iter().map(|c| c.path.clone()).collect();
    paths.sort();
    assert_eq!(paths, vec![lib.join("a.score"), lib.join("b.score")]);
    // the first mapping was not touched by the second file arriving
    assert_eq!(item(&cat, "x").paths.iter().find(|m| m.path == lib.join("a.score")).unwrap(), &before);
    assert_eq!(cat.item_count().unwrap(), 1);
}

#[test]
fn a_duplicate_shows_each_copys_revision_time_and_modified_state() {
    let (mut cat, lib, root) = setup("details");
    fs::write(lib.join("a.score"), r#"{"id":"x","rev":"r1","title":"Song x"}"#).unwrap();
    fs::write(lib.join("b.score"), r#"{"id":"x","rev":"r2","title":"Song x","modified":true}"#).unwrap();
    run(&mut cat, root);
    let g = &cat.duplicates().unwrap()[0];
    let a = g.copies.iter().find(|c| c.path.ends_with("a.score")).unwrap();
    let b = g.copies.iter().find(|c| c.path.ends_with("b.score")).unwrap();
    assert_eq!((a.revision.as_ref().map(|r| r.0.as_str()), a.modified_state), (Some("r1"), ModifiedState::Clean));
    assert_eq!((b.revision.as_ref().map(|r| r.0.as_str()), b.modified_state), (Some("r2"), ModifiedState::Modified));
    assert!(a.mtime > 0 && b.mtime > 0);
}

#[test]
fn unresolved_duplicate_blocks_writable_primary() {
    let (cat, _lib, _root, _id) = two_copies("blocked");
    assert_eq!(cat.writable_primary(&comp("x")).unwrap_err(), PrimaryError::Unresolved);
}

#[test]
fn a_single_copy_is_its_own_writable_primary_without_any_review() {
    let (mut cat, lib, root) = setup("single");
    song(&lib.join("a.score"), "x", "r1");
    run(&mut cat, root);
    assert_eq!(cat.writable_primary(&comp("x")).unwrap(), Some(lib.join("a.score")));
    assert_eq!(cat.writable_primary(&comp("nobody")).unwrap(), None);
    assert!(cat.duplicates().unwrap().is_empty());
}

#[test]
fn at_most_one_primary_per_composition() {
    let (mut cat, lib, _root, id) = two_copies("one-primary");
    cat.classify(id, &lib.join("a.score"), Classification::Primary).unwrap();
    // a second primary is refused, and nothing is demoted behind the user's back
    assert_eq!(cat.classify(id, &lib.join("b.score"), Classification::Primary).unwrap_err(), PrimaryError::AlreadyPrimary);
    assert_eq!(role_of(&cat, "x", &lib.join("a.score")), CopyRole::Primary);
    assert_eq!(role_of(&cat, "x", &lib.join("b.score")), CopyRole::Unclassified);
    assert_eq!(cat.writable_primary(&comp("x")).unwrap(), Some(lib.join("a.score")));
    // promotion is the explicit way: the old primary becomes a read-only replica
    cat.promote(&comp("x"), &lib.join("b.score")).unwrap();
    assert_eq!(role_of(&cat, "x", &lib.join("b.score")), CopyRole::Primary);
    assert_eq!(role_of(&cat, "x", &lib.join("a.score")), CopyRole::Replica);
    assert_eq!(cat.writable_primary(&comp("x")).unwrap(), Some(lib.join("b.score")));
}

#[test]
fn a_replica_and_a_backup_resolve_the_review() {
    let (mut cat, lib, _root, id) = two_copies("resolved");
    cat.classify(id, &lib.join("a.score"), Classification::Primary).unwrap();
    assert_eq!(cat.duplicates().unwrap().len(), 1, "one copy is chosen, the other still waits");
    cat.classify(id, &lib.join("b.score"), Classification::ReadOnlyReplica).unwrap();
    assert!(cat.duplicates().unwrap().is_empty());
    assert_eq!(cat.writable_primary(&comp("x")).unwrap(), Some(lib.join("a.score")));
    // a replica alone is never writable
    let (mut cat, lib, _root, id) = two_copies("replica-only");
    cat.classify(id, &lib.join("a.score"), Classification::ReadOnlyReplica).unwrap();
    cat.classify(id, &lib.join("b.score"), Classification::ReadOnlyReplica).unwrap();
    assert_eq!(cat.writable_primary(&comp("x")).unwrap(), None);
}

#[test]
fn new_identity_records_provenance() {
    let (mut cat, lib, root, id) = two_copies("new-id");
    let before = bytes(&lib);
    let pending = cat.classify(id, &lib.join("b.score"), Classification::NewIdentity { provenance: comp("x") }).unwrap().expect("a rewrite is requested");
    assert_eq!(pending.path, lib.join("b.score"));
    assert_eq!(pending.provenance, comp("x"));
    assert_ne!(pending.new_id, comp("x"));
    // the catalog follows the new identity; the file on disk is not touched
    assert_eq!(bytes(&lib), before);
    let fresh = cat.item_by_key(&ItemKey::Native(pending.new_id.clone())).unwrap().unwrap();
    assert_eq!(fresh.provenance, Some(comp("x")));
    assert_eq!(fresh.paths.len(), 1);
    assert_eq!(fresh.paths[0].path, lib.join("b.score"));
    assert_eq!(item(&cat, "x").paths.len(), 1);
    assert_eq!(item(&cat, "x").provenance, None);
    assert!(cat.duplicates().unwrap().is_empty());
    // the file still declares the old identity until it is rewritten: a rescan must not undo the decision
    run(&mut cat, root);
    run(&mut cat, root);
    assert_eq!(cat.item_count().unwrap(), 2);
    assert!(cat.duplicates().unwrap().is_empty());
    assert_eq!(cat.item_by_key(&ItemKey::Native(pending.new_id.clone())).unwrap().unwrap().paths[0].path, lib.join("b.score"));
    // the file is edited in place and still declares the old identity: it is read again, and still belongs to the new item
    song(&lib.join("b.score"), "x", "r5");
    run(&mut cat, root);
    assert_eq!(cat.item_count().unwrap(), 2);
    assert!(cat.duplicates().unwrap().is_empty());
    let fresh = cat.item_by_key(&ItemKey::Native(pending.new_id.clone())).unwrap().unwrap();
    assert_eq!(fresh.paths.len(), 1);
    assert_eq!(fresh.paths[0].revision.as_ref().map(|r| r.0.as_str()), Some("r5"));
    assert_eq!(fresh.paths[0].declared, Some(ItemKey::Native(comp("x"))));
    assert_eq!(item(&cat, "x").paths.len(), 1);
    // once the file is rewritten with the new identity everything agrees and nothing remembers the old claim
    song(&lib.join("b.score"), &pending.new_id.0, "r1");
    run(&mut cat, root);
    let fresh = cat.item_by_key(&ItemKey::Native(pending.new_id.clone())).unwrap().unwrap();
    assert_eq!(fresh.paths.len(), 1);
    assert_eq!(fresh.paths[0].declared, None);
    assert_eq!(fresh.provenance, Some(comp("x")), "provenance survives the rewrite");
}

#[test]
fn classification_never_writes_either_file() {
    for (n, c) in [Classification::Primary, Classification::ReadOnlyReplica, Classification::UnindexedBackup, Classification::CompareFirst, Classification::NewIdentity { provenance: comp("x") }].into_iter().enumerate() {
        let (mut cat, lib, _root, id) = two_copies(&format!("nowrite{n}"));
        let before = bytes(&lib);
        cat.classify(id, &lib.join("b.score"), c).unwrap();
        assert_eq!(bytes(&lib), before);
    }
}

#[test]
fn compare_first_decides_nothing() {
    let (mut cat, lib, _root, id) = two_copies("compare");
    cat.classify(id, &lib.join("a.score"), Classification::CompareFirst).unwrap();
    assert_eq!(role_of(&cat, "x", &lib.join("a.score")), CopyRole::Unclassified);
    assert_eq!(cat.duplicates().unwrap().len(), 1);
    assert_eq!(cat.writable_primary(&comp("x")).unwrap_err(), PrimaryError::Unresolved);
}

#[test]
fn backup_classification_leaves_copy_out_of_search() {
    let (mut cat, lib, _root, id) = two_copies("backup");
    cat.classify(id, &lib.join("b.score"), Classification::UnindexedBackup).unwrap();
    let paths: Vec<PathBuf> = item(&cat, "x").indexed_paths().map(|m| m.path.clone()).collect();
    assert_eq!(paths, vec![lib.join("a.score")]);
    assert!(cat.duplicates().unwrap().is_empty());
    // the copy is still known, so a later scan does not take it for a new arrival
    assert_eq!(item(&cat, "x").paths.len(), 2);
    assert_eq!(cat.writable_primary(&comp("x")).unwrap(), Some(lib.join("a.score")));
}

#[test]
fn a_classification_survives_a_rescan_and_a_reopen() {
    let (mut cat, lib, root, id) = two_copies("persist");
    cat.classify(id, &lib.join("a.score"), Classification::Primary).unwrap();
    cat.classify(id, &lib.join("b.score"), Classification::ReadOnlyReplica).unwrap();
    // an edit to the replica is read again without changing its role
    song(&lib.join("b.score"), "x", "r9");
    run(&mut cat, root);
    let dir = cat.dir().to_path_buf();
    drop(cat);
    let cat = Catalog::open(&dir).unwrap();
    assert_eq!(role_of(&cat, "x", &lib.join("a.score")), CopyRole::Primary);
    assert_eq!(role_of(&cat, "x", &lib.join("b.score")), CopyRole::Replica);
    assert_eq!(cat.writable_primary(&comp("x")).unwrap(), Some(lib.join("a.score")));
}

#[test]
fn a_renamed_primary_stays_primary() {
    let (mut cat, lib, root, id) = two_copies("rename-primary");
    cat.classify(id, &lib.join("a.score"), Classification::Primary).unwrap();
    cat.classify(id, &lib.join("b.score"), Classification::ReadOnlyReplica).unwrap();
    fs::rename(lib.join("a.score"), lib.join("renamed.score")).unwrap();
    run(&mut cat, root);
    assert_eq!(role_of(&cat, "x", &lib.join("renamed.score")), CopyRole::Primary);
    assert_eq!(cat.writable_primary(&comp("x")).unwrap(), Some(lib.join("renamed.score")));
}

#[test]
fn classifying_a_path_that_is_not_a_copy_or_an_unknown_group_is_refused() {
    let (mut cat, lib, _root, id) = two_copies("not-a-copy");
    assert_eq!(cat.classify(id, &lib.join("other.score"), Classification::Primary).unwrap_err(), PrimaryError::NotACopy);
    assert_eq!(cat.classify(DuplicateId(sashimi_library::catalog::ItemId(999)), &lib.join("a.score"), Classification::Primary).unwrap_err(), PrimaryError::NotACopy);
    assert_eq!(cat.classify(id, &lib.join("a.score"), Classification::NewIdentity { provenance: comp("not-x") }).unwrap_err(), PrimaryError::NotACopy);
    assert_eq!(cat.promote(&comp("x"), &lib.join("other.score")).unwrap_err(), PrimaryError::NotACopy);
}

#[test]
fn two_identical_external_files_are_not_an_identity_conflict() {
    let base = dir("external");
    let lib = base.join("lib");
    fs::create_dir_all(&lib).unwrap();
    let mut cat = Catalog::open(&base.join("catalog")).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    fs::write(lib.join("a.gp5"), fixture::gp5_minimal(b"")).unwrap();
    fs::copy(lib.join("a.gp5"), lib.join("b.gp5")).unwrap();
    scan(&mut cat, root, &ExternalProbe, &ScanLimits::default()).unwrap();
    assert!(cat.duplicates().unwrap().is_empty());
    assert_eq!(cat.item_count().unwrap(), 1);
    let _ = ExternalProbe.probe(&lib.join("a.gp5")).unwrap();
}
