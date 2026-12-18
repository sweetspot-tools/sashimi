use sashimi_formats::fsio::{fingerprint, to_hex};
use sashimi_formats::gitpack::{self, ObjKind, Object, Objects};
use sashimi_formats::history::{History, Kind, Window};
use sashimi_formats::native::{NativeDoc, pack, save_score, unpack};
use std::io::{Cursor, Write};

fn song(n: u32) -> String {
    format!(r#"{{"title":"v{n}","artist":"","bars":[],"tracks":[]}}"#)
}
fn versioned(has_remote: bool) -> NativeDoc {
    let mut d = NativeDoc::new("doc-1", song(0));
    d.history = Some(History::empty(has_remote));
    d
}
fn entry_names(bytes: &[u8]) -> Vec<String> {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    (0..z.len()).map(|i| z.by_index(i).unwrap().name().unwrap().into_owned()).collect()
}
fn dir(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-nh-{}-{}", name, std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn unversioned_document_has_no_history_entry() {
    let bytes = pack(&NativeDoc::new("d", song(0))).unwrap();
    assert!(entry_names(&bytes).iter().all(|n| !n.starts_with("history/")));
    assert!(unpack(&bytes).unwrap().history.is_none());
}

#[test]
fn a_versioned_document_round_trips_with_its_history() {
    let mut d = versioned(false);
    let a = d.commit(Kind::Automatic).unwrap().expect("first revision");
    d.current = song(1);
    let b = d.commit(Kind::Named).unwrap().expect("second revision");
    assert_ne!(a, b);
    let back = unpack(&pack(&d).unwrap()).unwrap();
    assert_eq!(back, d);
    let h = back.history.unwrap();
    h.verify().unwrap();
    assert_eq!(h.state_of(&a).unwrap(), song(0));
    assert_eq!(h.state_of(&b).unwrap(), song(1));
}

#[test]
fn identical_state_adds_no_revision() {
    let mut d = versioned(false);
    d.commit(Kind::Automatic).unwrap();
    assert_eq!(d.commit(Kind::Automatic).unwrap(), None);
    assert_eq!(d.history.as_ref().unwrap().entries().len(), 1);
}

#[test]
fn committing_to_an_unversioned_document_is_refused() {
    assert!(NativeDoc::new("d", song(0)).commit(Kind::Automatic).is_err());
}

#[test]
fn packing_is_deterministic() {
    let mut d = versioned(false);
    d.commit(Kind::Automatic).unwrap();
    // the commit time is part of the object, so compare two packs of one document
    assert_eq!(pack(&d).unwrap(), pack(&d).unwrap());
}

#[test]
fn versioned_stays_versioned_on_ordinary_save() {
    let d = dir("ordinary");
    let dest = d.join("a.score");
    let mut doc = versioned(false);
    doc.commit(Kind::Automatic).unwrap();
    std::fs::write(&dest, pack(&doc).unwrap()).unwrap();
    let known = fingerprint(&std::fs::read(&dest).unwrap());
    save_score(&dest, Some("doc-1"), &song(5), &[], Some(known)).unwrap();
    let after = unpack(&std::fs::read(&dest).unwrap()).unwrap();
    assert_eq!(after.current, song(5));
    assert_eq!(after.history, doc.history, "the history is carried over untouched");
}

#[test]
fn another_identity_does_not_inherit_a_history() {
    let d = dir("other");
    let dest = d.join("a.score");
    let mut doc = versioned(false);
    doc.commit(Kind::Automatic).unwrap();
    std::fs::write(&dest, pack(&doc).unwrap()).unwrap();
    let known = fingerprint(&std::fs::read(&dest).unwrap());
    save_score(&dest, Some("doc-2"), &song(5), &[], Some(known)).unwrap();
    assert!(unpack(&std::fs::read(&dest).unwrap()).unwrap().history.is_none());
}

#[test]
fn an_unreadable_history_stops_the_save() {
    let d = dir("unreadable");
    let dest = d.join("a.score");
    let mut doc = versioned(false);
    doc.commit(Kind::Automatic).unwrap();
    let mut bytes = pack(&doc).unwrap();
    // damage inside the stored pack: the seal no longer matches
    let at = bytes.windows(4).position(|w| w == b"PACK").unwrap() + 20;
    bytes[at] ^= 0xff;
    std::fs::write(&dest, &bytes).unwrap();
    let known = fingerprint(&bytes);
    assert!(save_score(&dest, Some("doc-1"), &song(5), &[], Some(known)).is_err());
    assert_eq!(std::fs::read(&dest).unwrap(), bytes, "the file is untouched");
}

#[test]
fn compact_never_drops_unpushed_work_even_above_size_target() {
    let mut d = versioned(true);
    for i in 1..=9 {
        d.current = song(i);
        d.commit(Kind::Automatic).unwrap();
    }
    // nothing was pushed: every revision stays, whatever the window says
    d.compact(&Window { preceding_synchronized: 0 }, &[]).unwrap();
    let h = d.history.as_ref().unwrap();
    assert_eq!(h.entries().len(), 9);
    assert!(h.entries().iter().all(|e| e.local));
    h.verify().unwrap();
}

#[test]
fn compact_keeps_the_window_and_leaves_older_revisions_remote_only() {
    let mut d = versioned(true);
    let mut ids = Vec::new();
    for i in 1..=8 {
        d.current = song(i);
        ids.push(d.commit(Kind::Automatic).unwrap().unwrap());
    }
    for id in &ids[..7] {
        d.history.as_mut().unwrap().mark_synced(id);
    }
    d.compact(&Window::default(), &[]).unwrap();
    let h = d.history.as_ref().unwrap();
    let local: Vec<&str> = h.entries().iter().filter(|e| e.local).map(|e| e.id.as_str()).collect();
    assert_eq!(local, ids[3..].iter().map(String::as_str).collect::<Vec<_>>(), "current plus four preceding");
    assert_eq!(h.entries().len(), 8, "descriptive metadata of the others stays");
    assert!(h.state_of(&ids[0]).is_err(), "remote-only content is not here");
    assert_eq!(h.state_of(&ids[7]).unwrap(), song(8));
    h.verify().unwrap();
    assert_eq!(h.meta.boundary.as_deref(), Some(ids[3].as_str()));
}

#[test]
fn without_a_remote_dropped_revisions_disappear() {
    let mut d = versioned(false);
    for i in 1..=8 {
        d.current = song(i);
        d.commit(Kind::Automatic).unwrap();
    }
    d.compact(&Window::default(), &[]).unwrap();
    assert_eq!(d.history.as_ref().unwrap().entries().len(), 5);
}

fn pack_of(objects: &Objects) -> Vec<u8> {
    gitpack::encode_pack(objects).unwrap()
}
fn history_with(objects: &Objects, entry_id: &str, state: &str) -> History {
    let mut h = History::empty(false);
    h.pack = pack_of(objects);
    h.meta.head = Some(entry_id.into());
    h.meta.boundary = Some(entry_id.into());
    h.meta.entries.push(sashimi_formats::history::Entry {
        id: entry_id.into(),
        kind: sashimi_formats::history::KindName::Automatic,
        state_hash: to_hex(&fingerprint(state.as_bytes())),
        synced: false,
        offline_pinned: false,
        local: true,
        name: None,
        category: sashimi_formats::history::Category::Musical,
        author: String::new(),
        at: 0,
        technical: None,
        description: None,
        important: false,
        session_ms: None,
        email: None,
        app_id: None,
    });
    h.meta.pack_sha256 = to_hex(&fingerprint(&h.pack));
    h
}

#[test]
fn corrupt_object_graph_rejected() {
    // a commit whose tree is not in the pack
    let mut objects = Objects::new();
    let blob = gitpack::insert(&mut objects, Object { kind: ObjKind::Blob, data: song(1).into_bytes() });
    let tree = gitpack::single_file_tree("current.json", &blob).unwrap();
    let tree_id = tree.id();
    let commit = gitpack::commit_object(&tree_id, None, 1, "x");
    let id = gitpack::insert(&mut objects, commit);
    let h = history_with(&objects, &id, &song(1));
    assert!(h.verify().is_err(), "tree missing");
    // the same graph complete verifies
    gitpack::insert(&mut objects, tree);
    history_with(&objects, &id, &song(1)).verify().unwrap();
    // a state that is not the one recorded is rejected too
    assert!(history_with(&objects, &id, &song(2)).verify().is_err());
}

#[test]
fn a_flipped_byte_in_the_pack_is_refused_at_open() {
    let mut d = versioned(false);
    d.commit(Kind::Automatic).unwrap();
    let mut bytes = pack(&d).unwrap();
    let at = bytes.windows(4).position(|w| w == b"PACK").unwrap() + 24;
    bytes[at] ^= 0x01;
    assert!(unpack(&bytes).is_err());
}

#[test]
fn embedded_hooks_and_config_are_ignored() {
    let mut d = versioned(false);
    d.commit(Kind::Automatic).unwrap();
    let base = pack(&d).unwrap();
    let mut zin = zip::ZipArchive::new(Cursor::new(base)).unwrap();
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..zin.len() {
        z.raw_copy_file(zin.by_index_raw(i).unwrap()).unwrap();
    }
    let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    z.start_file("history/hooks/pre-commit", o).unwrap();
    z.write_all(b"#!/bin/sh\ntouch /tmp/sashimi-hook-ran\n").unwrap();
    z.start_file("history/config", o).unwrap();
    z.write_all(b"[core]\n\tfsmonitor = /tmp/sashimi-fsmonitor\n").unwrap();
    let bytes = z.finish().unwrap().into_inner();
    let back = unpack(&bytes).expect("unknown entries under history/ are skipped");
    assert_eq!(back.history, d.history);
    back.history.unwrap().verify().unwrap();
    assert!(!std::path::Path::new("/tmp/sashimi-hook-ran").exists());
    // outside history/ an unknown entry still stops the open, and so does a name that climbs out
    let mut zin = zip::ZipArchive::new(Cursor::new(pack(&d).unwrap())).unwrap();
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..zin.len() {
        z.raw_copy_file(zin.by_index_raw(i).unwrap()).unwrap();
    }
    z.start_file("history/../escape", o).unwrap();
    z.write_all(b"x").unwrap();
    assert!(unpack(&z.finish().unwrap().into_inner()).is_err());
}

#[test]
fn the_pack_reader_is_bounded() {
    assert!(gitpack::decode_pack(b"").is_err());
    assert!(gitpack::decode_pack(b"PACK\0\0\0\x02\0\0\0\x01").is_err());
    let mut objects = Objects::new();
    gitpack::insert(&mut objects, Object { kind: ObjKind::Blob, data: b"hello".to_vec() });
    let good = pack_of(&objects);
    assert_eq!(gitpack::decode_pack(&good).unwrap().len(), 1);
    // a declared count beyond the bound is refused before anything is allocated for it
    let mut many = good.clone();
    many[8..12].copy_from_slice(&u32::MAX.to_be_bytes());
    assert!(gitpack::decode_pack(&many).is_err());
}

/// A pack written by git itself, with deltas, must be readable: remotes send those. Skipped when git is not installed.
#[test]
fn reads_a_pack_made_by_git_with_deltas() {
    use std::process::{Command, Stdio};
    let d = dir("git");
    let git = |args: &[&str], stdin: &[u8]| -> Option<Vec<u8>> {
        let mut c = Command::new("git")
            .env_clear().env("PATH", std::env::var_os("PATH").unwrap_or_default()).env("HOME", &d)
            .env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_DIR", &d)
            .env("GIT_AUTHOR_NAME", "s").env("GIT_AUTHOR_EMAIL", "s@s").env("GIT_COMMITTER_NAME", "s").env("GIT_COMMITTER_EMAIL", "s@s")
            .args(["-c", "core.hooksPath=/dev/null"]).args(args)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
        c.stdin.take().unwrap().write_all(stdin).ok()?;
        let out = c.wait_with_output().ok()?;
        out.status.success().then_some(out.stdout)
    };
    if Command::new("git").arg("--version").output().is_err() {
        return;
    }
    git(&["init", "--bare", "-q"], b"").expect("init");
    let big = |n: u32| format!("{}\n{}", "x".repeat(4000), n);
    let mut parent: Option<String> = None;
    for n in 0..6 {
        let blob = String::from_utf8(git(&["hash-object", "-w", "--stdin"], big(n).as_bytes()).unwrap()).unwrap().trim().to_owned();
        let tree = String::from_utf8(git(&["mktree"], format!("100644 blob {blob}\tcurrent.json\n").as_bytes()).unwrap()).unwrap().trim().to_owned();
        let mut args = vec!["commit-tree".to_owned(), tree, "-m".into(), "r".into()];
        if let Some(p) = &parent {
            args.extend(["-p".into(), p.clone()]);
        }
        let a: Vec<&str> = args.iter().map(String::as_str).collect();
        parent = Some(String::from_utf8(git(&a, b"").unwrap()).unwrap().trim().to_owned());
    }
    git(&["update-ref", "refs/heads/main", parent.as_deref().unwrap()], b"").unwrap();
    let bytes = git(&["pack-objects", "--revs", "--stdout", "--window=10", "--depth=50", "-q"], b"refs/heads/main\n").unwrap();
    let objects = gitpack::decode_pack(&bytes).unwrap();
    assert_eq!(objects.len(), 18, "six commits, six trees, six blobs");
    assert!(objects.contains_key(parent.as_deref().unwrap()));
    assert!(objects.values().any(|o| o.kind == ObjKind::Blob && o.data == big(3).into_bytes()));
}

#[test]
fn save_as_never_replaces_a_versioned_file_with_an_unversioned_document() {
    let d = dir("saveas-versioned");
    let dest = d.join("a.score");
    let mut doc = versioned(false);
    doc.commit(Kind::Automatic).unwrap();
    std::fs::write(&dest, pack(&doc).unwrap()).unwrap();
    let before = std::fs::read(&dest).unwrap();
    let known = fingerprint(&before);
    // no identity: a "new document" written over a file that carries a history
    assert!(save_score(&dest, None, &song(5), &[], Some(known)).is_err());
    assert!(save_score(&dest, None, &song(5), &[], None).is_err());
    assert_eq!(std::fs::read(&dest).unwrap(), before);
}

