use sashimi_formats::fsio::fingerprint;
use sashimi_formats::history::*;
use std::collections::BTreeSet;

fn h(s: &str) -> [u8; 32] {
    fingerprint(s.as_bytes())
}
fn rev(id: &str, kind: Kind, synced: bool) -> Revision {
    Revision { id: id.into(), state_hash: h(id), kind, synced, offline_pinned: false }
}
fn ids(s: &BTreeSet<String>) -> Vec<&str> {
    s.iter().map(String::as_str).collect()
}

#[test]
fn default_window_is_four_preceding() {
    assert_eq!(Window::default().preceding_synchronized, 4);
}

#[test]
fn clean_close_creates_one_automatic_revision_for_many_saves() {
    // many saves leave no trace in history: only the close decides, and it decides once
    let head = rev("r1", Kind::Automatic, true);
    assert_eq!(on_clean_close(Some(&head), h("after many saves"), true), Some(Kind::Automatic));
    assert_eq!(on_clean_close(None, h("first"), true), Some(Kind::Automatic));
}

#[test]
fn unchanged_composition_creates_none() {
    let head = rev("r1", Kind::Automatic, true);
    assert_eq!(on_clean_close(Some(&head), h("something else"), false), None);
    assert_eq!(on_clean_close(None, h("first"), false), None);
}

#[test]
fn identical_state_never_duplicates() {
    let head = rev("r1", Kind::Automatic, true);
    assert_eq!(on_clean_close(Some(&head), head.state_hash, true), None, "changed and then undone back to the head");
    assert_eq!(on_recovered_save(Some(&head), head.state_hash), None);
}

#[test]
fn safety_revision_before_remote_apply_restore_convert() {
    for op in [Op::ApplyRemote, Op::Restore, Op::Convert, Op::ReplaceSubstantial] {
        assert!(safety_required(op), "{op:?}");
    }
}

#[test]
fn recovered_revision_is_marked_recovered() {
    let head = rev("r1", Kind::Automatic, true);
    assert_eq!(on_recovered_save(Some(&head), h("recovered work")), Some(Kind::Recovered));
    assert_eq!(on_recovered_save(None, h("recovered work")), Some(Kind::Recovered));
}

#[test]
fn fetch_or_unconfirmed_push_is_not_synchronized() {
    assert!(!is_synchronized("a", None), "fetched or pushed without confirmation");
    assert!(!is_synchronized("a", Some("b")), "the remote reference resolves elsewhere");
    assert!(is_synchronized("a", Some("a")));
}

#[test]
fn window_keeps_current_plus_four_preceding_synchronized() {
    let revs: Vec<Revision> = (1..=8).map(|i| rev(&format!("r{i}"), Kind::Automatic, true)).collect();
    let keep = retained(&revs, &Window::default(), true, &[]);
    assert_eq!(ids(&keep), ["r4", "r5", "r6", "r7", "r8"]);
}

#[test]
fn the_window_can_be_configured() {
    let revs: Vec<Revision> = (1..=8).map(|i| rev(&format!("r{i}"), Kind::Automatic, true)).collect();
    let keep = retained(&revs, &Window { preceding_synchronized: 1 }, true, &[]);
    assert_eq!(ids(&keep), ["r7", "r8"]);
}

#[test]
fn unpushed_revisions_do_not_use_up_the_window() {
    let mut revs: Vec<Revision> = (1..=6).map(|i| rev(&format!("r{i}"), Kind::Automatic, true)).collect();
    revs.push(rev("r7", Kind::Automatic, false));
    revs.push(rev("r8", Kind::Automatic, false));
    let keep = retained(&revs, &Window::default(), true, &[]);
    assert_eq!(ids(&keep), ["r3", "r4", "r5", "r6", "r7", "r8"]);
}

#[test]
fn unpushed_branch_tips_and_merge_data_always_retained() {
    let revs: Vec<Revision> = (1..=8).map(|i| rev(&format!("r{i}"), Kind::Automatic, true)).collect();
    let keep = retained(&revs, &Window::default(), true, &["r1".into(), "r2".into()]);
    assert_eq!(ids(&keep), ["r1", "r2", "r4", "r5", "r6", "r7", "r8"]);
    let unpushed: Vec<Revision> = (1..=8).map(|i| rev(&format!("r{i}"), Kind::Automatic, i > 6)).collect();
    let keep = retained(&unpushed, &Window::default(), true, &[]);
    assert!(["r1", "r2", "r3", "r4", "r5", "r6"].iter().all(|i| keep.contains(*i)), "everything not on the remote stays");
}

#[test]
fn named_revision_without_remote_retained() {
    let revs = vec![rev("n1", Kind::Named, false), rev("r1", Kind::Automatic, false), rev("r2", Kind::Automatic, false)];
    let keep = retained(&revs, &Window { preceding_synchronized: 0 }, false, &[]);
    assert!(keep.contains("n1"));
    let synced_named = vec![rev("n1", Kind::Named, true), rev("r1", Kind::Automatic, true)];
    let keep = retained(&synced_named, &Window::default(), false, &[]);
    assert!(keep.contains("n1"), "no remote to recover it from: synced or not, it stays");
}

#[test]
fn synced_named_may_be_remote_only_when_remote_exists() {
    let mut revs = vec![rev("n1", Kind::Named, true)];
    revs.extend((1..=3).map(|i| rev(&format!("r{i}"), Kind::Automatic, true)));
    let keep = retained(&revs, &Window::default(), true, &[]);
    assert!(!keep.contains("n1"));
}

