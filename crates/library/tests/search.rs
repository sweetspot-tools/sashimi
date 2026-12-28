use sashimi_library::catalog::{Availability, Catalog, Item, ItemId, PathMapping, PersonalState};
use sashimi_library::identity::{CompositionId, Fingerprint, ItemKey};
use sashimi_library::probe::{IndexedMeta, ModifiedState};
use sashimi_library::search::{Cmp, DynamicCollection, Field, Filter, Query, Sort, State};
use std::fs;
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-search-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}
fn cat(name: &str) -> Catalog {
    Catalog::open(&dir(name)).unwrap()
}
fn meta(title: &str, artist: &str) -> IndexedMeta {
    IndexedMeta { title: title.into(), artist: artist.into(), track_count: 1, ..Default::default() }
}
fn add(c: &mut Catalog, id: &str, m: IndexedMeta) -> ItemId {
    let mut i = Item::new(ItemKey::Native(CompositionId(id.into())), m);
    i.paths.push(PathMapping { path: format!("/music/{id}.score").into(), root: None, mtime: 1_000_000_000, size: 10, probe_fingerprint: Fingerprint(id.into()), missing: false, role: sashimi_library::catalog::CopyRole::Unclassified, revision: None, modified: ModifiedState::Clean, declared: None });
    i.created = 100;
    c.upsert_item(i).unwrap()
}
fn text(t: &str) -> Query {
    Query { text: Some(t.into()), ..Default::default() }
}
#[test]
fn search_matches_title_artist_and_instrument_case_and_accent_insensitively() {
    let mut c = cat("fold");
    let blues = add(&mut c, "a", IndexedMeta { instruments: vec!["Chitarra elettrica".into()], ..meta("Café Blues", "Zoë Müller") });
    let other = add(&mut c, "b", meta("Other", "Nobody"));
    for q in ["cafe", "CAFÉ", "caf", "zoe", "ZOË", "muller", "chitarra", "ELETTRICA", "cafe blues", "blues zoe"] {
        assert_eq!(c.search(&text(q)).unwrap(), vec![blues], "{q}");
    }
    assert_eq!(c.search(&text("nobody")).unwrap(), vec![other]);
    assert_eq!(c.search(&text("absent")).unwrap(), vec![]);
    // a word that is not in the same song does not match across songs
    assert_eq!(c.search(&text("blues nobody")).unwrap(), vec![]);
}

#[test]
fn field_filters_look_only_in_their_field() {
    let mut c = cat("fields");
    let a = add(&mut c, "a", IndexedMeta { instruments: vec!["Bass".into()], tunings: vec!["E A D G".into()], key: Some("Am".into()), ..meta("Bass line", "Someone") });
    let b = add(&mut c, "b", meta("Other", "Bass Player"));
    let by = |f: Field, v: &str| Query { filters: vec![Filter::Contains(f, v.into())], ..Default::default() };
    assert_eq!(c.search(&by(Field::Title, "bass")).unwrap(), vec![a]);
    assert_eq!(c.search(&by(Field::Artist, "bass")).unwrap(), vec![b]);
    assert_eq!(c.search(&by(Field::Instrument, "bass")).unwrap(), vec![a]);
    assert_eq!(c.search(&by(Field::Tuning, "E A")).unwrap(), vec![a]);
    assert_eq!(c.search(&by(Field::Key, "am")).unwrap(), vec![a]);
}

#[test]
fn text_that_looks_like_search_syntax_is_just_text() {
    let mut c = cat("syntax");
    let a = add(&mut c, "a", meta("Rock AND Roll", "Band"));
    add(&mut c, "b", meta("Quiet", "Band"));
    for q in ["\"", "AND", "OR", "NOT", "*", "title:", "(", ")", "Rock\" OR \"x", "NEAR(", "-", "^"] {
        assert!(c.search(&text(q)).is_ok(), "{q}");
    }
    assert_eq!(c.search(&text("AND")).unwrap(), vec![a]);
    assert_eq!(c.search(&text("")).unwrap().len(), 2, "an empty text filters nothing");
}

#[test]
fn unavailable_items_stay_searchable() {
    let mut c = cat("unavailable");
    let id = add(&mut c, "a", meta("On a removable disk", "Someone"));
    let mut item = c.item(id).unwrap().unwrap();
    item.availability = Availability::Unavailable;
    item.paths[0].missing = true;
    c.upsert_item(item).unwrap();
    assert_eq!(c.search(&text("removable")).unwrap(), vec![id]);
    assert_eq!(c.search(&Query { filters: vec![Filter::State(State::Unavailable)], ..Default::default() }).unwrap(), vec![id]);
}

