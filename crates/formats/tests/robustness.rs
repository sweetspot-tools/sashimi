//! Damaged input must produce an error or a valid document, never a panic.
//! Real scores are private: files in `private/samples` are used when present.

fn samples() -> Vec<(String, Vec<u8>)> {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../private/samples");
    std::fs::read_dir(dir).into_iter().flatten().flatten()
        .filter_map(|e| Some((e.file_name().to_string_lossy().into_owned(), std::fs::read(e.path()).ok()?)))
        .collect()
}

#[test]
fn rejects_unknown_content() {
    for b in [&b""[..], b"ciao", b"PK\x03\x04", b"BCFZ", b"BCFZ\xff\xff\xff\xff", b"BCFS", b"\x18FICHIER GUITAR PRO v5.10", b"\x18FICHIER GUITAR PRO v3.00      "] {
        assert!(sashimi_formats::open(b).is_err());
    }
}

#[test]
fn samples_open() {
    for (name, b) in samples() {
        sashimi_formats::open(&b).unwrap_or_else(|e| panic!("{name}: {e}"));
    }
}

#[test]
fn damaged_samples_never_panic() {
    for (_, b) in samples() {
        let mut seed = 0x9e37_79b9_u64;
        let mut next = || { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; seed as usize };
        for _ in 0..150 {
            let _ = sashimi_formats::open(&b[..next() % b.len()]);
            let mut c = b.clone();
            for _ in 0..4 { let i = next() % c.len(); c[i] = next() as u8; }
            let _ = sashimi_formats::open(&c);
        }
    }
}
