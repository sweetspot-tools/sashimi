use sashimi_library::catalog::{Availability, Catalog, CopyRole, ItemId};
use sashimi_library::identity::{CompositionId, ItemKey, RevisionId, fingerprint};
use sashimi_library::materialize::{Destinations, Keep, MaterializeError, Materialize, OfflineScope, cleanup_unpinned, destination_for, execute_move, materialize, open_remote_only, plan_move, set_offline};
use sashimi_library::probe::{IndexedMeta, ModifiedState};
use sashimi_library::project::{OccurrenceId, Pin, Project, ProjectError, RemoteRef};
use sashimi_library::quarantine::Trash;
use sashimi_library::remote::{FakeRemote, MemberMeta, ProjectManifest, RemoteDescriptor};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-materialize-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
fn bytes_of(i: usize) -> Vec<u8> {
    format!("score bytes of song {i}, revision r{i}").repeat(10).into_bytes()
}

struct World {
    cat: Catalog,
    fake: FakeRemote,
    project: Project,
    ids: Vec<OccurrenceId>,
    base: PathBuf,
}
/// A remote project of `n` songs, added by metadata only. Song i is pinned to r{i}; the remote also holds a newer r-latest.
fn world(name: &str, n: usize) -> World {
    let root = dir(name);
    let mut cat = Catalog::open(&root.join("catalog")).unwrap();
    let d = RemoteDescriptor { id: "team".into(), provider: "git".into(), url: "https://git.example.org/team.git".into(), authorized: true };
    cat.add_remote(d.clone()).unwrap();
    let mut project = Project::new("Gig");
    project.id = sashimi_library::project::ProjectId("gig-1".into());
    let mut members = Vec::new();
    let mut fake = FakeRemote::new().with_descriptor(d);
    let mut ids = Vec::new();
    for i in 0..n {
        let comp = CompositionId(format!("song-{i}"));
        let mut o = sashimi_library::project::Occurrence::new(comp.clone(), Pin::Revision(RevisionId(format!("r{i}"))));
        o.remote = Some(RemoteRef { remote: "team".into(), path: format!("songs/{i}") });
        ids.push(project.add_occurrence(o));
        members.push(MemberMeta { composition: comp, meta: IndexedMeta { title: format!("Song {i}"), ..Default::default() } });
        fake = fake.with_revision("team", &format!("songs/{i}"), &format!("r{i}"), bytes_of(i)).with_revision("team", &format!("songs/{i}"), "r-latest", b"the newest, which is not what the project pinned".to_vec());
    }
    fake = fake.with_project("team", "projects/gig", ProjectManifest { project: project.clone(), members });
    cat.add_remote_project(&fake, &RemoteRef { remote: "team".into(), path: "projects/gig".into() }).unwrap();
    let base = root.join("music");
    World { cat, fake, project, ids, base }
}
fn dest(base: &Path) -> Destinations {
    Destinations { base: Some(base.to_path_buf()), ..Default::default() }
}
fn item_of(cat: &Catalog, i: usize) -> sashimi_library::catalog::Item {
    cat.item_by_key(&ItemKey::Native(CompositionId(format!("song-{i}")))).unwrap().unwrap()
}

#[derive(Default)]
struct FakeTrash(RefCell<Vec<PathBuf>>);
impl Trash for FakeTrash {
    fn trash(&self, path: &Path) -> io::Result<()> {
        self.0.borrow_mut().push(path.to_path_buf());
        fs::remove_file(path)
    }
}

#[test]
fn default_is_metadata_only() {
    assert_eq!(Materialize::default(), Materialize::MetadataOnly);
    let mut w = world("default", 3);
    let report = materialize(&mut w.cat, &w.fake, &w.project, &Materialize::default(), &dest(&w.base));
    assert_eq!((report.downloaded.len(), w.fake.revision_fetches()), (0, 0));
    assert!(!w.base.exists(), "nothing was written anywhere");
    assert!((0..3).all(|i| item_of(&w.cat, i).availability == Availability::RemoteOnly));
}

