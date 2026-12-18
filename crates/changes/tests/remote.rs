use sashimi_changes::remote::{Access, Fetched, Mode, Offer, Relation, Remote, RemoteError, Role, Target, fetch, publish_primary, publish_proposal};
use sashimi_changes::store::{RevisionMeta, TechnicalKind, commit_musical, commit_technical};
use sashimi_formats::history::{History, Kind};
use std::collections::BTreeMap;

fn song(n: u32) -> Vec<u8> {
    format!("{{\"title\":\"t\",\"n\":{n}}}").into_bytes()
}
fn meta(at: i64) -> RevisionMeta {
    RevisionMeta { kind: Kind::Automatic, name: None, author: "Ada".into(), at }
}
/// Adds the musical revision `n` and gives its id.
fn add(h: &mut History, n: u32) -> String {
    commit_musical(h, &song(n), &meta(n as i64 * 1000), n as u64).unwrap().unwrap()
}

/// A remote kept in memory. `silent` makes it say Ok to a write and keep nothing, as a server that refuses without telling does.
#[derive(Default)]
struct Fake {
    refs: BTreeMap<String, Offer>,
    silent: bool,
    broken: bool,
    writes: usize,
}
fn key(t: &Target) -> String {
    match t {
        Target::Primary => "primary".into(),
        Target::Proposal(n) => format!("proposal/{n}"),
    }
}
impl Remote for Fake {
    fn read(&self, t: &Target) -> Result<Option<Offer>, RemoteError> {
        Ok(self.refs.get(&key(t)).cloned())
    }
    fn write(&mut self, t: &Target, offer: Offer) -> Result<(), RemoteError> {
        self.writes += 1;
        if self.broken {
            return Err(RemoteError("connection lost".into()));
        }
        if !self.silent {
            self.refs.insert(key(t), offer);
        }
        Ok(())
    }
    fn resolve(&self, t: &Target) -> Result<Option<String>, RemoteError> {
        Ok(self.refs.get(&key(t)).map(|o| o.id.clone()))
    }
}
fn tree_id(pack: &[u8]) -> String {
    use sashimi_formats::gitpack::{ObjKind, decode_pack};
    decode_pack(pack).unwrap().into_iter().find(|(_, o)| o.kind == ObjKind::Tree).unwrap().0
}
fn offer_of(h: &History, id: &str) -> Offer {
    Offer { id: id.into(), pack: h.pack_of(id).unwrap() }
}
const OWNER: Access = Access { role: Role::Owner, mode: Mode::ReviewRequired, reviewer: false };
fn access(role: Role, mode: Mode) -> Access {
    Access { role, mode, reviewer: false }
}
fn reviewer(role: Role, mode: Mode) -> Access {
    Access { role, mode, reviewer: true }
}
fn refused(e: RemoteError, word: &str) {
    assert!(e.0.to_lowercase().contains(word), "{e:?} should mention {word:?}");
}

// ---- fetch ----

#[test]
fn fetch_does_not_modify_working_state() {
    let mut local = History::empty(true);
    add(&mut local, 1);
    let mut theirs = local.clone();
    let p = add(&mut theirs, 2);
    let mut remote = Fake::default();
    remote.refs.insert("primary".into(), offer_of(&theirs, &p));
    let (meta_before, pack_before) = (local.meta.clone(), local.pack.clone());
    let out = fetch(&local, &remote).unwrap();
    assert_eq!((local.meta.clone(), local.pack.clone()), (meta_before, pack_before));
    let got: Fetched = out.primary.unwrap();
    assert_eq!(got.id, p);
    assert_eq!(got.state, String::from_utf8(song(2)).unwrap());
    assert_eq!(remote.writes, 0);
}

#[test]
fn fetch_with_nothing_on_the_remote_says_so() {
    let mut local = History::empty(true);
    add(&mut local, 1);
    let out = fetch(&local, &Fake::default()).unwrap();
    assert!(out.primary.is_none());
    assert_eq!(out.relation, Relation::NoPrimary);
}

