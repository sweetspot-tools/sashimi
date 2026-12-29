use sashimi_library::backup::{BackupError, CatalogBackup, RebuildError, RebuildInput, apply_rebuild, latest_valid_backup, plan_rebuild, write_backup};
use sashimi_library::catalog::{Availability, Catalog, PersonalState};
use sashimi_library::identity::{CompositionId, ItemKey, RevisionId};
use sashimi_library::manifest::{list_projects, save_project};
use sashimi_library::materialize::Destinations;
use sashimi_library::probe::{HeaderProbe, IndexedMeta};
use sashimi_library::profile::builtin_profile;
use sashimi_library::project::{Occurrence, OccurrenceId, Pin, Project, ProjectId, RemoteRef};
use sashimi_library::remote::{FakeRemote, ManifestKind, MemberMeta, ProjectManifest, RemoteDescriptor, RemoteManifest};
use sashimi_library::scan::ScanLimits;
use sashimi_library::search::{DynamicCollection, Filter, Query, State};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-backup-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
fn score(id: &str, rev: &str, title: &str) -> Vec<u8> {
    format!(r#"{{"id":"{id}","rev":"{rev}","title":"{title}"}}"#).into_bytes()
}
fn team() -> RemoteDescriptor {
    RemoteDescriptor { id: "team".into(), provider: "git".into(), url: "https://git.example.org/team.git".into(), authorized: true }
}
fn rev(r: &str) -> Pin {
    Pin::Revision(RevisionId(r.into()))
}
fn occ(c: &str, r: &str) -> Occurrence {
    let mut o = Occurrence::new(CompositionId(c.into()), rev(r));
    o.remote = Some(RemoteRef { remote: "team".into(), path: format!("songs/{c}") });
    o
}
/// The shared project the remote holds: one song that is also on this computer ("local-1") and two that are not.
fn remote_gig() -> ProjectManifest {
    let mut p = Project::from_template("Gig", "setlist").unwrap();
    p.id = ProjectId("gig-1".into());
    for (c, r) in [("local-1", "r1"), ("far-1", "r1"), ("far-2", "r4")] {
        p.add_occurrence(occ(c, r));
    }
    let members = ["far-1", "far-2"].iter().map(|c| MemberMeta { composition: CompositionId(c.to_string()), meta: IndexedMeta { title: format!("Far {c}"), artist: "Band".into(), estimated_bytes: Some(1234), ..Default::default() } }).collect();
    ProjectManifest { project: p, members }
}
fn fake() -> FakeRemote {
    FakeRemote::new().with_descriptor(team()).with_manifests("team", vec![RemoteManifest { remote: "team".into(), kind: ManifestKind::Project, path: "projects/gig".into(), title: "Gig".into() }]).with_project("team", "projects/gig", remote_gig())
}

struct World {
    cat: Catalog,
    lib: PathBuf,
    backup: PathBuf,
    data: PathBuf,
    hand: PathBuf,
    fake: FakeRemote,
}
/// A working library: a folder with two songs scanned, one file added by hand, a remote project added, labels, a collection.
fn world(name: &str) -> World {
    let data = dir(&format!("{name}-data"));
    let lib = dir(&format!("{name}-lib"));
    let backup = dir(&format!("{name}-backup"));
    fs::write(lib.join("one.score"), score("local-1", "r1", "One")).unwrap();
    fs::write(lib.join("two.score"), score("local-2", "r1", "Two")).unwrap();
    let hand = dir(&format!("{name}-hand")).join("three.score");
    fs::write(&hand, score("local-3", "r1", "Three")).unwrap();
    let mut cat = Catalog::open(&data).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    cat.set_exclusions(root, vec!["skipme".into()]).unwrap();
    sashimi_library::scan::scan(&mut cat, root, &HeaderProbe, &ScanLimits::default()).unwrap();
    cat.add_individual(&hand, &HeaderProbe).unwrap();
    cat.add_remote(team()).unwrap();
    let fake = fake();
    cat.add_remote_project(&fake, &RemoteRef { remote: "team".into(), path: "projects/gig".into() }).unwrap();
    let one = cat.item_by_key(&ItemKey::Native(CompositionId("local-1".into()))).unwrap().unwrap().id;
    cat.set_personal(one, PersonalState { labels: BTreeSet::from(["warmup".to_string()]), favorite: true, note: "start here".into() }).unwrap();
    cat.save_collection(DynamicCollection { name: "Favorites".into(), query: Query { filters: vec![Filter::Favorite(true)], ..Default::default() } }).unwrap();
    World { cat, lib, backup, data, hand, fake }
}
fn key(c: &str) -> ItemKey {
    ItemKey::Native(CompositionId(c.into()))
}
fn input(w: &World) -> RebuildInput {
    RebuildInput { roots: vec![w.lib.clone()], individuals: vec![w.hand.clone()], remotes: vec![] }
}
fn tree(d: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(d) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() { out.extend(tree(&p)) } else { out.push((p.clone(), fs::read(&p).unwrap())) }
        }
    }
    out.sort();
    out
}

