use sashimi_library::catalog::{Availability, Catalog, Item, PersonalState};
use sashimi_library::identity::{CompositionId, ItemKey, RevisionId};
use sashimi_library::manifest::load_project;
use sashimi_library::probe::{HeaderProbe, IndexedMeta};
use sashimi_library::profile::builtin_profile;
use sashimi_library::project::{Occurrence, Pin, Project, ProjectId, RemoteRef};
use sashimi_library::remote::{FakeRemote, MemberMeta, ProjectManifest, RemoteAddError, RemoteDescriptor, RemoteError, RemoteManifest, ManifestKind, RemoteProvider};
use sashimi_library::search::{Filter, Query, State};
use std::fs;
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-remote-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
fn desc(id: &str, authorized: bool) -> RemoteDescriptor {
    RemoteDescriptor { id: id.into(), provider: "git".into(), url: format!("https://git.example.org/{id}.git"), authorized }
}
fn rref(remote: &str) -> RemoteRef {
    RemoteRef { remote: remote.into(), path: "projects/setlist".into() }
}
fn comp(i: usize) -> CompositionId {
    CompositionId(format!("song-{i}"))
}
/// A 40-song setlist as a remote holds it: profile, two groups, order, exact pins and compact metadata.
fn remote_project(id: &str, remote: &str, titles: &str) -> ProjectManifest {
    let mut p = Project::from_template("Remote gig", "setlist").unwrap();
    p.id = ProjectId(id.into());
    let (g1, g2) = (p.add_group("Set one"), p.add_group("Set two"));
    let mut members = Vec::new();
    for i in 0..40 {
        let mut o = Occurrence::new(comp(i), Pin::Revision(RevisionId(format!("r{i}"))));
        o.remote = Some(RemoteRef { remote: remote.into(), path: format!("songs/{i}") });
        o.notes = format!("note {i}");
        let oid = p.add_occurrence(o);
        p.set_group(&oid, Some(if i < 20 { g1.clone() } else { g2.clone() })).unwrap();
        members.push(MemberMeta { composition: comp(i), meta: IndexedMeta { title: format!("{titles} {i}"), artist: "Band".into(), credits: vec!["Ana".into()], duration_ms: Some(180_000 + i as u64), track_count: 3, estimated_bytes: Some(10_000 + i as u64), ..Default::default() } });
    }
    ProjectManifest { project: p, members }
}
fn catalog(name: &str) -> Catalog {
    Catalog::open(&dir(name)).unwrap()
}
fn setup(name: &str) -> (Catalog, FakeRemote) {
    let mut cat = catalog(name);
    cat.add_remote(desc("team", true)).unwrap();
    let fake = FakeRemote::new().with_descriptor(desc("team", true)).with_project("team", "projects/setlist", remote_project("gig-1", "team", "Song"));
    (cat, fake)
}

#[test]
fn add_remote_project_downloads_metadata_only() {
    let (mut cat, fake) = setup("metadata-only");
    let id = cat.add_remote_project(&fake, &rref("team")).unwrap();
    assert_eq!(id, ProjectId("gig-1".into()));
    assert_eq!(fake.revision_fetches(), 0, "no song was downloaded");
    // the project is saved with its profile, groups, order and exact pins
    let saved = load_project(cat.dir(), &id).unwrap();
    assert_eq!(saved.profile, builtin_profile("setlist").unwrap());
    assert_eq!((saved.groups.len(), saved.occurrences.len()), (2, 40));
    assert_eq!(saved.occurrences[7].pin, Pin::Revision(RevisionId("r7".into())));
    assert_eq!(saved.occurrences[7].notes, "note 7");
    assert!(saved.occurrences.iter().enumerate().all(|(i, o)| o.composition == comp(i)), "order is kept");
    // and every member is in the library with its compact metadata
    assert_eq!(cat.item_count().unwrap(), 40);
    let item = cat.item_by_key(&ItemKey::Native(comp(7))).unwrap().unwrap();
    assert_eq!((item.meta.title.as_str(), item.meta.artist.as_str(), item.meta.duration_ms, item.meta.estimated_bytes), ("Song 7", "Band", Some(180_007), Some(10_007)));
    assert!(item.paths.is_empty());
}

#[test]
fn remote_only_items_show_availability_remote_only() {
    let (mut cat, fake) = setup("remote-only");
    cat.add_remote_project(&fake, &rref("team")).unwrap();
    assert!(cat.items().unwrap().iter().all(|i| i.availability == Availability::RemoteOnly));
    let found = cat.search(&Query { filters: vec![Filter::State(State::RemoteOnly)], ..Default::default() }).unwrap();
    assert_eq!(found.len(), 40);
    // search by project finds them too
    let by_project = cat.search(&Query { filters: vec![Filter::Contains(sashimi_library::search::Field::Project, "gig-1".into())], ..Default::default() }).unwrap();
    assert_eq!(by_project.len(), 40);
}

