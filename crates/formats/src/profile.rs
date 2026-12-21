//! What each format family can do. One signature table serves both `detect` and `open`.

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Family {
    Gp5,
    Gpx,
    Gp,
    Score,
}

impl Family {
    /// Name used in the interface and in saved preferences.
    pub fn as_str(self) -> &'static str {
        match self {
            Family::Gp5 => "gp5",
            Family::Gpx => "gpx",
            Family::Gp => "gp",
            Family::Score => "score",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FormatId {
    pub family: Family,
    pub version: String,
}

/// Each adapter declares independently what it can do (Spec 003, adapter capability profiles).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Capabilities {
    pub detect: bool,
    pub read: bool,
    pub preserve_unknown: bool,
    pub write_same: bool,
    pub write_other_version: bool,
    pub loss_analysis: bool,
    pub validate_by_reread: bool,
}

/// Format from content, never from a file name.
pub fn detect(bytes: &[u8]) -> Option<FormatId> {
    let id = |family, version: &str| Some(FormatId { family, version: version.into() });
    if bytes.starts_with(b"PK\x03\x04") {
        // a zip with a native `meta.json` is a score; any other zip is a Guitar Pro candidate
        match crate::native::peek_schema(bytes) {
            Some(schema) => id(Family::Score, &schema.to_string()),
            None => id(Family::Gp, "7"),
        }
    } else if bytes.starts_with(b"BCFZ") || bytes.starts_with(b"BCFS") {
        id(Family::Gpx, "6")
    } else if bytes.get(1..20) == Some(b"FICHIER GUITAR PRO ") {
        // the header is a length-prefixed string such as "FICHIER GUITAR PRO v5.10"
        let len = *bytes.first()? as usize;
        let text = bytes.get(1..1 + len).map(|t| String::from_utf8_lossy(t).into_owned()).unwrap_or_default();
        id(Family::Gp5, text.rsplit('v').next().filter(|v| !v.contains(' ')).unwrap_or(""))
    } else {
        None
    }
}

pub fn capabilities(id: &FormatId) -> Capabilities {
    use crate::manifest::{Capability::*, family};
    match id.family {
        // external families: the manifest registry is the one place that declares what an adapter can do
        Family::Gp5 | Family::Gpx | Family::Gp => {
            let f = family(id.family.as_str(), Some(&id.version));
            let can = |c| f.as_ref().is_some_and(|f| f.can(c));
            Capabilities {
                detect: can(Detect),
                read: can(Read),
                preserve_unknown: can(PreserveUnknown),
                // an experimental writer is never selected implicitly: Save does not target it, only an explicit choice does
                write_same: can(WriteSame) && f.as_ref().is_some_and(|f| !f.experimental),
                write_other_version: can(WriteOther),
                loss_analysis: can(LossAnalysis),
                validate_by_reread: can(ValidateReread),
            }
        }
        Family::Score => Capabilities {
            detect: true,
            read: true,
            preserve_unknown: true,
            write_same: true,
            write_other_version: true,
            loss_analysis: true,
            validate_by_reread: true,
        },
    }
}
