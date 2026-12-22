use sashimi_formats::MAX_BYTES;
use sashimi_formats::native::{MAX_ENTRIES, MAX_JSON_DEPTH, NativeDoc, OpaqueEntry, SCHEMA, pack, unpack};
use sashimi_formats::profile::{Family, detect};
use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

/// A song with a bar that holds more beats than its time signature allows: an invalid provisional state (Spec 001).
const OVERFULL: &str = r#"{"bars":[{"ts":[4,4]}],"tracks":[{"bars":[[[{"d":4},{"d":4},{"d":4},{"d":4},{"d":4},{"d":4}]]]}]}"#;

fn doc() -> NativeDoc {
    NativeDoc {
        id: "doc-1".into(),
        schema: SCHEMA,
        current: OVERFULL.into(),
        opaque: vec![OpaqueEntry { source: "gp5".into(), track: 0, track_id: None, bar: 0, bar_hash: "ab".into(), payload: "AQID".into(), valid: true }],
        ..Default::default()
    }
}

fn opts() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Stored)
}
fn zip_of(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in entries {
        z.start_file(*name, opts()).unwrap();
        z.write_all(data).unwrap();
    }
    z.finish().unwrap().into_inner()
}
const META: &[u8] = br#"{"id":"x","schema":1}"#;

#[test]
fn pack_is_deterministic() {
    assert_eq!(pack(&doc()).unwrap(), pack(&doc()).unwrap());
}

#[test]
fn unpack_roundtrips_invalid_provisional_state() {
    let back = unpack(&pack(&doc()).unwrap()).unwrap();
    assert_eq!(back.current, OVERFULL);
    assert_eq!(back, doc());
}

#[test]
fn packed_document_is_detected_as_score_by_content() {
    let bytes = pack(&doc()).unwrap();
    let id = detect(&bytes).unwrap();
    assert_eq!(id.family, Family::Score);
    assert_eq!(id.version, SCHEMA.to_string());
    // a plain zip that is not a score stays a .gp candidate
    assert_eq!(detect(&zip_of(&[("Content/score.gpif", b"<GPIF/>")])).unwrap().family, Family::Gp);
}

#[test]
fn unpack_rejects_path_traversal() {
    for name in ["../evil", "/abs/path", "sub/../../x", "current.json/../../evil"] {
        let bytes = zip_of(&[("meta.json", META), ("current.json", b"{}"), (name, b"x")]);
        assert!(unpack(&bytes).is_err(), "{name} must be rejected");
    }
    // a symlink entry, even with an allowed name
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    z.start_file("meta.json", opts()).unwrap();
    z.write_all(META).unwrap();
    z.add_symlink("current.json", "/etc/passwd", opts()).unwrap();
    assert!(unpack(&z.finish().unwrap().into_inner()).is_err());
}

#[test]
fn unpack_rejects_expansion_bomb() {
    // deflated zeros: tiny on disk, larger than MAX_BYTES once expanded
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    z.start_file("meta.json", opts()).unwrap();
    z.write_all(META).unwrap();
    z.start_file("current.json", SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)).unwrap();
    let chunk = vec![b' '; 1024 * 1024];
    for _ in 0..(MAX_BYTES / (1024 * 1024) + 2) {
        z.write_all(&chunk).unwrap();
    }
    let bytes = z.finish().unwrap().into_inner();
    assert!((bytes.len() as u64) < MAX_BYTES, "the archive itself is small");
    let err = unpack(&bytes).unwrap_err();
    assert!(err.contains("dimensione"), "{err}");
}

#[test]
fn unpack_rejects_duplicate_entries_and_too_many_entries() {
    let mut dup = zip_of(&[("meta.json", META), ("current.json", b"{}"), ("current.jsoX", b"{}")]);
    // rename the third entry in its local header and in the central directory: two entries now share a name
    let (from, to) = (b"current.jsoX", b"current.json");
    let mut i = 0;
    while i + from.len() <= dup.len() {
        if &dup[i..i + from.len()] == from {
            dup[i..i + from.len()].copy_from_slice(to);
        }
        i += 1;
    }
    assert!(unpack(&dup).is_err());

    let names: Vec<String> = (0..MAX_ENTRIES + 1).map(|i| format!("e{i}.json")).collect();
    let mut many: Vec<(&str, &[u8])> = vec![("meta.json", META), ("current.json", b"{}")];
    many.extend(names.iter().map(|n| (n.as_str(), &b"{}"[..])));
    assert!(unpack(&zip_of(&many)).is_err());
}

#[test]
fn unpack_rejects_deep_json() {
    let deep = format!("{}{}", "[".repeat(MAX_JSON_DEPTH + 1), "]".repeat(MAX_JSON_DEPTH + 1));
    let bytes = zip_of(&[("meta.json", META), ("current.json", deep.as_bytes())]);
    let err = unpack(&bytes).unwrap_err();
    assert!(err.contains("annidament"), "{err}");
}

#[test]
fn unpack_rejects_unknown_schema_with_message() {
    let bytes = zip_of(&[("meta.json", br#"{"id":"x","schema":99}"#), ("current.json", b"{}")]);
    let err = unpack(&bytes).unwrap_err();
    assert!(err.contains("versione più recente"), "{err}");
}

#[test]
fn unpack_rejects_missing_current_state() {
    assert!(unpack(&zip_of(&[("meta.json", META)])).is_err());
    assert!(unpack(b"not a zip").is_err());
}

#[test]
fn a_block_keeps_the_identity_of_its_track_through_a_pack_and_an_old_file_without_one_still_reads() {
    let mut d = doc();
    d.opaque[0].track_id = Some("t-7".into());
    assert_eq!(unpack(&pack(&d).unwrap()).unwrap().opaque[0].track_id.as_deref(), Some("t-7"));
    // an entry written before the field existed
    let old = r#"{"source":"gp5","track":0,"bar":0,"barHash":"ab","payload":"AQID","valid":true}"#;
    let e: OpaqueEntry = serde_json::from_str(old).unwrap();
    assert_eq!(e.track_id, None);
    // and an entry with no identity does not write the field
    assert!(!serde_json::to_string(&e).unwrap().contains("trackId"));
}