#[test]
fn backup_has_no_credentials() {
    let w = world("no-creds");
    write_backup(&w.cat, &w.backup).unwrap();
    let text = tree(&w.backup).iter().map(|(_, b)| String::from_utf8(b.clone()).unwrap().to_lowercase()).collect::<String>();
    for word in ["token", "password", "secret", "private_key", "credential", "passphrase"] {
        assert!(!text.contains(word), "{word}");
    }
    assert!(text.contains("git.example.org"), "the non-secret remote descriptor is there");
    // a backup that carries a field it should not is not a valid backup
    let good = tree(&w.backup).into_iter().find(|(p, _)| p.file_name().unwrap() == "catalog-backup.json").unwrap().1;
    let mut v: serde_json::Value = serde_json::from_slice(&good).unwrap();
    v["remotes"][0]["token"] = "abc".into();
    let other = dir("no-creds-tampered");
    fs::write(other.join("catalog-backup.json"), serde_json::to_vec(&v).unwrap()).unwrap();
    assert!(latest_valid_backup(&other).is_none());
}

#[test]
fn corrupt_latest_backup_falls_back_to_previous() {
    let mut w = world("fallback");
    write_backup(&w.cat, &w.backup).unwrap();
    w.cat.save_collection(DynamicCollection { name: "Second".into(), query: Query::default() }).unwrap();
    write_backup(&w.cat, &w.backup).unwrap();
    let latest = latest_valid_backup(&w.backup).unwrap();
    assert_eq!(latest.collections.len(), 2);
    // damage the latest: the previous one is used
    let path = w.backup.join("catalog-backup.json");
    let bytes = fs::read(&path).unwrap();
    fs::write(&path, &bytes[..bytes.len() / 2]).unwrap();
    let fallback = latest_valid_backup(&w.backup).unwrap();
    assert_eq!(fallback.collections.len(), 1, "the one before the last write");
    // a new backup after damage does not push the damaged file over the good previous one
    write_backup(&w.cat, &w.backup).unwrap();
    assert_eq!(latest_valid_backup(&w.backup).unwrap().collections.len(), 2);
    let prev = fs::read(w.backup.join("catalog-backup.previous.json")).unwrap();
    assert!(serde_json::from_slice::<serde_json::Value>(&prev).is_ok(), "previous is still a whole backup");
    // both damaged: nothing is invented
    fs::write(&path, b"{").unwrap();
    fs::write(w.backup.join("catalog-backup.previous.json"), b"[").unwrap();
    assert!(latest_valid_backup(&w.backup).is_none());
    assert!(latest_valid_backup(&dir("fallback-empty")).is_none());
    assert!(latest_valid_backup(&dir("fallback-empty").join("nope")).is_none());
}

