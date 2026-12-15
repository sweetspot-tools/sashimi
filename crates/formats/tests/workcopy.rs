use sashimi_formats::fsio::{Fingerprint, fingerprint};
use sashimi_formats::native::{NativeDoc, unpack};
use sashimi_formats::workcopy::{Key, Protection, Relation, Store};
use std::fs;
use std::path::{Path, PathBuf};

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-wc-{}-{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}
fn key(identity: Option<&str>, path: &str, source: &[u8]) -> Key {
    Key { identity: identity.map(str::to_owned), path: PathBuf::from(path), source_fp: fingerprint(source), source_rev: None }
}
fn doc(title: &str) -> NativeDoc {
    NativeDoc::new("w-1", format!(r#"{{"title":"{title}","artist":"","bars":[],"tracks":[]}}"#))
}
fn fp(b: &[u8]) -> Fingerprint { fingerprint(b) }

#[test]
fn reopen_offers_native_state_when_source_unchanged() {
    let store = Store::open(&dir("offer")).unwrap();
    let k = key(None, "/m/a.gp5", b"v1");
    store.put(&k, &doc("mio"), Protection::Exclusive).unwrap();
    let e = store.find(None, Path::new("/m/a.gp5")).expect("entry found by path");
    assert_eq!(store.relation(&e, fp(b"v1")), Relation::NativeNewer);
    assert_eq!(unpack(&fs::read(store.data_path(&e.key)).unwrap()).unwrap().current, doc("mio").current);
}

#[test]
fn clean_entry_is_unchanged_or_stale() {
    let store = Store::open(&dir("clean")).unwrap();
    store.put(&key(None, "/m/a.gp5", b"v1"), &doc("x"), Protection::Clean).unwrap();
    let e = store.find(None, Path::new("/m/a.gp5")).unwrap();
    assert_eq!(store.relation(&e, fp(b"v1")), Relation::Unchanged);
    assert_eq!(store.relation(&e, fp(b"v2")), Relation::ExternalChanged);
}

#[test]
fn restarting_from_external_does_not_delete_entry() {
    let d = dir("restart");
    let k = key(None, "/m/a.gp5", b"v1");
    {
        let store = Store::open(&d).unwrap();
        store.put(&k, &doc("mio"), Protection::Exclusive).unwrap();
    }
    // a new session opens the external file again: nothing in the store may remove the earlier native state
    let store = Store::open(&d).unwrap();
    let e = store.find(None, Path::new("/m/a.gp5")).unwrap();
    let _ = store.relation(&e, fp(b"v1"));
    assert!(store.find(None, Path::new("/m/a.gp5")).is_some());
    assert_eq!(store.entries().len(), 1);
}

#[test]
fn both_changed_is_never_resolved_silently() {
    let store = Store::open(&dir("both")).unwrap();
    store.put(&key(None, "/m/a.gp5", b"v1"), &doc("mio"), Protection::Exclusive).unwrap();
    let e = store.find(None, Path::new("/m/a.gp5")).unwrap();
    assert_eq!(store.relation(&e, fp(b"v2")), Relation::BothChanged);
    // asking does not choose: the entry is still there and still protected
    let again = store.find(None, Path::new("/m/a.gp5")).expect("still found");
    assert_eq!(again.protection, Protection::Exclusive);
}

#[test]
fn exclusive_entry_cannot_be_discarded_without_explicit_choice() {
    let store = Store::open(&dir("discard")).unwrap();
    let k = key(None, "/m/a.gp5", b"v1");
    store.put(&k, &doc("mio"), Protection::Exclusive).unwrap();
    assert!(store.discard(&k, false).is_err());
    assert!(store.find(None, Path::new("/m/a.gp5")).is_some());
    store.discard(&k, true).unwrap();
    assert!(store.find(None, Path::new("/m/a.gp5")).is_none());
    // a clean, regenerable entry may go without ceremony
    let c = key(None, "/m/b.gp5", b"v1");
    store.put(&c, &doc("x"), Protection::Clean).unwrap();
    store.discard(&c, false).unwrap();
    assert!(store.entries().is_empty());
}

#[test]
fn find_prefers_identity_over_path() {
    let store = Store::open(&dir("identity")).unwrap();
    store.put(&key(Some("X"), "/old/place.gp5", b"v1"), &doc("by identity"), Protection::Exclusive).unwrap();
    store.put(&key(None, "/new/place.gp5", b"v9"), &doc("by path"), Protection::Clean).unwrap();
    let e = store.find(Some("X"), Path::new("/new/place.gp5")).unwrap();
    assert_eq!(e.key.identity.as_deref(), Some("X"));
    assert_eq!(e.key.path, PathBuf::from("/old/place.gp5"));
    // another identity never matches an entry that belongs to a different document
    assert!(store.find(Some("Y"), Path::new("/old/place.gp5")).is_none());
}

#[test]
fn putting_again_replaces_the_state_and_follows_a_moved_file() {
    let store = Store::open(&dir("moved")).unwrap();
    store.put(&key(Some("X"), "/old/a.gp5", b"v1"), &doc("one"), Protection::Exclusive).unwrap();
    store.put(&key(Some("X"), "/new/a.gp5", b"v1"), &doc("two"), Protection::Exclusive).unwrap();
    assert_eq!(store.entries().len(), 1);
    let e = store.find(Some("X"), Path::new("/new/a.gp5")).unwrap();
    assert_eq!(e.key.path, PathBuf::from("/new/a.gp5"));
    assert!(store.get(&e.key).unwrap().current.contains("two"));
}

#[test]
fn convert_to_score_writes_valid_container() {
    let d = dir("convert");
    let store = Store::open(&d).unwrap();
    let k = key(None, "/m/a.gp5", b"v1");
    store.put(&k, &doc("mio"), Protection::Exclusive).unwrap();
    let dest = d.join("out.score");
    store.convert_to_score(&k, &dest).unwrap();
    assert_eq!(unpack(&fs::read(&dest).unwrap()).unwrap().current, doc("mio").current);
    // the working copy is still there: converting does not discard it
    assert!(store.find(None, Path::new("/m/a.gp5")).is_some());
}

#[test]
fn a_damaged_index_is_reported_not_trusted() {
    let d = dir("damaged");
    Store::open(&d).unwrap().put(&key(None, "/m/a.gp5", b"v1"), &doc("x"), Protection::Clean).unwrap();
    fs::write(d.join("index.json"), b"{ not json").unwrap();
    assert!(Store::open(&d).is_err());
}
