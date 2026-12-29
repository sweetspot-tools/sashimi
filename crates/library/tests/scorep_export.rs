use sashimi_library::identity::{CompositionId, RevisionId, fingerprint};
use sashimi_library::manifest::parse_manifest;
use sashimi_library::project::{Occurrence, Pin, Project, RemoteRef};
use sashimi_library::revisions::MissingPinned;
use sashimi_library::scorep::{ExportError, ExportKind, PackageIndex, RevisionSource, SourceError, export_scorep, segment};
use std::cell::Cell;
use std::collections::HashMap;
use std::io::{Cursor, Read};

#[derive(Default)]
struct Source {
    files: HashMap<(String, String), Vec<u8>>,
    calls: Cell<usize>,
    io_error: bool,
}
impl Source {
    fn with(mut self, c: &str, r: &str, bytes: &[u8]) -> Source {
        self.files.insert((c.into(), r.into()), bytes.to_vec());
        self
    }
}
impl RevisionSource for Source {
    fn bytes(&self, c: &CompositionId, r: &RevisionId) -> Result<Vec<u8>, SourceError> {
        self.calls.set(self.calls.get() + 1);
        if self.io_error {
            return Err(SourceError::Io("disk".into()));
        }
        self.files.get(&(c.0.clone(), r.0.clone())).cloned().ok_or(SourceError::NotAvailable)
    }
}

fn occurrence(c: &str, pin: Pin) -> Occurrence {
    let mut o = Occurrence::new(CompositionId(c.into()), pin);
    o.remote = Some(RemoteRef { remote: "team".into(), path: format!("songs/{c}") });
    o.notes = format!("notes for {c}");
    o
}
fn rev(r: &str) -> Pin {
    Pin::Revision(RevisionId(r.into()))
}
/// A setlist: "alpha" appears twice with the same pin, "beta" at r2, "gamma" at r7.
fn project() -> (Project, Source) {
    let mut p = Project::from_template("Gig", "setlist").unwrap();
    p.id = sashimi_library::project::ProjectId("gig-1".into());
    for (c, r) in [("alpha", "r1"), ("beta", "r2"), ("alpha", "r1"), ("gamma", "r7")] {
        p.add_occurrence(occurrence(c, rev(r)));
    }
    let src = Source::default()
        .with("alpha", "r1", b"alpha at r1")
        .with("alpha", "r9", b"alpha newest, not pinned")
        .with("beta", "r2", b"beta at r2")
        .with("gamma", "r7", b"gamma at r7")
        .with("gamma", "r1", b"gamma old");
    (p, src)
}
fn export(p: &Project, kind: ExportKind, src: &Source) -> (Vec<u8>, sashimi_library::scorep::ExportReport) {
    let mut out = Cursor::new(Vec::new());
    let report = export_scorep(p, kind, src, &mut out).unwrap();
    (out.into_inner(), report)
}
fn entries(bytes: &[u8]) -> Vec<(String, Vec<u8>)> {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    (0..z.len())
        .map(|i| {
            let mut f = z.by_index(i).unwrap();
            let mut data = Vec::new();
            f.read_to_end(&mut data).unwrap();
            (f.name().unwrap().to_string(), data)
        })
        .collect()
}
fn names(bytes: &[u8]) -> Vec<String> {
    entries(bytes).into_iter().map(|(n, _)| n).collect()
}
fn get(bytes: &[u8], name: &str) -> Vec<u8> {
    entries(bytes).into_iter().find(|(n, _)| n == name).unwrap_or_else(|| panic!("{name} not in {:?}", names(bytes))).1
}

