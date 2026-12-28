use sashimi_library::catalog::{Availability, Catalog, Item};
use sashimi_library::identity::{CompositionId, ItemKey, RevisionId, fingerprint};
use sashimi_library::manifest::{parse_manifest, to_manifest};
use sashimi_library::probe::{HeaderProbe, IndexedMeta};
use sashimi_library::project::{Occurrence, OccurrenceId, Pin, Project};
use sashimi_library::revisions::{OccurrenceState, RevisionStore, RevisionSummary, SkipReason, UpdateError, VersionError, apply, available_updates, name_version, edit_named_version, NamedVersionEdit, plan_updates, resolve};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-revisions-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
fn comp(s: &str) -> CompositionId {
    CompositionId(s.into())
}
fn rid(s: &str) -> RevisionId {
    RevisionId(s.into())
}
fn rev(s: &str) -> Pin {
    Pin::Revision(rid(s))
}
fn summary(r: &str, author: Option<&str>, text: &str) -> RevisionSummary {
    RevisionSummary { revision: rid(r), author: author.map(String::from), summary: text.into() }
}

/// A store with an ordered history per composition, oldest first.
#[derive(Default)]
struct FakeStore(HashMap<CompositionId, Vec<RevisionSummary>>);
impl FakeStore {
    fn with(mut self, c: &str, history: Vec<RevisionSummary>) -> FakeStore {
        self.0.insert(comp(c), history);
        self
    }
    fn index(&self, c: &CompositionId, r: &RevisionId) -> Option<usize> {
        self.0.get(c)?.iter().position(|s| &s.revision == r)
    }
}
impl RevisionStore for FakeStore {
    fn latest(&self, c: &CompositionId) -> Option<RevisionSummary> {
        self.0.get(c)?.last().cloned()
    }
    fn has(&self, c: &CompositionId, r: &RevisionId) -> bool {
        self.index(c, r).is_some()
    }
    fn is_newer(&self, c: &CompositionId, candidate: &RevisionId, than: &RevisionId) -> bool {
        matches!((self.index(c, candidate), self.index(c, than)), (Some(a), Some(b)) if a > b)
    }
}
fn store() -> FakeStore {
    FakeStore::default()
        .with("s", vec![summary("r1", None, "first"), summary("r2", Some("Ana"), "new bridge"), summary("r3", Some("Ben"), "retuned bass")])
        .with("t", vec![summary("t1", None, "only")])
}
fn catalog(name: &str) -> (Catalog, PathBuf) {
    let base = dir(name);
    let lib = base.join("lib");
    fs::create_dir_all(&lib).unwrap();
    (Catalog::open(&base.join("catalog")).unwrap(), lib)
}
fn add_local(cat: &mut Catalog, lib: &std::path::Path, id: &str) -> PathBuf {
    let path = lib.join(format!("{id}.score"));
    fs::write(&path, format!(r#"{{"id":"{id}","rev":"r1","title":"T {id}"}}"#)).unwrap();
    cat.add_individual(&path, &HeaderProbe).unwrap();
    path
}
fn setlist() -> (Project, OccurrenceId, OccurrenceId) {
    let mut p = Project::new("Gig");
    let a = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    let b = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    (p, a, b)
}

#[test]
fn refresh_never_changes_pin() {
    let (p, a, _) = setlist();
    let before = to_manifest(&p).unwrap();
    let updates = available_updates(&p, &store());
    assert!(!updates.is_empty());
    assert_eq!(to_manifest(&p).unwrap(), before, "asking what is new changes nothing");
    assert_eq!(p.occurrence(&a).unwrap().pin, rev("r1"));
    let u = &updates[0];
    assert_eq!((u.pinned.clone(), u.latest.clone(), u.author.as_deref(), u.summary.as_str()), (rid("r1"), rid("r3"), Some("Ben"), "retuned bass"));
}

#[test]
fn same_composition_twice_reports_one_update_per_occurrence() {
    let (p, a, b) = setlist();
    let updates = available_updates(&p, &store());
    assert_eq!(updates.iter().map(|u| u.occurrence.clone()).collect::<Vec<_>>(), vec![a, b]);
}

#[test]
fn only_a_newer_revision_is_an_update() {
    let mut p = Project::new("p");
    p.add_occurrence(Occurrence::new(comp("s"), rev("r3")));
    p.add_occurrence(Occurrence::new(comp("t"), rev("t1")));
    p.add_occurrence(Occurrence::new(comp("s"), rev("unknown-to-the-store")));
    p.add_occurrence(Occurrence::new(comp("s"), Pin::Unversioned(fingerprint(b"x"))));
    p.add_occurrence(Occurrence::new(comp("s"), Pin::Missing));
    p.add_occurrence(Occurrence::new(comp("nobody"), rev("r1")));
    assert!(available_updates(&p, &store()).is_empty(), "same revision, unknown revision, no history and an unknown composition report nothing");
}

#[test]
fn frozen_project_still_reports_updates() {
    let (mut p, a, _) = setlist();
    p.frozen = true;
    let updates = available_updates(&p, &store());
    assert_eq!(updates.len(), 2);
    assert!(updates.iter().all(|u| u.frozen));
    // and the frozen project is not changed by an update
    let plan = plan_updates(&p, &store(), &[a.clone()]);
    assert_eq!(apply(&p, &plan, true).unwrap_err(), UpdateError::Frozen);
    p.frozen = false;
    assert!(apply(&p, &plan, true).is_ok());
}

#[test]
fn locked_occurrence_still_reports_update_but_apply_refuses_without_unlock() {
    let (mut p, a, b) = setlist();
    p.set_flags(&a, true, false).unwrap();
    let updates = available_updates(&p, &store());
    assert_eq!(updates.len(), 2);
    assert_eq!(updates.iter().filter(|u| u.locked).map(|u| u.occurrence.clone()).collect::<Vec<_>>(), vec![a.clone()]);
    let plan = plan_updates(&p, &store(), &[a.clone(), b.clone()]);
    assert_eq!(plan.entries().iter().map(|e| e.locked).collect::<Vec<_>>(), vec![true, false], "the plan says which entries are locked");
    assert_eq!(apply(&p, &plan, true).unwrap_err(), UpdateError::Locked(vec![a.clone()]));
    assert_eq!(p.occurrence(&b).unwrap().pin, rev("r1"), "nothing was updated, not even the occurrence that was not locked");
    p.set_flags(&a, false, false).unwrap();
    let updated = apply(&p, &plan, true).unwrap();
    assert_eq!((updated.occurrence(&a).unwrap().pin.clone(), updated.occurrence(&b).unwrap().pin.clone()), (rev("r3"), rev("r3")));
}

#[test]
fn missing_pinned_revision_is_integrity_problem_not_latest() {
    let (mut cat, lib) = catalog("integrity");
    let path = add_local(&mut cat, &lib, "s");
    let mut p = Project::new("p");
    let ok = p.add_occurrence(Occurrence::new(comp("s"), rev("r2")));
    let lost = p.add_occurrence(Occurrence::new(comp("s"), rev("r-gone")));
    let none = p.add_occurrence(Occurrence::new(comp("s"), Pin::Missing));
    assert_eq!(resolve(&p, &ok, &cat, &store()), OccurrenceState::Local(path));
    for id in [&lost, &none] {
        match resolve(&p, id, &cat, &store()) {
            OccurrenceState::Integrity(m) => assert_eq!(m.composition, comp("s")),
            other => panic!("{other:?}"),
        }
    }
    match resolve(&p, &lost, &cat, &store()) {
        OccurrenceState::Integrity(m) => assert_eq!(m.pin, rev("r-gone")),
        other => panic!("{other:?}"),
    }
    assert_eq!(p.occurrence(&lost).unwrap().pin, rev("r-gone"), "resolving does not repin to the newest");
    assert!(matches!(resolve(&p, &OccurrenceId("nope".into()), &cat, &store()), OccurrenceState::Unavailable));
}

#[test]
fn unavailable_volume_resolves_to_unavailable_with_pin_retained() {
    let (mut cat, lib) = catalog("volume");
    add_local(&mut cat, &lib, "s");
    let (p, a, _) = setlist();
    let id = cat.item_by_key(&ItemKey::Native(comp("s"))).unwrap().unwrap().id;
    let mut item = cat.item(id).unwrap().unwrap();
    item.availability = Availability::Unavailable;
    cat.upsert_item(item).unwrap();
    let before = to_manifest(&p).unwrap();
    assert_eq!(resolve(&p, &a, &cat, &store()), OccurrenceState::Unavailable);
    assert_eq!(to_manifest(&p).unwrap(), before);
    assert_eq!(p.occurrence(&a).unwrap().pin, rev("r1"));
}

#[test]
fn remote_only_and_unknown_compositions() {
    let (mut cat, _lib) = catalog("remote");
    let mut p = Project::new("p");
    let mut o = Occurrence::new(comp("s"), rev("r1"));
    o.remote = Some(sashimi_library::project::RemoteRef { remote: "origin".into(), path: "songs/s".into() });
    let with_remote = p.add_occurrence(o);
    let without = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    // not in the catalog yet: a remote reference makes it remote-only, no reference leaves nothing to open
    assert_eq!(resolve(&p, &with_remote, &cat, &store()), OccurrenceState::RemoteOnly);
    assert_eq!(resolve(&p, &without, &cat, &store()), OccurrenceState::Unavailable);
    let mut item = Item::new(ItemKey::Native(comp("s")), IndexedMeta { title: "S".into(), ..Default::default() });
    item.availability = Availability::RemoteOnly;
    cat.upsert_item(item).unwrap();
    assert_eq!(resolve(&p, &without, &cat, &store()), OccurrenceState::RemoteOnly);
}

#[test]
fn two_unresolved_copies_resolve_to_a_choice_not_a_guess() {
    let (mut cat, lib) = catalog("two-copies");
    let first = add_local(&mut cat, &lib, "s");
    let second = lib.join("copy.score");
    fs::copy(&first, &second).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    sashimi_library::scan::scan(&mut cat, root, &HeaderProbe, &sashimi_library::scan::ScanLimits::default()).unwrap();
    let (p, a, _) = setlist();
    assert_eq!(resolve(&p, &a, &cat, &store()), OccurrenceState::Unresolved);
}

#[test]
fn an_unversioned_pin_holds_only_while_the_content_matches() {
    let (mut cat, lib) = catalog("unversioned");
    let path = add_local(&mut cat, &lib, "s");
    let current = cat.item_by_key(&ItemKey::Native(comp("s"))).unwrap().unwrap().paths[0].probe_fingerprint.clone();
    let mut p = Project::new("p");
    let same = p.add_occurrence(Occurrence::new(comp("s"), Pin::Unversioned(current)));
    let other = p.add_occurrence(Occurrence::new(comp("s"), Pin::Unversioned(fingerprint(b"older content"))));
    assert_eq!(resolve(&p, &same, &cat, &store()), OccurrenceState::Local(path));
    assert!(matches!(resolve(&p, &other, &cat, &store()), OccurrenceState::Integrity(_)), "the pinned content is not what the file holds now");
}

#[test]
fn bulk_update_requires_confirmed_plan() {
    let (p, a, b) = setlist();
    let plan = plan_updates(&p, &store(), &[a.clone(), b.clone()]);
    assert_eq!(plan.entries().len(), 2);
    assert_eq!(apply(&p, &plan, false).unwrap_err(), UpdateError::NotConfirmed);
    let updated = apply(&p, &plan, true).unwrap();
    assert_eq!(updated.occurrence(&a).unwrap().pin, rev("r3"));
    assert_eq!(p.occurrence(&a).unwrap().pin, rev("r1"), "the project that was passed in is not edited in place");
    // only the pins moved
    let mut expected = p.clone();
    for o in &mut expected.occurrences {
        o.pin = rev("r3");
    }
    assert_eq!(updated, expected);
}

#[test]
fn an_update_can_take_one_occurrence_and_leave_the_other_pinned() {
    let (p, a, b) = setlist();
    let plan = plan_updates(&p, &store(), &[b.clone()]);
    assert_eq!(plan.entries().len(), 1);
    let updated = apply(&p, &plan, true).unwrap();
    assert_eq!((updated.occurrence(&a).unwrap().pin.clone(), updated.occurrence(&b).unwrap().pin.clone()), (rev("r1"), rev("r3")));
}

#[test]
fn a_plan_shows_what_it_will_do_and_why_something_is_left_out() {
    let (mut p, a, _) = setlist();
    let current = p.add_occurrence(Occurrence::new(comp("t"), rev("t1")));
    let plan = plan_updates(&p, &store(), &[a.clone(), current.clone(), OccurrenceId("ghost".into())]);
    let e = &plan.entries()[0];
    assert_eq!((e.occurrence.clone(), e.from.clone(), e.to.clone(), e.author.as_deref(), e.summary.as_str()), (a, rid("r1"), rid("r3"), Some("Ben"), "retuned bass"));
    assert_eq!(plan.skipped().iter().map(|(_, r)| r.clone()).collect::<Vec<_>>(), vec![SkipReason::NoUpdate, SkipReason::NotInProject]);
}

#[test]
fn a_plan_is_for_the_state_it_was_made_from() {
    let (mut p, a, b) = setlist();
    let plan = plan_updates(&p, &store(), &[a.clone(), b.clone()]);
    // the occurrence was repinned after the plan was shown: applying would not be what the user reviewed
    p.occurrences[1].pin = rev("r2");
    assert_eq!(apply(&p, &plan, true).unwrap_err(), UpdateError::Stale(b.clone()));
    assert_eq!(p.occurrence(&a).unwrap().pin, rev("r1"));
    // and a plan for another project does nothing here
    let other = Project::new("other");
    assert_eq!(apply(&other, &plan, true).unwrap_err(), UpdateError::WrongProject);
    // an occurrence removed in the meantime is stale too
    let (mut q, a2, _) = setlist();
    let plan = plan_updates(&q, &store(), &[a2.clone()]);
    q.remove_occurrence(&a2).unwrap();
    assert_eq!(apply(&q, &plan, true).unwrap_err(), UpdateError::Stale(a2));
}

#[test]
fn named_version_snapshots_metadata_and_every_pin_and_is_immutable() {
    let (mut p, a, b) = setlist();
    p.annotate(&a, "intro").unwrap();
    p.shared_tags.insert("demo".into());
    p.fields.insert("venue".into(), sashimi_library::profile::FieldValue::Text("Hall".into()));
    let g = p.add_group("Set one");
    p.set_group(&a, Some(g)).unwrap();
    let id = name_version(&mut p, "Sent demo", 1_000).unwrap();
    let named = p.versions.iter().find(|v| v.id == id).unwrap().clone();
    assert_eq!((named.name.as_str(), named.created_at), ("Sent demo", 1_000));
    assert_eq!(named.snapshot.occurrences.len(), 2);
    assert_eq!(named.snapshot.occurrences[0].pin, rev("r1"));
    assert_eq!(named.snapshot.occurrences[0].notes, "intro");
    assert_eq!(named.snapshot.name, "Gig");
    assert!(named.snapshot.shared_tags.contains("demo"));
    assert_eq!(named.snapshot.fields.len(), 1);
    assert_eq!(named.snapshot.groups.len(), 1);
    // continuing work makes a later state; the named one does not move
    let plan = plan_updates(&p, &store(), &[a.clone(), b.clone()]);
    let mut p = apply(&p, &plan, true).unwrap();
    p.annotate(&a, "rewritten").unwrap();
    p.name = "Gig v2".into();
    p.add_occurrence(Occurrence::new(comp("t"), rev("t1")));
    assert_eq!(p.versions.iter().find(|v| v.id == id).unwrap(), &named);
    // it cannot be edited, renamed or repinned
    for edit in [NamedVersionEdit::Rename("x".into()), NamedVersionEdit::Annotate(a.clone(), "x".into()), NamedVersionEdit::Repin(a.clone(), rev("r3"))] {
        assert_eq!(edit_named_version(&mut p, &id, edit).unwrap_err(), VersionError::Immutable);
    }
    assert_eq!(p.versions.iter().find(|v| v.id == id).unwrap(), &named);
    assert_eq!(edit_named_version(&mut p, &sashimi_library::project::NamedVersionId("nope".into()), NamedVersionEdit::Rename("x".into())).unwrap_err(), VersionError::NotFound);
    // it survives a save and a load, and a snapshot does not contain the earlier snapshots
    let back = parse_manifest(&to_manifest(&p).unwrap()).unwrap();
    assert_eq!(back.versions[0], named);
    let second = name_version(&mut p, "Rehearsal", 2_000).unwrap();
    assert!(p.versions.iter().find(|v| v.id == second).unwrap().snapshot.occurrences.len() == 3);
}

#[test]
fn version_names_are_plain_and_unique() {
    let (mut p, _, _) = setlist();
    assert_eq!(name_version(&mut p, "", 1).unwrap_err(), VersionError::BadName);
    assert_eq!(name_version(&mut p, "   ", 1).unwrap_err(), VersionError::BadName);
    assert_eq!(name_version(&mut p, &"x".repeat(300), 1).unwrap_err(), VersionError::BadName);
    name_version(&mut p, "Demo", 1).unwrap();
    assert_eq!(name_version(&mut p, "Demo", 2).unwrap_err(), VersionError::DuplicateName);
    assert_eq!(p.versions.len(), 1);
}

#[test]
fn a_named_version_that_would_not_fit_is_refused_and_leaves_the_project_alone() {
    let mut p = Project::new("big");
    let a = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    p.annotate(&a, &"x".repeat(1_200_000)).unwrap();
    name_version(&mut p, "one", 1).unwrap();
    name_version(&mut p, "two", 2).unwrap();
    assert_eq!(name_version(&mut p, "three", 3).unwrap_err(), VersionError::TooLarge);
    assert_eq!(p.versions.len(), 2);
}

#[test]
fn a_manifest_with_a_broken_snapshot_is_refused() {
    let (mut p, _, _) = setlist();
    name_version(&mut p, "v", 1).unwrap();
    let mut v: serde_json::Value = serde_json::from_slice(&to_manifest(&p).unwrap()).unwrap();
    let dup = v["versions"][0]["snapshot"]["occurrences"][0].clone();
    v["versions"][0]["snapshot"]["occurrences"].as_array_mut().unwrap().push(dup);
    assert!(parse_manifest(&serde_json::to_vec(&v).unwrap()).is_err());
}

#[test]
fn a_deleted_local_file_with_a_remote_reference_is_remote_only_again() {
    let (mut cat, lib) = catalog("deleted-local");
    let path = add_local(&mut cat, &lib, "s");
    let root = cat.authorize_root(&lib).unwrap();
    fs::remove_file(&path).unwrap();
    sashimi_library::scan::scan(&mut cat, root, &HeaderProbe, &sashimi_library::scan::ScanLimits::default()).unwrap();
    cat.reconcile_individuals().unwrap();
    let mut p = Project::new("p");
    let plain = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    let mut o = Occurrence::new(comp("s"), rev("r1"));
    o.remote = Some(sashimi_library::project::RemoteRef { remote: "origin".into(), path: "songs/s".into() });
    let remote = p.add_occurrence(o);
    assert_eq!(resolve(&p, &plain, &cat, &store()), OccurrenceState::Unavailable);
    assert_eq!(resolve(&p, &remote, &cat, &store()), OccurrenceState::RemoteOnly);
}

#[test]
fn a_manifest_with_an_overlong_version_name_is_refused() {
    let (mut p, _, _) = setlist();
    name_version(&mut p, "v", 1).unwrap();
    let mut v: serde_json::Value = serde_json::from_slice(&to_manifest(&p).unwrap()).unwrap();
    v["versions"][0]["name"] = serde_json::json!("x".repeat(300));
    assert!(parse_manifest(&serde_json::to_vec(&v).unwrap()).is_err());
}
