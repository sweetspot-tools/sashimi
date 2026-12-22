//! Damaged input must produce an error or a valid document, never a panic.
//! Real scores are private: files in `private/samples` are used when present.

mod fixture;

const DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../private/samples");

/// Every sample but the manifest that describes them.
fn samples() -> Vec<(String, Vec<u8>)> {
    std::fs::read_dir(DIR).into_iter().flatten().flatten()
        .filter(|e| e.file_name() != "manifest.json")
        .filter_map(|e| Some((e.file_name().to_string_lossy().into_owned(), std::fs::read(e.path()).ok()?)))
        .collect()
}

#[test]
fn rejects_unknown_content() {
    for b in [&b""[..], b"ciao", b"PK\x03\x04", b"BCFZ", b"BCFZ\xff\xff\xff\xff", b"BCFS", b"\x18FICHIER GUITAR PRO v5.10", b"\x18FICHIER GUITAR PRO v3.00      "] {
        assert!(sashimi_formats::open(b).is_err());
    }
}

/// With a manifest, each sample must do what the manifest says (open, recover or be refused); without one every sample must open.
#[test]
fn samples_open() {
    if std::path::Path::new(DIR).join("manifest.json").exists() {
        let problems = fixture::check_corpus(std::path::Path::new(DIR));
        assert!(problems.is_empty(), "{problems:#?}");
        return;
    }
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
            if b.is_empty() {
                break;
            }
            let _ = sashimi_formats::open(&b[..next() % b.len()]);
            let mut c = b.clone();
            for _ in 0..4 { let i = next() % c.len(); c[i] = next() as u8; }
            let _ = sashimi_formats::open(&c);
        }
    }
}

/// Found by the adversarial set: the slot of a track in the mixer table was computed in i32 from the port and channel the file gives.
#[test]
fn extreme_port_and_channel_values_never_overflow() {
    for (port, channel) in [(i32::MAX, 1), (i32::MIN, 1), (1, i32::MAX), (1, i32::MIN), (i32::MAX, i32::MAX), (i32::MIN, i32::MIN), (0x0800_0000, 16), (-1, -1), (0, 0)] {
        let b = fixture::Blocks { port: Some(port), channel: Some(channel), ..Default::default() };
        let bytes = fixture::gp5_build("5.10", b"", [4, 4], &b);
        let r = sashimi_formats::open(&bytes);
        assert!(r.is_ok() || r.is_err(), "{port} {channel}");
    }
}

#[test]
fn the_smallest_string_size_never_overflows() {
    // the length field of the first string after the version header (a length byte and 30 bytes), at its most negative: `size - 1` must not wrap or panic
    let mut f = fixture::gp5_minimal(b"");
    f[31..35].copy_from_slice(&i32::MIN.to_le_bytes());
    let r = std::panic::catch_unwind(|| sashimi_formats::open(&f));
    assert!(r.is_ok(), "the reader panicked on a string size of i32::MIN");
}
