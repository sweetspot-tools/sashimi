use sashimi_formats::fsio::{check_midi, write_atomic};
use std::fs;

fn smf(format: u16, tracks: u16, body: &[u8]) -> Vec<u8> {
    let mut v = b"MThd".to_vec();
    v.extend_from_slice(&6u32.to_be_bytes());
    v.extend_from_slice(&format.to_be_bytes());
    v.extend_from_slice(&tracks.to_be_bytes());
    v.extend_from_slice(&960u16.to_be_bytes());
    v.extend_from_slice(body);
    v
}
fn track(data: &[u8]) -> Vec<u8> {
    let mut v = b"MTrk".to_vec();
    v.extend_from_slice(&(data.len() as u32).to_be_bytes());
    v.extend_from_slice(data);
    v
}
const END: [u8; 4] = [0, 0xff, 0x2f, 0];

#[test]
fn check_midi_accepts_a_well_formed_file() {
    assert!(check_midi(&smf(1, 2, &[track(&END), track(&END)].concat())).is_ok());
    assert!(check_midi(&smf(0, 1, &track(&END))).is_ok());
}

#[test]
fn check_midi_rejects_what_is_not_a_midi_file() {
    assert!(check_midi(b"").is_err());
    assert!(check_midi(b"garbage").is_err());
    assert!(check_midi(&smf(1, 1, &track(&END))[1..]).is_err());
    let mut bad_len = smf(1, 1, &track(&END));
    bad_len[7] = 7;
    assert!(check_midi(&bad_len).is_err());
    assert!(check_midi(&smf(3, 1, &track(&END))).is_err());
    assert!(check_midi(&smf(1, 0, b"")).is_err());
}

#[test]
fn check_midi_rejects_a_missing_or_cut_track() {
    assert!(check_midi(&smf(1, 2, &track(&END))).is_err());
    let whole = smf(1, 1, &track(&END));
    assert!(check_midi(&whole[..whole.len() - 1]).is_err());
    assert!(check_midi(&smf(1, 1, &[b"MTrx".to_vec(), vec![0, 0, 0, 0]].concat())).is_err());
    let mut tail = smf(1, 1, &track(&END));
    tail.push(0);
    assert!(check_midi(&tail).is_err());
}

#[test]
fn check_midi_is_strict_about_tags_division_and_track_ends() {
    let mut tag = smf(1, 1, &track(&END));
    tag[3] = b'x';
    assert!(check_midi(&tag).is_err());
    let mut other = smf(1, 1, &track(&END));
    other[17] = b'x';
    assert!(check_midi(&other).is_err());
    let mut zero = smf(1, 1, &track(&END));
    zero[12] = 0;
    zero[13] = 0;
    assert!(check_midi(&zero).is_err());
    assert!(check_midi(&smf(1, 1, &track(&[0, 0x90, 60, 64]))).is_err());
}

#[test]
fn a_failed_check_keeps_the_previous_file_and_leaves_no_temporary() {
    let d = std::env::temp_dir().join(format!("sashimi-midi-{}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    let p = d.join("out.mid");
    let old = smf(1, 1, &track(&END));
    fs::write(&p, &old).unwrap();
    assert!(write_atomic(&p, b"garbage", None, &check_midi).is_err());
    assert_eq!(fs::read(&p).unwrap(), old);
    assert!(fs::read_dir(&d).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".tmp")));
    let new = smf(1, 2, &[track(&END), track(&END)].concat());
    write_atomic(&p, &new, None, &check_midi).unwrap();
    assert_eq!(fs::read(&p).unwrap(), new);
}
