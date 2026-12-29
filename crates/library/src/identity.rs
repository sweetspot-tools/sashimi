//! Durable identities: what the catalog and the projects point at, never a path.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Stable identity of a native composition (UUID v4 text). It survives renames, moves and remote locations.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct CompositionId(pub String);
impl CompositionId {
    pub fn new() -> CompositionId {
        CompositionId(uuid::Uuid::new_v4().to_string())
    }
}
impl CompositionId {
    const EXTERNAL: &'static str = "external:";

    /// How a project refers to an external-format document, which has no durable identity of its own: by its content. The
    /// reference ends when the document is saved as `.score` and gets a real identifier.
    pub fn external(content: &Fingerprint) -> CompositionId {
        CompositionId(format!("{}{}", Self::EXTERNAL, content.0))
    }

    pub fn is_external(&self) -> bool {
        self.0.starts_with(Self::EXTERNAL)
    }

    /// The catalog key of the document this composition names: a `.score` by identity, an external document by content.
    pub fn item_key(&self) -> ItemKey {
        match self.external_content() {
            Some(fp) => ItemKey::External(fp),
            None => ItemKey::Native(self.clone()),
        }
    }

    /// The content an external reference stands for.
    pub fn external_content(&self) -> Option<Fingerprint> {
        self.0.strip_prefix(Self::EXTERNAL).map(|h| Fingerprint(h.to_string()))
    }
}
impl Default for CompositionId {
    fn default() -> Self {
        CompositionId::new()
    }
}

/// One revision of a composition, as the history names it.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct RevisionId(pub String);

/// Hex SHA-256 of a file's bytes. It says what the content is and nothing about where it lives.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Fingerprint(pub String);

pub fn fingerprint(bytes: &[u8]) -> Fingerprint {
    let digest = Sha256::digest(bytes);
    Fingerprint(digest.iter().map(|b| format!("{b:02x}")).collect())
}

/// What identifies an indexed document: a native composition by its identifier, an external one by its content only.
/// Native identity begins when a document is saved as `.score`.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum ItemKey {
    Native(CompositionId),
    External(Fingerprint),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprint_is_stable_and_content_only() {
        let a = fingerprint(b"the same bytes");
        assert_eq!(a, fingerprint(b"the same bytes"));
        assert_ne!(a, fingerprint(b"the same bytez"));
        assert_eq!(a.0.len(), 64);
        assert!(a.0.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
    }

    #[test]
    fn a_new_composition_id_is_a_fresh_uuid_every_time() {
        let (a, b) = (CompositionId::new(), CompositionId::new());
        assert_ne!(a, b);
        assert_eq!(a.0.len(), 36);
    }
}
