use sashimi_library::catalog::{Availability, Catalog, PersonalState};
use sashimi_library::delete::{DeleteError, LocalFile, OwnerCheck, execute_permanent_delete, review_permanent_delete};
use sashimi_library::identity::{CompositionId, ItemKey, RevisionId};
use sashimi_library::manifest::{list_projects, save_project};
use sashimi_library::probe::HeaderProbe;
use sashimi_library::project::{Group, GroupId, Occurrence, Pin, Project, ProjectId, RemoteRef};
use sashimi_library::quarantine::Trash;
use sashimi_library::remote::{FakeRemote, RemoteDescriptor};
use sashimi_library::revisions::name_version;
use sashimi_library::scorep::{RevisionSource, SourceError};
use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-delete-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
struct Owns(Vec<CompositionId>);
impl OwnerCheck for Owns {
    fn is_owner(&self, c: &CompositionId) -> bool {
        self.0.contains(c)
    }
}
#[derive(Default)]
struct Source(HashMap<(String, String), Vec<u8>>);
impl RevisionSource for Source {
    fn bytes(&self, c: &CompositionId, r: &RevisionId) -> Result<Vec<u8>, SourceError> {
        self.0.get(&(c.0.clone(), r.0.clone())).cloned().ok_or(SourceError::NotAvailable)
    }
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
fn song() -> CompositionId {
    CompositionId("song-1".into())
}
fn at() -> RemoteRef {
    RemoteRef { remote: "team".into(), path: "songs/song-1".into() }
}
fn team() -> RemoteDescriptor {
    RemoteDescriptor { id: "team".into(), provider: "git".into(), url: "https://git.example.org/team.git".into(), authorized: true }
}
fn occ(c: &str, rev: &str) -> Occurrence {
    let mut o = Occurrence::new(CompositionId(c.into()), Pin::Revision(RevisionId(rev.into())));
    if c == "song-1" {
        o.remote = Some(at());
    }
    o
}

struct World {
    cat: Catalog,
    data: PathBuf,
    file: PathBuf,
    projects: Vec<Project>,
    fake: FakeRemote,
    source: Source,
    v1: sashimi_library::project::NamedVersionId,
}
/// Project A holds the song twice (revisions r1 and r2) between two other songs, with notes and a group, and has a named version.
/// Project B holds it once. Project C does not hold it.
fn world(name: &str) -> World {
    let data = dir(&format!("{name}-data"));
    let files = dir(&format!("{name}-files"));
    let file = files.join("song.score");
    fs::write(&file, br#"{"id":"song-1","rev":"r2","title":"Song One"}"#).unwrap();
    let mut cat = Catalog::open(&data).unwrap();
    cat.add_individual(&file, &HeaderProbe).unwrap();
    cat.add_remote(team()).unwrap();
    let item = cat.item_by_key(&ItemKey::Native(song())).unwrap().unwrap();
    cat.set_personal(item.id, PersonalState { labels: BTreeSet::from(["warmup".to_string()]), favorite: true, note: "mine".into() }).unwrap();
    let mut a = Project::from_template("Concert", "setlist").unwrap();
    a.id = ProjectId("proj-a".into());
    a.groups.push(Group { id: GroupId("g1".into()), name: "Set 1".into(), fields: Default::default() });
    a.add_occurrence(occ("other-1", "x1"));
    let mut first = occ("song-1", "r1");
    first.notes = "slow intro".into();
    first.group = Some(GroupId("g1".into()));
    a.add_occurrence(first);
    a.add_occurrence(occ("other-2", "y1"));
    let mut second = occ("song-1", "r2");
    second.title = Some("Song One (reprise)".into());
    second.notes = "fast".into();
    a.add_occurrence(second);
    let v1 = name_version(&mut a, "v1", 100).unwrap();
    let mut b = Project::from_template("Teaching", "teaching").unwrap();
    b.id = ProjectId("proj-b".into());
    b.add_occurrence(occ("song-1", "r2"));
    let mut c = Project::from_template("Elsewhere", "setlist").unwrap();
    c.id = ProjectId("proj-c".into());
    c.add_occurrence(occ("other-1", "x1"));
    for p in [&a, &b, &c] {
        save_project(&data, p).unwrap();
    }
    let mut source = Source::default();
    source.0.insert(("song-1".into(), "r1".into()), b"score r1".to_vec());
    source.0.insert(("song-1".into(), "r2".into()), b"score r2".to_vec());
    World { cat, data, file, projects: vec![a, b, c], fake: FakeRemote::new().with_descriptor(team()), source, v1 }
}
fn on_disk(w: &World) -> Vec<Project> {
    let mut v = list_projects(&w.data).unwrap().projects;
    v.sort_by(|a, b| a.id.0.cmp(&b.id.0));
    v
}
fn owner() -> Owns {
    Owns(vec![song()])
}

#[test]
fn non_owner_cannot_review_or_delete() {
    let w = world("non-owner");
    let err = review_permanent_delete(&w.cat, &w.projects, &Owns(vec![]), &song()).unwrap_err();
    assert_eq!(err.to_string(), "Solo il proprietario può eliminare in modo definitivo questo brano.");
    assert!(w.fake.queried().is_empty() && w.fake.deleted().is_empty());
    assert_eq!(on_disk(&w).len(), 3);
    assert!(w.file.exists());
}

#[test]
fn review_lists_every_project_and_named_version() {
    let w = world("review");
    let r = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let ids: Vec<(&str, &str, usize)> = r.projects.iter().map(|p| (p.id.0.as_str(), p.name.as_str(), p.occurrences)).collect();
    assert_eq!(ids, vec![("proj-a", "Concert", 2), ("proj-b", "Teaching", 1)]);
    assert_eq!(r.named_versions, vec![(ProjectId("proj-a".into()), w.v1.clone())]);
    assert!(r.backup_offered);
    // nothing references an unknown song, and there is nothing to back up
    let none = review_permanent_delete(&w.cat, &w.projects, &Owns(vec![CompositionId("zzz".into())]), &CompositionId("zzz".into())).unwrap();
    assert!(none.projects.is_empty() && none.named_versions.is_empty() && !none.backup_offered);
    // a project that no longer holds it currently is not listed, but its named version still is
    let mut later = w.projects.clone();
    later[1].occurrences.clear();
    later[0].occurrences.retain(|o| o.composition != song());
    let r2 = review_permanent_delete(&w.cat, &later, &owner(), &song()).unwrap();
    assert!(r2.projects.is_empty());
    assert_eq!(r2.named_versions, vec![(ProjectId("proj-a".into()), w.v1.clone())]);
}

#[test]
fn notice_says_collaborator_copies_cannot_be_recalled() {
    let w = world("notice");
    let r = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    assert!(r.notice.contains("collaboratori") && r.notice.contains("non possono essere richiamate"), "{}", r.notice);
}

#[test]
fn current_projects_keep_explicit_missing_occurrence_with_position_and_notes() {
    let mut w = world("keep");
    let before = on_disk(&w);
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let trash = FakeTrash::default();
    let report = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &trash).unwrap();
    assert_eq!(report.projects_updated, vec![ProjectId("proj-a".into()), ProjectId("proj-b".into())]);
    let after = on_disk(&w);
    assert_eq!(after.len(), 3);
    // project A: same count and order, same ids; the song is explicitly missing, titles and notes and groups are kept
    let (a0, a1) = (&before[0], &after[0]);
    assert_eq!(a1.occurrences.iter().map(|o| o.id.clone()).collect::<Vec<_>>(), a0.occurrences.iter().map(|o| o.id.clone()).collect::<Vec<_>>());
    assert_eq!(a1.occurrences.iter().map(|o| o.composition.clone()).collect::<Vec<_>>(), a0.occurrences.iter().map(|o| o.composition.clone()).collect::<Vec<_>>());
    let titles: Vec<_> = a1.occurrences.iter().map(|o| (o.pin.clone(), o.title.clone(), o.notes.clone(), o.group.clone(), o.remote.clone())).collect();
    assert_eq!(titles[0], (Pin::Revision(RevisionId("x1".into())), None, String::new(), None, None));
    assert_eq!(titles[1], (Pin::Missing, Some("Song One".into()), "slow intro".into(), Some(GroupId("g1".into())), None), "the last title is kept so the row still says what was here");
    assert_eq!(titles[2].0, Pin::Revision(RevisionId("y1".into())));
    assert_eq!(titles[3], (Pin::Missing, Some("Song One (reprise)".into()), "fast".into(), None, None));
    // project B: its only occurrence stays, missing
    assert_eq!(after[1].occurrences.len(), 1);
    assert_eq!(after[1].occurrences[0].pin, Pin::Missing);
    // project C is byte-for-byte what it was
    assert_eq!(after[2], before[2]);
    // the in-memory projects match the disk
    assert_eq!(w.projects[0], after[0]);
    assert_eq!(w.projects[2], before[2]);
}

#[test]
fn named_versions_are_not_rewritten() {
    let mut w = world("versions");
    let before = on_disk(&w)[0].versions.clone();
    assert_eq!(before.len(), 1);
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &FakeTrash::default()).unwrap();
    let after = on_disk(&w)[0].versions.clone();
    assert_eq!(after, before);
    assert!(after[0].snapshot.occurrences.iter().filter(|o| o.composition == song()).all(|o| matches!(o.pin, Pin::Revision(_))));
}

