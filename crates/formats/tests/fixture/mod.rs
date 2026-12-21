//! Deterministic inputs for the format tests. Real scores are private; these are built byte by byte.
#![allow(dead_code)]

fn i32le(out: &mut Vec<u8>, v: i32) {
    out.extend_from_slice(&v.to_le_bytes());
}

/// Length-prefixed string as the gp5 reader expects: size including the length byte, the length byte, the text.
fn string(out: &mut Vec<u8>, s: &str) {
    i32le(out, s.len() as i32 + 1);
    out.push(s.len() as u8);
    out.extend_from_slice(s.as_bytes());
}

/// Fixed-width field: a length byte then `size` bytes, padded with zeros.
fn fixed(out: &mut Vec<u8>, s: &str, size: usize) {
    out.push(s.len() as u8);
    let mut b = s.as_bytes().to_vec();
    b.resize(size, 0);
    out.extend_from_slice(&b);
}

/// A one-bar, one-track, empty Guitar Pro 5.10 file. `lyrics` fills the first lyrics block, which Sashimi does not read.
pub fn gp5_minimal(lyrics: &[u8]) -> Vec<u8> {
    gp5_with("5.10", lyrics, [4, 4])
}

/// The same file under another version header and time signature. The body keeps the 5.10 layout.
pub fn gp5_with(version: &str, lyrics: &[u8], ts: [u8; 2]) -> Vec<u8> {
    let mut o = Vec::new();
    fixed(&mut o, &format!("FICHIER GUITAR PRO v{version}"), 30);
    string(&mut o, "Titolo");
    string(&mut o, "");
    string(&mut o, "Artista");
    for _ in 0..6 {
        string(&mut o, "");
    }
    i32le(&mut o, 0); // notices
    i32le(&mut o, 0);
    for i in 0..5 {
        i32le(&mut o, 0);
        let text: &[u8] = if i == 0 { lyrics } else { b"" };
        i32le(&mut o, text.len() as i32);
        o.extend_from_slice(text);
    }
    o.extend_from_slice(&[0; 19]);
    o.extend_from_slice(&[0; 30]);
    for _ in 0..11 {
        string(&mut o, "");
    }
    i32le(&mut o, 120); // tempo
    o.push(0);
    o.push(0); // key
    i32le(&mut o, 0);
    for _ in 0..64 {
        i32le(&mut o, 27); // program
        o.extend_from_slice(&[13, 8]);
        o.extend_from_slice(&[0; 6]);
    }
    o.extend_from_slice(&[0; 38]);
    i32le(&mut o, 0);
    i32le(&mut o, 1); // bars
    i32le(&mut o, 1); // tracks
    // bar 0: time signature 4/4 given, no repeats
    o.push(3);
    o.extend_from_slice(&ts);
    o.extend_from_slice(&[0; 4]);
    o.push(0);
    o.push(0);
    // track 0
    o.push(0);
    o.push(0);
    fixed(&mut o, "Chitarra", 40);
    i32le(&mut o, 6);
    for s in [64, 59, 55, 50, 45, 40, 0] {
        i32le(&mut o, s);
    }
    i32le(&mut o, 1); // port
    i32le(&mut o, 1); // channel
    o.extend_from_slice(&[0; 8]);
    i32le(&mut o, 0); // capo
    o.extend_from_slice(&[10, 20, 30, 0]);
    o.extend_from_slice(&[0; 49]);
    string(&mut o, "");
    string(&mut o, "");
    o.push(0);
    // bar 0, track 0: two empty voices
    i32le(&mut o, 0);
    i32le(&mut o, 0);
    o
}