#[test]
fn fetch_tells_how_the_remote_stands_against_the_local_line() {
    let mut base = History::empty(true);
    let a = add(&mut base, 1);
    // in sync: the remote primary is the local head
    let mut r = Fake::default();
    r.refs.insert("primary".into(), offer_of(&base, &a));
    assert_eq!(fetch(&base, &r).unwrap().relation, Relation::InSync);
    // ahead: local has revisions the remote has not
    let mut ahead = base.clone();
    add(&mut ahead, 2);
    assert_eq!(fetch(&ahead, &r).unwrap().relation, Relation::Ahead);
    // behind: the remote has revisions on top of the local head
    let mut theirs = base.clone();
    let b = add(&mut theirs, 3);
    let mut r2 = Fake::default();
    r2.refs.insert("primary".into(), offer_of(&theirs, &b));
    assert_eq!(fetch(&base, &r2).unwrap().relation, Relation::Behind);
    // divergent: both went on from the same point
    assert_eq!(fetch(&ahead, &r2).unwrap().relation, Relation::Divergent);
    // unrelated: nothing in common is divergent too
    let mut other = History::empty(true);
    let z = add(&mut other, 9);
    let mut r3 = Fake::default();
    r3.refs.insert("primary".into(), offer_of(&other, &z));
    assert_eq!(fetch(&base, &r3).unwrap().relation, Relation::Divergent);
}

#[test]
fn fetch_refuses_what_a_hostile_remote_may_send() {
    let mut local = History::empty(true);
    add(&mut local, 1);
    let mut theirs = local.clone();
    let p = add(&mut theirs, 2);
    let good = offer_of(&theirs, &p);
    for (why, offer) in [
        ("garbage", Offer { id: p.clone(), pack: b"not a pack".to_vec() }),
        ("an id that is not in the pack", Offer { id: "0".repeat(40), pack: good.pack.clone() }),
        ("an id that is not an id", Offer { id: "../../etc/passwd".into(), pack: good.pack.clone() }),
        ("a tip that is a tree", Offer { id: tree_id(&good.pack), pack: good.pack.clone() }),
        ("an empty pack", Offer { id: p.clone(), pack: Vec::new() }),
    ] {
        let mut r = Fake::default();
        r.refs.insert("primary".into(), offer);
        assert!(fetch(&local, &r).is_err(), "{why}");
    }
}

#[test]
fn fetch_refuses_a_tip_that_holds_no_state() {
    // a commit whose tree has no state file
    use sashimi_formats::gitpack::{self, ObjKind, Object, Objects};
    let mut objects = Objects::new();
    let blob = gitpack::insert(&mut objects, Object { kind: ObjKind::Blob, data: b"x".to_vec() });
    let tree = gitpack::insert(&mut objects, gitpack::single_file_tree("other.json", &blob).unwrap());
    let tip = gitpack::insert(&mut objects, gitpack::commit_object(&tree, None, 1, "x"));
    let mut r = Fake::default();
    r.refs.insert("primary".into(), Offer { id: tip, pack: gitpack::encode_pack(&objects).unwrap() });
    let mut local = History::empty(true);
    add(&mut local, 1);
    assert!(fetch(&local, &r).is_err());
}

#[test]
fn fetch_from_a_remote_that_has_a_state_when_the_local_document_has_no_revision_yet_is_behind() {
    let mut theirs = History::empty(true);
    let a = add(&mut theirs, 1);
    let mut r = Fake::default();
    r.refs.insert("primary".into(), offer_of(&theirs, &a));
    assert_eq!(fetch(&History::empty(true), &r).unwrap().relation, Relation::Behind);
}

#[test]
fn behind_is_found_through_more_than_one_revision_of_the_remote() {
    let mut base = History::empty(true);
    add(&mut base, 1);
    let mut theirs = base.clone();
    add(&mut theirs, 2);
    let c = add(&mut theirs, 3);
    let mut r = Fake::default();
    r.refs.insert("primary".into(), offer_of(&theirs, &c));
    assert_eq!(fetch(&base, &r).unwrap().relation, Relation::Behind);
}

