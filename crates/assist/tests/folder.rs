use sashimi_assist::folder::{read_tags, scan, TagSuggestion, MAX_FILES};
use std::fs;
use std::io::{Cursor, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("sashimi-folder-{}-{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn syncsafe(n: usize) -> [u8; 4] {
    [((n >> 21) & 0x7f) as u8, ((n >> 14) & 0x7f) as u8, ((n >> 7) & 0x7f) as u8, (n & 0x7f) as u8]
}
fn id3_frame(id: &str, text: &str) -> Vec<u8> {
    let mut body = vec![3u8]; // UTF-8, which is ID3v2.4
    body.extend_from_slice(text.as_bytes());
    let mut f = id.as_bytes().to_vec();
    f.extend_from_slice(&syncsafe(body.len()));
    f.extend_from_slice(&[0, 0]);
    f.extend(body);
    f
}
/// A small MP3: an ID3v2.4 tag, then a few silent MPEG frames of `payload` bytes in all.
fn mp3(artist: Option<&str>, genre: Option<&str>, payload: usize) -> Vec<u8> {
    let mut frames = Vec::new();
    if let Some(a) = artist { frames.extend(id3_frame("TPE1", a)); }
    if let Some(g) = genre { frames.extend(id3_frame("TCON", g)); }
    let mut out = b"ID3".to_vec();
    out.extend_from_slice(&[4, 0, 0]);
    out.extend_from_slice(&syncsafe(frames.len()));
    out.extend(frames);
    let mut left = payload;
    while left > 0 {
        let n = left.min(417);
        let mut frame = vec![0u8; n];
        if n >= 4 { frame[..4].copy_from_slice(&[0xFF, 0xFB, 0x90, 0x00]); }
        out.extend(frame);
        left -= n;
    }
    out
}
fn vorbis_comments(items: &[(&str, &str)]) -> Vec<u8> {
    let vendor = b"test";
    let mut b = (vendor.len() as u32).to_le_bytes().to_vec();
    b.extend_from_slice(vendor);
    b.extend_from_slice(&(items.len() as u32).to_le_bytes());
    for (k, v) in items {
        let s = format!("{k}={v}");
        b.extend_from_slice(&(s.len() as u32).to_le_bytes());
        b.extend_from_slice(s.as_bytes());
    }
    b
}
/// A FLAC: stream info, a Vorbis comment block, then `payload` bytes that stand in for audio frames.
fn flac(items: &[(&str, &str)], payload: usize) -> Vec<u8> {
    let mut out = b"fLaC".to_vec();
    out.extend_from_slice(&[0x00, 0, 0, 34]);
    out.extend_from_slice(&[0x10, 0x00, 0x10, 0x00, 0, 0, 0, 0, 0, 0]);
    out.extend_from_slice(&(((44100u64) << 44) | (1u64 << 41) | (15u64 << 36)).to_be_bytes());
    out.extend_from_slice(&[0u8; 16]);
    let c = vorbis_comments(items);
    out.extend_from_slice(&[0x84, (c.len() >> 16) as u8, (c.len() >> 8) as u8, c.len() as u8]);
    out.extend(c);
    out.extend(std::iter::repeat(0xAB).take(payload));
    out
}
fn put(dir: &Path, name: &str, bytes: &[u8]) {
    let p = dir.join(name);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, bytes).unwrap();
}
fn find<'a>(v: &'a [TagSuggestion], kind: &str, name: &str) -> Option<&'a TagSuggestion> {
    v.iter().find(|s| s.kind == kind && s.name == name)
}

#[test]
fn scan_counts_artists_and_genres_from_tags() {
    let d = temp("count");
    put(&d, "a1.mp3", &mp3(Some("Radiohead"), Some("Alternative Rock"), 2000));
    put(&d, "a2.mp3", &mp3(Some("Radiohead"), Some("Alternative Rock"), 2000));
    put(&d, "a3.flac", &flac(&[("ARTIST", "Radiohead"), ("GENRE", "Art Rock")], 500));
    put(&d, "sub/b1.flac", &flac(&[("ARTIST", "Portishead"), ("GENRE", "Trip Hop")], 500));
    put(&d, "sub/b2.mp3", &mp3(Some("Portishead"), None, 2000));
    put(&d, "c1.mp3", &mp3(Some("Björk"), None, 2000));
    let got = scan(&d, 10);
    let artists: Vec<_> = got.iter().filter(|s| s.kind == "artist").map(|s| (s.name.as_str(), s.count)).collect();
    assert_eq!(artists, vec![("Radiohead", 3), ("Portishead", 2), ("Björk", 1)]);
    assert_eq!(find(&got, "genre", "Alternative Rock").unwrap().count, 2);
    assert_eq!(find(&got, "genre", "Art Rock").unwrap().count, 1);
    assert_eq!(find(&got, "genre", "Trip Hop").unwrap().count, 1);
    fs::remove_dir_all(&d).unwrap();
}