#[test]
fn open_remote_only_downloads_exact_pinned_revision_to_resolved_destination() {
    let mut w = world("exact", 3);
    let before = serde_json::to_string(&w.project).unwrap();
    let path = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[1], &dest(&w.base)).unwrap();
    assert_eq!(w.fake.fetched(), vec![("songs/1".to_string(), "r1".to_string())], "the pinned revision, not the newest");
    assert_eq!(fs::read(&path).unwrap(), bytes_of(1));
    assert_eq!(path.parent().unwrap(), w.base);
    let item = item_of(&w.cat, 1);
    assert_eq!(item.availability, Availability::Local);
    assert_eq!(item.paths.len(), 1);
    let m = &item.paths[0];
    assert_eq!((m.path.clone(), m.role, m.revision.clone(), m.modified, m.missing, m.probe_fingerprint.clone()), (path, CopyRole::Primary, Some(RevisionId("r1".into())), ModifiedState::Clean, false, fingerprint(&bytes_of(1))));
    assert_eq!(item.meta.title, "Song 1", "what the catalog knew stays");
    assert_eq!(serde_json::to_string(&w.project).unwrap(), before, "downloading changes no pin");
    // the others were not touched
    assert_eq!(item_of(&w.cat, 0).availability, Availability::RemoteOnly);
}

#[test]
fn destination_precedence_song_over_project_over_base() {
    let id = OccurrenceId("o1".into());
    let other = OccurrenceId("o2".into());
    let mut d = Destinations { base: Some("/base".into()), project: Some("/project".into()), per_song: BTreeMap::new() };
    d.per_song.insert(id.clone(), "/song".into());
    assert_eq!(destination_for(&d, &id), Some(PathBuf::from("/song")));
    assert_eq!(destination_for(&d, &other), Some(PathBuf::from("/project")));
    d.project = None;
    assert_eq!(destination_for(&d, &other), Some(PathBuf::from("/base")));
    assert_eq!(destination_for(&d, &id), Some(PathBuf::from("/song")));
}

#[test]
fn no_destination_returns_ask() {
    let mut w = world("ask", 2);
    assert_eq!(destination_for(&Destinations::default(), &w.ids[0]), None);
    let err = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[0], &Destinations::default()).unwrap_err();
    assert_eq!(err, MaterializeError::AskDestination);
    assert_eq!(w.fake.revision_fetches(), 0);
    // a destination that is not an absolute folder is not guessed at
    let relative = Destinations { base: Some("music".into()), ..Default::default() };
    assert_eq!(open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[0], &relative).unwrap_err(), MaterializeError::BadDestination);
}

#[test]
fn failed_download_leaves_occurrence_remote_only_and_retryable() {
    let mut w = world("retry", 2);
    w.fake.truncate_downloads("team", true);
    let err = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[0], &dest(&w.base)).unwrap_err();
    assert!(matches!(err, MaterializeError::Download(_)), "{err:?}");
    let leftovers: Vec<_> = fs::read_dir(&w.base).map(|d| d.map(|e| e.unwrap().file_name()).collect()).unwrap_or_default();
    assert!(leftovers.is_empty(), "the partial file is removed: {leftovers:?}");
    let item = item_of(&w.cat, 0);
    assert_eq!((item.availability, item.paths.len()), (Availability::RemoteOnly, 0));
    // the occurrence is as it was, so asking again works
    w.fake.truncate_downloads("team", false);
    let path = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[0], &dest(&w.base)).unwrap();
    assert_eq!(fs::read(path).unwrap(), bytes_of(0));
    assert_eq!(item_of(&w.cat, 0).availability, Availability::Local);
    // a remote that cannot be reached at all fails the same way
    w.fake.fail("team", true);
    assert!(matches!(open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[1], &dest(&w.base)), Err(MaterializeError::Download(_))));
    assert_eq!(item_of(&w.cat, 1).availability, Availability::RemoteOnly);
}