#[test]
fn rebuild_after_deleting_catalog_restores_shared_structure_from_files_and_remotes() {
    let w = world("rebuild");
    write_backup(&w.cat, &w.backup).unwrap();
    let before_state = w.cat.personal(w.cat.item_by_key(&key("local-1")).unwrap().unwrap().id).unwrap();
    // everything the catalog knew is gone: its file and the projects beside it
    let World { cat, lib, backup, data, hand, fake } = w;
    drop(cat);
    fs::remove_dir_all(&data).unwrap();
    let mut fresh = Catalog::open(&data).unwrap();
    let backup_data = latest_valid_backup(&backup);
    assert!(backup_data.is_some());
    let plan = plan_rebuild(&RebuildInput { roots: vec![lib.clone()], individuals: vec![hand.clone()], remotes: vec![] }, &data, &fake, backup_data.as_ref(), &HeaderProbe);
    assert!(plan.personal_restored);
    assert_eq!(plan.projects, vec![ProjectId("gig-1".into())], "the project comes back from the remote");
    assert!(plan.unresolved_duplicates.is_empty() && plan.missing_paths.is_empty(), "{:?}", plan.missing_paths);
    let report = apply_rebuild(&mut fresh, plan).unwrap();
    assert_eq!(report.items, 5);
    // files: the two scanned songs and the one added by hand; remote-only: the two songs that were never here
    for c in ["local-1", "local-2", "local-3"] {
        let it = fresh.item_by_key(&key(c)).unwrap().unwrap();
        assert_eq!(it.availability, Availability::Local, "{c}");
    }
    for c in ["far-1", "far-2"] {
        let it = fresh.item_by_key(&key(c)).unwrap().unwrap();
        assert_eq!((it.availability, it.paths.len(), it.meta.title.as_str(), it.meta.estimated_bytes), (Availability::RemoteOnly, 0, format!("Far {c}").as_str(), Some(1234)), "{c}");
    }
    // the project: its manifest is back on disk, with its pins, and its members are found by project
    let listing = list_projects(&data).unwrap();
    assert_eq!(listing.projects.len(), 1);
    assert_eq!(listing.projects[0].occurrences.len(), 3);
    assert_eq!(listing.projects[0].occurrences[2].pin, rev("r4"));
    let members = fresh.search(&Query { filters: vec![Filter::Contains(sashimi_library::search::Field::Project, "gig-1".into())], ..Default::default() }).unwrap();
    assert_eq!(members.len(), 3);
    // the roots, with the exclusions the user set
    let roots = fresh.roots().unwrap();
    assert_eq!(roots.len(), 1);
    assert_eq!(roots[0].path, lib);
    assert_eq!(roots[0].exclusions, vec!["skipme".to_string()]);
    // personal state, collections and remotes come back from the backup
    assert_eq!(fresh.personal(fresh.item_by_key(&key("local-1")).unwrap().unwrap().id).unwrap(), before_state);
    assert_eq!(fresh.collections().unwrap().len(), 1);
    assert_eq!(fresh.remotes().unwrap(), vec![team()]);
    // the remote project can be refreshed again: its origin was remembered
    let refresh = fresh.refresh(&fake);
    assert!(refresh.failed.is_empty());
    fake.fail("team", true);
    assert_eq!(fresh.refresh(&fake).failed.len(), 1, "the project is known to come from the remote");
    let one = fresh.item_by_key(&key("local-1")).unwrap().unwrap();
    assert_eq!(one.paths[0].root, Some(roots[0].id), "a path belongs to the folder it was found in, under the new numbering");
    assert_eq!(fresh.item_by_key(&key("local-3")).unwrap().unwrap().paths[0].root, None);
    // the source files were not rewritten
    assert_eq!(fs::read(lib.join("one.score")).unwrap(), score("local-1", "r1", "One"));
}

#[test]
fn rebuild_restores_labels_only_from_valid_backup() {
    let w = world("labels");
    write_backup(&w.cat, &w.backup).unwrap();
    let backup = latest_valid_backup(&w.backup).unwrap();
    let data = dir("labels-fresh");
    let inp = input(&w);
    // without a backup: structure only, no invented organization
    let plan = plan_rebuild(&inp, &data, &w.fake, None, &HeaderProbe);
    assert!(!plan.personal_restored);
    let mut fresh = Catalog::open(&data).unwrap();
    apply_rebuild(&mut fresh, plan).unwrap();
    assert!(fresh.items().unwrap().len() >= 3);
    for it in fresh.items().unwrap() {
        assert_eq!(fresh.personal(it.id).unwrap(), PersonalState::default(), "{:?}", it.key);
    }
    assert!(fresh.collections().unwrap().is_empty());
    assert!(fresh.remotes().unwrap().is_empty(), "no remote is authorized on the user's behalf");
    // with a valid backup: labels come back, and a label for something that is not found is counted, not invented
    let mut with_stale = backup.clone();
    with_stale.labels.insert(key("ghost"), PersonalState { labels: BTreeSet::from(["x".to_string()]), favorite: false, note: String::new() });
    let data2 = dir("labels-fresh-2");
    let plan = plan_rebuild(&inp, &data2, &w.fake, Some(&with_stale), &HeaderProbe);
    assert!(plan.personal_restored);
    assert_eq!(plan.unmatched_labels, 1);
    let mut fresh2 = Catalog::open(&data2).unwrap();
    apply_rebuild(&mut fresh2, plan).unwrap();
    let one = fresh2.item_by_key(&key("local-1")).unwrap().unwrap();
    assert!(fresh2.personal(one.id).unwrap().favorite);
    assert!(fresh2.item_by_key(&key("ghost")).unwrap().is_none());
}

