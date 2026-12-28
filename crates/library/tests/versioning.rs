use sashimi_library::catalog::{Catalog, CopyRole, Item, PathMapping};
use sashimi_library::identity::{CompositionId, Fingerprint, ItemKey, RevisionId, fingerprint};
use sashimi_library::manifest::{ManifestError, parse_manifest, to_manifest};
use sashimi_library::probe::{HeaderProbe, IndexedMeta, ModifiedState};
use sashimi_library::project::{Occurrence, OccurrenceId, Pin, Project, ProjectError};
use sashimi_library::versioning::{Blocked, NotVersionedReason, Versioner, enable_versioning, plan_versioning};
use std::cell::RefCell;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-versioning-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
fn comp(s: &str) -> CompositionId {
    CompositionId(s.into())
}

/// What the history layer says: which compositions are versioned, at which baseline, and which external documents have been saved
/// as native compositions since.
#[derive(Default)]
struct FakeVersioner {
    versioned: RefCell<HashMap<CompositionId, String>>,
    natives: RefCell<HashMap<CompositionId, CompositionId>>,
}
impl FakeVersioner {
    fn version(&self, c: &str, baseline: &str) {
        self.versioned.borrow_mut().insert(comp(c), baseline.into());
    }
    fn saved_as_native(&self, external: &CompositionId, native: &str) {
        self.natives.borrow_mut().insert(external.clone(), comp(native));
    }
}
impl Versioner for FakeVersioner {
    fn is_native_versioned(&self, c: &CompositionId) -> bool {
        self.versioned.borrow().contains_key(c)
    }
    fn baseline_revision(&self, c: &CompositionId) -> Option<RevisionId> {
        self.versioned.borrow().get(c).map(|r| RevisionId(r.clone()))
    }
    fn native_identity_of(&self, external: &CompositionId) -> Option<CompositionId> {
        self.natives.borrow().get(external).cloned()
    }
}