#[test]
fn counts_sort_descending_then_by_name_and_the_limit_applies_per_kind() {
    let d = temp("limit");
    for (i, a) in ["Zed", "Abe", "Mid", "Mid"].iter().enumerate() {
        put(&d, &format!("{i}.mp3"), &mp3(Some(a), Some("Rock"), 1000));
    }
    let got = scan(&d, 2);
    let artists: Vec<_> = got.iter().filter(|s| s.kind == "artist").map(|s| s.name.as_str()).collect();
    assert_eq!(artists, vec!["Mid", "Abe"]);
    assert_eq!(got.iter().filter(|s| s.kind == "genre").count(), 1);
    fs::remove_dir_all(&d).unwrap();
}

#[test]
fn the_same_artist_in_different_case_counts_once_with_the_first_spelling() {
    let d = temp("case");
    put(&d, "1.mp3", &mp3(Some("Massive Attack"), None, 1000));
    put(&d, "2.mp3", &mp3(Some("MASSIVE ATTACK"), None, 1000));
    let got = scan(&d, 10);
    let artists: Vec<_> = got.iter().filter(|s| s.kind == "artist").collect();
    assert_eq!(artists.len(), 1);
    assert_eq!(artists[0].count, 2);
    fs::remove_dir_all(&d).unwrap();
}

#[test]
fn untagged_and_non_audio_files_are_ignored() {
    let d = temp("ignore");
    put(&d, "plain.mp3", &mp3(None, None, 2000));
    put(&d, "notes.txt", b"ARTIST=Nobody");
    put(&d, "cover.jpg", &[0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]);
    put(&d, "broken.flac", b"this is not a flac");
    put(&d, "empty.mp3", b"");
    put(&d, "tagged-but-wrong-name.txt", &mp3(Some("Hidden"), None, 1000));
    let got = scan(&d, 10);
    assert!(got.is_empty(), "{got:?}");
    fs::remove_dir_all(&d).unwrap();
}

#[test]
fn an_unreadable_or_missing_folder_gives_nothing() {
    assert!(scan(Path::new("/definitely/not/here"), 10).is_empty());
    let d = temp("file");
    put(&d, "a.mp3", &mp3(Some("X"), None, 1000));
    assert!(scan(&d.join("a.mp3"), 10).is_empty());
    fs::remove_dir_all(&d).unwrap();
}

#[cfg(unix)]
#[test]
fn scan_never_follows_symlinks_out_of_the_folder() {
    let outside = temp("outside");
    put(&outside, "secret.mp3", &mp3(Some("Outside Artist"), None, 1000));
    put(&outside, "deep/more.mp3", &mp3(Some("Outside Deep"), None, 1000));
    let d = temp("links");
    put(&d, "mine.mp3", &mp3(Some("Inside Artist"), None, 1000));
    std::os::unix::fs::symlink(&outside, d.join("linked-dir")).unwrap();
    std::os::unix::fs::symlink(outside.join("secret.mp3"), d.join("linked-file.mp3")).unwrap();
    let got = scan(&d, 10);
    let names: Vec<_> = got.iter().filter(|s| s.kind == "artist").map(|s| s.name.as_str()).collect();
    assert_eq!(names, vec!["Inside Artist"]);
    fs::remove_dir_all(&d).unwrap();
    fs::remove_dir_all(&outside).unwrap();
}

#[cfg(unix)]
#[test]
fn a_symlink_given_as_the_folder_itself_is_not_followed() {
    let real = temp("real");
    put(&real, "a.mp3", &mp3(Some("Real"), None, 1000));
    let link = std::env::temp_dir().join(format!("sashimi-folder-top-{}", std::process::id()));
    let _ = fs::remove_file(&link);
    std::os::unix::fs::symlink(&real, &link).unwrap();
    assert!(scan(&link, 10).is_empty());
    fs::remove_file(&link).unwrap();
    fs::remove_dir_all(&real).unwrap();
}

struct Counting<R> { inner: R, read: u64 }
impl<R: Read> Read for Counting<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.read += n as u64;
        Ok(n)
    }
}
impl<R: Seek> Seek for Counting<R> {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> { self.inner.seek(pos) }
}

