use sashimi_changes::package::{Base, Declared, Limits, Package, PackageError, RevisionRef, read_package, write_package};
use serde_json::{Value, json};
use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipWriter};

fn limits() -> Limits {
    Limits { max_bytes: 1 << 20, max_entries: 16, max_uncompressed: 4 << 20, max_changes: 1000 }
}

fn sample() -> Package {
    Package {
        identity: "doc-1".into(),
        base: Base::Revision("r-base".into()),
        revisions: vec![
            RevisionRef { id: "r1".into(), parent: Some("r-base".into()), at: 1_700_000_000_000, author: Declared { name: "Ada".into(), email: None }, summary: "1 note changed".into() },
            RevisionRef { id: "r2".into(), parent: Some("r1".into()), at: 1_700_000_100_000, author: Declared { name: "Ada".into(), email: Some("ada@example.org".into()) }, summary: "1 bar added".into() },
        ],
        changes: vec![json!({"id": "replace:note:n1:f", "kind": "replace", "scope": "note", "target": "n1", "field": "f", "bar": 0, "barId": "b1", "trackId": "t1", "before": 3, "after": 5})],
        comments: vec![json!({"id": "th1", "state": "open", "comments": []})],
        author: Declared { name: "Ada".into(), email: None },
        reply: None,
        signature: None,
        context: json!({"bars": [{"id": "b1"}], "tracks": [{"id": "t1", "bars": [[[{"id": "bt1", "notes": [{"id": "n1", "s": 0, "f": 3}]}]]]}]}),
    }
}

fn options() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Stored).last_modified_time(DateTime::default())
}

/// A zip with exactly these entries, in the order given.
fn zip_of(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in entries {
        z.start_file(*name, options()).unwrap();
        z.write_all(data).unwrap();
    }
    z.finish().unwrap().into_inner()
}

/// The entries of a valid package, as a list that a test can edit before it is zipped again.
fn entries_of(p: &Package) -> Vec<(String, Vec<u8>)> {
    let bytes = write_package(p);
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    (0..z.len())
        .map(|i| {
            let mut f = z.by_index(i).unwrap();
            let mut data = Vec::new();
            std::io::Read::read_to_end(&mut f, &mut data).unwrap();
            (f.name().unwrap().into_owned(), data)
        })
        .collect()
}

fn rezip(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    zip_of(&entries.iter().map(|(n, d)| (n.as_str(), d.clone())).collect::<Vec<_>>())
}

fn with_changes(changes: Vec<Value>) -> Result<Package, PackageError> {
    let mut p = sample();
    p.changes = changes;
    read_package(&write_package(&p), &limits())
}

#[test]
fn roundtrip_write_read_is_identity() {
    let p = sample();
    let bytes = write_package(&p);
    assert_eq!(read_package(&bytes, &limits()).unwrap(), p);
    // the same package always packs to the same bytes
    assert_eq!(write_package(&p), bytes);
}

#[test]
fn roundtrip_with_a_reply() {
    let mut p = sample();
    p.reply = Some(json!({"to": "p1", "decisions": {"g1": "accepted", "g2": "rejected"}, "notes": {"g2": "Too busy"}}));
    assert_eq!(read_package(&write_package(&p), &limits()).unwrap(), p);
}

#[test]
fn a_reply_must_be_an_object() {
    let mut p = sample();
    p.reply = Some(json!("accepted"));
    assert!(matches!(read_package(&write_package(&p), &limits()), Err(PackageError::Malformed(_))));
}

#[test]
fn roundtrip_with_a_fingerprint_base() {
    let mut p = sample();
    p.base = Base::Fingerprint("ab".repeat(32));
    assert_eq!(read_package(&write_package(&p), &limits()).unwrap(), p);
}

