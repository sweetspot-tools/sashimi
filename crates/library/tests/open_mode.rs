use sashimi_library::catalog::{Availability, Catalog, Item};
use sashimi_library::identity::{CompositionId, ItemKey, RevisionId, fingerprint};
use sashimi_library::manifest::to_manifest;
use sashimi_library::open_mode::{ActionError, ActionPlan, OpenMode, PinnedAction, Reason, apply_occurrence_update, open_mode, plan_action};
use sashimi_library::probe::{HeaderProbe, IndexedMeta};
use sashimi_library::project::{Occurrence, OccurrenceId, Pin, Project};
use sashimi_library::revisions::{RevisionStore, RevisionSummary};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-open-mode-{}-{name}", std::process::id()));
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
#[derive(Default)]
struct FakeStore(HashMap<CompositionId, Vec<&'static str>>);
impl RevisionStore for FakeStore {
    fn latest(&self, c: &CompositionId) -> Option<RevisionSummary> {
        self.0.get(c)?.last().map(|r| RevisionSummary { revision: rid(r), author: None, summary: String::new() })
    }
    fn has(&self, c: &CompositionId, r: &RevisionId) -> bool {
        self.0.get(c).is_some_and(|h| h.contains(&r.0.as_str()))
    }
    fn is_newer(&self, c: &CompositionId, a: &RevisionId, b: &RevisionId) -> bool {
        let h = self.0.get(c).cloned().unwrap_or_default();
        matches!((h.iter().position(|r| *r == a.0), h.iter().position(|r| *r == b.0)), (Some(x), Some(y)) if x > y)
    }
}
fn store() -> FakeStore {
    FakeStore(HashMap::from([(comp("s"), vec!["r1", "r2", "r3", "r4"]), (comp("ghost"), vec!["r1"])]))
}
fn catalog(name: &str, primary_rev: &str) -> (Catalog, PathBuf) {
    let base = dir(name);
    let lib = base.join("lib");
    fs::create_dir_all(&lib).unwrap();
    let mut cat = Catalog::open(&base.join("catalog")).unwrap();
    let path = lib.join("s.score");
    fs::write(&path, format!(r#"{{"id":"s","rev":"{primary_rev}","title":"S"}}"#)).unwrap();
    cat.add_individual(&path, &HeaderProbe).unwrap();
    (cat, path)
}
fn project(pin: Pin) -> (Project, OccurrenceId) {
    let mut p = Project::new("p");
    let id = p.add_occurrence(Occurrence::new(comp("s"), pin));
    (p, id)
}

#[test]
fn pin_equal_to_primary_opens_primary() {
    let (cat, path) = catalog("equal", "r3");
    let (p, id) = project(rev("r3"));
    assert_eq!(open_mode(&p, &id, &cat, &store()), OpenMode::Primary(path));
}

#[test]
fn pin_differs_opens_read_only_pinned_exactly() {
    let (cat, _) = catalog("differs", "r3");
    // older than the primary, and newer than the primary: either way the pinned state, never the file on disk
    for pinned in ["r1", "r4"] {
        let (p, id) = project(rev(pinned));
        match open_mode(&p, &id, &cat, &store()) {
            OpenMode::PinnedReadOnly { revision } => assert_eq!(revision, rid(pinned)),
            other => panic!("{other:?}"),
        }
    }
    // opening changes nothing in the project
    let (p, id) = project(rev("r1"));
    let before = to_manifest(&p).unwrap();
    let _ = open_mode(&p, &id, &cat, &store());
    assert_eq!(to_manifest(&p).unwrap(), before);
}

#[test]
fn a_primary_that_does_not_say_its_revision_is_not_assumed_to_match() {
    let base = dir("no-rev");
    let mut cat = Catalog::open(&base.join("catalog")).unwrap();
    let mut item = Item::new(ItemKey::Native(comp("s")), IndexedMeta::default());
    item.availability = Availability::Local;
    let path = base.join("s.score");
    fs::write(&path, b"x").unwrap();
    let mut m = sashimi_library::catalog::PathMapping { path: path.clone(), root: None, mtime: 0, size: 1, probe_fingerprint: fingerprint(b"x"), missing: false, role: sashimi_library::catalog::CopyRole::Primary, revision: None, modified: sashimi_library::probe::ModifiedState::Clean, declared: None };
    m.role = sashimi_library::catalog::CopyRole::Primary;
    item.paths.push(m);
    cat.upsert_item(item).unwrap();
    let (p, id) = project(rev("r2"));
    assert!(matches!(open_mode(&p, &id, &cat, &store()), OpenMode::PinnedReadOnly { .. }));
}

#[test]
fn an_unversioned_pin_opens_the_primary_while_the_content_matches() {
    let (cat, path) = catalog("unversioned", "r1");
    let fp = cat.item_by_key(&ItemKey::Native(comp("s"))).unwrap().unwrap().paths[0].probe_fingerprint.clone();
    let (p, id) = project(Pin::Unversioned(fp));
    assert_eq!(open_mode(&p, &id, &cat, &store()), OpenMode::Primary(path));
    let (p, id) = project(Pin::Unversioned(fingerprint(b"older")));
    assert!(matches!(open_mode(&p, &id, &cat, &store()), OpenMode::Blocked(Reason::Integrity(_))));
}

#[test]
fn no_primary_and_unresolved_duplicate_is_blocked() {
    let (mut cat, path) = catalog("blocked", "r3");
    let lib = path.parent().unwrap().to_path_buf();
    // a pinned revision the history no longer has
    let (p, id) = project(rev("r-gone"));
    assert!(matches!(open_mode(&p, &id, &cat, &store()), OpenMode::Blocked(Reason::Integrity(_))));
    let (p, id) = project(Pin::Missing);
    assert!(matches!(open_mode(&p, &id, &cat, &store()), OpenMode::Blocked(Reason::Integrity(_))));
    // a composition nobody knows
    let mut other = Project::new("o");
    let ghost = other.add_occurrence(Occurrence::new(comp("ghost"), rev("r1")));
    assert_eq!(open_mode(&other, &ghost, &cat, &store()), OpenMode::Blocked(Reason::Unavailable));
    assert_eq!(open_mode(&other, &OccurrenceId("nope".into()), &cat, &store()), OpenMode::Blocked(Reason::Unavailable));
    // two copies, none chosen: it will not guess which one is the primary
    fs::copy(&path, lib.join("copy.score")).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    sashimi_library::scan::scan(&mut cat, root, &HeaderProbe, &sashimi_library::scan::ScanLimits::default()).unwrap();
    let (p, id) = project(rev("r3"));
    assert_eq!(open_mode(&p, &id, &cat, &store()), OpenMode::Blocked(Reason::UnresolvedDuplicate));
}

#[test]
fn remote_only_pin_needs_download_of_exact_revision() {
    let base = dir("remote");
    let mut cat = Catalog::open(&base.join("catalog")).unwrap();
    let mut item = Item::new(ItemKey::Native(comp("s")), IndexedMeta::default());
    item.availability = Availability::RemoteOnly;
    cat.upsert_item(item).unwrap();
    let (p, id) = project(rev("r2"));
    assert_eq!(open_mode(&p, &id, &cat, &store()), OpenMode::NeedsDownload { pin: rev("r2") });
}

#[test]
fn an_unavailable_volume_blocks_without_losing_the_pin() {
    let (mut cat, _) = catalog("volume", "r3");
    let id_item = cat.item_by_key(&ItemKey::Native(comp("s"))).unwrap().unwrap().id;
    let mut item = cat.item(id_item).unwrap().unwrap();
    item.availability = Availability::Unavailable;
    cat.upsert_item(item).unwrap();
    let (p, id) = project(rev("r3"));
    assert_eq!(open_mode(&p, &id, &cat, &store()), OpenMode::Blocked(Reason::Unavailable));
    assert_eq!(p.occurrence(&id).unwrap().pin, rev("r3"));
}

#[test]
fn adopt_plan_creates_new_revision_and_keeps_newer_history() {
    let (cat, _) = catalog("adopt", "r3");
    let (p, id) = project(rev("r1"));
    let before = to_manifest(&p).unwrap();
    match plan_action(PinnedAction::AdoptPinnedAsNewBase, &p, &id, &cat, &store()).unwrap() {
        ActionPlan::Adopt(a) => {
            assert_eq!((a.composition.clone(), a.pinned.clone(), a.on_top_of.clone()), (comp("s"), rid("r1"), rid("r4")));
            assert!(!a.rewrites_history);
            assert!(a.creates_new_revision);
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(to_manifest(&p).unwrap(), before, "a plan changes nothing");
}

#[test]
fn compare_plan_names_both_sides() {
    let (cat, _) = catalog("compare", "r3");
    let (p, id) = project(rev("r1"));
    assert_eq!(plan_action(PinnedAction::Compare, &p, &id, &cat, &store()).unwrap(), ActionPlan::Compare { composition: comp("s"), pinned: rid("r1"), against: rid("r3") });
}

#[test]
fn update_plan_changes_only_that_occurrence() {
    let (cat, _) = catalog("update", "r3");
    let mut p = Project::new("p");
    let a = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    let b = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    p.annotate(&b, "keep").unwrap();
    let plan = plan_action(PinnedAction::UpdateOccurrenceToPrimary, &p, &a, &cat, &store()).unwrap();
    let updated = apply_occurrence_update(&p, &plan).unwrap();
    assert_eq!(updated.occurrence(&a).unwrap().pin, rev("r3"), "to the primary's revision");
    assert_eq!(updated.occurrence(&b), p.occurrence(&b), "the other occurrence of the same song is untouched");
    assert_eq!(p.occurrence(&a).unwrap().pin, rev("r1"));
    // only an update plan can be applied this way
    let compare = plan_action(PinnedAction::Compare, &p, &a, &cat, &store()).unwrap();
    assert_eq!(apply_occurrence_update(&p, &compare).unwrap_err(), ActionError::NotAnUpdate);
}

#[test]
fn an_update_respects_locks_freeze_and_a_changed_project() {
    let (cat, _) = catalog("update-guards", "r3");
    let (mut p, a) = project(rev("r1"));
    let plan = plan_action(PinnedAction::UpdateOccurrenceToPrimary, &p, &a, &cat, &store()).unwrap();
    p.set_flags(&a, true, false).unwrap();
    assert_eq!(apply_occurrence_update(&p, &plan).unwrap_err(), ActionError::Locked);
    p.set_flags(&a, false, false).unwrap();
    p.frozen = true;
    assert_eq!(apply_occurrence_update(&p, &plan).unwrap_err(), ActionError::Frozen);
    p.frozen = false;
    p.occurrences[0].pin = rev("r2");
    assert_eq!(apply_occurrence_update(&p, &plan).unwrap_err(), ActionError::Stale);
    assert_eq!(apply_occurrence_update(&Project::new("other"), &plan).unwrap_err(), ActionError::WrongProject);
}

#[test]
fn actions_need_a_versioned_pin_that_differs_from_the_primary() {
    let (cat, _) = catalog("preconditions", "r3");
    for action in [PinnedAction::Compare, PinnedAction::UpdateOccurrenceToPrimary, PinnedAction::AdoptPinnedAsNewBase] {
        let (p, id) = project(rev("r3"));
        assert_eq!(plan_action(action, &p, &id, &cat, &store()).unwrap_err(), ActionError::AlreadyCurrent, "{action:?}");
        let (p, id) = project(Pin::Unversioned(fingerprint(b"x")));
        assert_eq!(plan_action(action, &p, &id, &cat, &store()).unwrap_err(), ActionError::NotVersioned, "{action:?}");
        let (p, id) = project(rev("r-gone"));
        assert_eq!(plan_action(action, &p, &id, &cat, &store()).unwrap_err(), ActionError::PinnedRevisionMissing, "{action:?}");
        let (p, _) = project(rev("r1"));
        assert_eq!(plan_action(action, &p, &OccurrenceId("nope".into()), &cat, &store()).unwrap_err(), ActionError::NotInProject, "{action:?}");
    }
    // with no local primary there is nothing to compare with or update to, and adoption needs one to build on
    let empty = Catalog::open(&dir("none").join("c")).unwrap();
    let (p, id) = project(rev("r1"));
    assert_eq!(plan_action(PinnedAction::Compare, &p, &id, &empty, &store()).unwrap_err(), ActionError::NoPrimary);
}

#[test]
fn a_pin_with_nothing_recorded_and_two_unchosen_copies_are_reported_as_such() {
    let (mut cat, path) = catalog("missing-and-two", "r3");
    let (p, id) = project(Pin::Missing);
    assert_eq!(plan_action(PinnedAction::Compare, &p, &id, &cat, &store()).unwrap_err(), ActionError::PinnedRevisionMissing);
    let lib = path.parent().unwrap().to_path_buf();
    fs::copy(&path, lib.join("copy.score")).unwrap();
    let root = cat.authorize_root(&lib).unwrap();
    sashimi_library::scan::scan(&mut cat, root, &HeaderProbe, &sashimi_library::scan::ScanLimits::default()).unwrap();
    let (p, id) = project(rev("r1"));
    assert_eq!(plan_action(PinnedAction::Compare, &p, &id, &cat, &store()).unwrap_err(), ActionError::Unresolved);
}

#[test]
fn the_update_lands_on_the_occurrence_that_was_planned_not_the_first() {
    let (cat, _) = catalog("second", "r3");
    let mut p = Project::new("p");
    let first = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    let second = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    let plan = plan_action(PinnedAction::UpdateOccurrenceToPrimary, &p, &second, &cat, &store()).unwrap();
    let updated = apply_occurrence_update(&p, &plan).unwrap();
    assert_eq!((updated.occurrence(&first).unwrap().pin.clone(), updated.occurrence(&second).unwrap().pin.clone()), (rev("r1"), rev("r3")));
}

#[test]
fn a_remote_only_song_needs_a_download_even_when_the_local_history_knows_nothing_of_it() {
    let base = dir("remote-only-store");
    let mut cat = Catalog::open(&base.join("catalog")).unwrap();
    let mut item = Item::new(ItemKey::Native(comp("far")), IndexedMeta::default());
    item.availability = Availability::RemoteOnly;
    cat.upsert_item(item).unwrap();
    let mut p = Project::new("p");
    let id = p.add_occurrence(Occurrence::new(comp("far"), rev("r1")));
    // the production store only knows local history: it has nothing for a song that was never here
    assert_eq!(open_mode(&p, &id, &cat, &FakeStore::default()), OpenMode::NeedsDownload { pin: rev("r1") });
}

#[test]
fn an_external_member_of_a_local_project_resolves_by_its_content() {
    let base = dir("external-member");
    let mut cat = Catalog::open(&base.join("catalog")).unwrap();
    let fp = fingerprint(b"tab bytes");
    let mut item = Item::new(ItemKey::External(fp.clone()), IndexedMeta::default());
    let path = base.join("tab.gp5");
    fs::write(&path, b"tab bytes").unwrap();
    item.paths.push(sashimi_library::catalog::PathMapping { path: path.clone(), role: sashimi_library::catalog::CopyRole::Unclassified, revision: None, modified: sashimi_library::probe::ModifiedState::Unknown, declared: None, root: None, mtime: 0, size: 9, probe_fingerprint: fp.clone(), missing: false });
    cat.upsert_item(item).unwrap();
    let mut p = Project::new("p");
    let id = p.add_occurrence(Occurrence::new(CompositionId::external(&fp), Pin::Unversioned(fp)));
    assert_eq!(open_mode(&p, &id, &cat, &FakeStore::default()), OpenMode::Primary(path));
}