#[test]
fn rebuild_is_previewed_and_does_not_write_sources() {
    let w = world("preview");
    write_backup(&w.cat, &w.backup).unwrap();
    let backup = latest_valid_backup(&w.backup);
    let target = dir("preview-target").join("not-yet");
    let sources = [tree(&w.lib), tree(w.hand.parent().unwrap()), tree(&w.backup)];
    let inp = input(&w);
    let plan = plan_rebuild(&inp, &target, &w.fake, backup.as_ref(), &HeaderProbe);
    assert!(!plan.items.is_empty());
    assert!(!target.exists(), "planning creates nothing where the catalog will be");
    assert_eq!([tree(&w.lib), tree(w.hand.parent().unwrap()), tree(&w.backup)], sources, "no source or backup byte changed");
    // the plan can be dropped and nothing happened
    drop(plan);
    assert!(!target.exists());
    // applying to a catalog that already holds things is refused
    let plan = plan_rebuild(&inp, &target, &w.fake, backup.as_ref(), &HeaderProbe);
    let mut busy = Catalog::open(&dir("preview-busy")).unwrap();
    busy.add_remote(team()).unwrap();
    let n = busy.item_count().unwrap();
    apply_rebuild(&mut busy, plan).unwrap();
    assert!(busy.item_count().unwrap() > n, "remotes and settings alone do not make a catalog busy");
    let again = plan_rebuild(&inp, &target, &w.fake, backup.as_ref(), &HeaderProbe);
    assert_eq!(apply_rebuild(&mut busy, again).unwrap_err(), RebuildError::CatalogNotEmpty);
}

#[test]
fn rebuild_reports_unresolved_duplicates_and_missing_paths() {
    let w = world("problems");
    let twin = dir("problems-twin");
    fs::write(twin.join("copy-of-one.score"), score("local-1", "r2", "One, changed")).unwrap();
    let mut inp = input(&w);
    inp.roots.push(twin.clone());
    inp.roots.push(twin.join("no-such-folder"));
    inp.individuals.push(twin.join("gone.score"));
    fs::write(twin.join("broken.score"), b"not json at all").unwrap();
    inp.individuals.push(twin.join("broken.score"));
    let plan = plan_rebuild(&inp, &dir("problems-target").join("x"), &w.fake, None, &HeaderProbe);
    assert_eq!(plan.unresolved_duplicates, vec![CompositionId("local-1".into())]);
    assert!(plan.missing_paths.contains(&twin.join("no-such-folder")) && plan.missing_paths.contains(&twin.join("gone.score")), "{:?}", plan.missing_paths);
    assert_eq!(plan.unreadable.len(), 1);
    assert_eq!(plan.unreadable[0].0, twin.join("broken.score"));
    // nothing was chosen between the two copies: both are mapped, neither is primary
    let mut fresh = Catalog::open(&dir("problems-fresh")).unwrap();
    apply_rebuild(&mut fresh, plan).unwrap();
    let it = fresh.item_by_key(&key("local-1")).unwrap().unwrap();
    assert_eq!(it.paths.iter().filter(|m| !m.missing).count(), 2);
    assert!(it.paths.iter().all(|m| m.role == sashimi_library::catalog::CopyRole::Unclassified));
}

