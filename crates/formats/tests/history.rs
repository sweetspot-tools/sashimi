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
