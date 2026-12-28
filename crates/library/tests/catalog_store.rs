use sashimi_library::catalog::{Availability, Catalog, CatalogError, CopyRole, Item, ItemId, PathMapping, schema_version};
use sashimi_library::identity::{CompositionId, Fingerprint, ItemKey, RevisionId};
use sashimi_library::probe::{IndexedMeta, ModifiedState};
use std::fs;
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-store-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}
fn item(n: u32) -> Item {
    let mut i = Item::new(ItemKey::Native(CompositionId(format!("id-{n}"))), IndexedMeta { title: format!("Song {n}"), artist: "Someone".into(), track_count: 2, ..Default::default() });
    i.paths.push(PathMapping { path: format!("/music/{n}.score").into(), root: None, mtime: 100 + n as i64, size: 2048, probe_fingerprint: Fingerprint(format!("{n:064x}")), missing: false, role: CopyRole::Primary, revision: Some(RevisionId(format!("r{n}"))), modified: ModifiedState::Clean, declared: None });
    i.last_seen = 1_700_000_000;
    i
}

#[test]
fn catalog_survives_reopen() {
    let d = dir("reopen");
    let ids: Vec<ItemId> = {
        let mut c = Catalog::open(&d).unwrap();
        (1..=3).map(|n| c.upsert_item(item(n)).unwrap()).collect()
    };
    let c = Catalog::open(&d).unwrap();
    assert_eq!(c.item_count().unwrap(), 3);
    for (n, id) in (1..=3).zip(&ids) {
        let got = c.item(*id).unwrap().unwrap();
        let mut want = item(n);
        want.id = *id;
        assert_eq!(got, want);
    }
    assert_eq!(c.item_by_key(&ItemKey::Native(CompositionId("id-2".into()))).unwrap().unwrap().meta.title, "Song 2");
    assert!(c.item(ItemId(9999)).unwrap().is_none());
}

#[test]
fn an_update_replaces_the_paths_and_state_of_the_same_item() {
    let d = dir("update");
    let mut c = Catalog::open(&d).unwrap();
    let id = c.upsert_item(item(1)).unwrap();
    let mut again = c.item(id).unwrap().unwrap();
    // two copies, deliberately not in alphabetical order: the order they were given is the order they come back
    again.paths = vec![
        PathMapping { path: "/zeta/1.score".into(), root: None, mtime: 5, size: 7, probe_fingerprint: Fingerprint("ab".into()), missing: false, role: CopyRole::Replica, revision: None, modified: ModifiedState::Modified, declared: None },
        PathMapping { path: "/alpha/1.score".into(), root: Some(sashimi_library::catalog::RootId(3)), mtime: 6, size: 8, probe_fingerprint: Fingerprint("cd".into()), missing: true, role: CopyRole::Backup, revision: Some(RevisionId("r9".into())), modified: ModifiedState::Unknown, declared: Some(ItemKey::Native(CompositionId("old".into()))) },
    ];
    again.availability = Availability::Unavailable;
    again.provenance = Some(CompositionId("origin".into()));
    again.stale = true;
    c.upsert_item(again.clone()).unwrap();
    assert_eq!(c.item(id).unwrap().unwrap(), again);
    assert_eq!(c.item_count().unwrap(), 1);
}

#[test]
fn a_second_new_item_with_a_known_key_is_refused_not_merged() {
    let d = dir("dupkey");
    let mut c = Catalog::open(&d).unwrap();
    let id = c.upsert_item(item(1)).unwrap();
    assert_eq!(c.upsert_item(item(1)).unwrap_err(), CatalogError::KeyExists(id));
    assert_eq!(c.item_count().unwrap(), 1);
}

#[test]
fn deleting_catalog_directory_leaves_documents_untouched() {
    let docs = dir("docs");
    let catalog_dir = dir("gone");
    let file = docs.join("a.score");
    fs::write(&file, b"musical bytes").unwrap();
    let before = (fs::read(&file).unwrap(), fs::metadata(&file).unwrap().modified().unwrap());
    {
        let mut c = Catalog::open(&catalog_dir).unwrap();
        let mut i = item(1);
        i.paths[0].path = file.clone();
        c.upsert_item(i).unwrap();
    }
    fs::remove_dir_all(&catalog_dir).unwrap();
    assert_eq!(before, (fs::read(&file).unwrap(), fs::metadata(&file).unwrap().modified().unwrap()));
    // and a fresh catalog starts empty rather than failing
    assert_eq!(Catalog::open(&catalog_dir).unwrap().item_count().unwrap(), 0);
}

#[test]
fn unknown_future_schema_is_refused_not_overwritten() {
    let d = dir("future");
    drop(Catalog::open(&d).unwrap());
    let db = d.join("catalog.db");
    rusqlite::Connection::open(&db).unwrap().pragma_update(None, "user_version", 99).unwrap();
    let before = fs::read(&db).unwrap();
    match Catalog::open(&d) {
        Err(CatalogError::TooNew { found, supported }) => assert_eq!((found, supported), (99, schema_version())),
        other => panic!("expected TooNew, got {:?}", other.map(|_| ())),
    }
    assert_eq!(fs::read(&db).unwrap(), before);
}

#[test]
fn metadata_is_bounded_so_no_payload_hides_in_the_catalog() {
    let d = dir("bound");
    let mut c = Catalog::open(&d).unwrap();
    let mut big = item(1);
    big.meta.credits = vec!["x".repeat(17 * 1024)];
    assert_eq!(c.upsert_item(big).unwrap_err(), CatalogError::MetaTooLarge);
    assert_eq!(c.item_count().unwrap(), 0);
}

#[test]
fn schema_version_is_one() {
    assert_eq!(schema_version(), 1);
}

#[test]
#[ignore]
fn catalog_scale_report() {
    let d = dir("scale");
    let mut c = Catalog::open(&d).unwrap();
    let t = std::time::Instant::now();
    c.upsert_items((0..50_000).map(item).collect()).unwrap();
    let insert = t.elapsed();
    let t = std::time::Instant::now();
    let mut found = 0;
    for n in (0..50_000).step_by(97) {
        found += c.item_by_key(&ItemKey::Native(CompositionId(format!("id-{n}")))).unwrap().is_some() as u32;
    }
    let lookup = t.elapsed();
    let size = fs::metadata(d.join("catalog.db")).unwrap().len();
    let biggest = c.largest_meta_bytes().unwrap();
    println!("insert 50000 items: {insert:?}");
    println!("{found} key lookups: {lookup:?} ({:?} each)", lookup / found.max(1));
    println!("database size: {} KiB ({} bytes per item)", size / 1024, size / 50_000);
    println!("largest stored metadata: {biggest} bytes");
    assert_eq!(found, (0..50_000).step_by(97).count() as u32);
    assert!(biggest <= 16 * 1024);
}
