use sashimi_library::catalog::{Availability, Catalog, CopyRole, ItemId, PersonalState};
use sashimi_library::identity::{CompositionId, ItemKey};
use sashimi_library::probe::{HeaderProbe, ModifiedState};
use sashimi_library::quarantine::{DEFAULT_QUARANTINE_DAYS, QuarantineError, Trash};
use sashimi_library::scan::{ScanLimits, scan};
use std::cell::RefCell;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-quarantine-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
fn song(path: &Path, id: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!(r#"{{"id":"{id}","rev":"r1","title":"Song {id}"}}"#)).unwrap();
}
fn setup(name: &str) -> (Catalog, PathBuf) {
    let base = dir(name);
    let lib = base.join("lib");
    fs::create_dir_all(&lib).unwrap();
    (Catalog::open(&base.join("catalog")).unwrap(), lib)
}
fn indexed(cat: &mut Catalog, lib: &Path, id: &str) -> ItemId {
    song(&lib.join(format!("{id}.score")), id);
    cat.add_individual(&lib.join(format!("{id}.score")), &HeaderProbe).unwrap()
}
#[derive(Default)]
struct FakeTrash {
    taken: RefCell<Vec<PathBuf>>,
    fail: bool,
}
impl Trash for FakeTrash {
    fn trash(&self, path: &Path) -> io::Result<()> {
        if self.fail {
            return Err(io::Error::other("il cestino non è raggiungibile"));
        }
        self.taken.borrow_mut().push(path.to_path_buf());
        Ok(())
    }
}
const DAY: i64 = 24 * 3600;

#[test]
fn remove_from_library_keeps_file_and_quarantines_record() {
    let (mut cat, lib) = setup("remove");
    let id = indexed(&mut cat, &lib, "a");
    let mut state = PersonalState::default();
    state.labels.insert("study".into());
    state.favorite = true;
    state.note = "bridge is hard".into();
    cat.set_personal(id, state.clone()).unwrap();
    let before = fs::read(lib.join("a.score")).unwrap();
    cat.remove_from_library(id, 1_000).unwrap();
    assert!(cat.item(id).unwrap().is_none());
    assert_eq!(cat.item_count().unwrap(), 0);
    assert_eq!(cat.personal(id).unwrap(), PersonalState::default(), "nothing of the personal state stays behind in the catalog");
    assert_eq!(fs::read(lib.join("a.score")).unwrap(), before, "the musical file is never touched");
    let rec = cat.quarantined(id).unwrap().expect("the record waits in quarantine");
    assert_eq!((rec.removed_at, rec.labels.clone(), rec.prior_paths.clone()), (1_000, state.clone(), vec![lib.join("a.score")]));
    assert_eq!(rec.item.meta.title, "Song a");
    // and it comes back whole, with the same number, its labels and its path
    cat.restore(id).unwrap();
    let back = cat.item(id).unwrap().unwrap();
    assert_eq!(back, rec.item);
    assert_eq!(cat.personal(id).unwrap(), state);
    assert!(cat.quarantined(id).unwrap().is_none());
}

#[test]
fn a_removed_file_is_not_added_back_by_the_next_scan_but_can_be_added_on_purpose() {
    let (mut cat, lib) = setup("not-readded");
    let root = cat.authorize_root(&lib).unwrap();
    song(&lib.join("a.score"), "a");
    song(&lib.join("b.score"), "b");
    scan(&mut cat, root, &HeaderProbe, &ScanLimits::default()).unwrap();
    let a = cat.item_by_key(&ItemKey::Native(CompositionId("a".into()))).unwrap().unwrap().id;
    cat.remove_from_library(a, 5).unwrap();
    let report = scan(&mut cat, root, &HeaderProbe, &ScanLimits::default()).unwrap();
    assert_eq!(cat.item_count().unwrap(), 1);
    assert_eq!(report.skipped_removed, 1);
    // opening it again is an explicit act: that adds it, and the old record is no longer something to restore
    let again = cat.add_individual(&lib.join("a.score"), &HeaderProbe).unwrap();
    assert_eq!(cat.item_count().unwrap(), 2);
    assert!(!cat.is_ignored(&lib.join("a.score")).unwrap());
    assert_eq!(cat.restore(a).unwrap_err(), QuarantineError::AlreadyInLibrary);
    let _ = again;
    scan(&mut cat, root, &HeaderProbe, &ScanLimits::default()).unwrap();
    assert_eq!(cat.item_count().unwrap(), 2, "added on purpose, so scans keep it");
}

#[test]
fn quarantine_default_is_30_days() {
    assert_eq!(DEFAULT_QUARANTINE_DAYS, 30);
    let (mut cat, lib) = setup("30days");
    let id = indexed(&mut cat, &lib, "a");
    cat.remove_from_library(id, 1_000).unwrap();
    assert_eq!(cat.quarantine_days().unwrap(), 30);
    assert_eq!(cat.purge_expired(1_000 + 29 * DAY, 30).unwrap(), 0);
    assert!(cat.quarantined(id).unwrap().is_some());
    assert_eq!(cat.purge_expired(1_000 + 31 * DAY, 30).unwrap(), 1);
    assert!(cat.quarantined(id).unwrap().is_none());
    assert_eq!(cat.restore(id).unwrap_err(), QuarantineError::NotInQuarantine);
}

#[test]
fn quarantine_days_configurable() {
    let (mut cat, lib) = setup("configurable");
    let id = indexed(&mut cat, &lib, "a");
    cat.set_quarantine_days(7).unwrap();
    assert_eq!(cat.quarantine_days().unwrap(), 7);
    cat.remove_from_library(id, 0).unwrap();
    assert_eq!(cat.purge_due(6 * DAY).unwrap(), 0);
    assert_eq!(cat.purge_due(8 * DAY).unwrap(), 1);
    // the setting is kept with the catalog
    let dir = cat.dir().to_path_buf();
    drop(cat);
    assert_eq!(Catalog::open(&dir).unwrap().quarantine_days().unwrap(), 7);
}

#[test]
fn purging_a_record_never_touches_the_file_and_never_makes_the_scan_forget_it_was_removed() {
    let (mut cat, lib) = setup("purge");
    let root = cat.authorize_root(&lib).unwrap();
    song(&lib.join("a.score"), "a");
    scan(&mut cat, root, &HeaderProbe, &ScanLimits::default()).unwrap();
    let id = cat.item_by_key(&ItemKey::Native(CompositionId("a".into()))).unwrap().unwrap().id;
    cat.remove_from_library(id, 0).unwrap();
    cat.purge_expired(100 * DAY, 30).unwrap();
    assert!(lib.join("a.score").exists());
    scan(&mut cat, root, &HeaderProbe, &ScanLimits::default()).unwrap();
    assert_eq!(cat.item_count().unwrap(), 0, "a file the user removed does not come back on its own after the record expires");
}

#[test]
fn quarantine_stores_no_musical_payload() {
    let (mut cat, lib) = setup("small");
    let id = indexed(&mut cat, &lib, "a");
    let mut state = PersonalState::default();
    state.labels.extend(["one".to_string(), "two".to_string()]);
    cat.set_personal(id, state).unwrap();
    cat.remove_from_library(id, 1).unwrap();
    let json = cat.quarantined(id).unwrap().unwrap().to_json();
    assert!(json.len() < 16 * 1024, "{} bytes", json.len());
    // the record knows where the file was and what it was called, not what it contained
    assert!(json.contains("Song a") && !json.contains("\"notes\"") && !json.contains("\"bars\""));
    // and it reads back the same
    assert_eq!(sashimi_library::quarantine::QuarantineRecord::from_json(&json).unwrap(), cat.quarantined(id).unwrap().unwrap());
}

#[test]
fn delete_local_primary_uses_trash_and_keeps_remote_and_projects() {
    let (mut cat, lib) = setup("trash");
    let id = indexed(&mut cat, &lib, "a");
    let trash = FakeTrash::default();
    cat.delete_local_primary(id, &trash).unwrap();
    assert_eq!(*trash.taken.borrow(), vec![lib.join("a.score")]);
    // the item and everything that refers to it stay: only the local file is gone
    let item = cat.item(id).unwrap().expect("the catalog record is not deleted");
    assert!(item.paths.iter().all(|m| m.missing));
    assert_eq!(item.availability, Availability::Unavailable);
    assert_eq!(item.meta.title, "Song a");
    assert!(cat.quarantined(id).unwrap().is_none());
}

#[test]
fn trash_failure_leaves_file_and_mapping() {
    let (mut cat, lib) = setup("trash-fails");
    let id = indexed(&mut cat, &lib, "a");
    let before = cat.item(id).unwrap().unwrap();
    let err = cat.delete_local_primary(id, &FakeTrash { fail: true, ..Default::default() }).unwrap_err();
    assert!(matches!(err, QuarantineError::Trash(_)), "{err:?}");
    assert!(lib.join("a.score").exists());
    assert_eq!(cat.item(id).unwrap().unwrap(), before);
}

#[test]
fn only_the_primary_is_deleted_and_an_unresolved_pair_is_refused() {
    let (mut cat, lib) = setup("which");
    let root = cat.authorize_root(&lib).unwrap();
    song(&lib.join("a.score"), "a");
    fs::copy(lib.join("a.score"), lib.join("b.score")).unwrap();
    scan(&mut cat, root, &HeaderProbe, &ScanLimits::default()).unwrap();
    let id = cat.item_by_key(&ItemKey::Native(CompositionId("a".into()))).unwrap().unwrap().id;
    let trash = FakeTrash::default();
    assert_eq!(cat.delete_local_primary(id, &trash).unwrap_err(), QuarantineError::Unresolved);
    assert!(trash.taken.borrow().is_empty());
    let group = cat.duplicates().unwrap().remove(0).id;
    cat.classify(group, &lib.join("b.score"), sashimi_library::duplicates::Classification::Primary).unwrap();
    cat.classify(group, &lib.join("a.score"), sashimi_library::duplicates::Classification::ReadOnlyReplica).unwrap();
    cat.delete_local_primary(id, &trash).unwrap();
    assert_eq!(*trash.taken.borrow(), vec![lib.join("b.score")]);
    let item = cat.item(id).unwrap().unwrap();
    assert!(item.paths.iter().find(|m| m.path == lib.join("b.score")).unwrap().missing);
    assert!(!item.paths.iter().find(|m| m.path == lib.join("a.score")).unwrap().missing, "the replica is not the primary");
}

#[test]
fn deleting_with_nothing_local_is_an_error_not_a_silent_success() {
    let (mut cat, lib) = setup("nothing");
    let id = indexed(&mut cat, &lib, "a");
    fs::remove_file(lib.join("a.score")).unwrap();
    // a file added by hand belongs to no folder, so no scan would notice it left: the check over individual files does
    cat.reconcile_individuals().unwrap();
    assert_eq!(cat.delete_local_primary(id, &FakeTrash::default()).unwrap_err(), QuarantineError::NoLocalFile);
    assert_eq!(cat.delete_local_primary(ItemId(999), &FakeTrash::default()).unwrap_err(), QuarantineError::NotFound);
    assert_eq!(cat.remove_from_library(ItemId(999), 0).unwrap_err(), QuarantineError::NotFound);
}

fn offline_item(cat: &mut Catalog, lib: &Path, id: &str, modified: ModifiedState) -> ItemId {
    let item_id = indexed(cat, lib, id);
    let mut item = cat.item(item_id).unwrap().unwrap();
    item.availability = Availability::Offline;
    item.paths[0].modified = modified;
    item.paths[0].role = CopyRole::Primary;
    cat.upsert_item(item).unwrap();
    item_id
}

#[test]
fn remove_offline_keeps_remote_reference() {
    let (mut cat, lib) = setup("offline");
    let id = offline_item(&mut cat, &lib, "a", ModifiedState::Clean);
    let trash = FakeTrash::default();
    cat.remove_offline(id, &trash).unwrap();
    assert_eq!(*trash.taken.borrow(), vec![lib.join("a.score")]);
    let item = cat.item(id).unwrap().expect("the item and its remote reference stay");
    assert_eq!(item.availability, Availability::RemoteOnly);
    assert!(item.paths.is_empty());
}

#[test]
fn modified_or_unsynchronized_download_is_never_removed_by_remove_offline() {
    for (n, state) in [ModifiedState::Modified, ModifiedState::Unknown].into_iter().enumerate() {
        let (mut cat, lib) = setup(&format!("dirty{n}"));
        let id = offline_item(&mut cat, &lib, "a", state);
        let trash = FakeTrash::default();
        assert_eq!(cat.remove_offline(id, &trash).unwrap_err(), QuarantineError::HasLocalChanges);
        assert!(trash.taken.borrow().is_empty());
        assert!(lib.join("a.score").exists());
        assert_eq!(cat.item(id).unwrap().unwrap().availability, Availability::Offline);
    }
}

#[test]
fn remove_offline_only_applies_to_an_offline_download() {
    let (mut cat, lib) = setup("not-offline");
    let id = indexed(&mut cat, &lib, "a");
    assert_eq!(cat.remove_offline(id, &FakeTrash::default()).unwrap_err(), QuarantineError::NotOffline);
}

#[test]
fn a_restored_item_is_scanned_like_any_other_again() {
    let (mut cat, lib) = setup("restored-scan");
    let root = cat.authorize_root(&lib).unwrap();
    song(&lib.join("a.score"), "a");
    scan(&mut cat, root, &HeaderProbe, &ScanLimits::default()).unwrap();
    let id = cat.item_by_key(&ItemKey::Native(CompositionId("a".into()))).unwrap().unwrap().id;
    cat.remove_from_library(id, 1).unwrap();
    assert!(cat.is_ignored(&lib.join("a.score")).unwrap());
    cat.restore(id).unwrap();
    assert!(!cat.is_ignored(&lib.join("a.score")).unwrap());
    let report = scan(&mut cat, root, &HeaderProbe, &ScanLimits::default()).unwrap();
    assert_eq!((report.skipped_removed, report.unchanged, cat.item_count().unwrap()), (0, 1, 1));
}

#[test]
fn two_live_external_copies_leave_no_single_primary_to_delete() {
    let base = dir("external-two");
    let lib = base.join("lib");
    fs::create_dir_all(&lib).unwrap();
    let mut cat = Catalog::open(&base.join("catalog")).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    // an external document is indexed by content: two files with the same bytes are one item with two paths
    let bytes = {
        #[path = "../../formats/tests/fixture/mod.rs"]
        mod fixture;
        fixture::gp5_minimal(b"")
    };
    fs::write(lib.join("a.gp5"), &bytes).unwrap();
    fs::write(lib.join("b.gp5"), &bytes).unwrap();
    scan(&mut cat, root, &sashimi_library::probe::ExternalProbe, &ScanLimits::default()).unwrap();
    assert_eq!(cat.item_count().unwrap(), 1);
    let id = cat.items().unwrap()[0].id;
    let trash = FakeTrash::default();
    assert_eq!(cat.delete_local_primary(id, &trash).unwrap_err(), QuarantineError::Unresolved);
    assert!(trash.taken.borrow().is_empty());
}