#[test]
fn state_filters() {
    let mut c = cat("states");
    let local = add(&mut c, "l", meta("Local", "x"));
    let remote = add(&mut c, "r", meta("Remote", "x"));
    let off = add(&mut c, "o", meta("Offline", "x"));
    let gone = add(&mut c, "g", meta("Gone", "x"));
    let dirty = add(&mut c, "d", meta("Dirty", "x"));
    let newer = add(&mut c, "n", meta("Newer", "x"));
    for (id, f) in [
        (remote, Box::new(|i: &mut Item| i.availability = Availability::RemoteOnly) as Box<dyn Fn(&mut Item)>),
        (off, Box::new(|i: &mut Item| i.availability = Availability::Offline)),
        (gone, Box::new(|i: &mut Item| i.availability = Availability::Unavailable)),
        (dirty, Box::new(|i: &mut Item| i.paths[0].modified = ModifiedState::Modified)),
        (newer, Box::new(|i: &mut Item| i.update_available = true)),
    ] {
        let mut item = c.item(id).unwrap().unwrap();
        f(&mut item);
        c.upsert_item(item).unwrap();
    }
    let s = |st: State| c.search(&Query { filters: vec![Filter::State(st)], ..Default::default() }).unwrap();
    assert_eq!(s(State::RemoteOnly), vec![remote]);
    assert_eq!(s(State::Offline), vec![off]);
    assert_eq!(s(State::Unavailable), vec![gone]);
    assert_eq!(s(State::Modified), vec![dirty]);
    assert_eq!(s(State::UpdateAvailable), vec![newer]);
    assert!(s(State::Local).contains(&local) && !s(State::Local).contains(&remote));
}

#[test]
fn labels_favorites_and_notes_are_searchable_but_personal() {
    let mut c = cat("personal");
    let a = add(&mut c, "a", meta("A", "x"));
    let b = add(&mut c, "b", meta("B", "x"));
    let mut s = PersonalState::default();
    s.labels.insert("Study".into());
    s.favorite = true;
    c.set_personal(a, s.clone()).unwrap();
    let q = |f: Filter| c.search(&Query { filters: vec![f], ..Default::default() }).unwrap();
    assert_eq!(q(Filter::Contains(Field::Label, "study".into())), vec![a]);
    assert_eq!(q(Filter::Favorite(true)), vec![a]);
    assert_eq!(q(Filter::Favorite(false)), vec![b]);
    assert_eq!(c.personal(a).unwrap(), s);
    assert_eq!(c.personal(b).unwrap(), PersonalState::default());
    assert_eq!(c.set_personal(ItemId(999), s).unwrap_err(), sashimi_library::catalog::CatalogError::NotFound);
}

#[test]
fn numbers_compare_and_sorting_is_stable() {
    let mut c = cat("numbers");
    let mk = |c: &mut Catalog, id: &str, title: &str, tracks: u32, dur: Option<u64>| add(c, id, IndexedMeta { track_count: tracks, duration_ms: dur, ..meta(title, "x") });
    let a = mk(&mut c, "a", "Alpha", 2, Some(60_000));
    let b = mk(&mut c, "b", "beta", 6, Some(120_000));
    let g = mk(&mut c, "g", "Gamma", 6, None);
    let n = |f: Field, cmp: Cmp, v: u64| c.search(&Query { filters: vec![Filter::Number(f, cmp, v)], sort: vec![Sort { field: Field::Title, descending: false }], ..Default::default() }).unwrap();
    assert_eq!(n(Field::TrackCount, Cmp::Ge, 6), vec![b, g]);
    assert_eq!(n(Field::TrackCount, Cmp::Lt, 6), vec![a]);
    assert_eq!(n(Field::Duration, Cmp::Gt, 60_000), vec![b], "an item with no duration never matches a duration filter");
    assert_eq!(n(Field::TrackCount, Cmp::Eq, 2), vec![a]);
    // default order is the title without regard to case, then the number
    assert_eq!(c.search(&Query::default()).unwrap(), vec![a, b, g]);
    let by = |sort: Vec<Sort>| c.search(&Query { sort, ..Default::default() }).unwrap();
    assert_eq!(by(vec![Sort { field: Field::TrackCount, descending: true }, Sort { field: Field::Title, descending: true }]), vec![g, b, a]);
    assert_eq!(by(vec![Sort { field: Field::Duration, descending: false }]), vec![a, b, g], "no duration sorts last");
}