#[test]
fn unconfirmed_delete_changes_nothing() {
    let mut w = world("unconfirmed");
    let before = on_disk(&w);
    let backup = dir("unconfirmed-backup").join("song.scorep");
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let trash = FakeTrash::default();
    let err = execute_permanent_delete(&mut w.cat, &mut w.projects, review, false, Some(&backup), &w.fake, &w.source, &trash).unwrap_err();
    assert_eq!(err, DeleteError::NotConfirmed);
    assert_eq!(on_disk(&w), before);
    assert!(w.fake.queried().is_empty() && w.fake.deleted().is_empty());
    assert!(trash.taken.borrow().is_empty() && w.file.exists() && !backup.exists());
    assert!(w.cat.item_by_key(&ItemKey::Native(song())).unwrap().is_some());
    assert_eq!(w.projects, before);
}

#[test]
fn backup_is_written_before_delete_when_requested() {
    let mut w = world("backup");
    let out = dir("backup-out").join("song.scorep");
    // the remote is down: the backup exists, and nothing else happened
    w.fake.fail("team", true);
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let err = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, Some(&out), &w.fake, &w.source, &FakeTrash::default()).unwrap_err();
    assert!(matches!(err, DeleteError::Remote { .. }), "{err:?}");
    let bytes = fs::read(&out).unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let names: Vec<String> = (0..zip.len()).map(|i| zip.by_index(i).unwrap().name().unwrap().into_owned()).collect();
    assert!(names.iter().any(|n| n.ends_with("r1.score")) && names.iter().any(|n| n.ends_with("r2.score")), "{names:?}");
    assert!(names.iter().all(|n| !n.contains("x1")), "only this composition is in the backup");
    assert!(w.file.exists());
    // a backup that cannot be written stops everything before the remote is asked
    let fake2 = FakeRemote::new().with_descriptor(team());
    let empty = Source::default();
    let out2 = dir("backup-out-2").join("song.scorep");
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let err = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, Some(&out2), &fake2, &empty, &FakeTrash::default()).unwrap_err();
    assert!(matches!(err, DeleteError::Backup(_)), "{err:?}");
    assert!(fake2.queried().is_empty() && !out2.exists());
    assert!(!out2.with_extension("scorep.part").exists(), "no half-written backup is left");
    assert_eq!(on_disk(&w)[0].occurrences[1].pin, Pin::Revision(RevisionId("r1".into())));
    // an existing file is never overwritten by a backup
    let taken = dir("backup-out-3").join("mine.scorep");
    fs::write(&taken, b"precious").unwrap();
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let err = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, Some(&taken), &fake2, &w.source, &FakeTrash::default()).unwrap_err();
    assert_eq!(err, DeleteError::BackupExists(taken.clone()));
    assert_eq!(fs::read(&taken).unwrap(), b"precious");
    assert!(fake2.queried().is_empty());
}

