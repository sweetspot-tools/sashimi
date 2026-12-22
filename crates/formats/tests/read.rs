use sashimi_formats::native::{NativeDoc, OpaqueEntry, pack};
use sashimi_formats::profile::Family;

#[test]
fn reads_a_native_score_without_the_external_adapters() {
    let mut doc = NativeDoc::new("doc-7", r#"{"title":"Prova","artist":"","bars":[],"tracks":[]}"#);
    doc.opaque.push(OpaqueEntry { source: "gp5".into(), track: 0, track_id: None, bar: 1, bar_hash: "h".into(), payload: "AA==".into(), valid: true });
    let loaded = sashimi_formats::read(&pack(&doc).unwrap()).unwrap();
    assert_eq!(loaded.family, Family::Score);
    assert_eq!(loaded.identity.as_deref(), Some("doc-7"));
    assert_eq!(loaded.song["title"], "Prova");
    assert!(loaded.issues.is_empty());
    assert_eq!(loaded.opaque.len(), 1);
    assert_eq!(loaded.version, "1");
}

#[test]
fn unknown_and_damaged_content_is_refused() {
    assert!(sashimi_formats::read(b"hello").is_err());
    let mut bytes = pack(&NativeDoc::new("x", "{}")).unwrap();
    let n = bytes.len();
    bytes.truncate(n / 2);
    assert!(sashimi_formats::read(&bytes).is_err());
}
