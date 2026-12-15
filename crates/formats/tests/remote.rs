use sashimi_formats::history::{History, Kind, is_synchronized};
use sashimi_formats::native::NativeDoc;
use sashimi_formats::remote::{CredentialRef, FetchTrigger, Incoming, Remote, RemoteConfig, Visibility, fetch, push_confirmed};
use std::cell::RefCell;
use std::io;
use std::rc::Rc;

fn cred() -> CredentialRef {
    CredentialRef { service: "sashimi".into(), account: "autore@esempio".into() }
}
fn versioned() -> NativeDoc {
    let mut d = NativeDoc::new("doc-1", r#"{"title":"Brano","artist":"","bars":[],"tracks":[]}"#);
    d.history = Some(History::empty(true));
    d.commit(Kind::Automatic).unwrap();
    d
}

struct Mock {
    calls: Rc<RefCell<Vec<&'static str>>>,
    reference: Option<String>,
    fail: bool,
}
impl Mock {
    fn new() -> (Mock, Rc<RefCell<Vec<&'static str>>>) {
        let calls = Rc::new(RefCell::new(Vec::new()));
        (Mock { calls: calls.clone(), reference: None, fail: false }, calls)
    }
}
impl Remote for Mock {
    fn fetch(&mut self) -> io::Result<Incoming> {
        self.calls.borrow_mut().push("fetch");
        if self.fail {
            return Err(io::Error::other("rete assente"));
        }
        Ok(Incoming { authors: vec!["Lia".into()], revisions: vec!["a".repeat(40)], areas: vec![[0, 3], [1, 4]] })
    }
    fn resolve_ref(&self, _name: &str) -> io::Result<Option<String>> {
        self.calls.borrow_mut().push("resolve_ref");
        if self.fail { Err(io::Error::other("rete assente")) } else { Ok(self.reference.clone()) }
    }
}

#[test]
fn fetch_returns_incoming_and_leaves_document_equal() {
    let doc = versioned();
    let (mut remote, _) = Mock::new();
    let (incoming, after) = fetch(&doc, &mut remote, FetchTrigger::Explicit).unwrap();
    assert_eq!(incoming.authors, ["Lia"]);
    assert_eq!(incoming.areas, [[0, 3], [1, 4]]);
    assert_eq!(after, doc);
}

#[test]
fn apply_is_never_called_by_fetch() {
    // the trait has no way to apply, merge or accept: applying is a separate, manual operation outside this module
    let doc = versioned();
    let (mut remote, calls) = Mock::new();
    fetch(&doc, &mut remote, FetchTrigger::Periodic).unwrap();
    assert_eq!(*calls.borrow(), ["fetch"]);
}

#[test]
fn all_five_triggers_are_accepted() {
    for why in [FetchTrigger::Open, FetchTrigger::Periodic, FetchTrigger::Reconnect, FetchTrigger::BeforePush, FetchTrigger::Explicit] {
        let (mut remote, calls) = Mock::new();
        fetch(&versioned(), &mut remote, why).unwrap();
        assert_eq!(calls.borrow().len(), 1, "{why:?}");
    }
}

#[test]
fn an_unversioned_document_has_no_remote_to_fetch_from() {
    let (mut remote, calls) = Mock::new();
    assert!(fetch(&NativeDoc::new("d", "{}"), &mut remote, FetchTrigger::Open).is_err());
    let mut no_remote = versioned();
    no_remote.history = Some(History::empty(false));
    assert!(fetch(&no_remote, &mut remote, FetchTrigger::Open).is_err());
    assert!(calls.borrow().is_empty());
}

#[test]
fn a_failed_fetch_names_its_trigger_and_changes_nothing() {
    let doc = versioned();
    let (mut remote, _) = Mock::new();
    remote.fail = true;
    let err = fetch(&doc, &mut remote, FetchTrigger::Reconnect).unwrap_err();
    assert!(err.to_string().contains("rete assente") && err.to_string().contains("Reconnect"), "{err}");
}

#[test]
fn config_serialization_has_no_secret_field() {
    let c = RemoteConfig::new("https://git.esempio.it/lia/brano.git", cred()).unwrap();
    let v = serde_json::to_value(&c).unwrap();
    let mut top: Vec<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
    top.sort();
    assert_eq!(top, ["credential", "url", "visibility"]);
    let mut inner: Vec<&str> = v["credential"].as_object().unwrap().keys().map(String::as_str).collect();
    inner.sort();
    assert_eq!(inner, ["account", "service"]);
    assert_eq!(v["visibility"], "private");
}

#[test]
fn non_private_url_scheme_is_rejected() {
    for url in ["http://git.esempio.it/a.git", "file:///home/lia/a.git", "git://git.esempio.it/a.git", "ftp://x/a", "/home/lia/a.git", "", "https://", "https:// spazio/a"] {
        assert!(RemoteConfig::new(url, cred()).is_err(), "{url}");
    }
    for url in ["https://git.esempio.it/a.git", "ssh://git@git.esempio.it/a.git", "git@git.esempio.it:lia/a.git"] {
        assert!(RemoteConfig::new(url, cred()).is_ok(), "{url}");
    }
}

#[test]
fn a_password_in_the_url_is_rejected() {
    assert!(RemoteConfig::new("https://lia:segreto@git.esempio.it/a.git", cred()).is_err());
    assert!(RemoteConfig::new("https://token@git.esempio.it/a.git", cred()).is_err());
}

#[test]
fn a_stored_config_is_checked_again_when_read() {
    let ok = r#"{"url":"https://git.esempio.it/a.git","visibility":"private","credential":{"service":"s","account":"a"}}"#;
    assert!(serde_json::from_str::<RemoteConfig>(ok).is_ok());
    for bad in [
        r#"{"url":"https://git.esempio.it/a.git","visibility":"public","credential":{"service":"s","account":"a"}}"#,
        r#"{"url":"http://git.esempio.it/a.git","visibility":"private","credential":{"service":"s","account":"a"}}"#,
        r#"{"url":"https://git.esempio.it/a.git","visibility":"private","credential":{"service":"s","account":"a"},"token":"x"}"#,
        r#"{"url":"https://git.esempio.it/a.git","visibility":"private","credential":{"service":"","account":"a"}}"#,
    ] {
        assert!(serde_json::from_str::<RemoteConfig>(bad).is_err(), "{bad}");
    }
    let _ = Visibility::Private;
}

#[test]
fn push_counts_as_synchronized_only_when_ref_resolves_to_commit() {
    let commit = "b".repeat(40);
    let (mut remote, _) = Mock::new();
    assert!(!push_confirmed(&remote, "refs/heads/main", &commit).unwrap(), "the reference does not exist");
    remote.reference = Some("c".repeat(40));
    assert!(!push_confirmed(&remote, "refs/heads/main", &commit).unwrap(), "it resolves elsewhere");
    remote.reference = Some(commit.clone());
    assert!(push_confirmed(&remote, "refs/heads/main", &commit).unwrap());
    assert!(is_synchronized(&commit, remote.reference.as_deref()));
    remote.fail = true;
    assert!(push_confirmed(&remote, "refs/heads/main", &commit).is_err(), "an unreachable remote confirms nothing");
}
