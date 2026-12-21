//! What each adapter declares it can do, per family and version, one capability at a time.
//! A capability is evidence-backed and independent: a serializer existing does not make a family writable to the user
//! (`certified` needs the full set of proofs, and anything short of it stays `experimental`).

use crate::Result;
use crate::model::PROVENANCE_SCHEMA;
use serde::Serialize;
use std::collections::BTreeSet;
use std::ops::RangeInclusive;

/// Version of the contract between Sashimi and its adapters.
pub const SASHIMI_API: u32 = 1;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum Capability {
    Detect,
    Read,
    ReadRecovery,
    PreserveUnknown,
    WriteSame,
    WriteOther,
    LossAnalysis,
    ValidateReread,
    ValidateIndependent,
    ValidateTargetApp,
}

#[derive(Serialize, Clone, Debug)]
pub struct FamilyCaps {
    pub family: &'static str,
    pub version: &'static str,
    pub caps: BTreeSet<Capability>,
    pub experimental: bool,
}

impl FamilyCaps {
    /// A writer is certified only with every proof: it writes the same version, re-reading agrees, an independent parser agrees,
    /// and the original application opens the result.
    pub fn certified(&self) -> bool {
        use Capability::*;
        [WriteSame, ValidateReread, ValidateIndependent, ValidateTargetApp].iter().all(|c| self.caps.contains(c))
    }

    pub fn writable(&self) -> bool {
        self.caps.contains(&Capability::WriteSame)
    }

    pub fn can(&self, c: Capability) -> bool {
        self.caps.contains(&c)
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: &'static str,
    pub version: &'static str,
    /// Interchange schemas the adapter reads and writes.
    pub schema: RangeInclusive<u32>,
    /// Versions of the Sashimi adapter contract it was built for.
    pub sashimi_api: RangeInclusive<u32>,
    pub families: Vec<FamilyCaps>,
}

fn reader(id: &'static str, family: &'static str, versions: &[&'static str]) -> Manifest {
    use Capability::*;
    Manifest {
        id,
        version: env!("CARGO_PKG_VERSION"),
        schema: PROVENANCE_SCHEMA..=PROVENANCE_SCHEMA,
        sashimi_api: SASHIMI_API..=SASHIMI_API,
        families: versions.iter().map(|v| FamilyCaps { family, version: v, caps: [Detect, Read, ReadRecovery].into_iter().collect(), experimental: false }).collect(),
    }
}

/// Every adapter built into this version of Sashimi. The native format is not an adapter and is not listed.
pub fn registry() -> Vec<Manifest> {
    let mut gp5 = reader("sashimi.gp5", "gp5", &["5.10", "5.00"]);
    // the gp5 writer is clean-room and only re-read by this crate's own reader: it writes 5.10, and it stays experimental
    gp5.families[0].caps.extend([Capability::WriteSame, Capability::ValidateReread, Capability::LossAnalysis]);
    gp5.families[0].experimental = true;
    vec![gp5, reader("sashimi.gpx", "gpx", &["6"]), reader("sashimi.gp", "gp", &["7"])]
}

/// Whether Sashimi may load an adapter at all. A refusal disables that adapter and nothing else.
pub fn usable(m: &Manifest) -> Result<()> {
    if !m.schema.contains(&PROVENANCE_SCHEMA) {
        return Err(format!("L'adattatore {} usa lo schema {}..={}, non il {PROVENANCE_SCHEMA}: disattivato.", m.id, m.schema.start(), m.schema.end()));
    }
    if !m.sashimi_api.contains(&SASHIMI_API) {
        return Err(format!("L'adattatore {} è fatto per l'API {}..={}, non la {SASHIMI_API}: disattivato.", m.id, m.sashimi_api.start(), m.sashimi_api.end()));
    }
    Ok(())
}

/// The declared capabilities of a family, for a version when it is known; the first declared version of the family otherwise.
pub fn family(name: &str, version: Option<&str>) -> Option<FamilyCaps> {
    family_in(registry(), name, version)
}

/// Same lookup over any set of manifests. An adapter that is not usable contributes nothing.
pub fn family_in(manifests: Vec<Manifest>, name: &str, version: Option<&str>) -> Option<FamilyCaps> {
    let all: Vec<FamilyCaps> = manifests.into_iter().filter(|m| usable(m).is_ok()).flat_map(|m| m.families).filter(|f| f.family == name).collect();
    version.and_then(|v| all.iter().find(|f| f.version == v)).or(all.first()).cloned()
}