#[test]
fn fetch_refuses_a_state_entry_that_is_not_a_blob() {
    use sashimi_formats::gitpack::{self, ObjKind, Object, Objects};
    use sashimi_formats::history::STATE_FILE;
    let mut objects = Objects::new();
    let blob = gitpack::insert(&mut objects, Object { kind: ObjKind::Blob, data: b"x".to_vec() });
    let inner_tree = gitpack::insert(&mut objects, gitpack::single_file_tree("a", &blob).unwrap());
    // a commit is plain text, so reading it as a state would work if the kind were not checked
    let inner = gitpack::insert(&mut objects, gitpack::commit_object(&inner_tree, None, 1, "x"));
    let tree = gitpack::insert(&mut objects, gitpack::single_file_tree(STATE_FILE, &inner).unwrap());
    let tip = gitpack::insert(&mut objects, gitpack::commit_object(&tree, None, 1, "x"));
    let mut r = Fake::default();
    r.refs.insert("primary".into(), Offer { id: tip, pack: gitpack::encode_pack(&objects).unwrap() });
    let mut local = History::empty(true);
    add(&mut local, 1);
    assert!(fetch(&local, &r).is_err());
}

// ---- publish ----

#[test]
fn publish_primary_reports_success_only_when_remote_ref_matches() {
    let mut h = History::empty(true);
    let a = add(&mut h, 1);
    let mut silent = Fake { silent: true, ..Fake::default() };
    let e = publish_primary(&mut h, &mut silent, &a, &OWNER).unwrap_err();
    refused(e, "did not");
    assert!(!h.entries()[0].synced, "an unconfirmed push never makes a revision synchronized");
    let mut good = Fake::default();
    publish_primary(&mut h, &mut good, &a, &OWNER).unwrap();
    assert!(h.entries()[0].synced);
    assert_eq!(good.resolve(&Target::Primary).unwrap(), Some(a));
}

#[test]
fn publish_primary_refuses_when_the_remote_points_somewhere_else() {
    let mut h = History::empty(true);
    let a = add(&mut h, 1);
    let mut other = History::empty(true);
    let z = add(&mut other, 9);
    // a remote that stores some other tip under the ref
    // it has no primary when asked first, and answers with another tip once it was written to
    struct Liar(Offer, std::cell::Cell<usize>);
    impl Remote for Liar {
        fn read(&self, _: &Target) -> Result<Option<Offer>, RemoteError> {
            Ok(None)
        }
        fn write(&mut self, _: &Target, _: Offer) -> Result<(), RemoteError> {
            Ok(())
        }
        fn resolve(&self, _: &Target) -> Result<Option<String>, RemoteError> {
            let asked = self.1.get();
            self.1.set(asked + 1);
            Ok(if asked == 0 { None } else { Some(self.0.id.clone()) })
        }
    }
    let mut liar = Liar(offer_of(&other, &z), std::cell::Cell::new(0));
    assert!(publish_primary(&mut h, &mut liar, &a, &OWNER).is_err());
    assert!(!h.entries()[0].synced);
}

#[test]
fn a_failing_remote_leaves_the_history_as_it_was() {
    let mut h = History::empty(true);
    let a = add(&mut h, 1);
    let before = (h.meta.clone(), h.pack.clone());
    let mut r = Fake { broken: true, ..Fake::default() };
    refused(publish_primary(&mut h, &mut r, &a, &OWNER).unwrap_err(), "connection");
    assert_eq!((h.meta.clone(), h.pack.clone()), before);
}

#[test]
fn comment_role_push_to_primary_is_refused_by_semantic_check_even_when_repo_accepts() {
    let mut h = History::empty(true);
    let a = add(&mut h, 1);
    let mut r = Fake::default();
    let e = publish_primary(&mut h, &mut r, &a, &access(Role::Comment, Mode::Direct)).unwrap_err();
    refused(e, "comment");
    assert_eq!(r.writes, 0, "the remote was never asked");
    assert!(r.refs.is_empty());
    // a record of a comment carries no musical change, and a commenter may publish it on top of the music the remote holds
    publish_primary(&mut h, &mut r, &a, &OWNER).unwrap();
    let t = commit_technical(&mut h, TechnicalKind::CommentOnly, "Bea", 5000, b"{}", 9).unwrap();
    publish_primary(&mut h, &mut r, &t, &access(Role::Comment, Mode::Direct)).unwrap();
    assert_eq!(r.writes, 2);
}