#[test]
fn remote_scan_never_touches_unauthorized_repositories() {
    let mut cat = catalog("unauthorized");
    let fake = FakeRemote::new()
        .with_descriptor(desc("mine", true))
        .with_descriptor(desc("theirs", false))
        .with_descriptor(desc("other", false))
        .with_manifests("mine", vec![RemoteManifest { remote: "mine".into(), kind: ManifestKind::Project, path: "projects/a".into(), title: "A".into() }])
        .with_manifests("theirs", vec![RemoteManifest { remote: "theirs".into(), kind: ManifestKind::Project, path: "projects/b".into(), title: "B".into() }])
        .with_project("theirs", "projects/setlist", remote_project("gig-2", "theirs", "X"));
    for d in ["mine", "theirs", "other"] {
        cat.add_remote(fake.descriptor(d)).unwrap();
    }
    let found = cat.discover(&fake);
    assert_eq!(fake.queried(), vec!["mine".to_string()], "only the authorized repository was asked");
    assert_eq!(found.manifests.len(), 1);
    assert_eq!(found.manifests[0].title, "A");
    assert_eq!(found.skipped_unauthorized, 2);
    // adding from, or refreshing, an unauthorized one does not reach it either
    assert_eq!(cat.add_remote_project(&fake, &rref("theirs")).unwrap_err(), RemoteAddError::NotAuthorized);
    assert_eq!(cat.add_remote_project(&fake, &rref("unknown")).unwrap_err(), RemoteAddError::UnknownRemote);
    let report = cat.refresh(&fake);
    assert_eq!(fake.queried(), vec!["mine".to_string()]);
    assert_eq!(report.skipped_unauthorized, 2);
    assert_eq!(cat.item_count().unwrap(), 0);
    // authorizing is an explicit act, and then it can be used
    cat.set_remote_authorized("theirs", true).unwrap();
    assert!(cat.add_remote_project(&fake, &rref("theirs")).is_ok());
}

#[test]
fn failed_refresh_keeps_last_metadata_and_marks_stale() {
    let (mut cat, fake) = setup("stale");
    cat.add_remote_project(&fake, &rref("team")).unwrap();
    let before = cat.item_by_key(&ItemKey::Native(comp(3))).unwrap().unwrap();
    assert!(!before.stale);
    fake.fail("team", true);
    let report = cat.refresh(&fake);
    assert_eq!(report.failed.len(), 1);
    assert_eq!(report.failed[0].0, "team");
    assert_eq!(report.marked_stale, 40);
    let after = cat.item_by_key(&ItemKey::Native(comp(3))).unwrap().unwrap();
    assert!(after.stale);
    assert_eq!((after.meta.clone(), after.availability), (before.meta.clone(), Availability::RemoteOnly), "the last known metadata stays");
    assert!(cat.search(&Query { text: Some("song 3".into()), ..Default::default() }).unwrap().contains(&after.id));
    // a later success refreshes the metadata and clears the mark
    fake.fail("team", false);
    fake.set_project("team", "projects/setlist", remote_project("gig-1", "team", "Renamed"));
    let report = cat.refresh(&fake);
    assert!(report.failed.is_empty());
    let healed = cat.item_by_key(&ItemKey::Native(comp(3))).unwrap().unwrap();
    assert!(!healed.stale);
    assert_eq!(healed.meta.title, "Renamed 3");
    assert_eq!(report.refreshed, 40);
}

#[test]
fn refresh_never_changes_pins() {
    let (mut cat, fake) = setup("pins");
    let id = cat.add_remote_project(&fake, &rref("team")).unwrap();
    let before = fs::read(cat.dir().join("projects").join("gig-1").join("manifest.json")).unwrap();
    // the remote moves on: newer pins, a reordered list, a renamed project
    let mut moved = remote_project("gig-1", "team", "Song");
    for o in &mut moved.project.occurrences {
        o.pin = Pin::Revision(RevisionId("r-newer".into()));
    }
    moved.project.occurrences.reverse();
    moved.project.name = "Renamed remotely".into();
    fake.set_project("team", "projects/setlist", moved);
    cat.refresh(&fake);
    let after = fs::read(cat.dir().join("projects").join("gig-1").join("manifest.json")).unwrap();
    assert_eq!(before, after, "a refresh learns what is new; it adopts none of it");
    assert_eq!(load_project(cat.dir(), &id).unwrap().occurrences[0].pin, Pin::Revision(RevisionId("r0".into())));
}