#[test]
fn offline_pin_applies_to_song_group_and_project() {
    let mut w = world("offline", 4);
    let g = w.project.add_group("Set one");
    w.project.set_group(&w.ids[0], Some(g.clone())).unwrap();
    w.project.set_group(&w.ids[1], Some(g.clone())).unwrap();
    let flags = |p: &Project| p.occurrences.iter().map(|o| o.offline).collect::<Vec<_>>();
    set_offline(&mut w.project, OfflineScope::Occurrence(w.ids[3].clone()), true).unwrap();
    assert_eq!(flags(&w.project), vec![false, false, false, true]);
    set_offline(&mut w.project, OfflineScope::Group(g.clone()), true).unwrap();
    assert_eq!(flags(&w.project), vec![true, true, false, true]);
    set_offline(&mut w.project, OfflineScope::Group(g.clone()), false).unwrap();
    assert_eq!(flags(&w.project), vec![false, false, false, true]);
    set_offline(&mut w.project, OfflineScope::Project, true).unwrap();
    assert_eq!(flags(&w.project), vec![true; 4]);
    set_offline(&mut w.project, OfflineScope::Project, false).unwrap();
    assert_eq!(flags(&w.project), vec![false; 4]);
    assert_eq!(set_offline(&mut w.project, OfflineScope::Group(sashimi_library::project::GroupId("ghost".into())), true).unwrap_err(), ProjectError::NoSuchGroup);
    assert_eq!(set_offline(&mut w.project, OfflineScope::Occurrence(OccurrenceId("ghost".into())), true).unwrap_err(), ProjectError::NoSuchOccurrence);
}

#[test]
fn whole_project_and_selected_downloads() {
    let mut w = world("choices", 4);
    let report = materialize(&mut w.cat, &w.fake, &w.project, &Materialize::Selected(vec![w.ids[0].clone(), w.ids[2].clone()]), &dest(&w.base));
    assert_eq!(report.downloaded, vec![w.ids[0].clone(), w.ids[2].clone()]);
    assert_eq!(w.fake.fetched().len(), 2);
    assert_eq!(item_of(&w.cat, 1).availability, Availability::RemoteOnly);
    let report = materialize(&mut w.cat, &w.fake, &w.project, &Materialize::WholeProject, &dest(&w.base));
    assert_eq!(report.downloaded, vec![w.ids[1].clone(), w.ids[3].clone()], "what is already here is not fetched again");
    assert!(report.failed.is_empty());
    assert!((0..4).all(|i| item_of(&w.cat, i).availability == Availability::Local));
    // asking for a song with no place to put it is reported, and the rest still goes
    let mut w = world("choices-ask", 3);
    let mut d = Destinations::default();
    d.per_song.insert(w.ids[1].clone(), w.base.clone());
    let report = materialize(&mut w.cat, &w.fake, &w.project, &Materialize::WholeProject, &d);
    assert_eq!(report.downloaded, vec![w.ids[1].clone()]);
    assert_eq!(report.needs_destination, vec![w.ids[0].clone(), w.ids[2].clone()]);
}

#[test]
fn a_whole_project_for_offline_use_marks_what_it_downloads_as_offline() {
    let mut w = world("whole-offline", 2);
    set_offline(&mut w.project, OfflineScope::Project, true).unwrap();
    materialize(&mut w.cat, &w.fake, &w.project, &Materialize::WholeProject, &dest(&w.base));
    assert!((0..2).all(|i| item_of(&w.cat, i).availability == Availability::Offline));
}

