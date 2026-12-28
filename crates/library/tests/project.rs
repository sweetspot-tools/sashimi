use sashimi_library::atomic::{Stop, recover};
use sashimi_library::identity::{CompositionId, Fingerprint, RevisionId};
use sashimi_library::manifest::{LegacyMember, LegacyProject, MAX_MANIFEST_BYTES, MAX_OCCURRENCES, ManifestError, list_projects, load_project, parse_manifest, save_project, save_project_stopping_at, to_manifest};
use sashimi_library::profile::FieldValue;
use sashimi_library::project::{Occurrence, OccurrenceId, Pin, Project, ProjectError, ProjectId, RemoteRef};
use std::fs;
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-project-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}
fn comp(s: &str) -> CompositionId {
    CompositionId(s.into())
}
fn rev(s: &str) -> Pin {
    Pin::Revision(RevisionId(s.into()))
}
fn project(name: &str) -> Project {
    Project::new(name)
}

#[test]
fn same_song_twice_with_different_notes_points_to_one_composition() {
    let mut p = project("Setlist");
    let a = p.add_occurrence(Occurrence::new(comp("song-1"), rev("r7")));
    let b = p.add_occurrence(Occurrence::new(comp("song-1"), rev("r7")));
    p.annotate(&a, "intro, slow").unwrap();
    p.annotate(&b, "encore, fast").unwrap();
    assert_ne!(a, b);
    let (oa, ob) = (p.occurrence(&a).unwrap(), p.occurrence(&b).unwrap());
    assert_eq!((&oa.composition, &oa.pin), (&ob.composition, &ob.pin));
    assert_ne!(oa.notes, ob.notes);
    // the manifest names the composition twice and carries nothing of the song itself
    let text = String::from_utf8(to_manifest(&p).unwrap()).unwrap();
    assert_eq!(text.matches("song-1").count(), 2);
    assert!(!text.contains("\"bars\"") && !text.contains("\"notes\":[") && !text.contains("tuning"));
}

#[test]
fn remove_occurrence_by_occurrence_id_keeps_the_other() {
    let mut p = project("Twice");
    let a = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    let b = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    p.annotate(&b, "keep me").unwrap();
    let gone = p.remove_occurrence(&a).unwrap();
    assert_eq!(gone.id, a);
    assert_eq!(p.occurrences.len(), 1);
    assert_eq!(p.occurrence(&b).unwrap().notes, "keep me");
    assert_eq!(p.remove_occurrence(&a).unwrap_err(), ProjectError::NoSuchOccurrence);
    assert_eq!(p.occurrences.len(), 1);
}

#[test]
fn annotating_one_occurrence_leaves_the_other_untouched() {
    let mut p = project("Twice");
    let a = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    let b = p.add_occurrence(Occurrence::new(comp("s"), rev("r1")));
    let before = p.occurrence(&b).unwrap().clone();
    p.annotate(&a, "only a").unwrap();
    p.set_title(&a, Some("Opening".into())).unwrap();
    p.set_flags(&a, true, true).unwrap();
    assert_eq!(p.occurrence(&b).unwrap(), &before);
    let a = p.occurrence(&a).unwrap();
    assert_eq!((a.notes.as_str(), a.title.as_deref(), a.locked, a.offline), ("only a", Some("Opening"), true, true));
    assert_eq!(p.annotate(&OccurrenceId("nope".into()), "x").unwrap_err(), ProjectError::NoSuchOccurrence);
}

#[test]
fn reorder_preserves_other_occurrence_metadata() {
    let mut p = project("Order");
    let ids: Vec<_> = ["a", "b", "c", "d"].iter().map(|s| {
        let id = p.add_occurrence(Occurrence::new(comp(s), rev("r1")));
        p.annotate(&id, &format!("note {s}")).unwrap();
        id
    }).collect();
    let before = p.occurrences.clone();
    p.move_occurrence(&ids[3], 0).unwrap();
    let order: Vec<_> = p.occurrences.iter().map(|o| o.composition.0.clone()).collect();
    assert_eq!(order, ["d", "a", "b", "c"]);
    for o in &p.occurrences {
        assert_eq!(o, before.iter().find(|b| b.id == o.id).unwrap(), "moving one occurrence changes none of them");
    }
    p.move_occurrence(&ids[0], 3).unwrap();
    assert_eq!(p.occurrences.iter().map(|o| o.composition.0.as_str()).collect::<Vec<_>>(), ["d", "b", "c", "a"]);
    p.move_occurrence(&ids[1], 1).unwrap();
    assert_eq!(p.occurrences.iter().map(|o| o.composition.0.as_str()).collect::<Vec<_>>(), ["d", "b", "c", "a"], "moving to where it already is changes nothing");
    assert_eq!(p.move_occurrence(&ids[1], 4).unwrap_err(), ProjectError::IndexOutOfRange);
    assert_eq!(p.move_occurrence(&OccurrenceId("nope".into()), 0).unwrap_err(), ProjectError::NoSuchOccurrence);
}