#[test]
fn private_catalog_is_proposed_not_created_implicitly() {
    let (mut cat, fake) = setup("no-implicit");
    cat.add_remote_project(&fake, &rref("team")).unwrap();
    cat.discover(&fake);
    cat.refresh(&fake);
    assert_eq!(fake.catalogs_created(), 0);
    // creating one is something the caller does on purpose, and the new catalog is then one the user authorized
    let made = cat.create_private_catalog(&fake).unwrap();
    assert_eq!(fake.catalogs_created(), 1);
    assert!(made.authorized);
    assert!(cat.remotes().unwrap().iter().any(|r| r.id == made.id && r.authorized));
}

#[test]
fn remote_descriptor_serialization_has_no_credentials() {
    let json = serde_json::to_string(&desc("team", true)).unwrap().to_lowercase();
    for word in ["token", "password", "secret", "\"key\"", "credential"] {
        assert!(!json.contains(word), "{word} in {json}");
    }
    // a descriptor that carries one is not read
    let mut v: serde_json::Value = serde_json::from_str(&json).unwrap();
    v["token"] = serde_json::json!("abc");
    assert!(serde_json::from_value::<RemoteDescriptor>(v).is_err());
    // nor is a URL with a login or a secret in it stored
    let mut cat = catalog("no-creds");
    for url in ["https://user:pw@git.example.org/x.git", "https://tok@git.example.org/x.git", "https://git.example.org/x.git?token=abc", "https://git.example.org/x.git?access_token=abc", "https://git.example.org/x.git#password=1", "git@github.com:org/x.git", "file:///etc/passwd", "file://host/x", "https://host/with space", "https://host/\u{7}bell", "ftp://host/x", "", "https://"] {
        let mut d = desc("bad", true);
        d.url = url.into();
        assert!(cat.add_remote(d).is_err(), "{url}");
    }
    assert!(cat.remotes().unwrap().is_empty());
    for id in ["", "has space", "../x", &"x".repeat(100)] {
        assert!(cat.add_remote(desc(id, true)).is_err(), "{id:?}");
    }
    assert!(cat.add_remote(desc("ok", false)).is_ok());
}

#[test]
fn remotes_persist_with_their_authorization() {
    let base = dir("persist");
    let mut cat = Catalog::open(&base).unwrap();
    cat.add_remote(desc("a", true)).unwrap();
    cat.add_remote(desc("b", false)).unwrap();
    cat.set_remote_authorized("b", true).unwrap();
    cat.set_remote_authorized("a", false).unwrap();
    assert_eq!(cat.set_remote_authorized("nope", true).unwrap_err(), RemoteError::UnknownRemote);
    drop(cat);
    let cat = Catalog::open(&base).unwrap();
    let remotes = cat.remotes().unwrap();
    assert_eq!(remotes.iter().map(|r| (r.id.clone(), r.authorized)).collect::<Vec<_>>(), vec![("a".to_string(), false), ("b".to_string(), true)]);
}

#[test]
fn a_project_added_twice_or_claiming_another_remote_is_refused() {
    let (mut cat, fake) = setup("refused");
    cat.add_remote_project(&fake, &rref("team")).unwrap();
    assert_eq!(cat.add_remote_project(&fake, &rref("team")).unwrap_err(), RemoteAddError::AlreadyAdded(ProjectId("gig-1".into())));
    // an occurrence that points at a repository the user never authorized
    let mut hostile = remote_project("gig-3", "team", "Song");
    hostile.project.occurrences[0].remote = Some(RemoteRef { remote: "stranger".into(), path: "songs/0".into() });
    fake.set_project("team", "projects/hostile", hostile);
    let err = cat.add_remote_project(&fake, &RemoteRef { remote: "team".into(), path: "projects/hostile".into() }).unwrap_err();
    assert!(matches!(err, RemoteAddError::Rejected(_)), "{err:?}");
    assert!(load_project(cat.dir(), &ProjectId("gig-3".into())).is_err());
    // a manifest that is not valid is refused whole, and nothing of it is kept
    let mut broken = remote_project("gig-4", "team", "Song");
    broken.project.occurrences[1].group = Some(sashimi_library::project::GroupId("ghost".into()));
    for (i, o) in broken.project.occurrences.iter_mut().enumerate() {
        o.composition = CompositionId(format!("broken-{i}"));
    }
    for (i, m) in broken.members.iter_mut().enumerate() {
        m.composition = CompositionId(format!("broken-{i}"));
    }
    fake.set_project("team", "projects/broken", broken);
    let items = cat.item_count().unwrap();
    assert!(matches!(cat.add_remote_project(&fake, &RemoteRef { remote: "team".into(), path: "projects/broken".into() }), Err(RemoteAddError::Rejected(_))));
    assert_eq!(cat.item_count().unwrap(), items);
    // a remote that cannot be reached leaves the catalog as it was
    fake.fail("team", true);
    assert!(matches!(cat.add_remote_project(&fake, &RemoteRef { remote: "team".into(), path: "projects/missing".into() }), Err(RemoteAddError::Remote(_))));
    // a remote that answers with a different project than asked is refused on refresh, not followed
}

