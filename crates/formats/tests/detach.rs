use sashimi_formats::detach::{OWNER_DELETE_WARNING, detach_local, owner_delete};
use sashimi_formats::remote::{Incoming, Remote};
use sashimi_formats::history::{History, Kind};
use sashimi_formats::native::{NativeDoc, OpaqueEntry, pack, unpack};
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::rc::Rc;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-detach-{}-{}", name, std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn versioned() -> NativeDoc {
    let mut d = NativeDoc::new("doc-1", r#"{"title":"Brano","artist":"","bars":[],"tracks":[]}"#);
    d.opaque.push(OpaqueEntry { source: "gp5@5.10".into(), track: 0, track_id: None, bar: 0, bar_hash: "h".into(), payload: "AA==".into(), valid: true });
    d.history = Some(History::empty(true));
    d.commit(Kind::Automatic).unwrap();
    d
}

#[derive(Default)]
struct Log {
    calls: Vec<String>,
    backup_seen_at_delete: Option<bool>,
}
struct Mock {
    log: Rc<RefCell<Log>>,
    backup: Option<PathBuf>,
    fail_at: Option<&'static str>,
}
impl Mock {
    fn new(backup: Option<&Path>, fail_at: Option<&'static str>) -> (Mock, Rc<RefCell<Log>>) {
        let log = Rc::new(RefCell::new(Log::default()));
        (Mock { log: log.clone(), backup: backup.map(Path::to_path_buf), fail_at }, log)
    }
    fn step(&mut self, name: &'static str) -> Result<(), String> {
        self.log.borrow_mut().calls.push(name.into());
        if name == "delete_repository" {
            self.log.borrow_mut().backup_seen_at_delete = self.backup.as_ref().map(|b| b.exists());
        }
        if self.fail_at == Some(name) { Err(format!("{name} refused")) } else { Ok(()) }
    }
}
impl Remote for Mock {
    fn fetch(&mut self) -> std::io::Result<Incoming> {
        self.log.borrow_mut().calls.push("fetch".into());
        Ok(Incoming::default())
    }
    fn resolve_ref(&self, _name: &str) -> std::io::Result<Option<String>> {
        Ok(None)
    }
    fn revoke_access(&mut self) -> Result<(), String> {
        self.step("revoke_access")
    }
    fn delete_repository(&mut self) -> Result<(), String> {
        self.step("delete_repository")
    }
}

#[test]
fn detach_assigns_new_identity_and_keeps_current_state() {
    let d = versioned();
    let out = detach_local(&d, None).unwrap();
    assert_ne!(out.id, d.id);
    assert_eq!(out.current, d.current);
    assert_eq!(out.opaque, d.opaque);
    assert!(out.history.is_none());
    assert_eq!(unpack(&pack(&out).unwrap()).unwrap(), out);
}

#[test]
fn detach_does_not_touch_remote_or_others() {
    // detaching takes no remote at all: it cannot reach one. The source document is left exactly as it was.
    let d = versioned();
    let before = pack(&d).unwrap();
    let (_remote, log) = Mock::new(None, None);
    detach_local(&d, None).unwrap();
    assert!(log.borrow().calls.is_empty());
    assert_eq!(pack(&d).unwrap(), before);
}

#[test]
fn detach_can_write_a_backup_of_the_original_first() {
    let dir = dir("detach-backup");
    let backup = dir.join("prima.score");
    let d = versioned();
    detach_local(&d, Some(&backup)).unwrap();
    assert_eq!(unpack(&std::fs::read(&backup).unwrap()).unwrap(), d, "the backup is the document with its history");
}

#[test]
fn owner_delete_removes_remote_revokes_access_then_unversions() {
    let dir = dir("order");
    let backup = dir.join("backup.score");
    let d = versioned();
    let (mut remote, log) = Mock::new(Some(&backup), None);
    let out = owner_delete(&d, &mut remote, &backup).unwrap();
    // access is revoked while the repository still exists; deleting it, the step that cannot be undone, comes last
    assert_eq!(log.borrow().calls, ["revoke_access", "delete_repository"]);
    assert!(out.history.is_none());
    assert_eq!(out.id, d.id, "the owner's copy keeps its identity");
    assert_eq!(out.current, d.current);
}

#[test]
fn backup_is_written_before_destruction() {
    let dir = dir("backup");
    let backup = dir.join("backup.score");
    let d = versioned();
    let (mut remote, log) = Mock::new(Some(&backup), None);
    owner_delete(&d, &mut remote, &backup).unwrap();
    assert_eq!(log.borrow().backup_seen_at_delete, Some(true));
    assert_eq!(unpack(&std::fs::read(&backup).unwrap()).unwrap(), d);
}

#[test]
fn an_existing_backup_name_is_never_replaced() {
    let dir = dir("exists");
    let backup = dir.join("backup.score");
    std::fs::write(&backup, b"precious").unwrap();
    let (mut remote, log) = Mock::new(None, None);
    assert!(owner_delete(&versioned(), &mut remote, &backup).is_err());
    assert!(log.borrow().calls.is_empty(), "nothing is destroyed when the backup cannot be made");
    assert_eq!(std::fs::read(&backup).unwrap(), b"precious");
}

#[test]
fn failure_midway_leaves_original_document() {
    let dir = dir("midway");
    let file = dir.join("doc.score");
    let d = versioned();
    std::fs::write(&file, pack(&d).unwrap()).unwrap();
    let before = std::fs::read(&file).unwrap();
    for step in ["revoke_access", "delete_repository"] {
        let (mut remote, log) = Mock::new(None, Some(step));
        let err = owner_delete(&d, &mut remote, &dir.join(format!("{step}.score"))).unwrap_err();
        assert!(err.contains("refused"), "{err}");
        assert!(log.borrow().calls.last().is_some_and(|c| c == step));
        assert_eq!(std::fs::read(&file).unwrap(), before, "the document file is untouched");
    }
    // a refusal at the first step reaches no later one
    let (mut remote, log) = Mock::new(None, Some("revoke_access"));
    let _ = owner_delete(&d, &mut remote, &dir.join("again.score"));
    assert_eq!(log.borrow().calls, ["revoke_access"]);
}

#[test]
fn reenabling_versioning_starts_unrelated_history() {
    let d = versioned();
    let old_root = d.history.as_ref().unwrap().entries()[0].id.clone();
    let (mut remote, _) = Mock::new(None, None);
    let dir = dir("reenable");
    let mut out = owner_delete(&d, &mut remote, &dir.join("b.score")).unwrap();
    out.history = Some(History::empty(false));
    let new_root = out.commit(Kind::Automatic).unwrap().unwrap();
    assert_ne!(new_root, old_root, "same state, same second, still a different root");
}

#[test]
fn the_warning_says_downloaded_copies_cannot_be_recalled() {
    assert!(OWNER_DELETE_WARNING.contains("già scaricate"));
    assert!(OWNER_DELETE_WARNING.contains("non si possono richiamare"));
}