#[test]
fn remote_history_is_deleted_once_per_reference_and_a_failure_leaves_local_state_alone() {
    let mut w = world("remote");
    let before = on_disk(&w);
    w.fake.fail("team", true);
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let err = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &FakeTrash::default()).unwrap_err();
    match err {
        DeleteError::Remote { deleted, failed } => {
            assert!(deleted.is_empty());
            assert_eq!(failed.len(), 1);
            assert_eq!(failed[0].0, at());
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(on_disk(&w), before);
    assert!(w.file.exists());
    assert!(w.cat.item_by_key(&ItemKey::Native(song())).unwrap().is_some());
    // retry: the remote answers, and four occurrences with one reference cost one deletion
    w.fake.fail("team", false);
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let report = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &FakeTrash::default()).unwrap();
    assert_eq!(w.fake.deleted(), vec![at()]);
    assert_eq!(report.remote_deleted, vec![at()]);
}

#[test]
fn a_reference_that_is_already_gone_counts_as_deleted() {
    let mut w = world("gone");
    let _ = sashimi_library::remote::RemoteProvider::delete_owned(&w.fake, &at());
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let report = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &FakeTrash::default()).unwrap();
    assert_eq!(report.remote_deleted, vec![at()]);
    assert_eq!(on_disk(&w)[1].occurrences[0].pin, Pin::Missing);
}