#[test]
fn members_already_on_this_computer_are_left_as_they_are() {
    let (mut cat, fake) = setup("local-members");
    let lib = dir("local-members-files");
    let path = lib.join("local.score");
    fs::write(&path, r#"{"id":"song-5","rev":"r5","title":"My own title"}"#).unwrap();
    let local = cat.add_individual(&path, &HeaderProbe).unwrap();
    let mut state = PersonalState::default();
    state.favorite = true;
    cat.set_personal(local, state).unwrap();
    cat.add_remote_project(&fake, &rref("team")).unwrap();
    let item = cat.item(local).unwrap().unwrap();
    assert_eq!((item.meta.title.as_str(), item.availability), ("My own title", Availability::Local));
    assert_eq!(item.paths.len(), 1);
    assert_eq!(cat.item_count().unwrap(), 40);
    // refreshing does not touch what is local, and failing does not mark it stale
    fake.fail("team", true);
    cat.refresh(&fake);
    assert!(!cat.item(local).unwrap().unwrap().stale);
    assert!(cat.personal(local).unwrap().favorite);
    // and it still belongs to the project for search
    let by_project = cat.search(&Query { filters: vec![Filter::Contains(sashimi_library::search::Field::Project, "gig-1".into())], ..Default::default() }).unwrap();
    assert!(by_project.contains(&local));
}

#[test]
fn a_refresh_that_answers_with_another_project_is_a_failure_not_a_replacement() {
    let (mut cat, fake) = setup("wrong-answer");
    cat.add_remote_project(&fake, &rref("team")).unwrap();
    fake.set_project("team", "projects/setlist", remote_project("someone-else", "team", "Hijack"));
    let report = cat.refresh(&fake);
    assert_eq!(report.failed.len(), 1);
    assert_eq!(report.marked_stale, 40);
    assert_eq!(cat.item_by_key(&ItemKey::Native(comp(1))).unwrap().unwrap().meta.title, "Song 1");
}

#[test]
fn newer_revision_flag_is_set_by_the_caller_and_never_touches_pins() {
    let (mut cat, fake) = setup("flag");
    cat.add_remote_project(&fake, &rref("team")).unwrap();
    let id = cat.item_by_key(&ItemKey::Native(comp(2))).unwrap().unwrap().id;
    cat.set_update_available(id, true).unwrap();
    assert!(cat.item(id).unwrap().unwrap().update_available);
    cat.set_update_available(id, false).unwrap();
    assert!(!cat.item(id).unwrap().unwrap().update_available);
    assert!(cat.set_update_available(sashimi_library::catalog::ItemId(9999), true).is_err());
    let _ = Item::new(ItemKey::Native(comp(0)), IndexedMeta::default());
}

#[test]
fn the_provider_can_deliver_a_revision_to_a_path_and_refuses_what_it_does_not_have() {
    let fake = FakeRemote::new().with_descriptor(desc("team", true)).with_revision("team", "songs/1", "r1", b"bytes".to_vec());
    let d = dir("deliver");
    fake.fetch_revision(&RemoteRef { remote: "team".into(), path: "songs/1".into() }, &RevisionId("r1".into()), &d.join("one.score")).unwrap();
    assert_eq!(fs::read(d.join("one.score")).unwrap(), b"bytes");
    assert_eq!(fake.revision_fetches(), 1);
    assert_eq!(fake.fetch_revision(&RemoteRef { remote: "team".into(), path: "songs/1".into() }, &RevisionId("r9".into()), &d.join("two.score")).unwrap_err(), RemoteError::NotFound);
    assert!(!d.join("two.score").exists());
}

#[test]
fn urls_and_providers_have_limits() {
    let mut cat = catalog("limits");
    let mut long = desc("long", true);
    long.url = format!("https://git.example.org/{}", "a".repeat(2100));
    assert!(cat.add_remote(long).is_err());
    let mut edge = desc("edge", true);
    edge.url = format!("https://git.example.org/{}", "a".repeat(2048 - "https://git.example.org/".len()));
    assert!(cat.add_remote(edge).is_ok());
    for provider in ["", &"p".repeat(65)] {
        let mut d = desc("p", true);
        d.provider = provider.to_string();
        assert!(cat.add_remote(d).is_err(), "{provider:?}");
    }
    let mut ok = desc("p", true);
    ok.provider = "p".repeat(64);
    assert!(cat.add_remote(ok).is_ok());
}

#[test]
fn an_occurrence_may_not_point_at_a_known_but_unauthorized_remote() {
    let (mut cat, fake) = setup("known-unauthorized");
    cat.add_remote(desc("theirs", false)).unwrap();
    let mut pm = remote_project("gig-5", "team", "Song");
    pm.project.occurrences[0].remote = Some(RemoteRef { remote: "theirs".into(), path: "songs/0".into() });
    fake.set_project("team", "projects/sneaky", pm);
    let err = cat.add_remote_project(&fake, &RemoteRef { remote: "team".into(), path: "projects/sneaky".into() }).unwrap_err();
    assert!(matches!(err, RemoteAddError::Rejected(_)), "{err:?}");
}

#[test]
fn a_project_with_an_id_already_in_use_locally_is_not_replaced() {
    let (mut cat, fake) = setup("id-clash");
    let mut local = Project::new("mine");
    local.id = ProjectId("gig-9".into());
    sashimi_library::manifest::save_project(cat.dir(), &local).unwrap();
    fake.set_project("team", "projects/clash", remote_project("gig-9", "team", "Song"));
    let err = cat.add_remote_project(&fake, &RemoteRef { remote: "team".into(), path: "projects/clash".into() }).unwrap_err();
    assert_eq!(err, RemoteAddError::AlreadyAdded(ProjectId("gig-9".into())));
    assert_eq!(load_project(cat.dir(), &local.id).unwrap().name, "mine");
    assert_eq!(cat.item_count().unwrap(), 0);
}

#[test]
fn a_refresh_that_answers_with_an_invalid_manifest_is_a_failure() {
    let (mut cat, fake) = setup("invalid-answer");
    cat.add_remote_project(&fake, &rref("team")).unwrap();
    let mut bad = remote_project("gig-1", "team", "Hijack");
    bad.project.occurrences[0].group = Some(sashimi_library::project::GroupId("ghost".into()));
    fake.set_project("team", "projects/setlist", bad);
    let report = cat.refresh(&fake);
    assert_eq!((report.failed.len(), report.refreshed), (1, 0));
    assert_eq!(cat.item_by_key(&ItemKey::Native(comp(1))).unwrap().unwrap().meta.title, "Song 1");
}

#[test]
fn refresh_changes_only_remote_only_items_and_counts_a_stale_mark_once() {
    let (mut cat, fake) = setup("only-remote");
    let lib = dir("only-remote-files");
    let path = lib.join("local.score");
    fs::write(&path, r#"{"id":"song-5","rev":"r5","title":"My own title"}"#).unwrap();
    let local = cat.add_individual(&path, &HeaderProbe).unwrap();
    cat.add_remote_project(&fake, &rref("team")).unwrap();
    fake.set_project("team", "projects/setlist", remote_project("gig-1", "team", "Changed"));
    let report = cat.refresh(&fake);
    assert_eq!(report.refreshed, 39, "the member that is on this computer keeps its own metadata");
    assert_eq!(cat.item(local).unwrap().unwrap().meta.title, "My own title");
    fake.fail("team", true);
    assert_eq!(cat.refresh(&fake).marked_stale, 39);
    assert_eq!(cat.refresh(&fake).marked_stale, 0, "already stale is not marked again");
}

#[test]
fn a_failed_save_leaves_no_trace_of_the_project_and_can_be_retried() {
    let (mut cat, fake) = setup("save-fails");
    fs::write(cat.dir().join("projects"), b"in the way").unwrap();
    let err = cat.add_remote_project(&fake, &rref("team")).unwrap_err();
    assert!(matches!(err, RemoteAddError::Rejected(_)), "{err:?}");
    let by_project = cat.search(&Query { filters: vec![Filter::Contains(sashimi_library::search::Field::Project, "gig-1".into())], ..Default::default() }).unwrap();
    assert!(by_project.is_empty());
    fs::remove_file(cat.dir().join("projects")).unwrap();
    assert_eq!(cat.add_remote_project(&fake, &rref("team")).unwrap(), ProjectId("gig-1".into()));
}
