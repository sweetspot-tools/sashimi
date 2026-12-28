use sashimi_library::identity::{ItemKey, fingerprint};
use sashimi_library::probe::{DocumentProbe, ExternalProbe, ProbeError, read_capped};
use std::fs;
use std::io::{self, Read};
use std::path::PathBuf;

#[path = "../../formats/tests/fixture/mod.rs"]
mod fixture;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-probe-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn equal_bytes_at_two_paths_give_equal_fingerprints() {
    let d = dir("fp");
    let bytes = fixture::gp5_minimal(b"");
    fs::write(d.join("a.gp5"), &bytes).unwrap();
    fs::write(d.join("b.gp5"), &bytes).unwrap();
    let probe = ExternalProbe;
    let (a, b) = (probe.probe(&d.join("a.gp5")).unwrap(), probe.probe(&d.join("b.gp5")).unwrap());
    assert_eq!(a.key, b.key);
    assert_eq!(a.content, fingerprint(&bytes));
    let mut flipped = bytes.clone();
    let last = flipped.len() - 1;
    flipped[last] ^= 1;
    assert_ne!(fingerprint(&flipped), a.content);
}

#[test]
fn external_probe_never_assigns_composition_id() {
    let d = dir("ext");
    let bytes = fixture::gp5_minimal(b"");
    fs::write(d.join("a.gp5"), &bytes).unwrap();
    let p = ExternalProbe.probe(&d.join("a.gp5")).unwrap();
    assert_eq!(p.key, ItemKey::External(fingerprint(&bytes)));
    assert_eq!(p.revision, None);
    assert_eq!(p.meta.title, "Titolo");
    assert_eq!(p.meta.artist, "Artista");
    assert_eq!(p.meta.track_count, 1);
}

#[test]
fn probe_rejects_oversize() {
    let d = dir("big");
    let f = fs::File::create(d.join("big.gp5")).unwrap();
    f.set_len(sashimi_formats::MAX_BYTES + 1).unwrap();
    drop(f);
    assert_eq!(ExternalProbe.probe(&d.join("big.gp5")).unwrap_err(), ProbeError::TooLarge);
}

#[test]
fn reading_stops_one_byte_past_the_ceiling_whatever_the_source() {
    // an endless source: the reader must give up after MAX_BYTES + 1 bytes, not run out of memory
    struct Counting(u64);
    impl Read for Counting {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            self.0 += buf.len() as u64;
            buf.fill(0);
            Ok(buf.len())
        }
    }
    let mut src = Counting(0);
    let got = read_capped(&mut src, 1000).unwrap();
    assert_eq!(got.len(), 1001);
    assert!(src.0 <= 1000 + 64 * 1024, "{} bytes pulled from the source", src.0);
}

#[test]
fn probe_failure_does_not_modify_file() {
    let d = dir("fail");
    let p = d.join("junk.gp5");
    fs::write(&p, b"this is not a tablature").unwrap();
    let before = (fs::read(&p).unwrap(), fs::metadata(&p).unwrap().modified().unwrap());
    let err = ExternalProbe.probe(&p).unwrap_err();
    assert!(matches!(err, ProbeError::Unreadable(_)), "{err:?}");
    assert_eq!(before, (fs::read(&p).unwrap(), fs::metadata(&p).unwrap().modified().unwrap()));
}

#[test]
fn a_missing_file_is_unreadable_not_a_panic() {
    assert!(matches!(ExternalProbe.probe(&dir("none").join("nope.gp5")), Err(ProbeError::Unreadable(_))));
}