#[test]
fn who_may_publish_to_the_primary_state() {
    for (role, mode, ok) in [
        (Role::View, Mode::Direct, false),
        (Role::Comment, Mode::Direct, false),
        (Role::Edit, Mode::ReviewRequired, false),
        (Role::Edit, Mode::Direct, true),
        (Role::Owner, Mode::ReviewRequired, true),
        (Role::Owner, Mode::Direct, true),
    ] {
        let mut h = History::empty(true);
        let a = add(&mut h, 1);
        let mut r = Fake::default();
        assert_eq!(publish_primary(&mut h, &mut r, &a, &access(role, mode)).is_ok(), ok, "{role:?} in {mode:?}");
        assert_eq!(r.writes, usize::from(ok));
    }
}

#[test]
fn a_designated_reviewer_integrates_in_review_required_and_an_editor_who_is_not_one_does_not() {
    for (who, ok) in [(access(Role::Edit, Mode::ReviewRequired), false), (reviewer(Role::Edit, Mode::ReviewRequired), true), (reviewer(Role::Comment, Mode::ReviewRequired), false), (reviewer(Role::View, Mode::Direct), false)] {
        let mut h = History::empty(true);
        let a = add(&mut h, 1);
        let mut r = Fake::default();
        assert_eq!(publish_primary(&mut h, &mut r, &a, &who).is_ok(), ok, "{who:?}");
    }
}

#[test]
fn an_editor_publishes_the_record_of_a_comment_in_every_mode() {
    for mode in [Mode::ReviewRequired, Mode::Direct] {
        let mut h = History::empty(true);
        add(&mut h, 1);
        let t = commit_technical(&mut h, TechnicalKind::CommentOnly, "Bea", 5000, b"{}", 9).unwrap();
        let mut r = Fake::default();
        publish_primary(&mut h, &mut r, &t, &access(Role::Edit, mode)).unwrap();
        assert_eq!(r.writes, 1);
    }
}

#[test]
fn a_commenter_cannot_carry_unpublished_music_under_a_technical_record() {
    let mut h = History::empty(true);
    let a = add(&mut h, 1);
    let mut r = Fake::default();
    publish_primary(&mut h, &mut r, &a, &OWNER).unwrap();
    // local music the remote has not seen, then a record of a comment on top of it
    add(&mut h, 2);
    let t = commit_technical(&mut h, TechnicalKind::CommentOnly, "Bea", 5000, b"{}", 9).unwrap();
    let writes = r.writes;
    let e = publish_primary(&mut h, &mut r, &t, &access(Role::Comment, Mode::Direct)).unwrap_err();
    refused(e, "music");
    assert_eq!(r.writes, writes, "nothing was written");
    assert_eq!(r.resolve(&Target::Primary).unwrap(), Some(a.clone()));
    // a record on top of what the remote holds is fine
    let mut h2 = History::empty(true);
    let a2 = add(&mut h2, 1);
    let mut r2 = Fake::default();
    publish_primary(&mut h2, &mut r2, &a2, &OWNER).unwrap();
    let t2 = commit_technical(&mut h2, TechnicalKind::CommentOnly, "Bea", 5000, b"{}", 9).unwrap();
    publish_primary(&mut h2, &mut r2, &t2, &access(Role::Comment, Mode::Direct)).unwrap();
}

#[test]
fn a_commenter_cannot_start_the_main_version() {
    let mut h = History::empty(true);
    add(&mut h, 1);
    let t = commit_technical(&mut h, TechnicalKind::CommentOnly, "Bea", 5000, b"{}", 9).unwrap();
    let mut r = Fake::default();
    assert!(publish_primary(&mut h, &mut r, &t, &access(Role::Comment, Mode::Direct)).is_err());
    assert_eq!(r.writes, 0);
}

#[test]
fn a_primary_the_document_does_not_know_is_not_overwritten() {
    // the remote holds a revision of someone else: publishing an old one would erase it
    let mut theirs = History::empty(true);
    add(&mut theirs, 5);
    let z = add(&mut theirs, 6);
    let mut r = Fake::default();
    r.refs.insert("primary".into(), offer_of(&theirs, &z));
    let mut h = History::empty(true);
    let a = add(&mut h, 1);
    refused(publish_primary(&mut h, &mut r, &a, &OWNER).unwrap_err(), "fetch");
    assert_eq!(r.writes, 0);
    assert_eq!(r.resolve(&Target::Primary).unwrap(), Some(z));
}

