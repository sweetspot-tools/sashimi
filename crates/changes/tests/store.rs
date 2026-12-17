use sashimi_changes::store::{
    Category, Protected, RevisionMeta, TechnicalKind, commit_musical, commit_musical_checked, commit_technical, commit_technical_checked, musical_history,
    prunable, prune, prune_checked, technical_payload,
};
use sashimi_formats::history::{History, Kind};

fn song(n: u32) -> Vec<u8> {
    format!("{{\"title\":\"t\",\"n\":{n}}}").into_bytes()
}
fn meta(kind: Kind, author: &str, at: i64) -> RevisionMeta {
    RevisionMeta { kind, name: None, author: author.into(), at }
}
/// `n` musical revisions, oldest first, with their ids.
fn musical(h: &mut History, n: u32) -> Vec<String> {
    (1..=n).map(|i| commit_musical(h, &song(i), &meta(Kind::Automatic, "Ada", i as i64 * 1000), i as u64).unwrap().unwrap()).collect()
}

#[test]
fn technical_commits_are_hidden_from_musical_history() {
    let mut h = History::empty(false);
    let a = commit_musical(&mut h, &song(1), &meta(Kind::Automatic, "Ada", 1000), 1).unwrap().unwrap();
    commit_technical(&mut h, TechnicalKind::CommentOnly, "Bea", 1500, b"{\"c\":1}", 2).unwrap();
    let b = commit_musical(&mut h, &song(2), &meta(Kind::Named, "Ada", 2000), 3).unwrap().unwrap();
    commit_technical(&mut h, TechnicalKind::ReviewDecision, "Ada", 2500, b"{}", 4).unwrap();
    commit_technical(&mut h, TechnicalKind::ProposalState, "Ada", 2600, b"{}", 5).unwrap();
    let shown = musical_history(&h);
    assert_eq!(shown.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), [a.as_str(), b.as_str()]);
    assert!(shown.iter().all(|r| r.category == Category::Musical));
    assert_eq!(shown[1].author, "Ada");
    assert_eq!(shown[1].at, 2000);
    // all five are in the one history, and the whole of it verifies
    assert_eq!(h.entries().len(), 5);
    h.verify().unwrap();
}

#[test]
fn technical_commits_do_not_consume_the_safety_window() {
    let mut h = History::empty(false);
    musical(&mut h, 4);
    for i in 0..10 {
        commit_technical(&mut h, TechnicalKind::CommentOnly, "Bea", 10_000 + i, b"{}", 100 + i as u64).unwrap();
    }
    assert!(prunable(&h, 5, &Protected::default()).is_empty());
    // with more musical revisions than the window, the number of technical ones changes nothing
    let mut g = History::empty(false);
    let ids = musical(&mut g, 7);
    let before = prunable(&g, 2, &Protected::default());
    for i in 0..10 {
        commit_technical(&mut g, TechnicalKind::ReviewDecision, "Bea", 10_000 + i, b"{}", 100 + i as u64).unwrap();
    }
    let after = prunable(&g, 2, &Protected::default());
    assert_eq!(before, after);
    assert_eq!(after, ids[..4]);
    // pruning drops the old musical revisions and never a technical one
    prune(&mut g, 2, &Protected::default()).unwrap();
    assert_eq!(musical_history(&g).len(), 3);
    assert_eq!(g.entries().iter().filter(|e| e.category == Category::Technical).count(), 10);
    g.verify().unwrap();
}

