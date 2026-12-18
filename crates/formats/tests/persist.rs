use sashimi_formats::fsio::{WriteError, fingerprint};
use sashimi_formats::history::{Category, History, Incoming, KindName};
use sashimi_formats::native::{save_history, save_score, save_score_versioned, unpack};

fn song(n: u32) -> String {
    format!(r#"{{"title":"v{n}","artist":"","bars":[],"tracks":[]}}"#)
}
/// A revision the application calls `app-{n}`, holding the state `song(n)`.
fn rev(kind: KindName, n: u32, at: i64) -> Incoming {
    Incoming {
        id: Some(format!("app-{n}")), kind, name: None, description: None, important: false, offline_pinned: false, session_ms: None, email: None,
        author: "Ada".into(), at, state: song(n),
    }
}
fn dir(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-persist-{}-{}", name, std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}
fn ids(v: &[Option<String>]) -> Vec<String> {
    v.iter().map(|i| i.clone().expect("a revision that was kept")).collect()
}

#[test]
fn sync_adds_what_is_new_in_order_and_reports_an_id_for_each() {
    let mut h = History::empty(false);
    let out = h.sync_with(&[rev(KindName::Automatic, 1, 1000), rev(KindName::Safety, 2, 2000)], 10).unwrap();
    let got = ids(&out);
    assert_eq!(got.len(), 2);
    assert_eq!(h.entries().iter().map(|e| e.id.clone()).collect::<Vec<_>>(), got);
    assert_eq!(h.entries()[1].kind, KindName::Safety);
    assert_eq!((h.entries()[0].author.as_str(), h.entries()[0].at), ("Ada", 1000));
    h.verify().unwrap();
}

#[test]
fn a_revision_already_in_the_history_is_kept_and_only_its_labels_change() {
    let mut h = History::empty(false);
    let first = ids(&h.sync_with(&[rev(KindName::Named, 1, 1000)], 10).unwrap());
    let pack_before = h.pack.clone();
    let mut again = rev(KindName::Named, 1, 1000);
    again.name = Some("Release".into());
    again.description = Some("The one we sent".into());
    again.important = true;
    again.offline_pinned = true;
    let out = h.sync_with(&[again, rev(KindName::Automatic, 2, 2000)], 20).unwrap();
    assert_eq!(out[0].as_deref(), Some(first[0].as_str()), "the id of a kept revision does not change");
    let e = &h.entries()[0];
    assert_eq!((e.name.as_deref(), e.description.as_deref(), e.important, e.offline_pinned), (Some("Release"), Some("The one we sent"), true, true));
    assert_eq!(h.entries().len(), 2);
    assert_ne!(h.pack, pack_before);
    h.verify().unwrap();
}

#[test]
fn an_application_id_the_history_does_not_know_makes_a_new_revision_that_remembers_it() {
    let mut h = History::empty(false);
    let out = h.sync_with(&[rev(KindName::Automatic, 1, 1)], 1).unwrap();
    assert_eq!(h.entries().len(), 1);
    assert_eq!(h.entries()[0].app_id.as_deref(), Some("app-1"));
    assert_ne!(out[0].as_deref(), Some("app-1"), "the commit id is the document's own");
}

#[test]
fn a_state_equal_to_the_head_makes_nothing_unless_it_is_a_named_milestone() {
    let mut h = History::empty(false);
    h.sync_with(&[rev(KindName::Automatic, 1, 1)], 1).unwrap();
    let mut same = rev(KindName::Automatic, 1, 2);
    same.id = Some("app-1b".into());
    let out = h.sync_with(&[same], 2).unwrap();
    assert_eq!(out, vec![None]);
    assert_eq!(h.entries().len(), 1);
    // a named milestone on the same state is a revision of its own: it is what the musician asked for
    let mut milestone = rev(KindName::Named, 1, 3);
    milestone.id = Some("app-1c".into());
    let named = h.sync_with(&[milestone], 3).unwrap();
    assert!(named[0].is_some());
    assert_eq!(h.entries().len(), 2);
    h.verify().unwrap();
}

#[test]
fn a_technical_kind_is_not_a_musical_revision_and_changes_nothing() {
    let mut h = History::empty(false);
    h.sync_with(&[rev(KindName::Automatic, 1, 1)], 1).unwrap();
    let before = h.clone();
    assert!(h.sync_with(&[rev(KindName::Technical, 2, 2)], 2).is_err());
    assert_eq!(h, before);
}

#[test]
fn a_failure_part_way_leaves_the_history_as_it_was() {
    let mut h = History::empty(false);
    h.sync_with(&[rev(KindName::Automatic, 1, 1)], 1).unwrap();
    let before = h.clone();
    let mut bad = rev(KindName::Automatic, 3, 3);
    bad.author = "x".repeat(5000);
    assert!(h.sync_with(&[rev(KindName::Automatic, 2, 2), bad], 2).is_err());
    assert_eq!(h, before, "the first new revision stayed after the second was refused");
}

#[test]
fn export_lists_the_musical_revisions_oldest_first_with_their_states() {
    let mut h = History::empty(false);
    let mut one = rev(KindName::Named, 1, 1000);
    one.name = Some("First".into());
    one.session_ms = Some(60_000);
    one.email = Some("ada@example.org".into());
    h.sync_with(&[one, rev(KindName::Automatic, 2, 2000)], 5).unwrap();
    h.commit_technical("comment-only", "Bea", 3000, b"{}", 6).unwrap();
    let out = h.export().unwrap();
    assert_eq!(out.len(), 2, "the technical record is not part of the list the app reads");
    assert_eq!(out[0].state.as_deref(), Some(song(1).as_str()));
    assert_eq!(out[1].state.as_deref(), Some(song(2).as_str()));
    assert_eq!((out[0].entry.name.as_deref(), out[0].entry.session_ms, out[0].entry.email.as_deref()), (Some("First"), Some(60_000), Some("ada@example.org")));
    assert!(out.iter().all(|e| e.entry.category == Category::Musical));
}

#[test]
fn export_gives_no_state_for_a_revision_that_lives_only_on_the_remote() {
    let mut h = History::empty(true);
    let got = ids(&h.sync_with(&(1..=8).map(|n| rev(KindName::Automatic, n, n as i64)).collect::<Vec<_>>(), 1).unwrap());
    for id in &got {
        h.mark_synced(id);
    }
    h.compact(&Default::default(), &[]).unwrap();
    let out = h.export().unwrap();
    assert_eq!(out.len(), 8);
    assert!(out[0].state.is_none() && !out[0].entry.local);
    assert!(out[7].state.is_some() && out[7].entry.local);
}

#[test]
fn opening_refuses_labels_that_are_far_too_long() {
    let mut h = History::empty(false);
    h.sync_with(&[rev(KindName::Automatic, 1, 1)], 1).unwrap();
    for set in [
        |h: &mut History| h.meta.entries[0].author = "x".repeat(5000),
        |h: &mut History| h.meta.entries[0].name = Some("x".repeat(5000)),
        |h: &mut History| h.meta.entries[0].description = Some("x".repeat(70_000)),
        |h: &mut History| h.meta.entries[0].email = Some("x".repeat(5000)),
        |h: &mut History| h.meta.entries[0].app_id = Some("x".repeat(129)),
    ] {
        let mut bad = h.clone();
        set(&mut bad);
        assert!(History::from_parts(bad.meta.clone(), bad.pack.clone()).is_err());
    }
    History::from_parts(h.meta.clone(), h.pack.clone()).unwrap();
}

#[test]
fn a_label_change_on_a_known_revision_is_refused_when_too_long_and_changes_nothing() {
    let mut h = History::empty(false);
    h.sync_with(&[rev(KindName::Automatic, 1, 1)], 1).unwrap();
    let before = h.entries().to_vec();
    let mut renamed = rev(KindName::Named, 1, 1);
    renamed.name = Some("x".repeat(4097));
    assert!(h.sync_with(&[renamed], 2).is_err());
    assert_eq!(h.entries(), &before[..]);
    let mut ok = rev(KindName::Named, 1, 1);
    ok.name = Some("x".repeat(4096));
    h.sync_with(&[ok], 2).unwrap();
    assert_eq!(h.entries()[0].name.as_deref().map(str::len), Some(4096));
}

#[test]
fn the_application_reads_an_exported_revision_by_these_names() {
    let mut h = History::empty(false);
    h.sync_with(&[rev(KindName::Named, 1, 1)], 1).unwrap();
    let v = serde_json::to_value(h.export().unwrap()).unwrap();
    let mut keys: Vec<&str> = v[0].as_object().unwrap().keys().map(String::as_str).collect();
    keys.sort();
    assert_eq!(keys, ["appId", "at", "author", "category", "description", "email", "id", "important", "kind", "local", "name", "offlinePinned", "sessionMs", "state", "stateHash", "synced", "technical"]);
    assert_eq!(v[0]["kind"], "named");
    assert_eq!(v[0]["category"], "musical");
    let incoming: Incoming = serde_json::from_value(serde_json::json!({
        "id": "x", "kind": "safety", "name": null, "description": null, "important": false, "offlinePinned": false, "sessionMs": null, "email": null, "author": "A", "at": 1, "state": "{}"
    })).unwrap();
    assert_eq!(incoming.kind, KindName::Safety);
}

#[test]
fn a_history_with_two_entries_for_one_revision_or_one_application_id_is_refused() {
    let mut h = History::empty(false);
    h.sync_with(&[rev(KindName::Automatic, 1, 1), rev(KindName::Automatic, 2, 2)], 1).unwrap();
    let mut same_id = h.clone();
    same_id.meta.entries.push(same_id.meta.entries[0].clone());
    assert!(History::from_parts(same_id.meta.clone(), same_id.pack.clone()).is_err());
    let mut same_app = h.clone();
    same_app.meta.entries[1].app_id = same_app.meta.entries[0].app_id.clone();
    assert!(History::from_parts(same_app.meta.clone(), same_app.pack.clone()).is_err());
    History::from_parts(h.meta.clone(), h.pack.clone()).unwrap();
}

#[test]
fn what_one_open_asks_the_application_to_hold_is_bounded() {
    // many milestones may share one picture: each is one entry, and the picture is copied into every export
    let mut h = History::empty(false);
    let state = format!(r#"{{"title":"{}","artist":"","bars":[],"tracks":[]}}"#, "x".repeat(1000));
    let items: Vec<Incoming> = (1..=5).map(|n| Incoming { state: state.clone(), ..rev(KindName::Named, n, n as i64) }).collect();
    h.sync_with(&items, 1).unwrap();
    assert_eq!(h.entries().len(), 5);
    assert!(h.export_within(5 * state.len()).is_ok());
    assert!(h.export_within(5 * state.len() - 1).is_err());
    assert!(h.export().is_ok());
}

#[test]
fn opening_a_file_whose_history_does_not_check_out_is_refused() {
    let d = dir("verify");
    let path = d.join("a.score");
    save_score_versioned(&path, None, &song(2), &[], None, &[rev(KindName::Automatic, 1, 1000)]).unwrap();
    let mut doc = unpack(&std::fs::read(&path).unwrap()).unwrap();
    // the entry now claims another state than the one its commit holds
    doc.history.as_mut().unwrap().meta.entries[0].state_hash = "00".repeat(32);
    let bytes = sashimi_formats::native::pack(&doc).unwrap();
    assert!(sashimi_formats::read(&bytes).is_err());
}

// ---- the file ----

#[test]
fn a_new_document_saved_with_revisions_has_them_when_opened_again() {
    let d = dir("new");
    let path = d.join("a.score");
    let (saved, out) = save_score_versioned(&path, None, &song(2), &[], None, &[rev(KindName::Automatic, 1, 1000), rev(KindName::Named, 2, 2000)]).unwrap();
    let got = ids(&out);
    let doc = unpack(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(doc.id, saved.identity);
    assert_eq!(doc.current, song(2));
    let h = doc.history.unwrap();
    h.verify().unwrap();
    assert_eq!(h.entries().iter().map(|e| e.id.clone()).collect::<Vec<_>>(), got);
    assert_eq!(h.state_of(&got[0]).unwrap(), song(1));
}

#[test]
fn a_second_save_keeps_the_revisions_of_the_first_and_adds_the_new_ones() {
    let d = dir("second");
    let path = d.join("a.score");
    let (s1, out1) = save_score_versioned(&path, None, &song(1), &[], None, &[rev(KindName::Automatic, 1, 1000)]).unwrap();
    let first = ids(&out1);
    let (_, out2) = save_score_versioned(&path, Some(&s1.identity), &song(2), &[], Some(s1.fingerprint), &[rev(KindName::Automatic, 1, 1000), rev(KindName::Automatic, 2, 2000)]).unwrap();
    let both = ids(&out2);
    assert_eq!(both[0], first[0]);
    let h = unpack(&std::fs::read(&path).unwrap()).unwrap().history.unwrap();
    assert_eq!(h.entries().len(), 2);
    assert_eq!(h.state_of(&first[0]).unwrap(), song(1));
}

#[test]
fn an_ordinary_save_without_revisions_keeps_the_history_that_is_in_the_file() {
    let d = dir("keep");
    let path = d.join("a.score");
    let (s1, _) = save_score_versioned(&path, None, &song(1), &[], None, &[rev(KindName::Automatic, 1, 1000)]).unwrap();
    save_score(&path, Some(&s1.identity), &song(2), &[], Some(s1.fingerprint)).unwrap();
    let doc = unpack(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(doc.current, song(2));
    assert_eq!(doc.history.unwrap().entries().len(), 1);
}

#[test]
fn saving_applies_the_four_revision_window_and_reports_what_it_dropped() {
    let d = dir("window");
    let path = d.join("a.score");
    let revs: Vec<Incoming> = (1..=8).map(|n| rev(KindName::Automatic, n, n as i64)).collect();
    let (_, out) = save_score_versioned(&path, None, &song(8), &[], None, &revs).unwrap();
    assert_eq!(out.iter().filter(|i| i.is_none()).count(), 3, "{out:?}");
    assert!(out[..3].iter().all(Option::is_none), "the oldest are the ones dropped");
    let h = unpack(&std::fs::read(&path).unwrap()).unwrap().history.unwrap();
    assert_eq!(h.entries().len(), 5);
    h.verify().unwrap();
}

#[test]
fn a_named_revision_survives_the_window() {
    let d = dir("named");
    let path = d.join("a.score");
    let mut revs: Vec<Incoming> = (1..=8).map(|n| rev(KindName::Automatic, n, n as i64)).collect();
    revs[0].kind = KindName::Named;
    revs[0].name = Some("Demo".into());
    let (_, out) = save_score_versioned(&path, None, &song(8), &[], None, &revs).unwrap();
    assert!(out[0].is_some(), "a named revision without a remote is never dropped");
    assert_eq!(out.iter().filter(|i| i.is_none()).count(), 2);
}

#[test]
fn a_new_document_cannot_replace_a_file_that_has_a_history() {
    let d = dir("refuse");
    let path = d.join("a.score");
    save_score_versioned(&path, None, &song(1), &[], None, &[rev(KindName::Automatic, 1, 1)]).unwrap();
    assert!(save_score_versioned(&path, None, &song(2), &[], None, &[rev(KindName::Automatic, 2, 2)]).is_err());
    assert!(unpack(&std::fs::read(&path).unwrap()).unwrap().history.is_some());
}

#[test]
fn writing_only_the_history_leaves_the_music_of_the_file_as_it_was() {
    let d = dir("only");
    let path = d.join("a.score");
    let (s1, out1) = save_score_versioned(&path, None, &song(1), &[], None, &[rev(KindName::Automatic, 1, 1000)]).unwrap();
    let first = ids(&out1);
    let (fp, out2) = save_history(&path, &[rev(KindName::Automatic, 1, 1000), rev(KindName::Automatic, 2, 2000)], Some(s1.fingerprint)).unwrap();
    assert_eq!(ids(&out2).len(), 2);
    assert_eq!(ids(&out2)[0], first[0], "the known revision keeps its git id");
    let bytes = std::fs::read(&path).unwrap();
    assert_eq!(fingerprint(&bytes), fp, "the fingerprint given back is the file's");
    let doc = unpack(&bytes).unwrap();
    assert_eq!((doc.current.as_str(), doc.id.as_str()), (song(1).as_str(), s1.identity.as_str()));
    assert_eq!(doc.history.unwrap().entries().len(), 2);
}

#[test]
fn writing_only_the_history_turns_versioning_on_for_a_file_that_had_none() {
    let d = dir("enable");
    let path = d.join("a.score");
    let s1 = save_score(&path, None, &song(1), &[], None).unwrap();
    assert!(unpack(&std::fs::read(&path).unwrap()).unwrap().history.is_none());
    save_history(&path, &[rev(KindName::Automatic, 1, 1)], Some(s1.fingerprint)).unwrap();
    assert!(unpack(&std::fs::read(&path).unwrap()).unwrap().history.is_some());
}

#[test]
fn writing_only_the_history_never_replaces_a_file_that_changed_since_it_was_read() {
    let d = dir("changed");
    let path = d.join("a.score");
    let s1 = save_score(&path, None, &song(1), &[], None).unwrap();
    save_score(&path, Some(&s1.identity), &song(2), &[], Some(s1.fingerprint)).unwrap(); // someone else wrote it
    let r = save_history(&path, &[rev(KindName::Automatic, 1, 1)], Some(s1.fingerprint));
    assert!(matches!(r, Err(WriteError::DestinationChanged)));
    assert!(unpack(&std::fs::read(&path).unwrap()).unwrap().history.is_none());
}

#[test]
fn writing_only_the_history_of_a_file_that_is_not_there_is_refused() {
    let d = dir("missing");
    assert!(save_history(&d.join("nope.score"), &[rev(KindName::Automatic, 1, 1)], None).is_err());
}

#[test]
fn opening_a_versioned_file_gives_the_application_its_revisions() {
    let d = dir("read");
    let path = d.join("a.score");
    let mut one = rev(KindName::Named, 1, 1000);
    one.name = Some("First".into());
    save_score_versioned(&path, None, &song(2), &[], None, &[one, rev(KindName::Automatic, 2, 2000)]).unwrap();
    let loaded = sashimi_formats::read(&std::fs::read(&path).unwrap()).unwrap();
    let h = loaded.history.expect("a versioned file has a history");
    assert_eq!(h.len(), 2);
    assert_eq!((h[0].entry.name.as_deref(), h[0].state.as_deref()), (Some("First"), Some(song(1).as_str())));
    let json = serde_json::to_value(&h[0]).unwrap();
    assert_eq!((json["kind"].as_str(), json["offlinePinned"].as_bool(), json["state"].as_str()), (Some("named"), Some(false), Some(song(1).as_str())));
}

#[test]
fn opening_an_unversioned_file_gives_no_history() {
    let d = dir("read-none");
    let path = d.join("a.score");
    save_score(&path, None, &song(1), &[], None).unwrap();
    assert!(sashimi_formats::read(&std::fs::read(&path).unwrap()).unwrap().history.is_none());
}