#[test]
fn backup_excludes_search_index_and_item_payload() {
    let w = world("payload");
    write_backup(&w.cat, &w.backup).unwrap();
    let files = tree(&w.backup);
    assert_eq!(files.iter().map(|(p, _)| p.file_name().unwrap().to_string_lossy().into_owned()).collect::<Vec<_>>(), vec!["catalog-backup.json"]);
    let text = String::from_utf8(files[0].1.clone()).unwrap();
    for word in ["item_fts", "One", "Two", "Three", "Far far-1", "one.score", "three.score", "\"meta\"", "estimated_bytes", "duration_ms", "probe_fingerprint", "mtime", "gig-1"] {
        if word == "gig-1" {
            assert!(text.contains(word), "the project id is how a rebuild knows what to look for");
            continue;
        }
        assert!(!text.contains(word), "{word} in the backup");
    }
    assert!(text.contains("warmup") && text.contains("start here"), "what the user keeps for themselves is there");
    let b = latest_valid_backup(&w.backup).unwrap();
    assert!(b.labels.contains_key(&key("local-1")));
    assert_eq!(b.labels.len(), 1, "only items the user labelled");
    assert!(files[0].1.len() < 4096, "{} bytes", files[0].1.len());
}

#[test]
fn preferences_round_trip_through_the_backup() {
    let mut w = world("prefs");
    let mut d = Destinations { base: Some("/music/base".into()), project: Some("/music/gig".into()), per_song: Default::default() };
    d.per_song.insert(OccurrenceId("occ-1".into()), "/music/special".into());
    w.cat.set_path_preferences(&d).unwrap();
    let template = { let mut t = builtin_profile("album").unwrap(); t.name = "My album template".into(); t };
    w.cat.set_profile_templates(std::slice::from_ref(&template)).unwrap();
    write_backup(&w.cat, &w.backup).unwrap();
    let b = latest_valid_backup(&w.backup).unwrap();
    assert_eq!(b.path_preferences, d);
    assert_eq!(b.profile_templates, vec![template.clone()]);
    assert_eq!(b.projects, vec![ProjectId("gig-1".into())]);
    assert_eq!(b.roots.len(), 1);
    assert_eq!(b.roots[0].path, w.lib);
    // restored into a fresh catalog
    let data = dir("prefs-fresh");
    let plan = plan_rebuild(&RebuildInput::default(), &data, &w.fake, Some(&b), &HeaderProbe);
    assert_eq!(plan.suggested_roots, vec![w.lib.clone()], "the folders the backup knew are suggested, never scanned unasked");
    assert!(plan.items.iter().all(|i| i.paths.is_empty()), "no folder was scanned, so nothing is local");
    let mut fresh = Catalog::open(&data).unwrap();
    apply_rebuild(&mut fresh, plan).unwrap();
    assert_eq!(fresh.path_preferences().unwrap(), d);
    assert_eq!(fresh.profile_templates().unwrap(), vec![template]);
    assert!(fresh.roots().unwrap().is_empty());
    // invalid preferences and templates are refused on the way in
    let mut bad = builtin_profile("album").unwrap();
    bad.name = String::new();
    assert!(fresh.set_profile_templates(&[bad]).is_err());
}

#[test]
fn a_backup_with_invalid_content_is_not_valid() {
    let w = world("invalid");
    write_backup(&w.cat, &w.backup).unwrap();
    let good: serde_json::Value = serde_json::from_slice(&fs::read(w.backup.join("catalog-backup.json")).unwrap()).unwrap();
    let cases: Vec<(&str, Box<dyn Fn(&mut serde_json::Value)>)> = vec![
        ("schema", Box::new(|v| v["schema"] = 99.into())),
        ("remote url", Box::new(|v| v["remotes"][0]["url"] = "https://user:pw@host/x.git".into())),
        ("project id", Box::new(|v| v["projects"][0] = "../escape".into())),
        ("unknown field", Box::new(|v| v["extra"] = 1.into())),
        ("profile", Box::new(|v| v["profile_templates"] = serde_json::json!([{"name": ""}]))),
    ];
    for (what, f) in cases {
        let mut v = good.clone();
        f(&mut v);
        let d = dir(&format!("invalid-{}", what.replace(' ', "-")));
        fs::write(d.join("catalog-backup.json"), serde_json::to_vec(&v).unwrap()).unwrap();
        assert!(latest_valid_backup(&d).is_none(), "{what}");
    }
    // too big to be a backup
    let d = dir("invalid-huge");
    fs::write(d.join("catalog-backup.json"), vec![b' '; 17 * 1024 * 1024]).unwrap();
    assert!(latest_valid_backup(&d).is_none());
    // the untouched one is fine
    assert!(latest_valid_backup(&w.backup).is_some());
    let _: Option<BackupError> = None;
    let _: Option<CatalogBackup> = None;
}