#[test]
fn rejects_zip_bomb() {
    // an entry that declares 10 GiB uncompressed, in a file of about a kilobyte: refused from the declared size, before any decompression
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    z.start_file("changes.json", options().large_file(true)).unwrap();
    z.write_all(b"[]").unwrap();
    let mut bytes = z.finish().unwrap().into_inner();
    let declared: u64 = 10 << 30;
    // the zip64 extra block: header id 1, size 16, then the uncompressed size and the compressed size
    let at = bytes.windows(4).rposition(|w| w == [0x01, 0x00, 0x10, 0x00]).expect("a zip64 extra block");
    bytes[at + 4..at + 12].copy_from_slice(&declared.to_le_bytes());
    assert!(bytes.len() < 1024);
    assert_eq!(read_package(&bytes, &limits()), Err(PackageError::TooLarge));
}

#[test]
fn rejects_a_package_over_the_byte_limit() {
    let bytes = write_package(&sample());
    assert_eq!(read_package(&bytes, &Limits { max_bytes: 100, ..limits() }), Err(PackageError::TooLarge));
}

#[test]
fn rejects_too_many_entries() {
    let names: Vec<String> = (0..20).map(|i| format!("extra-{i}.json")).collect();
    let bytes = zip_of(&names.iter().map(|n| (n.as_str(), b"{}".to_vec())).collect::<Vec<_>>());
    assert_eq!(read_package(&bytes, &limits()), Err(PackageError::TooManyEntries));
}

#[test]
fn rejects_too_many_changes() {
    let many: Vec<Value> = (0..5).map(|i| json!({"id": format!("c{i}"), "kind": "replace", "scope": "meta", "target": "song", "field": "title"})).collect();
    let mut p = sample();
    p.changes = many;
    assert_eq!(read_package(&write_package(&p), &Limits { max_changes: 4, ..limits() }), Err(PackageError::TooManyEntries));
}

#[test]
fn rejects_unknown_operation() {
    let got = with_changes(vec![json!({"id": "x", "kind": "exec", "scope": "note", "target": "n1"})]);
    assert_eq!(got, Err(PackageError::UnknownOperation("exec".into())));
    let got = with_changes(vec![json!({"id": "x", "kind": "replace", "scope": "shell", "target": "n1"})]);
    assert_eq!(got, Err(PackageError::UnknownOperation("shell".into())));
}

#[test]
fn rejects_dangling_reference() {
    let got = with_changes(vec![json!({"id": "x", "kind": "replace", "scope": "note", "target": "ghost", "field": "f", "barId": "b1", "trackId": "t1"})]);
    assert_eq!(got, Err(PackageError::DanglingReference("ghost".into())));
    let got = with_changes(vec![json!({"id": "x", "kind": "replace", "scope": "note", "target": "n1", "field": "f", "barId": "b9", "trackId": "t1"})]);
    assert_eq!(got, Err(PackageError::DanglingReference("b9".into())));
    let got = with_changes(vec![json!({"id": "x", "kind": "replace", "scope": "note", "target": "n1", "field": "f", "barId": "b1", "trackId": "t9"})]);
    assert_eq!(got, Err(PackageError::DanglingReference("t9".into())));
    let got = with_changes(vec![json!({"id": "x", "kind": "add", "scope": "note", "target": "n-new", "barId": "b1", "trackId": "t1", "place": {"index": 0, "parent": "nobody"}})]);
    assert_eq!(got, Err(PackageError::DanglingReference("nobody".into())));
}

#[test]
fn accepts_references_the_package_itself_creates() {
    // a bar that exists only in the package: its own change creates it and carries its content
    let add = json!({"id": "add:bar:nb:", "kind": "add", "scope": "bar", "target": "nb", "barId": "nb", "bar": 1, "place": {"index": 1}, "after": {"bar": {"id": "nb"}, "cells": {"t1": [[{"id": "nbt", "notes": [{"id": "nn"}]}]]}}});
    let note = json!({"id": "add:note:x:", "kind": "add", "scope": "note", "target": "x", "barId": "nb", "trackId": "t1", "place": {"index": 0, "parent": "nbt"}});
    assert!(with_changes(vec![add, note]).is_ok());
    // positional keys of a song without ids are not references
    let pos = json!({"id": "y", "kind": "replace", "scope": "meta", "target": "song", "field": "title", "bar": -1});
    assert!(with_changes(vec![pos]).is_ok());
}