#[test]
fn file_names_are_safe_and_never_overwrite() {
    let mut w = world("names", 2);
    // a title made to climb out of the folder, and a file already sitting where the download would go
    let mut item = item_of(&w.cat, 0);
    item.meta.title = "../../evil/name: a?b".into();
    w.cat.upsert_item(item).unwrap();
    let path = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[0], &dest(&w.base)).unwrap();
    assert_eq!(path.parent().unwrap(), w.base, "{path:?}");
    assert!(path.extension().is_some_and(|e| e == "score"));
    let name = path.file_name().unwrap().to_string_lossy().into_owned();
    assert!(!name.contains(['/', '\\', ':', '?']) && !name.starts_with('.'), "{name}");
    fs::create_dir_all(&w.base).unwrap();
    fs::write(w.base.join("Song 1.score"), b"somebody's own file").unwrap();
    let second = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[1], &dest(&w.base)).unwrap();
    assert_ne!(second, w.base.join("Song 1.score"));
    assert_eq!(fs::read(w.base.join("Song 1.score")).unwrap(), b"somebody's own file", "an existing file is never overwritten");
    assert_eq!(fs::read(&second).unwrap(), bytes_of(1));
}

#[test]
fn only_a_remote_only_pinned_occurrence_with_a_remote_can_be_downloaded() {
    let mut w = world("preconditions", 2);
    let missing = w.project.add_occurrence(sashimi_library::project::Occurrence::new(CompositionId("song-0".into()), Pin::Missing));
    assert_eq!(open_remote_only(&mut w.cat, &w.fake, &w.project, &missing, &dest(&w.base)).unwrap_err(), MaterializeError::NotPinned);
    let loose = w.project.add_occurrence(sashimi_library::project::Occurrence::new(CompositionId("song-0".into()), Pin::Unversioned(fingerprint(b"x"))));
    assert_eq!(open_remote_only(&mut w.cat, &w.fake, &w.project, &loose, &dest(&w.base)).unwrap_err(), MaterializeError::NotPinned);
    let no_remote = w.project.add_occurrence(sashimi_library::project::Occurrence::new(CompositionId("song-0".into()), Pin::Revision(RevisionId("r0".into()))));
    assert_eq!(open_remote_only(&mut w.cat, &w.fake, &w.project, &no_remote, &dest(&w.base)).unwrap_err(), MaterializeError::NoRemoteReference);
    assert_eq!(open_remote_only(&mut w.cat, &w.fake, &w.project, &OccurrenceId("ghost".into()), &dest(&w.base)).unwrap_err(), MaterializeError::NotInProject);
    open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[0], &dest(&w.base)).unwrap();
    assert_eq!(open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[0], &dest(&w.base)).unwrap_err(), MaterializeError::NotRemoteOnly, "it is here already");
    assert_eq!(w.fake.fetched().len(), 1);
}

#[test]
fn a_remote_that_the_user_no_longer_authorizes_is_not_asked() {
    let mut w = world("revoked", 1);
    w.cat.set_remote_authorized("team", false).unwrap();
    let err = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[0], &dest(&w.base)).unwrap_err();
    assert_eq!(err, MaterializeError::NotAuthorized);
    assert_eq!(w.fake.revision_fetches(), 0);
}

#[test]
fn offline_cleanup_never_removes_modified_or_pinned() {
    let mut w = world("cleanup", 4);
    // 0: plain download. 1: edited after the download. 2: pinned offline. 3: pinned offline and edited.
    w.project.occurrences[2].offline = true;
    w.project.occurrences[3].offline = true;
    let paths: Vec<PathBuf> = (0..4).map(|i| open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[i], &dest(&w.base)).unwrap()).collect();
    fs::write(&paths[1], b"my own edits").unwrap();
    fs::write(&paths[3], b"my own edits too").unwrap();
    assert_eq!(item_of(&w.cat, 2).availability, Availability::Offline);
    let trash = FakeTrash::default();
    let report = cleanup_unpinned(&mut w.cat, std::slice::from_ref(&w.project), &trash);
    assert_eq!(*trash.0.borrow(), vec![paths[0].clone()]);
    assert_eq!(report.removed.len(), 1);
    assert!(!paths[0].exists());
    assert_eq!(item_of(&w.cat, 0).availability, Availability::RemoteOnly);
    assert!(item_of(&w.cat, 0).paths.is_empty(), "the remote reference stays, the local mapping goes");
    for i in 1..4 {
        assert!(paths[i].exists(), "{i}");
        assert_eq!(item_of(&w.cat, i).paths.len(), 1);
    }
    assert_eq!(fs::read(&paths[1]).unwrap(), b"my own edits");
    assert_eq!(fs::read(&paths[3]).unwrap(), b"my own edits too");
    assert_eq!(fs::read(&paths[2]).unwrap(), bytes_of(2));
    let kept: Vec<_> = report.kept.iter().map(|(_, k)| k.clone()).collect();
    assert!(kept.contains(&Keep::Modified) && kept.contains(&Keep::OfflinePinned));
    // running it again finds nothing more to do
    let again = cleanup_unpinned(&mut w.cat, std::slice::from_ref(&w.project), &trash);
    assert!(again.removed.is_empty());
}

