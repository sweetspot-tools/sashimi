use sashimi_formats::profile::{Family, FormatId, capabilities, detect};

fn gp5_bytes() -> Vec<u8> {
    let mut b = vec![24u8];
    b.extend_from_slice(b"FICHIER GUITAR PRO v5.10");
    b.extend_from_slice(&[0; 32]);
    b
}

#[test]
fn detect_ignores_extension() {
    // detection takes bytes only: a gp5 payload is Gp5 whatever the file is called
    let id = detect(&gp5_bytes()).expect("gp5 content is recognised");
    assert_eq!(id.family, Family::Gp5);
    assert_eq!(id.version, "5.10");
    assert_eq!(detect(b"BCFZ....").unwrap().family, Family::Gpx);
    assert_eq!(detect(b"PK\x03\x04....").unwrap().family, Family::Gp);
}

#[test]
fn existing_readers_are_read_only() {
    for family in [Family::Gp5, Family::Gpx, Family::Gp] {
        let c = capabilities(&FormatId { family, version: String::new() });
        assert!(c.detect && c.read, "{family:?} reads");
        assert!(!c.write_same && !c.write_other_version, "{family:?} has no writer yet");
    }
}

#[test]
fn score_declares_every_capability() {
    let c = capabilities(&FormatId { family: Family::Score, version: "1".into() });
    assert!(c.detect && c.read && c.preserve_unknown && c.write_same && c.write_other_version && c.loss_analysis && c.validate_by_reread);
}

#[test]
fn unknown_bytes_detect_none() {
    assert!(detect(b"").is_none());
    assert!(detect(b"hello world, not a score").is_none());
    assert!(detect(&[24, b'F']).is_none());
}

#[test]
fn family_names_are_stable() {
    assert_eq!([Family::Gp5, Family::Gpx, Family::Gp, Family::Score].map(|f| f.as_str()), ["gp5", "gpx", "gp", "score"]);
}
