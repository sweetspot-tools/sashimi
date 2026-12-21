//! Ranked detection: content decides, the extension only agrees or stays silent, nothing is expanded.

use sashimi_formats::detect::{Candidate, Detection, Probe, detect, with_adapters};
use std::io::Write;

fn zip_of(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(&mut out));
        for (name, data) in entries {
            z.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(data).unwrap();
        }
        z.finish().unwrap();
    }
    out
}

fn gp5_header(version: &str) -> Vec<u8> {
    let text = format!("FICHIER GUITAR PRO v{version}");
    let mut b = vec![text.len() as u8];
    b.extend_from_slice(text.as_bytes());
    b.resize(31, 0);
    b
}

fn single(d: Detection) -> Candidate {
    match d {
        Detection::Single(c) => c,
        other => panic!("expected a single candidate, got {other:?}"),
    }
}

/// Sets the "encrypted" bit of every local and central header of a zip.
fn mark_encrypted(mut z: Vec<u8>) -> Vec<u8> {
    for i in 0..z.len().saturating_sub(10) {
        if z[i..].starts_with(b"PK\x03\x04") {
            z[i + 6] |= 1;
        } else if z[i..].starts_with(b"PK\x01\x02") {
            z[i + 8] |= 1;
        }
    }
    z
}

#[test]
fn extension_never_overrides_content() {
    let bytes = gp5_header("5.10");
    let a = single(detect(&bytes, Some("gp")));
    let b = single(detect(&bytes, Some("gp5")));
    assert_eq!((a.family, a.version.as_str(), a.confidence), ("gp5", "5.10", b.confidence));
    assert_eq!((a.adapter, &a.version, a.family), (b.adapter, &b.version, b.family));
    assert!(a.evidence.iter().any(|e| e.contains("signature")), "{:?}", a.evidence);
    assert!(b.evidence.iter().any(|e| e.contains("extension agrees")), "{:?}", b.evidence);
    assert!(!a.evidence.iter().any(|e| e.contains("extension agrees")), "{:?}", a.evidence);
}

#[test]
fn gp_zip_is_recognized_from_its_entry_names() {
    let z = zip_of(&[("Content/score.gpif", b"<GPIF/>")]);
    let c = single(detect(&z, None));
    assert_eq!(c.family, "gp");
    assert!(c.evidence.iter().any(|e| e.contains("Content/score.gpif")), "{:?}", c.evidence);
}

#[test]
fn zip_without_score_is_unknown() {
    let z = zip_of(&[("a.txt", b"ciao")]);
    assert!(matches!(detect(&z, Some("gp")), Detection::Unknown));
}

#[test]
fn encrypted_zip_is_inaccessible() {
    let z = mark_encrypted(zip_of(&[("Content/score.gpif", b"<GPIF/>")]));
    assert!(matches!(detect(&z, Some("gp")), Detection::Inaccessible(_)));
    let err = sashimi_formats::open(&z).unwrap_err();
    assert!(err.contains("cifrat"), "{err}");
}

#[test]
fn future_gp5_version_is_candidate_with_low_confidence() {
    let known = single(detect(&gp5_header("5.10"), None));
    let future = single(detect(&gp5_header("5.99"), None));
    assert_eq!((future.family, future.version.as_str()), ("gp5", "5.99"));
    assert!(future.confidence < 50 && future.confidence < known.confidence, "{} {}", future.confidence, known.confidence);
    assert!(future.evidence.iter().any(|e| e.contains("unknown minor version")), "{:?}", future.evidence);
}

#[test]
fn old_major_version_is_not_confused_with_a_minor() {
    let c = single(detect(&gp5_header("3.00"), None));
    assert!(c.confidence < 50);
    assert!(c.evidence.iter().any(|e| e.contains("unsupported version")), "{:?}", c.evidence);
}

#[test]
fn native_score_is_a_candidate() {
    let z = zip_of(&[("meta.json", br#"{"id":"x","schema":1}"#)]);
    let c = single(detect(&z, Some("score")));
    assert_eq!((c.family, c.version.as_str()), ("score", "1"));
}

struct Polyglot;
impl Probe for Polyglot {
    fn probe(&self, bytes: &[u8]) -> Option<Candidate> {
        bytes.starts_with(b"\x18FICHIER").then(|| Candidate { adapter: "test.poly", family: "poly", version: "1".into(), confidence: 99, evidence: vec!["test signature".into()] })
    }
}

#[test]
fn ambiguous_when_two_signatures_match() {
    let bytes = gp5_header("5.10");
    match with_adapters(&bytes, None, &[&Polyglot]) {
        Detection::Ambiguous(v) => {
            assert_eq!(v.len(), 2);
            assert!(v[0].confidence >= v[1].confidence, "sorted by confidence");
            assert!(v.iter().any(|c| c.family == "gp5") && v.iter().any(|c| c.family == "poly"));
        }
        other => panic!("expected ambiguity, got {other:?}"),
    }
}