#[test]
fn cleanup_only_touches_what_sashimi_downloaded() {
    let mut w = world("cleanup-own", 1);
    // the user's own file for a composition that also appears in a remote project
    let own = w.base.parent().unwrap().join("mine.score");
    fs::write(&own, br#"{"id":"mine","rev":"r1","title":"Mine"}"#).unwrap();
    w.cat.add_individual(&own, &sashimi_library::probe::HeaderProbe).unwrap();
    let mut p = w.project.clone();
    p.add_occurrence({
        let mut o = sashimi_library::project::Occurrence::new(CompositionId("mine".into()), Pin::Revision(RevisionId("r1".into())));
        o.remote = Some(RemoteRef { remote: "team".into(), path: "songs/mine".into() });
        o
    });
    let trash = FakeTrash::default();
    let report = cleanup_unpinned(&mut w.cat, &[p], &trash);
    assert!(report.removed.is_empty() && trash.0.borrow().is_empty());
    assert!(own.exists());
}

fn downloaded(w: &mut World, n: usize) -> Vec<PathBuf> {
    (0..n).map(|i| open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[i], &dest(&w.base)).unwrap()).collect()
}

#[test]
fn move_preview_lists_files_and_excluded_file_stays_mapped() {
    let mut w = world("move-preview", 3);
    let old = downloaded(&mut w, 3);
    let new_folder = w.base.parent().unwrap().join("moved");
    let plan = plan_move(&w.cat, &w.project, &new_folder);
    assert_eq!(plan.entries.iter().map(|e| e.from.clone()).collect::<Vec<_>>(), old);
    assert!(plan.entries.iter().all(|e| e.to.parent() == Some(new_folder.as_path())));
    assert!(!new_folder.exists(), "a preview writes nothing");
    let exclude: HashSet<PathBuf> = [old[1].clone()].into();
    let report = execute_move(&mut w.cat, plan, &exclude);
    assert_eq!((report.moved.len(), report.excluded.len(), report.failed.len(), report.untouched.len()), (2, 1, 0, 0));
    assert!(old[1].exists(), "the excluded file stays where it was");
    assert_eq!(item_of(&w.cat, 1).paths[0].path, old[1], "and stays mapped there, so the project still finds it");
    assert_eq!(item_of(&w.cat, 1).availability, Availability::Local);
    for i in [0, 2] {
        let now = &item_of(&w.cat, i).paths[0];
        assert_eq!(now.path.parent(), Some(new_folder.as_path()));
        assert_eq!(fs::read(&now.path).unwrap(), bytes_of(i));
        assert!(!old[i].exists());
        assert_eq!((now.role, now.revision.clone(), now.missing), (CopyRole::Primary, Some(RevisionId(format!("r{i}"))), false));
    }
    // a moved download is still a download for cleanup
    let trash = FakeTrash::default();
    let cleaned = cleanup_unpinned(&mut w.cat, std::slice::from_ref(&w.project), &trash);
    assert_eq!(cleaned.removed.len(), 3);
}