#[test]
fn dynamic_collection_does_not_alter_items() {
    let dirp = dir("collection");
    let docs = dir("collection-docs");
    fs::write(docs.join("a.score"), b"musical bytes").unwrap();
    let before = fs::read(docs.join("a.score")).unwrap();
    let mut c = Catalog::open(&dirp).unwrap();
    let a = add(&mut c, "a", meta("Study me", "x"));
    let snapshot = c.items().unwrap();
    c.save_collection(DynamicCollection { name: "to study".into(), query: Query { filters: vec![Filter::Contains(Field::Label, "study".into())], ..Default::default() } }).unwrap();
    assert_eq!(c.collection_results("to study").unwrap(), vec![]);
    let mut s = PersonalState::default();
    s.labels.insert("study".into());
    c.set_personal(a, s).unwrap();
    // evaluating a collection changes nothing it finds, and its results follow the catalog
    assert_eq!(c.collection_results("to study").unwrap(), vec![a]);
    assert_eq!(c.items().unwrap(), snapshot);
    assert_eq!(fs::read(docs.join("a.score")).unwrap(), before);
    assert!(c.collection_results("no such collection").is_err());
    // and a collection is kept with the catalog
    drop(c);
    let c = Catalog::open(&dirp).unwrap();
    assert_eq!(c.collections().unwrap().iter().map(|d| d.name.clone()).collect::<Vec<_>>(), vec!["to study".to_string()]);
    assert_eq!(c.collection_results("to study").unwrap(), vec![a]);
}

#[test]
fn saving_a_collection_under_a_known_name_replaces_it_and_it_can_be_deleted() {
    let mut c = cat("rename");
    let a = add(&mut c, "a", meta("Alpha", "x"));
    add(&mut c, "b", meta("Beta", "x"));
    c.save_collection(DynamicCollection { name: "c".into(), query: text("alpha") }).unwrap();
    c.save_collection(DynamicCollection { name: "c".into(), query: text("beta") }).unwrap();
    assert_eq!(c.collections().unwrap().len(), 1);
    assert_ne!(c.collection_results("c").unwrap(), vec![a]);
    c.delete_collection("c").unwrap();
    assert!(c.collections().unwrap().is_empty());
}

#[test]
fn personal_state_is_never_exported() {
    let mut c = cat("not-exported");
    let id = add(&mut c, "a", meta("Song", "x"));
    let mut s = PersonalState::default();
    s.labels.insert("secret-label".into());
    s.note = "secret note".into();
    s.favorite = true;
    c.set_personal(id, s).unwrap();
    // what a package or a project could be built from is the item: it carries no personal state
    let item = c.item(id).unwrap().unwrap();
    let json = serde_json::to_string(&item).unwrap();
    for needle in ["secret", "labels", "favorite", "note"] {
        assert!(!json.contains(needle), "{needle} found in {json}");
    }
    // the search index is rebuilt from the item, so the same holds for what it stores for text search
    assert_eq!(c.search(&text("secret")).unwrap(), vec![]);
}

#[test]
fn recently_changed_collection_orders_by_modified_desc() {
    let mut c = cat("recent");
    let mk = |c: &mut Catalog, id: &str, title: &str, mtime_s: i64| {
        let i = add(c, id, meta(title, "x"));
        let mut item = c.item(i).unwrap().unwrap();
        item.paths[0].mtime = mtime_s * 1_000_000_000;
        c.upsert_item(item).unwrap();
        i
    };
    let old = mk(&mut c, "o", "Old", 1_000);
    let mid = mk(&mut c, "m", "Mid", 2_000);
    let new = mk(&mut c, "n", "New", 3_000);
    c.save_collection(DynamicCollection { name: "recent".into(), query: Query { sort: vec![Sort { field: Field::Modified, descending: true }], ..Default::default() } }).unwrap();
    assert_eq!(c.collection_results("recent").unwrap(), vec![new, mid, old]);
    c.save_collection(DynamicCollection { name: "since".into(), query: Query { filters: vec![Filter::Number(Field::Modified, Cmp::Gt, 1_500)], sort: vec![Sort { field: Field::Modified, descending: false }], ..Default::default() } }).unwrap();
    assert_eq!(c.collection_results("since").unwrap(), vec![mid, new]);
}