#[test]
fn complete_contains_exactly_the_pinned_revisions() {
    let (p, src) = project();
    let (bytes, report) = export(&p, ExportKind::Complete, &src);
    assert_eq!(ExportKind::default(), ExportKind::Complete);
    let want: Vec<(CompositionId, RevisionId)> = vec![("alpha", "r1"), ("beta", "r2"), ("gamma", "r7")].into_iter().map(|(c, r)| (CompositionId(c.into()), RevisionId(r.into()))).collect();
    assert_eq!(report.included, want, "the song that appears twice is one entry");
    assert_eq!(report.notice, None);
    assert_eq!(names(&bytes), vec!["package.json", "manifest.json", "compositions/alpha/r1.score", "compositions/beta/r2.score", "compositions/gamma/r7.score"]);
    assert_eq!(get(&bytes, "compositions/alpha/r1.score"), b"alpha at r1");
    assert_eq!(get(&bytes, "compositions/gamma/r7.score"), b"gamma at r7", "the pinned revision, not another one");
    // the manifest is the project, as it can be read back
    assert_eq!(parse_manifest(&get(&bytes, "manifest.json")).unwrap(), p);
    // the index says what is inside and how to check it
    let index: PackageIndex = serde_json::from_slice(&get(&bytes, "package.json")).unwrap();
    assert_eq!((index.format.as_str(), index.version, index.kind), ("scorep", 1, ExportKind::Complete));
    assert_eq!(index.entries.len(), 3);
    let a = &index.entries[0];
    assert_eq!((a.composition.0.as_str(), a.revision.as_str(), a.path.as_str(), a.size, a.fingerprint.clone()), ("alpha", "r1", "compositions/alpha/r1.score", 11, fingerprint(b"alpha at r1")));
}

#[test]
fn complete_has_no_history_objects() {
    let (p, src) = project();
    let (bytes, _) = export(&p, ExportKind::Complete, &src);
    for n in names(&bytes) {
        assert!(n == "package.json" || n == "manifest.json" || (n.starts_with("compositions/") && n.ends_with(".score")), "{n}");
        assert!(!n.contains(".git") && !n.contains("objects") && !n.contains("history"), "{n}");
    }
    assert!(!names(&bytes).iter().any(|n| n.contains("r9") || n.ends_with("gamma/r1.score")), "no other revision travels");
}

#[test]
fn lightweight_has_references_and_no_scores_and_states_access_requirement() {
    let (p, src) = project();
    let (bytes, report) = export(&p, ExportKind::Lightweight, &src);
    assert_eq!(src.calls.get(), 0, "nothing was read");
    assert!(report.included.is_empty());
    let notice = report.notice.expect("a lightweight package says what the recipient needs");
    assert!(notice.contains("accesso") && notice.contains("rete"), "{notice}");
    assert_eq!(names(&bytes), vec!["package.json", "manifest.json"]);
    let saved = parse_manifest(&get(&bytes, "manifest.json")).unwrap();
    assert_eq!(saved.occurrences[1].remote, Some(RemoteRef { remote: "team".into(), path: "songs/beta".into() }), "references stay");
    assert_eq!(saved.occurrences[1].pin, rev("r2"));
    let index: PackageIndex = serde_json::from_slice(&get(&bytes, "package.json")).unwrap();
    assert_eq!((index.kind, index.entries.len()), (ExportKind::Lightweight, 0));
}

#[test]
fn export_contains_no_personal_state_or_credentials() {
    let (p, src) = project();
    for kind in [ExportKind::Complete, ExportKind::Lightweight] {
        let (bytes, _) = export(&p, kind, &src);
        for (name, data) in entries(&bytes) {
            if name.ends_with(".score") {
                continue;
            }
            let text = String::from_utf8(data).unwrap().to_lowercase();
            for word in ["labels", "favorite", "token", "password", "secret", "credential", "quarantine", "opened"] {
                assert!(!text.contains(word), "{word} in {name}");
            }
        }
    }
}