#[test]
fn remote_projects_that_cannot_be_trusted_are_not_restored() {
    let w = world("hostile-remote");
    let mut hostile = remote_gig();
    hostile.project.id = ProjectId("gig-2".into());
    hostile.project.occurrences[0].remote = Some(RemoteRef { remote: "stranger".into(), path: "x".into() });
    let mut broken = remote_gig();
    broken.project.id = ProjectId("gig-3".into());
    broken.project.occurrences[0].group = Some(sashimi_library::project::GroupId("ghost".into()));
    let hostile_fake = fake()
        .with_manifests("team", vec![
            RemoteManifest { remote: "team".into(), kind: ManifestKind::Project, path: "projects/gig".into(), title: "Gig".into() },
            RemoteManifest { remote: "team".into(), kind: ManifestKind::Project, path: "projects/hostile".into(), title: "H".into() },
            RemoteManifest { remote: "team".into(), kind: ManifestKind::Project, path: "projects/broken".into(), title: "B".into() },
            RemoteManifest { remote: "team".into(), kind: ManifestKind::Composition, path: "songs/x".into(), title: "X".into() },
            RemoteManifest { remote: "team".into(), kind: ManifestKind::Project, path: "projects/absent".into(), title: "A".into() },
        ])
        .with_project("team", "projects/gig", remote_gig())
        .with_project("team", "projects/hostile", hostile)
        .with_project("team", "projects/broken", broken);
    let inp = RebuildInput { roots: vec![], individuals: vec![], remotes: vec![team()] };
    let plan = plan_rebuild(&inp, &dir("hostile-remote-data"), &hostile_fake, None, &HeaderProbe);
    assert_eq!(plan.projects, vec![ProjectId("gig-1".into())]);
    assert_eq!(plan.rejected_projects.len(), 3, "{:?}", plan.rejected_projects);
    // an unauthorized remote is never asked
    let off = RemoteDescriptor { authorized: false, id: "off".into(), ..team() };
    let fake2 = FakeRemote::new().with_descriptor(off.clone());
    let plan = plan_rebuild(&RebuildInput { roots: vec![], individuals: vec![], remotes: vec![off] }, &dir("hostile-remote-data-2"), &fake2, None, &HeaderProbe);
    assert!(fake2.queried().is_empty());
    assert!(plan.projects.is_empty());
    // a remote that does not answer is reported and the rest of the rebuild goes on
    let down = fake();
    down.fail("team", true);
    let plan = plan_rebuild(&inp, &dir("hostile-remote-data-3"), &down, None, &HeaderProbe);
    assert_eq!(plan.remote_failures.len(), 1);
    assert!(plan.projects.is_empty());
    drop(w);
}

#[test]
fn projects_already_on_disk_win_over_remote_copies_and_are_listed() {
    let w = world("disk-wins");
    let data = dir("disk-wins-data");
    let mut mine = remote_gig().project;
    mine.name = "My own edit".into();
    save_project(&data, &mine).unwrap();
    let plan = plan_rebuild(&RebuildInput { roots: vec![w.lib.clone()], individuals: vec![], remotes: vec![team()] }, &data, &w.fake, None, &HeaderProbe);
    assert_eq!(plan.projects, vec![ProjectId("gig-1".into())]);
    let mut fresh = Catalog::open(&data).unwrap();
    apply_rebuild(&mut fresh, plan).unwrap();
    let kept = list_projects(&data).unwrap().projects;
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].name, "My own edit", "the project on this computer is not replaced by the remote's copy");
    // its members are recorded so it can be searched, with remote-only items for the ones that are not here
    let far = fresh.item_by_key(&key("far-1")).unwrap().unwrap();
    assert_eq!(far.availability, Availability::RemoteOnly);
    assert_eq!(far.meta.title, "far-1", "a title from the occurrence or, failing that, the identifier");
    let found = fresh.search(&Query { filters: vec![Filter::State(State::RemoteOnly)], ..Default::default() }).unwrap();
    assert_eq!(found.len(), 2);
}