#[test]
fn a_remote_that_is_not_authorized_is_never_asked() {
    let mut w = world("unauthorized");
    w.cat.set_remote_authorized("team", false).unwrap();
    let before = on_disk(&w);
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let err = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &FakeTrash::default()).unwrap_err();
    assert_eq!(err, DeleteError::RemoteNotAuthorized("team".into()));
    assert!(w.fake.queried().is_empty());
    assert_eq!(on_disk(&w), before);
    // a reference to a remote this installation does not know is refused the same way
    let mut w = world("unknown-remote");
    w.projects[1].occurrences[0].remote = Some(RemoteRef { remote: "stranger".into(), path: "x".into() });
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let err = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &FakeTrash::default()).unwrap_err();
    assert_eq!(err, DeleteError::RemoteNotAuthorized("stranger".into()));
    assert!(w.fake.deleted().is_empty());
}

#[test]
fn a_project_that_changed_since_the_review_makes_it_stale() {
    let mut w = world("stale");
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    w.projects[2].add_occurrence(occ("song-1", "r2"));
    let before = on_disk(&w);
    let err = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &FakeTrash::default()).unwrap_err();
    assert_eq!(err, DeleteError::Stale(vec![ProjectId("proj-c".into())]));
    assert!(w.fake.queried().is_empty());
    assert_eq!(on_disk(&w), before);
}

#[test]
fn the_local_file_goes_to_the_trash_and_the_item_leaves_the_catalog() {
    let mut w = world("local");
    let item = w.cat.item_by_key(&ItemKey::Native(song())).unwrap().unwrap();
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let trash = FakeTrash::default();
    let report = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &trash).unwrap();
    assert_eq!(report.local_file, LocalFile::Trashed(w.file.clone()));
    assert_eq!(trash.taken.borrow().clone(), vec![w.file.clone()]);
    assert!(w.cat.item_by_key(&ItemKey::Native(song())).unwrap().is_none());
    assert_eq!(w.cat.personal(item.id).unwrap(), PersonalState::default());
    assert!(w.cat.quarantined(item.id).unwrap().is_none(), "a permanent deletion leaves nothing to restore");
    // other songs are untouched
    assert!(w.cat.items().unwrap().iter().all(|i| i.key != ItemKey::Native(song())));
}

#[test]
fn a_trash_failure_keeps_the_item_and_is_reported() {
    let mut w = world("trash-fails");
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let trash = FakeTrash { fail: true, ..Default::default() };
    let report = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &trash).unwrap();
    assert!(matches!(&report.local_file, LocalFile::Left(p, why) if *p == w.file && why.contains("cestino")), "{:?}", report.local_file);
    assert!(w.file.exists());
    assert!(w.cat.item_by_key(&ItemKey::Native(song())).unwrap().is_some());
    assert_eq!(on_disk(&w)[1].occurrences[0].pin, Pin::Missing, "the rest of the deletion went ahead");
    assert_eq!(w.fake.deleted(), vec![at()]);
}

#[test]
fn a_remote_only_item_has_no_file_to_trash() {
    let mut w = world("remote-only");
    let item = w.cat.item_by_key(&ItemKey::Native(song())).unwrap().unwrap();
    w.cat.remove_from_library(item.id, 0).unwrap();
    let mut meta = item.meta.clone();
    meta.title = "Song One".into();
    let mut ro = sashimi_library::catalog::Item::new(ItemKey::Native(song()), meta);
    ro.availability = Availability::RemoteOnly;
    w.cat.upsert_item(ro).unwrap();
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let trash = FakeTrash::default();
    let report = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &trash).unwrap();
    assert_eq!(report.local_file, LocalFile::None);
    assert!(trash.taken.borrow().is_empty());
    assert!(w.cat.item_by_key(&ItemKey::Native(song())).unwrap().is_none());
}