#[test]
fn unversioned_project_pins_by_fingerprint() {
    let mut p = project("Plain");
    let fp = sashimi_library::identity::fingerprint(b"some bytes");
    let id = p.add_occurrence(Occurrence::new(comp("s"), Pin::Unversioned(fp.clone())));
    let round = parse_manifest(&to_manifest(&p).unwrap()).unwrap();
    assert_eq!(round.occurrence(&id).unwrap().pin, Pin::Unversioned(fp));
}

#[test]
fn manifest_roundtrip_is_lossless() {
    let mut p = project("Everything");
    p.frozen = true;
    p.shared_tags.insert("jazz".into());
    p.fields.insert("venue".into(), FieldValue::Text("Blue Note".into()));
    let g = p.add_group("Set one");
    p.set_group_field(&g, "mood", FieldValue::Choice("calm".into())).unwrap();
    let mut o = Occurrence::new(comp("s1"), rev("r9"));
    o.remote = Some(RemoteRef { remote: "origin".into(), path: "songs/s1".into() });
    o.title = Some("Title override".into());
    o.notes = "line one\nline two \u{e8}".into();
    o.locked = true;
    o.offline = true;
    o.fields.insert("bpm".into(), FieldValue::Number(92.5));
    o.fields.insert("ready".into(), FieldValue::Bool(true));
    o.fields.insert("when".into(), FieldValue::Date("2026-12-31".into()));
    o.fields.insert("length".into(), FieldValue::DurationMs(215_000));
    let id = p.add_occurrence(o);
    p.set_group(&id, Some(g)).unwrap();
    p.add_occurrence(Occurrence::new(comp("s2"), Pin::Missing));
    let bytes = to_manifest(&p).unwrap();
    let back = parse_manifest(&bytes).unwrap();
    assert_eq!(back, p);
    assert_eq!(to_manifest(&back).unwrap(), bytes, "writing it again gives the same bytes");
}

#[test]
fn manifest_rejects_unknown_keys_and_oversize() {
    let ok = to_manifest(&project("x")).unwrap();
    let mut v: serde_json::Value = serde_json::from_slice(&ok).unwrap();
    v["script"] = serde_json::json!("alert(1)");
    assert!(matches!(parse_manifest(&serde_json::to_vec(&v).unwrap()), Err(ManifestError::Invalid(_))));

    // an unknown key deeper down is refused as well
    let mut p = project("x");
    p.add_occurrence(Occurrence::new(comp("s"), rev("r")));
    let mut v: serde_json::Value = serde_json::from_slice(&to_manifest(&p).unwrap()).unwrap();
    v["occurrences"][0]["on_open"] = serde_json::json!("rm -rf /");
    assert!(matches!(parse_manifest(&serde_json::to_vec(&v).unwrap()), Err(ManifestError::Invalid(_))));

    assert_eq!(parse_manifest(&vec![b' '; MAX_MANIFEST_BYTES + 1]).unwrap_err(), ManifestError::TooLarge);

    let mut p = project("big");
    for i in 0..MAX_OCCURRENCES {
        p.add_occurrence(Occurrence::new(comp(&format!("s{i}")), rev("r")));
    }
    let at_limit = to_manifest(&p).unwrap();
    assert!(at_limit.len() < MAX_MANIFEST_BYTES);
    assert_eq!(parse_manifest(&at_limit).unwrap().occurrences.len(), MAX_OCCURRENCES);
    p.add_occurrence(Occurrence::new(comp("one more"), rev("r")));
    assert_eq!(parse_manifest(&serde_json::to_vec(&p).unwrap()).unwrap_err(), ManifestError::TooLarge);
    assert_eq!(to_manifest(&p).unwrap_err(), ManifestError::TooLarge, "it is not written either");
}