#[test]
fn prunable_never_returns_protected_ids() {
    type Set = fn(&mut Protected, String);
    let classes: [(&str, Set); 5] = [
        ("unpushed", |p, id| p.unpushed.push(id)),
        ("pending_proposals", |p, id| p.pending_proposals.push(id)),
        ("unresolved_conflicts", |p, id| p.unresolved_conflicts.push(id)),
        ("named_without_remote", |p, id| p.named_without_remote.push(id)),
        ("merge_bases", |p, id| p.merge_bases.push(id)),
    ];
    for (name, set) in classes {
        let mut h = History::empty(false);
        let ids = musical(&mut h, 8);
        let mut p = Protected::default();
        set(&mut p, ids[1].clone());
        let gone = prunable(&h, 1, &p);
        assert!(!gone.contains(&ids[1]), "{name}: the protected revision is offered for pruning");
        assert!(gone.contains(&ids[0]) && gone.contains(&ids[2]), "{name}: the unprotected old ones are still prunable");
        prune(&mut h, 1, &p).unwrap();
        assert!(h.entries().iter().any(|e| e.id == ids[1] && e.local), "{name}: the protected revision was dropped by prune");
    }
}

#[test]
fn the_head_and_a_named_revision_without_a_remote_are_never_prunable() {
    let mut h = History::empty(false);
    let ids = musical(&mut h, 3);
    let named = commit_musical(&mut h, &song(9), &RevisionMeta { kind: Kind::Named, name: Some("Release".into()), author: "Ada".into(), at: 9000 }, 9).unwrap().unwrap();
    for i in 10..16 {
        commit_musical(&mut h, &song(i), &meta(Kind::Automatic, "Ada", i as i64 * 1000), i as u64).unwrap();
    }
    let head = musical_history(&h).last().unwrap().id.clone();
    let gone = prunable(&h, 1, &Protected::default());
    assert!(!gone.contains(&named) && !gone.contains(&head));
    assert!(gone.contains(&ids[0]));
}

#[test]
fn commit_is_atomic() {
    let mut h = History::empty(false);
    musical(&mut h, 2);
    let before = h.clone();
    let refused = |_: &History| -> Result<(), String> { Err("verification failed after the tree was written".into()) };
    assert!(commit_technical_checked(&mut h, TechnicalKind::CommentOnly, "Bea", 5000, b"{}", 9, refused).is_err());
    assert_eq!(h, before, "a failed technical commit changed the history");
    assert!(commit_musical_checked(&mut h, &song(7), &meta(Kind::Automatic, "Ada", 6000), 10, refused).is_err());
    assert_eq!(h, before, "a failed musical commit changed the history");
    assert_eq!(musical_history(&h).len(), 2);
}

#[test]
fn identical_state_does_not_create_a_second_musical_revision() {
    let mut h = History::empty(false);
    assert!(commit_musical(&mut h, &song(1), &meta(Kind::Automatic, "Ada", 1000), 1).unwrap().is_some());
    assert!(commit_musical(&mut h, &song(1), &meta(Kind::Automatic, "Ada", 2000), 2).unwrap().is_none());
    // a technical commit in between does not make the same state new again
    commit_technical(&mut h, TechnicalKind::CommentOnly, "Bea", 2500, b"{}", 3).unwrap();
    assert!(commit_musical(&mut h, &song(1), &meta(Kind::Automatic, "Ada", 3000), 4).unwrap().is_none());
    assert_eq!(musical_history(&h).len(), 1);
    assert!(commit_musical(&mut h, &song(2), &meta(Kind::Automatic, "Ada", 4000), 5).unwrap().is_some());
}

#[test]
fn a_technical_commit_keeps_the_musical_state_and_carries_its_payload() {
    let mut h = History::empty(false);
    let a = commit_musical(&mut h, &song(1), &meta(Kind::Automatic, "Ada", 1000), 1).unwrap().unwrap();
    let t = commit_technical(&mut h, TechnicalKind::CommentOnly, "Bea", 1500, b"{\"thread\":\"t1\"}", 2).unwrap();
    assert_eq!(h.state_of(&t).unwrap(), h.state_of(&a).unwrap(), "a technical commit must not change the music");
    assert_eq!(technical_payload(&h, &t).unwrap(), b"{\"thread\":\"t1\"}");
    // a musical revision has no payload to read
    assert!(technical_payload(&h, &a).is_err());
    assert!(technical_payload(&h, "0000000000000000000000000000000000000000").is_err());
    // a technical commit on an empty history is allowed and still verifies
    let mut e = History::empty(false);
    commit_technical(&mut e, TechnicalKind::ProposalState, "Ada", 1, b"{}", 1).unwrap();
    e.verify().unwrap();
    assert!(musical_history(&e).is_empty());
    // the first musical revision after it is new
    assert!(commit_musical(&mut e, &song(1), &meta(Kind::Automatic, "Ada", 2), 2).unwrap().is_some());
}