#[test]
fn a_composition_that_is_not_in_the_library_can_still_be_deleted_from_projects() {
    let mut w = world("no-item");
    let item = w.cat.item_by_key(&ItemKey::Native(song())).unwrap().unwrap();
    w.cat.remove_from_library(item.id, 0).unwrap();
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let report = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &FakeTrash::default()).unwrap();
    assert_eq!(report.local_file, LocalFile::None);
    assert_eq!(on_disk(&w)[0].occurrences[1].title, Some("song-1".into()), "with no catalog record the identifier stands in for the title");
}

#[test]
fn only_pinned_revisions_make_a_backup_worth_offering_and_the_backup_carries_every_one() {
    let mut w = world("pins");
    // everything that held the song is already missing: nothing to back up
    let mut gone = w.projects.clone();
    for p in gone.iter_mut() {
        p.versions.clear();
        for o in p.occurrences.iter_mut().filter(|o| o.composition == song()) {
            o.pin = Pin::Missing;
        }
    }
    assert!(!review_permanent_delete(&w.cat, &gone, &owner(), &song()).unwrap().backup_offered);
    // a named version whose pin is missing does not make a backup worth offering either
    let mut sealed = gone.clone();
    sealed[0].versions = w.projects[0].versions.clone();
    sealed[0].versions[0].snapshot.occurrences.iter_mut().filter(|o| o.composition == song()).for_each(|o| o.pin = Pin::Missing);
    assert!(!review_permanent_delete(&w.cat, &sealed, &owner(), &song()).unwrap().backup_offered);
    // only an older named version still pins it: offered, and the package has that revision
    let mut old = gone.clone();
    old[0].versions = w.projects[0].versions.clone();
    old[0].versions[0].snapshot.occurrences.retain(|o| o.composition == song());
    old[0].versions[0].snapshot.occurrences[0].pin = Pin::Revision(RevisionId("r0".into()));
    assert!(review_permanent_delete(&w.cat, &old, &owner(), &song()).unwrap().backup_offered);
    w.source.0.insert(("song-1".into(), "r0".into()), b"score r0".to_vec());
    let out = dir("pins-out").join("song.scorep");
    let review = review_permanent_delete(&w.cat, &old, &owner(), &song()).unwrap();
    execute_permanent_delete(&mut w.cat, &mut old, review, true, Some(&out), &w.fake, &w.source, &FakeTrash::default()).unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(fs::read(&out).unwrap())).unwrap();
    let names: Vec<String> = (0..zip.len()).map(|i| zip.by_index(i).unwrap().name().unwrap().into_owned()).collect();
    assert!(names.iter().any(|n| n.ends_with("r0.score")), "{names:?}");
    assert!(!out.with_extension("scorep.part").exists());
    assert_eq!(fs::read_dir(out.parent().unwrap()).unwrap().count(), 1, "nothing but the package");
}

#[test]
fn only_the_primary_copy_goes_to_the_trash() {
    use sashimi_library::duplicates::Classification;
    let mut w = world("copies");
    let copy = dir("copies-copy").join("song-copy.score");
    fs::write(&copy, fs::read(&w.file).unwrap()).unwrap();
    w.cat.add_individual(&copy, &HeaderProbe).unwrap();
    let group = w.cat.duplicates().unwrap().pop().unwrap();
    let original = w.file.clone();
    w.cat.classify(group.id, &original, Classification::UnindexedBackup).unwrap();
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let trash = FakeTrash::default();
    let report = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &trash).unwrap();
    assert_eq!(report.local_file, LocalFile::Trashed(copy.clone()));
    assert_eq!(trash.taken.borrow().clone(), vec![copy.clone()]);
    assert!(original.exists(), "the copy the user called a backup is not touched");
    // a copy whose file is already gone has nothing to trash either
    let mut w = world("copies-gone");
    fs::remove_file(&w.file).unwrap();
    let root_less = w.cat.item_by_key(&ItemKey::Native(song())).unwrap().unwrap();
    let mut item = root_less.clone();
    item.paths.iter_mut().for_each(|m| m.missing = true);
    w.cat.upsert_item(item).unwrap();
    let review = review_permanent_delete(&w.cat, &w.projects, &owner(), &song()).unwrap();
    let trash = FakeTrash::default();
    let report = execute_permanent_delete(&mut w.cat, &mut w.projects, review, true, None, &w.fake, &w.source, &trash).unwrap();
    assert_eq!(report.local_file, LocalFile::None);
    assert!(trash.taken.borrow().is_empty());
    assert!(w.cat.item_by_key(&ItemKey::Native(song())).unwrap().is_none());
}