#[test]
fn an_older_revision_of_the_document_does_not_erase_a_newer_one_on_the_remote() {
    let mut h = History::empty(true);
    let a = add(&mut h, 1);
    let b = add(&mut h, 2);
    let mut r = Fake::default();
    publish_primary(&mut h, &mut r, &b, &OWNER).unwrap();
    let e = publish_primary(&mut h, &mut r, &a, &OWNER).unwrap_err();
    refused(e, "newer");
    assert_eq!(r.resolve(&Target::Primary).unwrap(), Some(b.clone()));
    // the same tip again, and a newer one, are fine
    publish_primary(&mut h, &mut r, &b, &OWNER).unwrap();
    let c = add(&mut h, 3);
    publish_primary(&mut h, &mut r, &c, &OWNER).unwrap();
    assert_eq!(r.resolve(&Target::Primary).unwrap(), Some(c));
}

#[test]
fn publishing_a_revision_that_is_not_here_is_refused() {
    let mut h = History::empty(true);
    add(&mut h, 1);
    let mut r = Fake::default();
    assert!(publish_primary(&mut h, &mut r, &"0".repeat(40), &OWNER).is_err());
    assert_eq!(r.writes, 0);
}

#[test]
fn a_revision_that_is_only_on_the_server_or_unknown_is_not_published_by_either_path() {
    let mut h = History::empty(true);
    let a = add(&mut h, 1);
    h.meta.entries[0].local = false;
    for rev in [a.as_str(), &"0".repeat(40)] {
        let mut r = Fake::default();
        refused(publish_primary(&mut h, &mut r, rev, &OWNER).unwrap_err(), "not in this document");
        refused(publish_proposal(&mut h, &mut r, "p", rev, &OWNER).unwrap_err(), "not in this document");
        assert_eq!(r.writes, 0);
    }
}

#[test]
fn publish_proposal_never_touches_the_primary_state_and_never_marks_synchronized() {
    let mut h = History::empty(true);
    let a = add(&mut h, 1);
    let mut r = Fake::default();
    publish_proposal(&mut h, &mut r, "ada-chorus", &a, &access(Role::Edit, Mode::ReviewRequired)).unwrap();
    assert_eq!(r.resolve(&Target::Proposal("ada-chorus".into())).unwrap(), Some(a));
    assert_eq!(r.resolve(&Target::Primary).unwrap(), None);
    assert!(!h.entries()[0].synced);
}

#[test]
fn who_may_publish_a_proposal_and_under_which_name() {
    for (role, ok) in [(Role::View, false), (Role::Comment, false), (Role::Edit, true), (Role::Owner, true)] {
        let mut h = History::empty(true);
        let a = add(&mut h, 1);
        let mut r = Fake::default();
        assert_eq!(publish_proposal(&mut h, &mut r, "p1", &a, &access(role, Mode::ReviewRequired)).is_ok(), ok, "{role:?}");
    }
    let mut h = History::empty(true);
    let a = add(&mut h, 1);
    for bad in ["", "../x", "a/b", "a b", &"x".repeat(65), "primary/../x"] {
        let mut r = Fake::default();
        assert!(publish_proposal(&mut h, &mut r, bad, &a, &OWNER).is_err(), "{bad:?}");
        assert_eq!(r.writes, 0);
    }
    let mut r = Fake::default();
    publish_proposal(&mut h, &mut r, &"x".repeat(64), &a, &OWNER).unwrap();
}

#[test]
fn what_is_published_can_be_fetched_back_as_it_was() {
    let mut h = History::empty(true);
    add(&mut h, 1);
    let b = add(&mut h, 2);
    let mut r = Fake::default();
    publish_primary(&mut h, &mut r, &b, &OWNER).unwrap();
    let mut other = History::empty(true);
    add(&mut other, 7);
    let out = fetch(&other, &r).unwrap();
    assert_eq!(out.primary.as_ref().map(|f| f.state.as_str()), Some("{\"title\":\"t\",\"n\":2}"));
    assert_eq!(out.primary.unwrap().parents.len(), 1);
}