#[test]
fn backup_validity_edges() {
    let w = world("edges");
    write_backup(&w.cat, &w.backup).unwrap();
    let good: serde_json::Value = serde_json::from_slice(&fs::read(w.backup.join("catalog-backup.json")).unwrap()).unwrap();
    // a directory is not a backup
    let d = dir("edges-dir");
    fs::create_dir_all(d.join("catalog-backup.json")).unwrap();
    assert!(latest_valid_backup(&d).is_none());
    // a valid backup padded past the size limit is not a backup either
    let d = dir("edges-padded");
    let mut padded = serde_json::to_vec(&good).unwrap();
    padded.resize(17 * 1024 * 1024, b' ');
    fs::write(d.join("catalog-backup.json"), &padded).unwrap();
    assert!(latest_valid_backup(&d).is_none());
    // list sizes: exactly the limit is fine, one more is not
    for (n, ok) in [(100_000usize, true), (100_001, false)] {
        let mut v = good.clone();
        v["projects"] = serde_json::Value::Array((0..n).map(|i| serde_json::Value::String(format!("p{i}"))).collect());
        let d = dir(&format!("edges-list-{n}"));
        fs::write(d.join("catalog-backup.json"), serde_json::to_vec(&v).unwrap()).unwrap();
        assert_eq!(latest_valid_backup(&d).is_some(), ok, "{n}");
    }
    // a project whose manifest cannot be read is still one the backup remembers
    fs::write(w.data.join("projects").join("gig-1").join("manifest.json"), b"{ broken").unwrap();
    write_backup(&w.cat, &w.backup).unwrap();
    assert_eq!(latest_valid_backup(&w.backup).unwrap().projects, vec![ProjectId("gig-1".into())]);
}

#[test]
fn inputs_are_told_apart_and_reported_in_order() {
    let w = world("inputs");
    let z = dir("inputs-z");
    let a = dir("inputs-a");
    let (zt, at) = (dir("inputs-zt"), dir("inputs-at"));
    fs::write(z.join("z.score"), score("zzz", "r1", "Z")).unwrap();
    fs::write(a.join("a.score"), score("aaa", "r1", "A")).unwrap();
    fs::write(zt.join("z2.score"), score("zzz", "r2", "Z2")).unwrap();
    fs::write(at.join("a2.score"), score("aaa", "r2", "A2")).unwrap();
    let a_file = a.join("a.score");
    let inp = RebuildInput { roots: vec![z, a, zt, at, a_file.clone()], individuals: vec![], remotes: vec![] };
    let plan = plan_rebuild(&inp, &dir("inputs-data"), &w.fake, None, &HeaderProbe);
    assert_eq!(plan.unresolved_duplicates, vec![CompositionId("aaa".into()), CompositionId("zzz".into())]);
    // a file given where a folder is expected is unreadable, not missing
    let plan = plan_rebuild(&RebuildInput { roots: vec![a_file.clone(), a_file.parent().unwrap().join("absent")], ..Default::default() }, &dir("inputs-data-2"), &w.fake, None, &HeaderProbe);
    assert_eq!(plan.unreadable.len(), 1);
    assert_eq!(plan.unreadable[0].0, a_file);
    assert_eq!(plan.missing_paths, vec![a_file.parent().unwrap().join("absent")]);
}