#[test]
fn offline_pinned_always_retained() {
    let mut revs: Vec<Revision> = (1..=8).map(|i| rev(&format!("r{i}"), Kind::Automatic, true)).collect();
    revs[0].offline_pinned = true;
    let mut named = rev("n1", Kind::Named, true);
    named.offline_pinned = true;
    revs.insert(1, named);
    let keep = retained(&revs, &Window::default(), true, &[]);
    assert!(keep.contains("r1") && keep.contains("n1"));
}

#[test]
fn without_a_remote_the_window_counts_automatic_revisions_by_recency() {
    let revs: Vec<Revision> = (1..=8).map(|i| rev(&format!("r{i}"), Kind::Automatic, false)).collect();
    let keep = retained(&revs, &Window::default(), false, &[]);
    assert_eq!(ids(&keep), ["r4", "r5", "r6", "r7", "r8"]);
}

#[test]
fn technical_revisions_never_use_up_the_window_and_are_always_kept() {
    // four preceding synchronized revisions plus the head: technical ones in between must not push any of them out
    let mut revs = vec![];
    for i in 0..5 {
        revs.push(rev(&format!("m{i}"), Kind::Automatic, true));
        revs.push(rev(&format!("t{i}"), Kind::Technical, true));
    }
    revs.push(rev("head", Kind::Automatic, true));
    revs.push(rev("t-last", Kind::Technical, true));
    let keep = retained(&revs, &Window::default(), true, &[]);
    // the head is the last musical revision, the newest four before it stay, the oldest musical one goes, every technical one stays
    assert_eq!(ids(&keep), ["head", "m1", "m2", "m3", "m4", "t-last", "t0", "t1", "t2", "t3", "t4"]);
}

#[test]
fn a_history_made_only_of_technical_revisions_keeps_them_all() {
    let revs = vec![rev("t1", Kind::Technical, false), rev("t2", Kind::Technical, false)];
    assert_eq!(ids(&retained(&revs, &Window::default(), false, &[])), ["t1", "t2"]);
}

#[test]
fn an_entry_written_before_categories_existed_reads_as_musical() {
    let old = r#"{"id":"0000000000000000000000000000000000000001","kind":"automatic","stateHash":"00","synced":false,"offlinePinned":false,"local":true,"name":null}"#;
    let e: Entry = serde_json::from_str(old).unwrap();
    assert_eq!((e.category, e.author.as_str(), e.at, e.technical), (Category::Musical, "", 0, None));
}

#[test]
fn verify_checks_that_a_technical_entry_has_its_payload() {
    let mut hist = History::empty(false);
    hist.commit_state("{\"n\":1}", Kind::Automatic, None, 1).unwrap();
    hist.commit_technical("comment-only", "Bea", 5, b"{}", 2).unwrap();
    hist.verify().unwrap();
    // a musical commit relabelled as technical has no payload to read
    let mut bad = hist.clone();
    bad.meta.entries[0].category = Category::Technical;
    assert!(bad.verify().is_err());
    // a technical commit relabelled as musical is a payload nobody reads, and says it holds music it does not own
    let mut also = hist.clone();
    also.meta.entries[1].category = Category::Musical;
    assert!(also.verify().is_err());
}

#[test]
fn a_technical_revision_names_what_it_records_in_plain_words() {
    let mut hist = History::empty(false);
    for bad in ["", "Comment", "comment only", "comment_only", "comment-only\n", &"x".repeat(33)] {
        assert!(hist.commit_technical(bad, "Bea", 1, b"{}", 1).is_err(), "{bad:?}");
    }
    assert!(hist.commit_technical(&"x".repeat(32), "Bea", 1, b"{}", 1).is_ok());
    assert!(hist.commit_technical("review-decision", "Bea", 1, &vec![b'x'; MAX_TECHNICAL_BYTES], 1).is_ok());
    assert!(hist.commit_technical("review-decision", "Bea", 1, &vec![b'x'; MAX_TECHNICAL_BYTES + 1], 1).is_err());
    assert_eq!(hist.entries().len(), 2);
}

#[test]
fn a_technical_revision_refuses_an_author_that_would_not_read_back() {
    let mut hist = History::empty(false);
    assert!(hist.commit_technical("comment-only", &"a".repeat(4097), 1, b"{}", 1).is_err());
    assert!(hist.commit_technical("comment-only", &"a".repeat(4096), 1, b"{}", 1).is_ok());
    assert_eq!(hist.entries().len(), 1);
}

#[test]
fn verify_refuses_a_technical_entry_whose_payload_object_is_missing() {
    use sashimi_formats::gitpack;
    let mut hist = History::empty(false);
    hist.commit_state("{\"n\":1}", Kind::Automatic, None, 1).unwrap();
    let t = hist.commit_technical("comment-only", "Bea", 5, b"{\"only-here\":true}", 2).unwrap();
    hist.verify().unwrap();
    let mut objects = gitpack::decode_pack(&hist.pack).unwrap();
    let payload = objects.iter().find(|(_, o)| o.data == b"{\"only-here\":true}").map(|(id, _)| id.clone()).unwrap();
    objects.remove(&payload);
    hist.pack = gitpack::encode_pack(&objects).unwrap();
    hist.meta.pack_sha256 = sashimi_formats::fsio::to_hex(&fingerprint(&hist.pack));
    assert!(hist.verify().is_err(), "{t}");
}

#[test]
fn a_tree_of_files_must_be_in_name_order() {
    let id = "0123456789abcdef0123456789abcdef01234567";
    assert!(sashimi_formats::gitpack::tree_of(&[("a", id), ("b", id)]).is_ok());
    assert!(sashimi_formats::gitpack::tree_of(&[("b", id), ("a", id)]).is_err());
    assert!(sashimi_formats::gitpack::tree_of(&[("a", id), ("a", id)]).is_err());
}
