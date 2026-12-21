//! Deterministic fixtures, the private corpus manifest, and the gate that keeps a writer from being called certified without evidence.

mod fixture;

use fixture::{Entry, Expected, Feature, check_corpus, corrupt, song_with, uncertified_claims};
use sashimi_formats::gp5_write::Gp5Writer;
use sashimi_formats::manifest::{Capability, FamilyCaps, Manifest, registry};
use sashimi_formats::transaction::{Writer, prepare};
use std::path::PathBuf;

fn tmp(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-cert-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn fixture_is_deterministic() {
    assert_eq!(song_with(&[Feature::Ties]), song_with(&[Feature::Ties]));
    assert_eq!(song_with(&Feature::ALL), song_with(&Feature::ALL));
    assert_ne!(song_with(&[Feature::Ties]), song_with(&[]), "a feature changes the song");
    assert_eq!(song_with(&[Feature::Ties, Feature::Tuplets]), song_with(&[Feature::Tuplets, Feature::Ties]), "the order the features are named in does not matter");
    assert_eq!(song_with(&[Feature::Ties, Feature::Ties]), song_with(&[Feature::Ties]));
}

#[test]
fn every_feature_alone_and_all_together_are_written_and_read_back() {
    for f in Feature::ALL {
        let s = song_with(&[f]);
        assert_ne!(s, song_with(&[]), "{f:?} adds nothing");
        let c = prepare(&Gp5Writer, &s).unwrap_or_else(|e| panic!("{f:?}: {e}"));
        assert_eq!(c.reread, s, "{f:?} is already in the form the writer keeps");
    }
    let all = song_with(&Feature::ALL);
    assert_eq!(prepare(&Gp5Writer, &all).unwrap().reread, all);
    assert_eq!(prepare(&Gp5Writer, &song_with(&[])).unwrap().reread, song_with(&[]));
}

#[test]
fn corrupt_is_deterministic_and_changes_the_bytes() {
    let b = Gp5Writer.serialize(&song_with(&Feature::ALL)).unwrap();
    assert_eq!(corrupt(&b, 7), corrupt(&b, 7));
    let mut seen = std::collections::BTreeSet::new();
    for seed in 0..64 {
        let c = corrupt(&b, seed);
        assert!(c.len() <= b.len());
        assert_ne!(c, b, "seed {seed} left the file as it was");
        seen.insert(c);
    }
    assert!(seen.len() > 48, "the seeds give different damage: {}", seen.len());
    assert!(corrupt(&[], 3).is_empty());
}

#[test]
fn adversarial_set_never_panics() {
    let b = Gp5Writer.serialize(&song_with(&Feature::ALL)).unwrap();
    assert!(sashimi_formats::open(&b).is_ok(), "the undamaged file opens");
    // every truncation, every byte replaced by three values, and a spread of seeded damage
    for n in 0..b.len() {
        let _ = sashimi_formats::open(&b[..n]);
    }
    for i in 0..b.len() {
        for v in [0u8, 0xff, b[i] ^ 0x55] {
            let mut c = b.clone();
            c[i] = v;
            let _ = sashimi_formats::open(&c);
        }
    }
    for seed in 0..3000 {
        let _ = sashimi_formats::open(&corrupt(&b, seed));
    }
}

fn entry(file: &str, bytes: &[u8], family: &str, version: &str, expected: Expected) -> Entry {
    Entry { file: file.into(), sha256: sashimi_formats::fsio::to_hex(&sashimi_formats::fsio::fingerprint(bytes)), family: family.into(), version: version.into(), expected }
}

#[test]
fn private_samples_match_manifest_hashes() {
    let dir = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../private/samples"));
    if !dir.join("manifest.json").exists() {
        eprintln!("skipped: no private/samples/manifest.json");
        return;
    }
    let problems = check_corpus(&dir);
    assert!(problems.is_empty(), "{problems:#?}");
}

#[test]
fn the_corpus_check_reads_a_manifest_and_finds_what_is_wrong() {
    let d = tmp("corpus");
    let good = Gp5Writer.serialize(&song_with(&Feature::ALL)).unwrap();
    std::fs::write(d.join("a.gp5"), &good).unwrap();
    std::fs::write(d.join("broken.gp5"), &good[..40]).unwrap();
    std::fs::write(d.join("future.gp5"), fixture::gp5_with("5.20", b"", [4, 4])).unwrap();
    let write = |entries: &[Entry]| {
        let json: Vec<_> = entries.iter().map(|e| serde_json::json!({ "file": e.file, "sha256": e.sha256, "family": e.family, "version": e.version, "expected": e.expected.as_str() })).collect();
        std::fs::write(d.join("manifest.json"), serde_json::to_vec(&json).unwrap()).unwrap();
    };
    let fut = std::fs::read(d.join("future.gp5")).unwrap();
    write(&[entry("a.gp5", &good, "gp5", "5.10", Expected::Open), entry("broken.gp5", &good[..40], "gp5", "5.10", Expected::Refuse), entry("future.gp5", &fut, "gp5", "5.20", Expected::Recover), entry("gone.gp5", b"x", "gp5", "5.10", Expected::Open)]);
    assert_eq!(check_corpus(&d), Vec::<String>::new(), "a file named in the manifest and absent is skipped, the rest agree");

    // a changed file no longer matches its hash
    std::fs::write(d.join("a.gp5"), [&good[..], b"x"].concat()).unwrap();
    let p = check_corpus(&d);
    assert!(p.iter().any(|m| m.contains("a.gp5") && m.contains("sha256")), "{p:?}");
    std::fs::write(d.join("a.gp5"), &good).unwrap();

    // what a file does must be what the manifest says
    write(&[entry("a.gp5", &good, "gp5", "5.10", Expected::Refuse)]);
    assert!(check_corpus(&d).iter().any(|m| m.contains("a.gp5") && m.contains("refuse")));
    write(&[entry("broken.gp5", &good[..40], "gp5", "5.10", Expected::Open)]);
    assert!(check_corpus(&d).iter().any(|m| m.contains("broken.gp5") && m.contains("open")));
    write(&[entry("a.gp5", &good, "gp5", "5.10", Expected::Recover)]);
    assert!(check_corpus(&d).iter().any(|m| m.contains("a.gp5") && m.contains("recover")));
    write(&[entry("a.gp5", &good, "gpx", "5.10", Expected::Open)]);
    assert!(check_corpus(&d).iter().any(|m| m.contains("a.gp5") && m.contains("gpx")), "the family the file is detected as");

    // a sample with no entry is named
    write(&[entry("a.gp5", &good, "gp5", "5.10", Expected::Open)]);
    let p = check_corpus(&d);
    assert!(p.iter().any(|m| m.contains("broken.gp5") && m.contains("manifest")), "{p:?}");

    // an entry cannot reach outside the samples directory
    for name in ["../a.gp5", "sub/a.gp5", "..\\x"] {
        write(&[entry(name, &good, "gp5", "5.10", Expected::Open)]);
        assert!(check_corpus(&d).iter().any(|m| m.contains("path")), "{name}");
    }

    // an entry missing a field is named, and the rest of the list is still read
    std::fs::write(d.join("manifest.json"), br#"[{"file":"a.gp5"}]"#).unwrap();
    assert!(check_corpus(&d).iter().any(|m| m.contains("entry 0")));

    // a manifest that is not JSON, or has a bad expectation, is a problem and not a panic
    std::fs::write(d.join("manifest.json"), b"not json").unwrap();
    assert!(!check_corpus(&d).is_empty());
    std::fs::write(d.join("manifest.json"), br#"[{"file":"a.gp5","sha256":"00","family":"gp5","version":"5.10","expected":"maybe"}]"#).unwrap();
    assert!(check_corpus(&d).iter().any(|m| m.contains("maybe")));
}

fn manifest_with(caps: &[Capability], experimental: bool) -> Manifest {
    let mut m = registry().remove(0);
    m.id = "test.adapter";
    m.families = vec![FamilyCaps { family: "fam", version: "9", caps: caps.iter().copied().collect(), experimental }];
    m
}
use Capability::{ValidateIndependent, ValidateReread, ValidateTargetApp, WriteSame};

#[test]
fn no_writer_certified_without_evidence() {
    // the real registry, against the real evidence directory
    let dir = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../private/evidence"));
    let claims = uncertified_claims(&registry(), &dir);
    assert!(claims.is_empty(), "certified without evidence: {claims:?}");
    assert!(registry().iter().flat_map(|m| &m.families).all(|f| !f.certified()), "today nothing is certified");
}

#[test]
fn the_gate_names_a_certified_family_that_has_no_evidence() {
    let d = tmp("gate");
    let all = [WriteSame, ValidateReread, ValidateIndependent, ValidateTargetApp];
    let m = manifest_with(&all, false);
    let c = uncertified_claims(std::slice::from_ref(&m), &d);
    assert_eq!(c.len(), 1);
    assert!(c[0].contains("fam") && c[0].contains("9"), "{c:?}");

    // evidence for another version is not evidence for this one
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("fam-8.json"), br#"{"family":"fam","version":"8"}"#).unwrap();
    assert_eq!(uncertified_claims(std::slice::from_ref(&m), &d).len(), 1);

    // evidence that does not say what it is evidence for does not count
    std::fs::write(d.join("fam-9.json"), b"{}").unwrap();
    assert_eq!(uncertified_claims(std::slice::from_ref(&m), &d).len(), 1);
    std::fs::write(d.join("fam-9.json"), b"not json").unwrap();
    assert_eq!(uncertified_claims(std::slice::from_ref(&m), &d).len(), 1);
    std::fs::write(d.join("fam-9.json"), br#"{"family":"fam","version":"8"}"#).unwrap();
    assert_eq!(uncertified_claims(std::slice::from_ref(&m), &d).len(), 1, "named for the wrong version");

    std::fs::write(d.join("fam-9.json"), br#"{"family":"other","version":"9"}"#).unwrap();
    assert_eq!(uncertified_claims(std::slice::from_ref(&m), &d).len(), 1, "named for the wrong family");

    std::fs::write(d.join("fam-9.json"), br#"{"family":"fam","version":"9"}"#).unwrap();
    assert!(uncertified_claims(std::slice::from_ref(&m), &d).is_empty());
}

#[test]
fn a_family_that_does_not_claim_certification_needs_no_evidence() {
    let d = tmp("nogate");
    for caps in [&[WriteSame, ValidateReread][..], &[WriteSame, ValidateReread, ValidateIndependent], &[ValidateTargetApp], &[]] {
        assert!(uncertified_claims(&[manifest_with(caps, true)], &d).is_empty(), "{caps:?}");
    }
}

#[test]
fn an_experimental_family_cannot_be_certified() {
    let d = tmp("exp");
    std::fs::write(d.join("fam-9.json"), br#"{"family":"fam","version":"9"}"#).unwrap();
    let all = [WriteSame, ValidateReread, ValidateIndependent, ValidateTargetApp];
    let c = uncertified_claims(&[manifest_with(&all, true)], &d);
    assert_eq!(c.len(), 1, "{c:?}");
    assert!(c[0].contains("sperimentale") || c[0].contains("experimental"), "{c:?}");
}