#[test]
fn complete_export_fails_listing_missing_when_a_pinned_revision_is_unavailable() {
    let (mut p, mut src) = project();
    src.files.remove(&("beta".to_string(), "r2".to_string()));
    p.add_occurrence(Occurrence::new(CompositionId("delta".into()), Pin::Missing));
    let mut out = Cursor::new(Vec::new());
    let err = export_scorep(&p, ExportKind::Complete, &src, &mut out).unwrap_err();
    assert_eq!(err, ExportError::Missing(vec![MissingPinned { composition: CompositionId("beta".into()), pin: rev("r2") }, MissingPinned { composition: CompositionId("delta".into()), pin: Pin::Missing }]));
    assert!(out.into_inner().is_empty(), "no partial package");
    // a lightweight package does not need any of them
    assert!(export_scorep(&p, ExportKind::Lightweight, &src, &mut Cursor::new(Vec::new())).is_ok());
    // a failing source is its own error, not "missing"
    let (p2, mut src2) = project();
    src2.io_error = true;
    assert_eq!(export_scorep(&p2, ExportKind::Complete, &src2, &mut Cursor::new(Vec::new())).unwrap_err(), ExportError::Source("disk".into()));
}

#[test]
fn export_is_deterministic_for_same_input() {
    let (p, src) = project();
    let (a, _) = export(&p, ExportKind::Complete, &src);
    let (b, _) = export(&p, ExportKind::Complete, &src);
    assert_eq!(a, b);
    // and does not depend on the order the project lists its songs in
    let mut q = p.clone();
    q.occurrences.reverse();
    let (c, _) = export(&q, ExportKind::Complete, &src);
    assert_eq!(names(&a), names(&c));
    let (la, _) = export(&p, ExportKind::Lightweight, &src);
    let (lb, _) = export(&p, ExportKind::Lightweight, &src);
    assert_eq!(la, lb);
}

#[test]
fn hostile_identifiers_cannot_leave_the_compositions_folder() {
    let mut p = Project::new("Odd");
    let src = Source::default().with("../../etc/passwd", "..", b"x").with("external:ab12", "r/1", b"y").with("dot.", ".hidden", b"z").with("é ü", "r1", b"w");
    for (c, r) in [("../../etc/passwd", ".."), ("external:ab12", "r/1"), ("dot.", ".hidden"), ("é ü", "r1")] {
        p.add_occurrence(Occurrence::new(CompositionId(c.into()), rev(r)));
    }
    let (bytes, report) = export(&p, ExportKind::Complete, &src);
    assert_eq!(report.included.len(), 4);
    let mut seen = std::collections::HashSet::new();
    for n in names(&bytes).into_iter().skip(2) {
        let parts: Vec<&str> = n.split('/').collect();
        assert_eq!(parts.len(), 3, "{n}");
        assert!(parts[0] == "compositions" && parts[2].ends_with(".score"), "{n}");
        assert!(parts.iter().all(|s| !s.starts_with('.') && !s.contains(['\\', ':'])) && parts.iter().all(|s| *s != ".." && *s != "."), "{n}");
        assert!(seen.insert(n.clone()));
    }
    // the index remembers the real identifiers
    let index: PackageIndex = serde_json::from_slice(&get(&bytes, "package.json")).unwrap();
    assert!(index.entries.iter().any(|e| e.composition.0 == "../../etc/passwd" && e.revision == ".."));
    // segments are one-to-one: different identifiers never share a file
    assert_ne!(segment("a b").unwrap(), segment("a%20b").unwrap());
    assert_ne!(segment("a/b").unwrap(), segment("a_b").unwrap());
    assert_eq!(segment("plain-name_1.2").unwrap(), "plain-name_1.2");
    assert_eq!(segment(".x").unwrap(), "%2Ex");
    assert!(segment("").is_err() && segment(&"x".repeat(300)).is_err());
}

