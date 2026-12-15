//! Storage prototype for the packed shallow history of a versioned `.score` (spec 003, Remaining decisions).
//!
//! It measures, on a synthetic but realistic edit history, what the git pack format costs inside the container:
//! file size after 200 edits with a window of four preceding revisions plus the current one, latency of one save,
//! size after the repack that follows a confirmed push, and whether a damaged pack is refused.
//!
//! The system `git` binary is used here only as a measuring tool, with an emptied environment, no system or user
//! configuration, hooks disabled, and a repository created fresh for every save. The embedded history is never a
//! repository: only a pack and a one-line shallow boundary are taken from the file. The production reader and writer
//! (Task 20) must do the same in process, without ever running a binary from the document.
//!
//! Run: `cargo run --release --example history_proto`. It exits non-zero when a budget is broken.

use sashimi_formats::fsio::{fingerprint, to_hex};
use sashimi_formats::history::{Kind, Revision, Window, retained};
use sashimi_formats::native::{NativeDoc, pack};
use std::collections::BTreeSet;
use std::io::{Cursor, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Instant;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

/// Assumption for "a normal composition file well below several megabytes". To be confirmed by the spec's owner.
const MAX_SIZE: u64 = 2 * 1024 * 1024;
/// Assumption for an interactive save. To be confirmed.
const MAX_SAVE_MS: u128 = 200;
const EDITS: usize = 200;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

/// A four-track, 120-bar song in the shape of the real model: bars of beats of notes, canonical key order.
fn song(rng: &mut Rng) -> Vec<Vec<Vec<String>>> {
    (0..4).map(|_| (0..120).map(|_| bar(rng)).collect()).collect()
}
fn bar(rng: &mut Rng) -> Vec<String> {
    (0..8)
        .map(|_| {
            let notes: Vec<String> = (0..1 + rng.below(3)).map(|_| format!(r#"{{"f":{},"s":{}}}"#, rng.below(20), rng.below(6))).collect();
            format!(r#"{{"d":8,"notes":[{}]}}"#, notes.join(","))
        })
        .collect()
}
fn render(tracks: &[Vec<Vec<String>>]) -> String {
    let ts: Vec<String> = tracks
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let bars: Vec<String> = t.iter().map(|b| format!("[[{}]]", b.join(","))).collect();
            format!(r#"{{"bars":[{}],"id":"t{i}","name":"Traccia {i}"}}"#, bars.join(","))
        })
        .collect();
    let bars: Vec<String> = (0..120).map(|_| r#"{"key":0,"ts":[4,4]}"#.to_owned()).collect();
    format!(r#"{{"artist":"","bars":[{}],"title":"Prova","tracks":[{}]}}"#, bars.join(","), ts.join(","))
}
/// One edit: one to three bars rewritten, now and then a bar added to the end of a track's tail.
fn edit(tracks: &mut [Vec<Vec<String>>], rng: &mut Rng) {
    for _ in 0..1 + rng.below(3) {
        let (t, b) = (rng.below(tracks.len()), rng.below(120));
        tracks[t][b] = bar(rng);
    }
}

// ---- git as a measuring tool, never as part of the product ----

struct Git {
    dir: PathBuf,
}
impl Git {
    fn run(&self, args: &[&str], stdin: &[u8], date: u64) -> std::io::Result<(bool, Vec<u8>)> {
        let mut c = Command::new("git");
        c.env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap_or_default())
            .env("HOME", &self.dir)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_DIR", &self.dir)
            .env("GIT_AUTHOR_NAME", "s")
            .env("GIT_AUTHOR_EMAIL", "s@s")
            .env("GIT_COMMITTER_NAME", "s")
            .env("GIT_COMMITTER_EMAIL", "s@s")
            .env("GIT_AUTHOR_DATE", format!("{date} +0000"))
            .env("GIT_COMMITTER_DATE", format!("{date} +0000"))
            .args(["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "gc.auto=0"])
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child = c.spawn()?;
        let mut input = child.stdin.take().unwrap();
        let data = stdin.to_vec();
        // feed on a thread: a large pack on stdin must not deadlock against the output pipe
        let feeder = std::thread::spawn(move || {
            let _ = input.write_all(&data);
        });
        let out = child.wait_with_output()?;
        let _ = feeder.join();
        Ok((out.status.success(), out.stdout))
    }
    fn ok(&self, args: &[&str], stdin: &[u8], date: u64) -> Vec<u8> {
        let (ok, out) = self.run(args, stdin, date).expect("git runs");
        assert!(ok, "git {args:?} failed");
        out
    }
    fn text(&self, args: &[&str], stdin: &[u8], date: u64) -> String {
        String::from_utf8(self.ok(args, stdin, date)).unwrap().trim().to_owned()
    }
}

/// What a versioned file holds besides the current state.
#[derive(Clone, Default)]
struct Embedded {
    pack: Vec<u8>,
    head: String,
    /// Oldest commit of the shallow history: its parents are not in the pack.
    boundary: String,
}

fn scratch(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-hist-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

/// One save: open the embedded history into a fresh repository, add the new revision, keep the window, pack again.
fn save(prev: &Embedded, state: &str, n: usize) -> Embedded {
    let dir = scratch("cycle");
    let g = Git { dir: dir.clone() };
    let date = 1_700_000_000 + n as u64 * 60;
    std::process::Command::new("git").env_clear().args(["init", "--bare", "-q"]).arg(&dir).status().expect("git init");
    if !prev.pack.is_empty() {
        std::fs::write(dir.join("shallow"), format!("{}\n", prev.boundary)).unwrap();
        g.ok(&["index-pack", "--stdin"], &prev.pack, date);
        g.ok(&["update-ref", "refs/heads/main", &prev.head], b"", date);
    }
    let blob = g.text(&["hash-object", "-w", "--stdin"], state.as_bytes(), date);
    let tree = g.text(&["mktree"], format!("100644 blob {blob}\tcurrent.json\n").as_bytes(), date);
    let mut args = vec!["commit-tree", tree.as_str(), "-m", "revision"];
    if !prev.head.is_empty() {
        args.extend(["-p", prev.head.as_str()]);
    }
    let head = g.text(&args, b"", date);
    g.ok(&["update-ref", "refs/heads/main", &head], b"", date);

    // Everything but the head has been pushed and confirmed; the head is the current state.
    let ids: Vec<String> = g.text(&["rev-list", "refs/heads/main"], b"", date).lines().rev().map(str::to_owned).collect();
    let revs: Vec<Revision> = ids
        .iter()
        .enumerate()
        .map(|(i, id)| Revision { id: id.clone(), state_hash: fingerprint(id.as_bytes()), kind: Kind::Automatic, synced: i + 1 < ids.len(), offline_pinned: false })
        .collect();
    let keep: BTreeSet<String> = retained(&revs, &Window::default(), true, &[]);
    let boundary = ids.iter().find(|i| keep.contains(*i)).expect("the head is always retained").clone();
    std::fs::write(dir.join("shallow"), format!("{boundary}\n")).unwrap();
    let pack = g.ok(&["pack-objects", "--revs", "--stdout", "--window=10", "--depth=50", "-q"], b"refs/heads/main\n", date);
    let _ = std::fs::remove_dir_all(&dir);
    Embedded { pack, head, boundary }
}

fn options(method: CompressionMethod) -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(method).last_modified_time(zip::DateTime::default())
}

/// The container with the history entry under a given compression of that entry.
fn container(state: &str, e: &Embedded, history: CompressionMethod) -> Vec<u8> {
    let base = pack(&NativeDoc::new("proto-doc", state)).unwrap();
    let mut zin = zip::ZipArchive::new(Cursor::new(base)).unwrap();
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..zin.len() {
        z.raw_copy_file(zin.by_index_raw(i).unwrap()).unwrap();
    }
    let meta = format!(r#"{{"boundary":"{}","head":"{}","packSha256":"{}"}}"#, e.boundary, e.head, to_hex(&fingerprint(&e.pack)));
    z.start_file("history/meta.json", options(CompressionMethod::Stored)).unwrap();
    z.write_all(meta.as_bytes()).unwrap();
    z.start_file("history/pack", options(history)).unwrap();
    z.write_all(&e.pack).unwrap();
    z.finish().unwrap().into_inner()
}

fn pct(v: &mut [u128], p: f64) -> u128 {
    v.sort_unstable();
    v[((v.len() as f64 * p).ceil() as usize).clamp(1, v.len()) - 1]
}

/// Opens `pack` the way a reader would: fresh repository, shallow boundary from the container, strict object checks.
/// Returns the number of revisions reachable from `head` when it is accepted.
fn open_pack(pack: &[u8], e: &Embedded) -> Option<usize> {
    let dir = scratch("verify");
    std::process::Command::new("git").env_clear().args(["init", "--bare", "-q"]).arg(&dir).status().expect("git init");
    std::fs::write(dir.join("shallow"), format!("{}\n", e.boundary)).unwrap();
    let g = Git { dir: dir.clone() };
    let ok = g.run(&["index-pack", "--stdin", "--strict"], pack, 0).map(|(ok, _)| ok).unwrap_or(false);
    let count = ok.then(|| {
        g.ok(&["update-ref", "refs/heads/main", &e.head], b"", 0);
        g.text(&["rev-list", "--count", "refs/heads/main"], b"", 0).parse().unwrap()
    });
    let _ = std::fs::remove_dir_all(&dir);
    count
}

fn deflated_len(data: &[u8]) -> u64 {
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    z.start_file("x", options(CompressionMethod::Deflated)).unwrap();
    z.write_all(data).unwrap();
    z.finish().unwrap().into_inner().len() as u64
}

fn main() {
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    let mut tracks = song(&mut rng);
    let mut state = render(&tracks);
    let current_size = state.len();

    let mut e = Embedded::default();
    let mut latencies = Vec::new();
    let mut sizes = (0u64, 0u64);
    let mut timings_zip = Vec::new();
    for n in 0..EDITS {
        edit(&mut tracks, &mut rng);
        state = render(&tracks);
        let t = Instant::now();
        e = save(&e, &state, n);
        let stored = container(&state, &e, CompressionMethod::Stored);
        latencies.push(t.elapsed().as_millis());
        let t = Instant::now();
        let deflated = container(&state, &e, CompressionMethod::Deflated);
        timings_zip.push(t.elapsed().as_millis());
        sizes = (stored.len() as u64, deflated.len() as u64);
    }
    let base = pack(&NativeDoc::new("proto-doc", &state)).unwrap().len() as u64;
    // what five full copies of the state would cost without delta packing
    let full_states_deflated = deflated_len(state.as_bytes()) * 5 + base;
    let p50 = pct(&mut latencies.clone(), 0.5);
    let p95 = pct(&mut latencies, 0.95);
    let zip_p95 = pct(&mut timings_zip, 0.95);

    // after a push is confirmed the file is repacked once more with only the window: measure that explicitly
    let repacked = {
        let again = save(&e, &state, EDITS);
        container(&state, &again, CompressionMethod::Stored).len() as u64
    };

    // damaged history: a flipped byte and a truncation must both be refused
    let mut flipped = e.pack.clone();
    let mid = flipped.len() / 2;
    flipped[mid] ^= 0x55;
    let truncated = e.pack[..e.pack.len() - 40].to_vec();
    let expected = fingerprint(&e.pack);
    let seal_rejects = fingerprint(&flipped) != expected && fingerprint(&truncated) != expected;
    let git_rejects = open_pack(&flipped, &e).is_none() && open_pack(&truncated, &e).is_none();
    let revisions = open_pack(&e.pack, &e);
    let intact_accepted = revisions == Some(5);

    println!("history storage prototype: {EDITS} edits, window 4 + current, 4 tracks x 120 bars");
    println!("{:<46}{:>12}", "measure", "value");
    println!("{:<46}{:>12}", "current state, bytes", current_size);
    println!("{:<46}{:>12}", ".score without history, bytes", base);
    println!("{:<46}{:>12}", "history pack, bytes", e.pack.len());
    println!("{:<46}{:>12}", "layout A: pack stored in zip, total bytes", sizes.0);
    println!("{:<46}{:>12}", "layout B: pack deflated in zip, total bytes", sizes.1);
    println!("{:<46}{:>12}", "reference: 5 full states, no deltas, about", full_states_deflated);
    println!("{:<46}{:>12}", "revisions reachable from the head", revisions.map_or("refused".into(), |n| n.to_string()));
    println!("{:<46}{:>12}", "after repack following a confirmed push, bytes", repacked);
    println!("{:<46}{:>12}", "save latency p50 (ms, layout A)", p50);
    println!("{:<46}{:>12}", "save latency p95 (ms, layout A)", p95);
    println!("{:<46}{:>12}", "extra zip pass for layout B p95 (ms)", zip_p95);
    println!("{:<46}{:>12}", "sealed pack rejects flipped and truncated", seal_rejects);
    println!("{:<46}{:>12}", "git index-pack --strict rejects them too", git_rejects);
    println!("layout chosen: `history/pack` stored (a pack is already zlib-compressed), `history/meta.json` with head, shallow boundary and the pack's SHA-256");

    let mut failed = Vec::new();
    if sizes.0 > MAX_SIZE {
        failed.push(format!("size {} > {MAX_SIZE}", sizes.0));
    }
    if p95 > MAX_SAVE_MS {
        failed.push(format!("save p95 {p95} ms > {MAX_SAVE_MS} ms"));
    }
    if repacked > MAX_SIZE {
        failed.push(format!("repacked size {repacked} > {MAX_SIZE}"));
    }
    if !seal_rejects || !git_rejects || !intact_accepted {
        failed.push(format!("integrity: sealed {seal_rejects}, git {git_rejects}, intact window of five {intact_accepted}"));
    }
    if !failed.is_empty() {
        eprintln!("BUDGETS BROKEN: {}", failed.join("; "));
        std::process::exit(1);
    }
    println!("budgets hold: size <= {MAX_SIZE} bytes, save p95 <= {MAX_SAVE_MS} ms, damaged history refused");
}