#[test]
fn failed_move_keeps_original_mapping_and_reports_partial() {
    let mut w = world("move-fails", 3);
    let old = downloaded(&mut w, 3);
    let new_folder = w.base.parent().unwrap().join("moved");
    let plan = plan_move(&w.cat, &w.project, &new_folder);
    // somebody put a file where the second one is going: it is never overwritten, so the move stops there
    fs::create_dir_all(&new_folder).unwrap();
    fs::write(&plan.entries[1].to, b"already here").unwrap();
    let report = execute_move(&mut w.cat, plan.clone(), &HashSet::new());
    assert_eq!(report.moved.iter().map(|e| e.from.clone()).collect::<Vec<_>>(), vec![old[0].clone()]);
    assert_eq!(report.failed.iter().map(|(e, _)| e.from.clone()).collect::<Vec<_>>(), vec![old[1].clone()]);
    assert_eq!(report.untouched.iter().map(|e| e.from.clone()).collect::<Vec<_>>(), vec![old[2].clone()]);
    assert_eq!(fs::read(&plan.entries[1].to).unwrap(), b"already here");
    for i in [1, 2] {
        assert_eq!(item_of(&w.cat, i).paths[0].path, old[i], "the mapping of {i} did not change");
        assert_eq!(fs::read(&old[i]).unwrap(), bytes_of(i));
    }
    assert_eq!(item_of(&w.cat, 0).paths[0].path, plan.entries[0].to);
    assert!(!old[0].exists());
    // a source that vanished fails that file the same way
    let mut w2 = world("move-vanished", 2);
    let old2 = downloaded(&mut w2, 2);
    let plan2 = plan_move(&w2.cat, &w2.project, &w2.base.parent().unwrap().join("moved"));
    fs::remove_file(&old2[0]).unwrap();
    let report = execute_move(&mut w2.cat, plan2, &HashSet::new());
    assert_eq!((report.moved.len(), report.failed.len(), report.untouched.len()), (0, 1, 1));
    assert_eq!(item_of(&w2.cat, 0).paths[0].path, old2[0]);
}

#[test]
fn nothing_to_move_when_files_are_already_in_the_folder_or_not_here() {
    let mut w = world("move-nothing", 3);
    downloaded(&mut w, 2);
    let same = plan_move(&w.cat, &w.project, &w.base);
    assert!(same.entries.is_empty(), "already there");
    let elsewhere = plan_move(&w.cat, &w.project, &w.base.parent().unwrap().join("other"));
    assert_eq!(elsewhere.entries.len(), 2, "song 2 was never downloaded, so there is no file to move");
    let _: Option<ItemId> = None;
}

#[test]
fn empty_and_oversized_downloads_are_refused_and_leave_nothing() {
    let mut w = world("sizes", 3);
    w.fake = FakeRemote::new()
        .with_descriptor(w.fake.descriptor("team"))
        .with_revision("team", "songs/0", "r0", Vec::new())
        .with_revision("team", "songs/1", "r1", vec![b'x'; sashimi_formats::MAX_BYTES as usize + 1])
        .with_revision("team", "songs/2", "r2", vec![b'x'; sashimi_formats::MAX_BYTES as usize]);
    for i in [0, 1] {
        let err = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[i], &dest(&w.base)).unwrap_err();
        assert!(matches!(err, MaterializeError::Download(_)), "{i}: {err:?}");
        assert_eq!(item_of(&w.cat, i).availability, Availability::RemoteOnly);
    }
    assert!(fs::read_dir(&w.base).unwrap().next().is_none(), "no partial file is left");
    assert!(open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[2], &dest(&w.base)).is_ok(), "exactly the limit is fine");
}

#[test]
fn file_names_have_a_length_limit_and_a_fallback() {
    let mut w = world("long-names", 2);
    let mut long = item_of(&w.cat, 0);
    long.meta.title = "x".repeat(300);
    w.cat.upsert_item(long).unwrap();
    let mut dots = item_of(&w.cat, 1);
    dots.meta.title = "...".into();
    w.cat.upsert_item(dots).unwrap();
    let a = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[0], &dest(&w.base)).unwrap();
    assert_eq!(a.file_name().unwrap().to_string_lossy(), format!("{}.score", "x".repeat(100)));
    let b = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[1], &dest(&w.base)).unwrap();
    assert_eq!(b.file_name().unwrap().to_string_lossy(), "score.score");
}