#[test]
fn a_manifest_that_contradicts_itself_or_names_unsafe_ids_is_refused() {
    let mut p = project("x");
    let a = p.add_occurrence(Occurrence::new(comp("s"), rev("r")));
    let json = |f: &dyn Fn(&mut serde_json::Value)| {
        let mut v: serde_json::Value = serde_json::from_slice(&to_manifest(&p).unwrap()).unwrap();
        f(&mut v);
        serde_json::to_vec(&v).unwrap()
    };
    // a future schema is not guessed at
    assert_eq!(parse_manifest(&json(&|v| v["schema"] = serde_json::json!(999))).unwrap_err(), ManifestError::UnsupportedSchema(999));
    // two occurrences with one id
    let dup = json(&|v| {
        let first = v["occurrences"][0].clone();
        v["occurrences"].as_array_mut().unwrap().push(first);
    });
    assert!(matches!(parse_manifest(&dup), Err(ManifestError::Invalid(_))));
    // a group that does not exist
    assert!(matches!(parse_manifest(&json(&|v| v["occurrences"][0]["group"] = serde_json::json!("ghost"))), Err(ManifestError::Invalid(_))));
    // ids end up in paths and in lookups: nothing that could leave the folder
    for bad in ["../evil", "a/b", "", ".hidden", "with space", &"x".repeat(200)] {
        assert!(matches!(parse_manifest(&json(&|v| v["id"] = serde_json::json!(bad))), Err(ManifestError::Invalid(_))), "{bad:?}");
    }
    assert!(matches!(parse_manifest(&json(&|v| v["occurrences"][0]["id"] = serde_json::json!("a/../b"))), Err(ManifestError::Invalid(_))));
    // not JSON at all, and JSON of the wrong shape
    assert!(matches!(parse_manifest(b"not json"), Err(ManifestError::Invalid(_))));
    assert!(matches!(parse_manifest(b"[]"), Err(ManifestError::Invalid(_))));
    assert!(matches!(parse_manifest(&json(&|v| v["occurrences"][0]["pin"] = serde_json::json!({"kind": "latest"}))), Err(ManifestError::Invalid(_))));
    let _ = a;
}

#[test]
fn interrupted_save_keeps_previous_project() {
    let data = dir("interrupted");
    let mut p = project("v1");
    save_project(&data, &p).unwrap();
    p.name = "v2".into();
    p.add_occurrence(Occurrence::new(comp("s"), rev("r")));
    assert!(save_project_stopping_at(&data, &p, Stop::BeforeJournal).is_err());
    assert_eq!(load_project(&data, &p.id).unwrap().name, "v1");
    recover(&data.join("projects").join(&p.id.0)).unwrap();
    assert_eq!(load_project(&data, &p.id).unwrap().name, "v1", "nothing was decided: the previous project stands");
    // once the journal is written the outcome is the new project, whether or not the process survived to finish
    assert!(save_project_stopping_at(&data, &p, Stop::AfterRenames(0)).is_err());
    recover(&data.join("projects").join(&p.id.0)).unwrap();
    let after = load_project(&data, &p.id).unwrap();
    assert_eq!((after.name.as_str(), after.occurrences.len()), ("v2", 1));
    // and a normal save works again afterwards
    p.name = "v3".into();
    save_project(&data, &p).unwrap();
    assert_eq!(load_project(&data, &p.id).unwrap().name, "v3");
}

#[test]
fn legacy_submodule_reference_keeps_project_id() {
    let legacy = LegacyProject {
        id: "legacy-42".into(),
        name: "Old setlist".into(),
        members: vec![
            LegacyMember { composition: "song-a".into(), revision: Some("abc123".into()) },
            LegacyMember { composition: "song-a".into(), revision: Some("abc123".into()) },
            LegacyMember { composition: "song-b".into(), revision: None },
        ],
    };
    let p = Project::from_legacy(legacy).unwrap();
    assert_eq!(p.id, ProjectId("legacy-42".into()));
    assert_eq!(p.name, "Old setlist");
    assert_eq!(p.occurrences.len(), 3);
    assert_eq!(p.occurrences[0].pin, rev("abc123"));
    assert_ne!(p.occurrences[0].id, p.occurrences[1].id, "the same song twice stays two occurrences");
    assert_eq!(p.occurrences[2].pin, Pin::Missing, "a member with no recorded revision is reported, never given the newest");
    assert!(sashimi_library::manifest::parse_manifest(&to_manifest(&p).unwrap()).is_ok());
    let hostile = LegacyProject { id: "../up".into(), name: "x".into(), members: vec![] };
    assert!(Project::from_legacy(hostile).is_err());
}