struct World {
    cat: Catalog,
    native_path: PathBuf,
    versioned_path: PathBuf,
    external_path: PathBuf,
    external_fp: Fingerprint,
    project: Project,
    ids: [OccurrenceId; 3],
}
fn world(name: &str) -> World {
    let base = dir(name);
    let lib = base.join("lib");
    fs::create_dir_all(&lib).unwrap();
    let mut cat = Catalog::open(&base.join("catalog")).unwrap();
    let write = |id: &str| {
        let p = lib.join(format!("{id}.score"));
        fs::write(&p, format!(r#"{{"id":"{id}","rev":"r1","title":"T {id}"}}"#)).unwrap();
        p
    };
    let native_path = write("plain");
    let versioned_path = write("tracked");
    cat.add_individual(&native_path, &HeaderProbe).unwrap();
    cat.add_individual(&versioned_path, &HeaderProbe).unwrap();
    // an external document is known by its content only
    let external_path = lib.join("old.gp5");
    fs::write(&external_path, b"gp5 bytes").unwrap();
    let external_fp = fingerprint(b"gp5 bytes");
    let mut item = Item::new(ItemKey::External(external_fp.clone()), IndexedMeta { title: "Old".into(), ..Default::default() });
    item.paths.push(PathMapping { path: external_path.clone(), root: None, mtime: 0, size: 9, probe_fingerprint: external_fp.clone(), missing: false, role: CopyRole::Unclassified, revision: None, modified: ModifiedState::Clean, declared: None });
    cat.upsert_item(item).unwrap();
    let mut project = Project::new("Gig");
    let a = project.add_occurrence(Occurrence::new(CompositionId::external(&external_fp), Pin::Unversioned(external_fp.clone())));
    let b = project.add_occurrence(Occurrence::new(comp("plain"), Pin::Unversioned(fingerprint(b"plain"))));
    let c = project.add_occurrence(Occurrence::new(comp("tracked"), Pin::Revision(RevisionId("t1".into()))));
    World { cat, native_path, versioned_path, external_path, external_fp, project, ids: [a, b, c] }
}
fn versioner() -> FakeVersioner {
    let v = FakeVersioner::default();
    v.version("tracked", "t1");
    v
}

#[test]
fn lists_every_unversioned_member() {
    let w = world("lists");
    let plan = plan_versioning(&w.project, &w.cat, &versioner());
    let got: Vec<_> = plan.unversioned.iter().map(|m| (m.occurrence.clone(), m.reason.clone(), m.path.clone())).collect();
    assert_eq!(got, vec![
        (w.ids[0].clone(), NotVersionedReason::External, Some(w.external_path.clone())),
        (w.ids[1].clone(), NotVersionedReason::NotVersioned, Some(w.native_path.clone())),
    ]);
}

#[test]
fn enable_is_blocked_until_all_members_versioned() {
    let mut w = world("blocked");
    let v = versioner();
    let plan = plan_versioning(&w.project, &w.cat, &v);
    let before = w.project.clone();
    match enable_versioning(&mut w.project, &plan, &v).unwrap_err() {
        Blocked::Members(m) => assert_eq!(m.iter().map(|x| x.reason.clone()).collect::<Vec<_>>(), vec![NotVersionedReason::External, NotVersionedReason::NotVersioned]),
        other => panic!("{other:?}"),
    }
    assert_eq!(w.project, before, "a refused conversion changes nothing");
    assert!(!w.project.versioned);
    // one of the two done is still not enough, and the one left is named
    v.version("plain", "p1");
    match enable_versioning(&mut w.project, &plan, &v).unwrap_err() {
        Blocked::Members(m) => assert_eq!((m.len(), m[0].occurrence.clone()), (1, w.ids[0].clone())),
        other => panic!("{other:?}"),
    }
    assert_eq!(w.project, before);
}

#[test]
fn cancel_leaves_project_and_members_unchanged() {
    let w = world("cancel");
    let files = [&w.native_path, &w.versioned_path, &w.external_path];
    let before: Vec<_> = files.iter().map(|p| fs::read(p).unwrap()).collect();
    let project_before = to_manifest(&w.project).unwrap();
    let items_before = w.cat.items().unwrap();
    let plan = plan_versioning(&w.project, &w.cat, &versioner());
    drop(plan); // the user cancels: the plan is only a list
    assert_eq!(to_manifest(&w.project).unwrap(), project_before);
    assert_eq!(files.iter().map(|p| fs::read(p).unwrap()).collect::<Vec<_>>(), before);
    assert_eq!(w.cat.items().unwrap(), items_before);
}

#[test]
fn never_imports_unversioned_file_or_invents_history() {
    let mut w = world("success");
    let v = versioner();
    let plan = plan_versioning(&w.project, &w.cat, &v);
    v.version("plain", "p1");
    let external = w.project.occurrence(&w.ids[0]).unwrap().composition.clone();
    v.saved_as_native(&external, "from-gp5");
    v.version("from-gp5", "g1");
    enable_versioning(&mut w.project, &plan, &v).unwrap();
    assert!(w.project.versioned);
    let pins: Vec<_> = w.project.occurrences.iter().map(|o| o.pin.clone()).collect();
    assert_eq!(pins, vec![Pin::Revision(RevisionId("g1".into())), Pin::Revision(RevisionId("p1".into())), Pin::Revision(RevisionId("t1".into()))]);
    assert_eq!(w.project.occurrences[0].composition, comp("from-gp5"), "the external document is now the native composition it was saved as");
    assert!(pins.iter().all(|p| !matches!(p, Pin::Unversioned(_) | Pin::Missing)));
    assert!(pins.iter().all(|p| !matches!(p, Pin::Revision(r) if r.0 == w.external_fp.0)), "no revision is made out of a fingerprint");
    // the occurrences kept their identity, order and notes
    assert_eq!(w.project.occurrences.iter().map(|o| o.id.clone()).collect::<Vec<_>>(), w.ids.to_vec());
    // and a project in this state can be saved and read back
    assert_eq!(parse_manifest(&to_manifest(&w.project).unwrap()).unwrap(), w.project);
    // enabling again changes nothing
    let again = w.project.clone();
    enable_versioning(&mut w.project, &plan, &v).unwrap();
    assert_eq!(w.project, again);
}

#[test]
fn missing_member_blocks_conversion() {
    let mut w = world("missing");
    let v = versioner();
    v.version("plain", "p1");
    let external = w.project.occurrence(&w.ids[0]).unwrap().composition.clone();
    v.saved_as_native(&external, "from-gp5");
    v.version("from-gp5", "g1");
    // a member whose composition the catalog never heard of, one pinned to nothing, and one whose file is gone
    let ghost = w.project.add_occurrence(Occurrence::new(comp("ghost"), Pin::Unversioned(fingerprint(b"g"))));
    let nothing = w.project.add_occurrence(Occurrence::new(comp("tracked"), Pin::Missing));
    fs::remove_file(&w.native_path).unwrap();
    w.cat.reconcile_individuals().unwrap();
    let plan = plan_versioning(&w.project, &w.cat, &v);
    let missing: Vec<_> = plan.unversioned.iter().filter(|m| m.reason == NotVersionedReason::Missing).map(|m| m.occurrence.clone()).collect();
    assert_eq!(missing, vec![w.ids[1].clone(), ghost.clone(), nothing.clone()]);
    let before = w.project.clone();
    match enable_versioning(&mut w.project, &plan, &v).unwrap_err() {
        Blocked::Members(m) => {
            assert_eq!(m.iter().map(|x| x.occurrence.clone()).collect::<Vec<_>>(), vec![w.ids[1].clone(), ghost.clone(), nothing.clone()]);
            assert!(m.iter().all(|x| x.reason == NotVersionedReason::Missing), "{m:?}");
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(w.project, before);
}

#[test]
fn a_native_file_in_a_foreign_extension_has_to_be_saved_as_score_first() {
    let mut w = world("not-native");
    let odd = w.native_path.with_file_name("odd.txt");
    fs::write(&odd, r#"{"id":"odd","rev":"r1","title":"Odd"}"#).unwrap();
    w.cat.add_individual(&odd, &HeaderProbe).unwrap();
    let id = w.project.add_occurrence(Occurrence::new(comp("odd"), Pin::Unversioned(fingerprint(b"odd"))));
    let v = versioner();
    v.version("odd", "o1");
    let plan = plan_versioning(&w.project, &w.cat, &v);
    let m = plan.unversioned.iter().find(|m| m.occurrence == id).unwrap();
    assert_eq!((m.reason.clone(), m.path.clone()), (NotVersionedReason::NotNative, Some(odd)));
}

#[test]
fn a_versioned_project_does_not_take_an_unversioned_occurrence() {
    let mut p = Project::new("v");
    p.versioned = true;
    p.add_occurrence(Occurrence::new(comp("a"), Pin::Revision(RevisionId("r".into()))));
    let loose = Occurrence::new(comp("b"), Pin::Unversioned(fingerprint(b"b")));
    assert_eq!(p.try_add_occurrence(loose.clone()).unwrap_err(), ProjectError::UnversionedInVersionedProject);
    assert_eq!(p.occurrences.len(), 1);
    // the same rule guards the file: a manifest cannot hold the combination, written or read
    p.add_occurrence(loose);
    assert!(matches!(to_manifest(&p), Err(ManifestError::Invalid(_))));
    let mut ok = Project::new("v2");
    ok.versioned = true;
    let bytes = to_manifest(&ok).unwrap();
    let mut v: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    v["occurrences"] = serde_json::json!([{"id": "o1", "composition": "c", "pin": {"kind": "unversioned", "value": "abc"}}]);
    assert!(matches!(parse_manifest(&serde_json::to_vec(&v).unwrap()), Err(ManifestError::Invalid(_))));
    // an unversioned project takes both kinds
    let mut local = Project::new("local");
    assert!(local.try_add_occurrence(Occurrence::new(comp("b"), Pin::Unversioned(fingerprint(b"b")))).is_ok());
}

#[test]
fn a_plan_for_another_project_is_refused() {
    let w = world("other-plan");
    let plan = plan_versioning(&w.project, &w.cat, &versioner());
    let mut other = Project::new("other");
    assert_eq!(enable_versioning(&mut other, &plan, &versioner()).unwrap_err(), Blocked::WrongProject);
    assert!(!other.versioned);
}

#[test]
fn members_added_after_the_plan_still_have_to_be_versioned() {
    let mut w = world("late-member");
    let v = versioner();
    v.version("plain", "p1");
    let external = w.project.occurrence(&w.ids[0]).unwrap().composition.clone();
    v.saved_as_native(&external, "from-gp5");
    v.version("from-gp5", "g1");
    let plan = plan_versioning(&w.project, &w.cat, &v);
    let late = w.project.add_occurrence(Occurrence::new(comp("late"), Pin::Unversioned(fingerprint(b"late"))));
    match enable_versioning(&mut w.project, &plan, &v).unwrap_err() {
        Blocked::Members(m) => assert_eq!(m.iter().map(|x| x.occurrence.clone()).collect::<Vec<_>>(), vec![late]),
        other => panic!("{other:?}"),
    }
    assert!(!w.project.versioned);
}

#[test]
fn an_external_document_saved_as_score_but_not_yet_versioned_is_still_listed() {
    let w = world("saved-not-versioned");
    let v = versioner();
    let external = w.project.occurrence(&w.ids[0]).unwrap().composition.clone();
    v.saved_as_native(&external, "from-gp5");
    let plan = plan_versioning(&w.project, &w.cat, &v);
    assert_eq!(plan.unversioned[0].occurrence, w.ids[0]);
    assert_eq!(plan.unversioned[0].reason, NotVersionedReason::External);
    v.version("from-gp5", "g1");
    assert!(plan_versioning(&w.project, &w.cat, &v).unversioned.iter().all(|m| m.occurrence != w.ids[0]));
}

#[test]
fn a_member_added_after_the_plan_with_nothing_recorded_is_reported_as_missing() {
    let mut w = world("late-missing");
    let v = versioner();
    v.version("plain", "p1");
    let external = w.project.occurrence(&w.ids[0]).unwrap().composition.clone();
    v.saved_as_native(&external, "from-gp5");
    v.version("from-gp5", "g1");
    let plan = plan_versioning(&w.project, &w.cat, &v);
    let late = w.project.add_occurrence(Occurrence::new(comp("tracked"), Pin::Missing));
    match enable_versioning(&mut w.project, &plan, &v).unwrap_err() {
        Blocked::Members(m) => assert_eq!((m[0].occurrence.clone(), m[0].reason.clone()), (late, NotVersionedReason::Missing)),
        other => panic!("{other:?}"),
    }
}