#[test]
fn unversioned_pins_travel_by_their_content_fingerprint() {
    let mut p = Project::new("Loose");
    let fp = fingerprint(b"loose bytes");
    p.add_occurrence(Occurrence::new(CompositionId("loose".into()), Pin::Unversioned(fp.clone())));
    let src = Source::default().with("loose", &fp.0, b"loose bytes");
    let (bytes, report) = export(&p, ExportKind::Complete, &src);
    assert_eq!(report.included, vec![(CompositionId("loose".into()), RevisionId(fp.0.clone()))]);
    let index: PackageIndex = serde_json::from_slice(&get(&bytes, "package.json")).unwrap();
    assert!(index.entries[0].unversioned);
    assert_eq!(index.entries[0].fingerprint, fp);
    // a source that serves other bytes than the fingerprint says is refused
    let wrong = Source::default().with("loose", &fp.0, b"changed bytes");
    assert_eq!(export_scorep(&p, ExportKind::Complete, &wrong, &mut Cursor::new(Vec::new())).unwrap_err(), ExportError::Source("il contenuto non corrisponde all'impronta fissata".into()));
}

#[test]
fn sizes_are_bounded_and_an_invalid_project_is_not_exported() {
    let mut p = Project::new("Big");
    p.add_occurrence(Occurrence::new(CompositionId("big".into()), rev("r1")));
    let src = Source::default().with("big", "r1", &vec![b'x'; sashimi_formats::MAX_BYTES as usize + 1]);
    assert_eq!(export_scorep(&p, ExportKind::Complete, &src, &mut Cursor::new(Vec::new())).unwrap_err(), ExportError::TooLarge);
    let ok = Source::default().with("big", "r1", &vec![b'x'; sashimi_formats::MAX_BYTES as usize]);
    assert!(export_scorep(&p, ExportKind::Complete, &ok, &mut Cursor::new(Vec::new())).is_ok());
    // a project that would not pass its own validation does not leave as a package
    let (mut bad, src) = project();
    bad.occurrences[0].group = Some(sashimi_library::project::GroupId("ghost".into()));
    assert!(matches!(export_scorep(&bad, ExportKind::Complete, &src, &mut Cursor::new(Vec::new())), Err(ExportError::Invalid(_))));
    // too many bytes in total: four files at the per-file limit make exactly the package limit; one more byte is too much
    struct Generated;
    impl RevisionSource for Generated {
        fn bytes(&self, c: &CompositionId, _: &RevisionId) -> Result<Vec<u8>, SourceError> {
            Ok(vec![b'y'; if c.0 == "extra" { 1 } else { sashimi_formats::MAX_BYTES as usize }])
        }
    }
    let mut many = Project::new("Many");
    for i in 0..4 {
        many.add_occurrence(Occurrence::new(CompositionId(format!("c{i}")), rev("r")));
    }
    assert_eq!(sashimi_library::scorep::MAX_PACKAGE_BYTES, 4 * sashimi_formats::MAX_BYTES);
    assert!(export_scorep(&many, ExportKind::Complete, &Generated, &mut Cursor::new(Vec::new())).is_ok(), "exactly the limit fits");
    many.add_occurrence(Occurrence::new(CompositionId("extra".into()), rev("r")));
    assert_eq!(export_scorep(&many, ExportKind::Complete, &Generated, &mut Cursor::new(Vec::new())).unwrap_err(), ExportError::TooLarge);
}

#[test]
fn identifier_segments_have_a_length_limit_and_a_song_missing_twice_is_listed_once() {
    assert!(segment(&"x".repeat(200)).is_ok());
    assert!(segment(&"x".repeat(201)).is_err());
    assert!(segment(&"é".repeat(34)).is_err(), "encoded bytes count, not characters");
    let mut p = Project::new("Gaps");
    p.add_occurrence(Occurrence::new(CompositionId("gap".into()), Pin::Missing));
    p.add_occurrence(Occurrence::new(CompositionId("gap".into()), Pin::Missing));
    let err = export_scorep(&p, ExportKind::Complete, &Source::default(), &mut Cursor::new(Vec::new())).unwrap_err();
    assert_eq!(err, ExportError::Missing(vec![MissingPinned { composition: CompositionId("gap".into()), pin: Pin::Missing }]));
}