#[test]
fn recent_open_and_created_dates_sort_and_filter() {
    let mut c = cat("dates");
    let a = add(&mut c, "a", meta("A", "x"));
    let b = add(&mut c, "b", meta("B", "x"));
    c.note_opened(a, 5_000).unwrap();
    c.note_opened(b, 9_000).unwrap();
    c.note_opened(a, 7_000).unwrap();
    let q = Query { sort: vec![Sort { field: Field::RecentOpen, descending: true }], ..Default::default() };
    assert_eq!(c.search(&q).unwrap(), vec![b, a]);
    assert_eq!(c.search(&Query { filters: vec![Filter::Number(Field::RecentOpen, Cmp::Ge, 8_000)], ..Default::default() }).unwrap(), vec![b]);
    assert_eq!(c.search(&Query { filters: vec![Filter::Number(Field::Created, Cmp::Eq, 100)], ..Default::default() }).unwrap().len(), 2);
}

#[test]
fn project_and_shared_tag_filters_use_what_the_catalog_knows_of_them() {
    let mut c = cat("projects");
    let a = add(&mut c, "a", IndexedMeta { shared_tags: vec!["Jazz".into()], ..meta("A", "x") });
    let b = add(&mut c, "b", meta("B", "x"));
    c.set_project_members("setlist-1", &[a, b]).unwrap();
    c.set_project_members("album", &[b]).unwrap();
    let q = |f: Filter| c.search(&Query { filters: vec![f], ..Default::default() }).unwrap();
    assert_eq!(q(Filter::Contains(Field::Project, "setlist-1".into())), vec![a, b]);
    assert_eq!(q(Filter::Contains(Field::Project, "album".into())), vec![b]);
    assert_eq!(q(Filter::Contains(Field::SharedTag, "jazz".into())), vec![a]);
    // a project that no longer lists an item lets go of it
    c.set_project_members("setlist-1", &[b]).unwrap();
    assert_eq!(c.search(&Query { filters: vec![Filter::Contains(Field::Project, "setlist-1".into())], ..Default::default() }).unwrap(), vec![b]);
}

#[test]
fn the_text_index_follows_updates_removal_and_restore() {
    let mut c = cat("reindex");
    let id = add(&mut c, "a", meta("First name", "x"));
    assert_eq!(c.search(&text("first")).unwrap(), vec![id]);
    let mut item = c.item(id).unwrap().unwrap();
    item.meta.title = "Second name".into();
    c.upsert_item(item).unwrap();
    assert_eq!(c.search(&text("first")).unwrap(), vec![]);
    assert_eq!(c.search(&text("second")).unwrap(), vec![id]);
    c.remove_from_library(id, 1).unwrap();
    assert_eq!(c.search(&text("second")).unwrap(), vec![]);
    c.restore(id).unwrap();
    assert_eq!(c.search(&text("second")).unwrap(), vec![id]);
}

#[test]
fn a_backup_copy_does_not_make_an_item_unsearchable_and_is_not_an_indexed_path() {
    let mut c = cat("backup-search");
    let id = add(&mut c, "a", meta("Findable", "x"));
    let mut item = c.item(id).unwrap().unwrap();
    item.paths[0].role = sashimi_library::catalog::CopyRole::Backup;
    c.upsert_item(item).unwrap();
    assert_eq!(c.search(&text("findable")).unwrap(), vec![id]);
    assert_eq!(c.item(id).unwrap().unwrap().indexed_paths().count(), 0);
}

#[test]
fn less_or_equal_and_ties_and_the_newest_copy_decide() {
    let mut c = cat("edges");
    let a = add(&mut c, "a", IndexedMeta { track_count: 4, ..meta("Same", "x") });
    let b = add(&mut c, "b", IndexedMeta { track_count: 5, ..meta("same", "x") });
    let d = add(&mut c, "d", IndexedMeta { track_count: 6, ..meta("SAME", "x") });
    let n = |cmp: Cmp, v: u64| c.search(&Query { filters: vec![Filter::Number(Field::TrackCount, cmp, v)], ..Default::default() }).unwrap();
    assert_eq!(n(Cmp::Le, 5), vec![a, b]);
    // equal titles never wobble: the item number settles it, whatever the case of the title
    assert_eq!(c.search(&Query::default()).unwrap(), vec![a, b, d]);
    // an item with two copies is as new as its newest one
    let mut item = c.item(a).unwrap().unwrap();
    let mut second = item.paths[0].clone();
    second.path = "/music/a-copy.score".into();
    item.paths[0].mtime = 1_000 * 1_000_000_000;
    second.mtime = 9_000 * 1_000_000_000;
    item.paths.push(second);
    c.upsert_item(item).unwrap();
    let since = |v: u64| c.search(&Query { filters: vec![Filter::Number(Field::Modified, Cmp::Ge, v)], ..Default::default() }).unwrap();
    assert!(since(8_000).contains(&a));
}