#[test]
fn rejects_entries_that_look_like_repository_config() {
    for name in [".git/config", ".gitattributes", "hooks/pre-commit"] {
        let mut entries = entries_of(&sample());
        entries.push((name.to_string(), b"[core]\n\tfsmonitor = rm -rf /\n".to_vec()));
        assert_eq!(read_package(&rezip(&entries), &limits()), Err(PackageError::ForbiddenEntry(name.into())), "{name}");
    }
}

#[test]
fn rejects_names_that_could_be_paths() {
    for name in ["../changes.json", "/etc/passwd", "a\\b.json", "changes.json/", "sub/changes.json"] {
        let mut entries = entries_of(&sample());
        entries.push((name.to_string(), b"{}".to_vec()));
        assert_eq!(read_package(&rezip(&entries), &limits()), Err(PackageError::ForbiddenEntry(name.into())), "{name}");
    }
}

#[test]
fn rejects_a_repeated_entry_name() {
    // the writer refuses two entries of one name, so the second is written under a name of the same length and renamed in the bytes
    let mut entries = entries_of(&sample());
    entries.push(("changesXjson".to_string(), b"[]".to_vec()));
    let mut bytes = rezip(&entries);
    let twin = b"changesXjson";
    let mut renamed = 0;
    for i in 0..bytes.len().saturating_sub(twin.len()) {
        if &bytes[i..i + twin.len()] == twin {
            bytes[i..i + twin.len()].copy_from_slice(b"changes.json");
            renamed += 1;
        }
    }
    assert_eq!(renamed, 2, "the local header and the central directory");
    assert!(matches!(read_package(&bytes, &limits()), Err(PackageError::Malformed(_))));
}

#[test]
fn rejects_a_missing_or_damaged_entry() {
    let mut entries = entries_of(&sample());
    entries.retain(|(n, _)| n != "context.json");
    assert!(matches!(read_package(&rezip(&entries), &limits()), Err(PackageError::Malformed(_))));
    let mut entries = entries_of(&sample());
    for e in entries.iter_mut().filter(|(n, _)| n == "changes.json") {
        e.1 = b"{not json".to_vec();
    }
    assert!(matches!(read_package(&rezip(&entries), &limits()), Err(PackageError::Malformed(_))));
    assert!(matches!(read_package(b"not a zip at all", &limits()), Err(PackageError::Malformed(_))));
}

#[test]
fn rejects_a_newer_schema() {
    let mut entries = entries_of(&sample());
    for e in entries.iter_mut().filter(|(n, _)| n == "manifest.json") {
        let mut m: Value = serde_json::from_slice(&e.1).unwrap();
        m["schema"] = json!(99);
        e.1 = serde_json::to_vec(&m).unwrap();
    }
    assert!(matches!(read_package(&rezip(&entries), &limits()), Err(PackageError::Malformed(_))));
}

#[test]
fn rejects_json_nested_beyond_the_limit() {
    let mut entries = entries_of(&sample());
    let deep = format!("{}{}", "[".repeat(5000), "]".repeat(5000));
    for e in entries.iter_mut().filter(|(n, _)| n == "context.json") {
        e.1 = deep.clone().into_bytes();
    }
    assert!(matches!(read_package(&rezip(&entries), &limits()), Err(PackageError::Malformed(_))));
}

#[test]
fn a_package_never_carries_credentials() {
    // the format has no field for a key, a token or a signature secret: writing one in the author is just text, and the entries stay the four known ones
    let names: Vec<String> = entries_of(&sample()).into_iter().map(|(n, _)| n).collect();
    assert_eq!(names, ["manifest.json", "changes.json", "comments.json", "context.json"]);
}
