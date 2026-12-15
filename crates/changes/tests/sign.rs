use sashimi_changes::package::{Base, Declared, Limits, Package, PackageError, digest, read_package, write_package};
use sashimi_changes::sign::{SigningKey, hex, sign, sign_package, verify};
use serde_json::json;

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn sample() -> Package {
    Package {
        identity: "doc-1".into(),
        base: Base::Revision("r0".into()),
        revisions: vec![],
        changes: vec![json!({"id": "c1", "kind": "replace", "scope": "note", "target": "n1", "field": "f", "barId": "b1", "trackId": "t1", "before": 3, "after": 5})],
        comments: vec![],
        author: Declared { name: "Ada".into(), email: None },
        context: json!({"bars": [{"id": "b1"}], "tracks": [{"id": "t1", "bars": [[[{"id": "bt1", "notes": [{"id": "n1", "f": 3}]}]]]}]}),
        reply: None,
        signature: None,
    }
}

#[test]
fn sign_verify_roundtrip() {
    let d = digest(&sample());
    let sig = sign(&d, &key(1));
    // the index is the place of the matching key in the list of keys the recipient knows
    assert_eq!(verify(&d, &sig, &[key(2).verifying_key(), key(1).verifying_key(), key(3).verifying_key()]), Some(1));
}

#[test]
fn tampered_digest_fails() {
    let mut d = digest(&sample());
    let sig = sign(&d, &key(1));
    d[0] ^= 1;
    assert_eq!(verify(&d, &sig, &[key(1).verifying_key()]), None);
}

#[test]
fn unknown_key_returns_none() {
    let d = digest(&sample());
    let sig = sign(&d, &key(1));
    assert_eq!(verify(&d, &sig, &[key(2).verifying_key()]), None);
    assert_eq!(verify(&d, &sig, &[]), None);
}

#[test]
fn key_material_never_serialized() {
    let seed = key(7).to_bytes();
    let signed = sign_package(&sample(), &key(7));
    // neither the typed package nor any entry of the file holds the secret, in text, hexadecimal or raw bytes
    let text = serde_json::to_string(&signed).unwrap();
    assert!(!text.contains(&hex(&seed)));
    assert!(text.contains(&hex(key(7).verifying_key().as_bytes())));
    let bytes = write_package(&signed);
    assert!(!bytes.windows(32).any(|w| w == seed));
    let read = read_package(&bytes, &Limits::default()).unwrap();
    assert!(!serde_json::to_string(&read).unwrap().contains(&hex(&seed)));
}

#[test]
fn a_signed_package_reads_back_with_its_signer() {
    let signed = sign_package(&sample(), &key(4));
    let back = read_package(&write_package(&signed), &Limits::default()).unwrap();
    assert_eq!(back, signed);
    assert_eq!(back.signature.as_ref().unwrap().key, hex(key(4).verifying_key().as_bytes()));
}

#[test]
fn the_digest_does_not_depend_on_the_signature() {
    let p = sample();
    assert_eq!(digest(&p), digest(&sign_package(&p, &key(4))));
}

#[test]
fn a_package_changed_after_signing_is_refused() {
    let mut signed = sign_package(&sample(), &key(4));
    signed.changes[0]["after"] = json!(9);
    assert_eq!(read_package(&write_package(&signed), &Limits::default()), Err(PackageError::BadSignature));
    let mut other = sign_package(&sample(), &key(4));
    other.author.name = "Mallory".into();
    assert_eq!(read_package(&write_package(&other), &Limits::default()), Err(PackageError::BadSignature));
}

#[test]
fn a_signature_copied_onto_another_package_is_refused() {
    let signed = sign_package(&sample(), &key(4));
    let mut other = sample();
    other.identity = "doc-2".into();
    other.signature = signed.signature.clone();
    assert_eq!(read_package(&write_package(&other), &Limits::default()), Err(PackageError::BadSignature));
}

#[test]
fn a_signature_that_is_not_a_signature_is_refused() {
    let mut p = sign_package(&sample(), &key(4));
    p.signature.as_mut().unwrap().sig = "abcd".into();
    assert!(matches!(read_package(&write_package(&p), &Limits::default()), Err(PackageError::Malformed(_))));
    let mut q = sign_package(&sample(), &key(4));
    q.signature.as_mut().unwrap().key = "zz".repeat(32);
    assert!(matches!(read_package(&write_package(&q), &Limits::default()), Err(PackageError::Malformed(_))));
}

#[test]
fn an_unsigned_package_has_no_signature_and_is_accepted() {
    let back = read_package(&write_package(&sample()), &Limits::default()).unwrap();
    assert_eq!(back.signature, None);
}