#[test]
fn scan_reads_tags_only() {
    for (label, bytes) in [
        ("mp3", mp3(Some("Big"), Some("Rock"), 6_000_000)),
        ("flac", flac(&[("ARTIST", "Big"), ("GENRE", "Rock")], 6_000_000)),
    ] {
        let mut r = Counting { inner: Cursor::new(bytes), read: 0 };
        let tags = read_tags(&mut r);
        assert!(tags.iter().any(|(k, v)| k == "artist" && v == "Big"), "{label}: {tags:?}");
        assert!(r.read < 200_000, "{label}: read {} bytes of a 6 MB file", r.read);
    }
}

#[test]
fn only_a_bounded_number_of_files_is_visited() {
    let d = temp("many");
    for i in 0..(MAX_FILES + 20) {
        put(&d, &format!("{i:05}.mp3"), &mp3(Some(&format!("Artist {i}")), None, 400));
    }
    let got = scan(&d, 100_000);
    let artists = got.iter().filter(|s| s.kind == "artist").count();
    assert!(artists <= MAX_FILES, "{artists}");
    assert!(artists > 0);
    fs::remove_dir_all(&d).unwrap();
}

#[test]
fn names_are_trimmed_bounded_and_numeric_genre_codes_dropped() {
    let d = temp("clean");
    put(&d, "1.mp3", &mp3(Some("  Spaced  "), Some("(17)"), 1000));
    put(&d, "2.mp3", &mp3(Some(&"x".repeat(500)), Some("Rock"), 1000));
    let got = scan(&d, 10);
    assert!(find(&got, "artist", "Spaced").is_some(), "{got:?}");
    assert!(got.iter().all(|s| s.name.chars().count() <= 80));
    assert!(got.iter().all(|s| !s.name.trim().is_empty() && s.name.trim() == s.name));
    assert!(find(&got, "genre", "(17)").is_none());
    assert!(find(&got, "genre", "17").is_none());
    assert!(find(&got, "genre", "Rock").is_some());
    fs::remove_dir_all(&d).unwrap();
}

#[test]
fn equal_counts_are_listed_by_name() {
    let d = temp("ties");
    for n in ["Kilo", "Alfa", "Zulu", "Bravo", "Mike", "Delta", "Echo", "Hotel", "Lima", "Oscar", "Papa", "Tango"] {
        put(&d, &format!("{n}.mp3"), &mp3(Some(n), None, 800));
    }
    let names: Vec<_> = scan(&d, 20).into_iter().map(|s| s.name).collect();
    let mut sorted = names.clone();
    sorted.sort();
    assert_eq!(names, sorted);
    fs::remove_dir_all(&d).unwrap();
}

#[test]
fn folders_nested_too_deep_are_not_entered() {
    let d = temp("deep");
    let mut path = String::new();
    for i in 0..16 { path.push_str(&format!("d{i}/")); }
    put(&d, &format!("{path}deep.mp3"), &mp3(Some("Too Deep"), None, 800));
    put(&d, "d0/d1/ok.mp3", &mp3(Some("Shallow"), None, 800));
    let names: Vec<_> = scan(&d, 10).into_iter().map(|s| s.name).collect();
    assert_eq!(names, vec!["Shallow"]);
    fs::remove_dir_all(&d).unwrap();
}

#[test]
fn numeric_genre_codes_and_the_album_artist_fallback() {
    let d = temp("codes");
    put(&d, "a.flac", &flac(&[("ALBUMARTIST", "Group"), ("GENRE", "17")], 100));
    put(&d, "b.flac", &flac(&[("ARTIST", "Solo"), ("ALBUMARTIST", "Group")], 100));
    let got = scan(&d, 10);
    assert!(find(&got, "artist", "Group").is_some(), "{got:?}");
    assert!(find(&got, "artist", "Solo").is_some());
    assert!(find(&got, "artist", "Group").unwrap().count == 1);
    assert!(got.iter().all(|s| s.kind != "genre"), "{got:?}");
    fs::remove_dir_all(&d).unwrap();
}

#[test]
fn one_file_counts_a_repeated_genre_once() {
    let d = temp("repeat");
    put(&d, "a.flac", &flac(&[("ARTIST", "A"), ("GENRE", "Rock"), ("GENRE", "rock"), ("GENRE", "Rock")], 100));
    let got = scan(&d, 10);
    assert_eq!(find(&got, "genre", "Rock").unwrap().count, 1);
    fs::remove_dir_all(&d).unwrap();
}
