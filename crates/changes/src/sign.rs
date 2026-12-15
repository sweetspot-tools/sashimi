//! Signing of change packages (ed25519). A signature binds a package's content to a public key; whether that key belongs to someone
//! the reader knows is the reader's decision. Secret keys are never part of a package or of any file this crate writes:
//! `sign_package` borrows a key and returns a package that holds only the public key and the signature.

use crate::package::{Package, PackageError, PackageSignature, digest};
pub use ed25519_dalek::{Signature, SigningKey, VerifyingKey};
use ed25519_dalek::Signer;

pub fn sign(package_digest: &[u8; 32], key: &SigningKey) -> Signature {
    key.sign(package_digest)
}

/// The place, in `known`, of the first key that made this signature, or `None` when none of them did.
pub fn verify(package_digest: &[u8; 32], sig: &Signature, known: &[VerifyingKey]) -> Option<usize> {
    known.iter().position(|k| k.verify_strict(package_digest, sig).is_ok())
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) || !text.is_ascii() {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}

/// The package with its signature set, or replaced. The content is not touched.
pub fn sign_package(p: &Package, key: &SigningKey) -> Package {
    let sig = sign(&digest(p), key);
    Package { signature: Some(PackageSignature { key: hex(key.verifying_key().as_bytes()), sig: hex(&sig.to_bytes()) }), ..p.clone() }
}

/// A package that carries a signature must carry a valid one for its own content. No signature is fine.
pub fn check_signature(p: &Package) -> Result<(), PackageError> {
    let Some(s) = &p.signature else { return Ok(()) };
    let bad = |what: &str| PackageError::Malformed(format!("firma non valida: {what}"));
    let key: [u8; 32] = unhex(&s.key).and_then(|b| b.try_into().ok()).ok_or_else(|| bad("chiave"))?;
    let sig: [u8; 64] = unhex(&s.sig).and_then(|b| b.try_into().ok()).ok_or_else(|| bad("firma"))?;
    let key = VerifyingKey::from_bytes(&key).map_err(|_| bad("chiave"))?;
    match verify(&digest(p), &Signature::from_bytes(&sig), &[key]) {
        Some(_) => Ok(()),
        None => Err(PackageError::BadSignature),
    }
}
