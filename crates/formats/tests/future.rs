//! A recognized future version opens only after bounded analysis, never as supported, and never over its source.
//! A file whose timing cannot be established is refused.

mod fixture;

use sashimi_formats::model::{Certainty, Level};

#[test]
fn future_version_opens_in_recovery_level() {
    let o = sashimi_formats::open(&fixture::gp5_with("5.99", b"", [4, 4])).unwrap();
    assert_eq!(o.level, Level::Recovery);
    assert!(o.recovery_reason.as_deref().is_some_and(|r| r.contains("5.99")), "{:?}", o.recovery_reason);
    assert!(o.provenance.evidence.iter().any(|e| e.contains("unknown minor version")), "{:?}", o.provenance.evidence);
    assert_eq!(o.provenance.version, "5.99");
    // it is never described as official support
    assert!(o.format.contains("non riconosciuta"), "{}", o.format);
    assert!(o.issues.iter().any(|i| i.what.contains("Versione") && i.certainty == Certainty::Approximated), "{:?}", o.issues);
}

#[test]
fn the_known_version_stays_normal() {
    // the fixture has the 5.10 layout; 5.00 differs in the header and is covered by the private samples
    let o = sashimi_formats::open(&fixture::gp5_with("5.10", b"", [4, 4])).unwrap();
    assert_eq!(o.level, Level::Normal);
    assert!(o.recovery_reason.is_none());
    assert!(!o.issues.iter().any(|i| i.what.contains("Versione")));
}

#[test]
fn other_majors_are_still_refused() {
    for v in ["4.06", "3.00", "6.00"] {
        let err = sashimi_formats::open(&fixture::gp5_with(v, b"", [4, 4])).unwrap_err();
        assert!(err.contains("non è ancora supportato"), "{v}: {err}");
    }
}

#[test]
fn a_damaged_future_file_is_refused_not_guessed() {
    let mut b = fixture::gp5_with("5.99", b"", [4, 4]);
    b.truncate(b.len() - 30);
    assert!(sashimi_formats::open(&b).is_err());
}

#[test]
fn refuses_when_timing_cannot_be_established() {
    for v in ["5.10", "5.99"] {
        let err = sashimi_formats::open(&fixture::gp5_with(v, b"", [0, 0])).unwrap_err();
        assert!(err.contains("tempo di battuta non valido"), "{v}: {err}");
    }
}

#[test]
fn read_carries_the_reason() {
    let l = sashimi_formats::read(&fixture::gp5_with("5.99", b"", [4, 4])).unwrap();
    assert_eq!(l.level, Level::Recovery);
    assert!(l.recovery_reason.is_some());
    let v = serde_json::to_value(&l).unwrap();
    assert!(v["recoveryReason"].as_str().unwrap().contains("5.99"));
    let normal = serde_json::to_value(&sashimi_formats::read(&fixture::gp5_minimal(b"")).unwrap()).unwrap();
    assert!(normal.get("recoveryReason").is_none());
}