#[test]
fn categories_and_authors_survive_a_save_and_open() {
    let mut h = History::empty(false);
    musical(&mut h, 2);
    commit_technical(&mut h, TechnicalKind::ReviewDecision, "Bea", 3000, b"{}", 20).unwrap();
    let json = serde_json::to_vec(&h.meta).unwrap();
    let back = History::from_parts(serde_json::from_slice(&json).unwrap(), h.pack.clone()).unwrap();
    back.verify().unwrap();
    assert_eq!(back, h);
    let shown = musical_history(&back);
    assert_eq!(shown.len(), 2);
    assert_eq!(shown[0].author, "Ada");
}

#[test]
fn invalid_input_is_refused_and_changes_nothing() {
    let mut h = History::empty(false);
    musical(&mut h, 1);
    let before = h.clone();
    assert!(commit_musical(&mut h, &[0xff, 0xfe], &meta(Kind::Automatic, "Ada", 1), 1).is_err(), "a state that is not text");
    assert!(commit_technical(&mut h, TechnicalKind::CommentOnly, "Bea", 1, &vec![b'x'; 2 * 1024 * 1024], 1).is_err(), "an oversized payload");
    assert!(commit_musical(&mut h, &song(2), &meta(Kind::Technical, "Ada", 1), 1).is_err(), "a musical revision of the technical kind");
    assert_eq!(h, before);
}

#[test]
fn an_author_cannot_forge_a_trailer() {
    let mut h = History::empty(false);
    let id = commit_technical(&mut h, TechnicalKind::CommentOnly, "Mallory\nSashimi-Category: musical", 1, b"{}", 1).unwrap();
    h.verify().unwrap();
    assert!(musical_history(&h).is_empty(), "{id} became musical through the author name");
    // nor does the commit read, to anyone who opens it alone, as holding a second trailer
    let objects = sashimi_formats::gitpack::decode_pack(&h.pack).unwrap();
    let text = String::from_utf8(objects.get(&id).unwrap().data.clone()).unwrap();
    let trailers: Vec<&str> = text.lines().filter(|l| l.starts_with("Sashimi-")).collect();
    assert_eq!(trailers.len(), 3, "{trailers:?}");
    assert_eq!(trailers.iter().filter(|l| l.starts_with("Sashimi-Category:")).count(), 1);
}

#[test]
fn a_prune_that_does_not_verify_changes_nothing() {
    let mut h = History::empty(false);
    musical(&mut h, 8);
    let before = h.clone();
    assert!(prune_checked(&mut h, 1, &Protected::default(), |_| Err("no".into())).is_err());
    assert_eq!(h, before);
}

#[test]
fn what_is_already_remote_only_is_not_offered_again() {
    let mut h = History::empty(true);
    let ids = musical(&mut h, 8);
    for id in &ids {
        h.mark_synced(id);
    }
    prune(&mut h, 1, &Protected::default()).unwrap();
    assert!(h.entries().iter().any(|e| !e.local), "the old revisions should now be remote-only");
    assert!(prunable(&h, 1, &Protected::default()).is_empty());
}

#[test]
fn asking_for_the_payload_of_a_musical_revision_says_so() {
    let mut h = History::empty(false);
    let a = commit_musical(&mut h, &song(1), &meta(Kind::Automatic, "Ada", 1), 1).unwrap().unwrap();
    let why = technical_payload(&h, &a).unwrap_err().to_string();
    assert!(why.contains("non ha una registrazione tecnica"), "{why}");
}