#[test]
fn what_the_backup_knows_is_checked_against_what_was_found() {
    let w = world("knowledge");
    write_backup(&w.cat, &w.backup).unwrap();
    let mut b = latest_valid_backup(&w.backup).unwrap();
    b.projects.push(ProjectId("lost-1".into()));
    b.roots.push(sashimi_library::backup::BackupRoot { path: "/definitely/not/here".into(), exclusions: vec![], recursive: true });
    // the folder the user points at is not suggested again; one that is gone is suggested and reported
    let plan = plan_rebuild(&input(&w), &dir("knowledge-data"), &w.fake, Some(&b), &HeaderProbe);
    assert_eq!(plan.suggested_roots, vec![PathBuf::from("/definitely/not/here")]);
    assert_eq!(plan.missing_paths, vec![PathBuf::from("/definitely/not/here")]);
    assert_eq!(plan.missing_projects, vec![ProjectId("lost-1".into())]);
    // a root the backup knew as not recursive is read that way, and comes back that way
    let sub = w.lib.join("deeper");
    fs::create_dir_all(&sub).unwrap();
    fs::write(sub.join("hidden.score"), score("deep-1", "r1", "Deep")).unwrap();
    let mut flat = latest_valid_backup(&w.backup).unwrap();
    flat.roots[0].recursive = false;
    let plan = plan_rebuild(&RebuildInput { roots: vec![w.lib.clone()], ..Default::default() }, &dir("knowledge-data-2"), &w.fake, Some(&flat), &HeaderProbe);
    assert!(plan.items.iter().all(|i| i.key != key("deep-1")), "not looked into");
    let mut fresh = Catalog::open(&dir("knowledge-fresh")).unwrap();
    apply_rebuild(&mut fresh, plan).unwrap();
    assert!(!fresh.roots().unwrap()[0].recursive);
    let deep = plan_rebuild(&RebuildInput { roots: vec![w.lib.clone()], ..Default::default() }, &dir("knowledge-data-3"), &w.fake, None, &HeaderProbe);
    assert!(deep.items.iter().any(|i| i.key == key("deep-1")), "without the backup's preference the default applies");
}

#[test]
fn a_catalog_with_a_folder_but_no_items_is_not_new_either() {
    let w = world("folder-only");
    let plan = plan_rebuild(&input(&w), &dir("folder-only-data"), &w.fake, None, &HeaderProbe);
    let mut used = Catalog::open(&dir("folder-only-used")).unwrap();
    used.authorize_root(&w.lib).unwrap();
    assert_eq!(apply_rebuild(&mut used, plan).unwrap_err(), RebuildError::CatalogNotEmpty);
    assert_eq!(used.item_count().unwrap(), 0);
}

#[test]
fn projects_on_disk_only_make_remote_only_items_for_members_with_a_remote_and_never_for_external_ones() {
    let w = world("disk-members");
    let data = dir("disk-members-data");
    let mut mine = remote_gig().project;
    mine.add_occurrence(Occurrence::new(CompositionId("nowhere".into()), rev("r1")));
    let ext = CompositionId::external(&sashimi_library::identity::fingerprint(b"tab"));
    let mut e = Occurrence::new(ext.clone(), Pin::Unversioned(sashimi_library::identity::fingerprint(b"tab")));
    e.remote = Some(RemoteRef { remote: "team".into(), path: "tabs/x".into() });
    mine.add_occurrence(e);
    save_project(&data, &mine).unwrap();
    let plan = plan_rebuild(&RebuildInput { roots: vec![w.lib.clone()], ..Default::default() }, &data, &w.fake, None, &HeaderProbe);
    let mut fresh = Catalog::open(&data).unwrap();
    apply_rebuild(&mut fresh, plan).unwrap();
    assert!(fresh.item_by_key(&key("nowhere")).unwrap().is_none(), "no remote, so nothing to call remote-only");
    assert!(fresh.item_by_key(&ItemKey::Native(ext)).unwrap().is_none());
    assert!(fresh.item_by_key(&key("far-1")).unwrap().is_some());
}

#[test]
fn a_catalog_with_an_individual_file_but_no_folder_is_not_new_either() {
    let w = world("item-only");
    let plan = plan_rebuild(&input(&w), &dir("item-only-data"), &w.fake, None, &HeaderProbe);
    let mut used = Catalog::open(&dir("item-only-used")).unwrap();
    used.add_individual(&w.hand, &HeaderProbe).unwrap();
    assert!(used.roots().unwrap().is_empty());
    assert_eq!(apply_rebuild(&mut used, plan).unwrap_err(), RebuildError::CatalogNotEmpty);
    assert_eq!(used.item_count().unwrap(), 1);
}
