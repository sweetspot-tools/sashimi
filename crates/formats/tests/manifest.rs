//! Capability manifests: what each adapter declares, independently per level, and when it may be used at all.

use sashimi_formats::manifest::{Capability, FamilyCaps, Manifest, SASHIMI_API, family, family_in, registry, usable};
use sashimi_formats::model::PROVENANCE_SCHEMA;
use sashimi_formats::profile::{Family, FormatId, capabilities};
use std::collections::BTreeSet;

fn caps(c: &[Capability]) -> BTreeSet<Capability> {
    c.iter().copied().collect()
}

#[test]
fn read_only_families_are_not_writable() {
    let all: Vec<_> = registry().into_iter().flat_map(|m| m.families).collect();
    assert!(!all.is_empty());
    let readers = ["gp5", "gpx", "gp"];
    for name in readers {
        assert!(all.iter().any(|f| f.family == name), "{name} is declared");
    }
    for f in all.iter().filter(|f| readers.contains(&f.family)) {
        // the one exception is the experimental gp5 5.10 writer, which `gp5_write.rs` tests
        let experimental_writer = f.family == "gp5" && f.version == "5.10";
        assert_eq!(f.writable(), experimental_writer, "{} {}", f.family, f.version);
        assert_eq!(f.experimental, experimental_writer, "{} {}", f.family, f.version);
        assert!(f.caps.contains(&Capability::Detect) && f.caps.contains(&Capability::Read));
        assert!(f.caps.contains(&Capability::ReadRecovery));
    }
}

#[test]
fn serializer_alone_is_not_advertised() {
    for m in registry() {
        for f in &m.families {
            if f.caps.contains(&Capability::WriteSame) && !f.certified() {
                assert!(f.experimental, "{} {} writes without certification and is not marked experimental", f.family, f.version);
            }
        }
    }
}

#[test]
fn certification_needs_all_four_proofs() {
    let mk = |c: &[Capability]| FamilyCaps { family: "x", version: "1", caps: caps(c), experimental: false };
    use Capability::*;
    assert!(mk(&[WriteSame, ValidateReread, ValidateIndependent, ValidateTargetApp]).certified());
    for missing in [WriteSame, ValidateReread, ValidateIndependent, ValidateTargetApp] {
        let mut c = vec![WriteSame, ValidateReread, ValidateIndependent, ValidateTargetApp];
        c.retain(|x| *x != missing);
        assert!(!mk(&c).certified(), "without {missing:?}");
    }
    assert!(mk(&[WriteSame]).writable());
    assert!(!mk(&[ValidateReread, ValidateIndependent, ValidateTargetApp]).writable());
}

#[test]
fn every_adapter_declares_schema_range() {
    for m in registry() {
        assert!(m.schema.contains(&PROVENANCE_SCHEMA), "{}", m.id);
        assert!(m.sashimi_api.contains(&SASHIMI_API), "{}", m.id);
        assert!(usable(&m).is_ok(), "{}", m.id);
    }
}

#[test]
fn unsupported_schema_disables_cleanly() {
    let base = registry().remove(0);
    let bad = Manifest { schema: 9..=9, ..base };
    let err = usable(&bad).unwrap_err();
    assert!(err.contains("schema"), "{err}");
}

#[test]
fn unsupported_api_disables_cleanly() {
    let base = registry().remove(0);
    let bad = Manifest { sashimi_api: 9..=9, ..base };
    assert!(usable(&bad).unwrap_err().contains("API"));
}

#[test]
fn the_profile_view_follows_the_registry() {
    for (fam, name) in [(Family::Gp5, "gp5"), (Family::Gpx, "gpx"), (Family::Gp, "gp")] {
        let f = family(name, None).expect("declared");
        let c = capabilities(&FormatId { family: fam, version: String::new() });
        assert_eq!(c.read, f.caps.contains(&Capability::Read), "{name}");
        // experimental writers are declared in the registry but are never the implicit save target
        assert_eq!(c.write_same, f.caps.contains(&Capability::WriteSame) && !f.experimental, "{name}");
        assert_eq!(c.validate_by_reread, f.caps.contains(&Capability::ValidateReread), "{name}");
        assert_eq!(c.preserve_unknown, f.caps.contains(&Capability::PreserveUnknown), "{name}");
    }
}

#[test]
fn registry_serializes_for_the_interface() {
    let v = serde_json::to_value(registry()).unwrap();
    let first = &v[0];
    assert!(first["id"].is_string() && first["families"][0]["caps"].is_array());
    assert!(first["families"][0]["caps"].as_array().unwrap().iter().any(|c| c == "read"));
    assert!(first["families"][0]["experimental"].is_boolean());
}

#[test]
fn lookup_by_version_falls_back_to_the_family() {
    assert_eq!(family("gp5", Some("5.10")).unwrap().version, "5.10");
    assert_eq!(family("gp5", Some("5.00")).unwrap().version, "5.00");
    assert_eq!(family("gp5", Some("9.9")).unwrap().family, "gp5");
    assert!(family("nope", None).is_none());
}

#[test]
fn a_disabled_adapter_declares_nothing() {
    let bad = Manifest { schema: 9..=9, ..registry().remove(0) };
    assert!(family_in(vec![bad], "gp5", None).is_none());
}