#[test]
fn project_directory_is_not_user_visible_checkout() {
    let data = dir("layout");
    let p = project("Layout");
    save_project(&data, &p).unwrap();
    let pdir = data.join("projects").join(&p.id.0);
    let mut names: Vec<_> = fs::read_dir(&pdir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    assert_eq!(names, ["manifest.json"]);
    assert!(!pdir.join(".git").exists());
    let all: Vec<_> = fs::read_dir(&data).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(all, ["projects"], "only the projects folder is created under the data directory");
}

#[test]
fn projects_are_listed_loaded_and_a_bad_one_does_not_hide_the_others() {
    let data = dir("list");
    let (a, b) = (project("A"), project("B"));
    save_project(&data, &a).unwrap();
    save_project(&data, &b).unwrap();
    let broken = data.join("projects").join("broken");
    fs::create_dir_all(&broken).unwrap();
    fs::write(broken.join("manifest.json"), b"{ nope").unwrap();
    let listing = list_projects(&data).unwrap();
    let mut ids: Vec<_> = listing.projects.iter().map(|p| p.id.0.clone()).collect();
    ids.sort();
    let mut want = vec![a.id.0.clone(), b.id.0.clone()];
    want.sort();
    assert_eq!(ids, want);
    assert_eq!(listing.unreadable.len(), 1, "the broken project is reported, not dropped silently");
    assert_eq!(listing.unreadable[0].0, "broken");
    assert!(matches!(load_project(&data, &ProjectId("broken".into())), Err(ManifestError::Invalid(_))));
    assert!(matches!(load_project(&data, &ProjectId("absent".into())), Err(ManifestError::NotFound)));
    assert_eq!(list_projects(&dir("empty-list")).unwrap().projects.len(), 0);
}

#[test]
fn groups_hold_occurrences_and_removing_a_group_ungroups_without_deleting() {
    let mut p = project("Groups");
    let g = p.add_group("Set one");
    let a = p.add_occurrence(Occurrence::new(comp("a"), rev("r")));
    let b = p.add_occurrence(Occurrence::new(comp("b"), rev("r")));
    p.set_group(&a, Some(g.clone())).unwrap();
    assert_eq!(p.set_group(&b, Some(sashimi_library::project::GroupId("ghost".into()))).unwrap_err(), ProjectError::NoSuchGroup);
    p.remove_group(&g).unwrap();
    assert_eq!(p.occurrences.len(), 2);
    assert_eq!(p.occurrence(&a).unwrap().group, None);
    assert_eq!(p.remove_group(&g).unwrap_err(), ProjectError::NoSuchGroup);
}

#[test]
fn an_occurrence_that_is_already_in_the_project_is_not_added_twice() {
    let mut p = project("Dup");
    let o = Occurrence::new(comp("a"), rev("r"));
    let copy = o.clone();
    p.add_occurrence(o);
    assert_eq!(p.try_add_occurrence(copy).unwrap_err(), ProjectError::DuplicateOccurrence);
    assert_eq!(p.occurrences.len(), 1);
}

#[test]
fn a_project_holds_no_credentials_or_secrets() {
    let mut p = project("Plain");
    let mut o = Occurrence::new(comp("a"), rev("r"));
    o.remote = Some(RemoteRef { remote: "origin".into(), path: "songs/a".into() });
    p.add_occurrence(o);
    let text = String::from_utf8(to_manifest(&p).unwrap()).unwrap().to_lowercase();
    for word in ["password", "token", "secret", "private_key", "credential"] {
        assert!(!text.contains(word), "{word}");
    }
    let _ = Fingerprint("x".into());
}

#[test]
fn a_clone_added_as_new_gets_its_own_occurrence_id() {
    let mut p = project("Clone");
    let o = Occurrence::new(comp("a"), rev("r"));
    let first = p.add_occurrence(o.clone());
    let second = p.add_occurrence(o);
    assert_ne!(first, second);
    assert_eq!(p.occurrences.len(), 2);
    assert_ne!(p.occurrences[0].id, p.occurrences[1].id);
}

#[test]
fn locked_and_offline_are_set_independently() {
    let mut p = project("Flags");
    let a = p.add_occurrence(Occurrence::new(comp("a"), rev("r")));
    p.set_flags(&a, true, false).unwrap();
    assert_eq!((p.occurrence(&a).unwrap().locked, p.occurrence(&a).unwrap().offline), (true, false));
    p.set_flags(&a, false, true).unwrap();
    assert_eq!((p.occurrence(&a).unwrap().locked, p.occurrence(&a).unwrap().offline), (false, true));
}

#[test]
fn a_newer_schema_is_reported_as_newer_even_with_keys_this_version_does_not_know() {
    let mut v: serde_json::Value = serde_json::from_slice(&to_manifest(&project("x")).unwrap()).unwrap();
    v["schema"] = serde_json::json!(2);
    v["added_later"] = serde_json::json!(true);
    assert_eq!(parse_manifest(&serde_json::to_vec(&v).unwrap()).unwrap_err(), ManifestError::UnsupportedSchema(2));
}

#[test]
fn a_manifest_in_the_wrong_folder_is_not_taken_for_that_project() {
    let data = dir("wrong-folder");
    let p = project("Real");
    save_project(&data, &p).unwrap();
    let other = ProjectId("other".into());
    fs::create_dir_all(data.join("projects").join("other")).unwrap();
    fs::copy(data.join("projects").join(&p.id.0).join("manifest.json"), data.join("projects").join("other").join("manifest.json")).unwrap();
    assert!(matches!(load_project(&data, &other), Err(ManifestError::Invalid(_))));
}

#[test]
fn a_save_finishes_an_earlier_interrupted_one_instead_of_failing() {
    let data = dir("self-heal");
    let mut p = project("v1");
    save_project(&data, &p).unwrap();
    p.name = "v2".into();
    assert!(save_project_stopping_at(&data, &p, Stop::AfterRenames(0)).is_err());
    p.name = "v3".into();
    save_project(&data, &p).unwrap();
    assert_eq!(load_project(&data, &p.id).unwrap().name, "v3");
    // and the start-up pass finishes whatever is left behind
    p.name = "v4".into();
    assert!(save_project_stopping_at(&data, &p, Stop::AfterRenames(0)).is_err());
    assert_eq!(sashimi_library::manifest::recover_projects(&data).unwrap(), 1);
    assert_eq!(load_project(&data, &p.id).unwrap().name, "v4");
}

#[test]
fn files_that_are_not_project_folders_are_ignored_by_the_listing() {
    let data = dir("stray");
    save_project(&data, &project("A")).unwrap();
    fs::write(data.join("projects").join("notes.txt"), b"hi").unwrap();
    let listing = list_projects(&data).unwrap();
    assert_eq!((listing.projects.len(), listing.unreadable.len()), (1, 0));
}

#[test]
fn empty_references_and_oversize_text_are_refused() {
    let mut p = project("x");
    p.add_occurrence(Occurrence::new(comp("s"), rev("r")));
    let json = |f: &dyn Fn(&mut serde_json::Value)| {
        let mut v: serde_json::Value = serde_json::from_slice(&to_manifest(&p).unwrap()).unwrap();
        f(&mut v);
        serde_json::to_vec(&v).unwrap()
    };
    assert!(matches!(parse_manifest(&json(&|v| v["occurrences"][0]["composition"] = serde_json::json!(""))), Err(ManifestError::Invalid(_))));
    assert!(matches!(parse_manifest(&json(&|v| v["occurrences"][0]["pin"]["value"] = serde_json::json!(""))), Err(ManifestError::Invalid(_))));
    let mut big = project("big");
    let a = big.add_occurrence(Occurrence::new(comp("s"), rev("r")));
    big.annotate(&a, &"x".repeat(MAX_MANIFEST_BYTES)).unwrap();
    assert_eq!(to_manifest(&big).unwrap_err(), ManifestError::TooLarge);
    assert_eq!(save_project(&dir("big-save"), &big).unwrap_err(), ManifestError::TooLarge);
}