#[test]
fn a_move_plan_gives_two_songs_with_one_title_two_names() {
    let mut w = world("same-title", 2);
    for i in 0..2 {
        let mut it = item_of(&w.cat, i);
        it.meta.title = "Same".into();
        w.cat.upsert_item(it).unwrap();
    }
    // two different folders, so both files are called "Same.score" where they are
    let a = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[0], &dest(&w.base.join("one"))).unwrap();
    let b = open_remote_only(&mut w.cat, &w.fake, &w.project, &w.ids[1], &dest(&w.base.join("two"))).unwrap();
    assert_eq!(a.file_name(), b.file_name());
    let plan = plan_move(&w.cat, &w.project, &w.base.parent().unwrap().join("moved"));
    assert_eq!(plan.entries.len(), 2);
    assert_ne!(plan.entries[0].to, plan.entries[1].to);
    let report = execute_move(&mut w.cat, plan, &HashSet::new());
    assert_eq!((report.moved.len(), report.failed.len()), (2, 0));
    assert_eq!(fs::read(&item_of(&w.cat, 0).paths[0].path).unwrap(), bytes_of(0));
    assert_eq!(fs::read(&item_of(&w.cat, 1).paths[0].path).unwrap(), bytes_of(1));
}

#[test]
fn cleanup_keeps_a_download_the_scan_already_saw_modified_and_forgets_what_it_removed() {
    let mut w = world("cleanup-flags", 2);
    let paths = downloaded(&mut w, 2);
    let mut it = item_of(&w.cat, 0);
    it.paths[0].modified = ModifiedState::Modified;
    w.cat.upsert_item(it).unwrap();
    let trash = FakeTrash::default();
    let report = cleanup_unpinned(&mut w.cat, std::slice::from_ref(&w.project), &trash);
    assert_eq!(report.removed, vec![paths[1].clone()]);
    assert!(paths[0].exists() && report.kept.iter().any(|(p, k)| p == &paths[0] && *k == Keep::Modified));
    // the removed one is forgotten: a second run does not report its missing file
    let again = cleanup_unpinned(&mut w.cat, std::slice::from_ref(&w.project), &trash);
    assert!(again.kept.iter().all(|(p, _)| p != &paths[1]), "{:?}", again.kept);
    // a download whose file has gone is kept and reported, not guessed about
    fs::remove_file(&paths[0]).unwrap();
    let gone = cleanup_unpinned(&mut w.cat, std::slice::from_ref(&w.project), &trash);
    assert!(gone.kept.iter().any(|(p, k)| p == &paths[0] && *k == Keep::Unreadable));
}

#[test]
fn a_file_marked_missing_is_not_planned_for_a_move() {
    let mut w = world("move-missing", 2);
    downloaded(&mut w, 2);
    let mut it = item_of(&w.cat, 0);
    it.paths[0].missing = true;
    w.cat.upsert_item(it).unwrap();
    let plan = plan_move(&w.cat, &w.project, &w.base.parent().unwrap().join("moved"));
    assert_eq!(plan.entries.len(), 1);
    assert_eq!(plan.entries[0].item, item_of(&w.cat, 1).id);
}

#[test]
fn place_new_never_replaces_a_name_that_exists() {
    let d = std::env::temp_dir().join(format!("sashimi-place-new-{}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    let part = d.join(".part");
    fs::write(&part, b"new").unwrap();
    let taken = d.join("a.score");
    fs::write(&taken, b"old").unwrap();
    let e = sashimi_library::materialize::place_new(&part, &taken).unwrap_err();
    assert_eq!(e.kind(), std::io::ErrorKind::AlreadyExists);
    assert_eq!(fs::read(&taken).unwrap(), b"old");
    let fresh = d.join("b.score");
    sashimi_library::materialize::place_new(&part, &fresh).unwrap();
    assert_eq!(fs::read(&fresh).unwrap(), b"new");
}
