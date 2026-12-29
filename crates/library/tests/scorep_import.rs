use sashimi_library::catalog::{Availability, Catalog, CopyRole};
use sashimi_library::identity::{CompositionId, Fingerprint, ItemKey, RevisionId, fingerprint};
use sashimi_library::manifest::{load_project, save_project};
use sashimi_library::probe::{DocumentProbe, HeaderProbe, ModifiedState, Probe, ProbeError};
use sashimi_library::project::{Occurrence, Pin, Project, ProjectId, RemoteRef};
use sashimi_library::remote::RemoteDescriptor;
use sashimi_library::revisions::{RevisionStore, RevisionSummary};
use sashimi_library::scorep::{CompositionDecision, Difference, ExportKind, ImportError, ImportLimits, ImportPlan, PackageIndex, ProjectChoice, ProjectMatch, RevisionSource, SourceError, apply_import, export_scorep, plan_import};
use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sashimi-library-scorep-import-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}
fn score(id: &str, rev: &str, title: &str) -> Vec<u8> {
    format!(r#"{{"id":"{id}","rev":"{rev}","title":"{title}"}}"#).into_bytes()
}
fn rev(r: &str) -> Pin {
    Pin::Revision(RevisionId(r.into()))
}
fn occ(c: &str, pin: Pin) -> Occurrence {
    let mut o = Occurrence::new(CompositionId(c.into()), pin);
    o.remote = Some(RemoteRef { remote: "team".into(), path: format!("songs/{c}") });
    o
}

#[derive(Default)]
struct Source(HashMap<(String, String), Vec<u8>>);
impl RevisionSource for Source {
    fn bytes(&self, c: &CompositionId, r: &RevisionId) -> Result<Vec<u8>, SourceError> {
        self.0.get(&(c.0.clone(), r.0.clone())).cloned().ok_or(SourceError::NotAvailable)
    }
}
/// What the history knows: (composition, newer, older).
#[derive(Default)]
struct Hist(Vec<(String, String, String)>);
impl RevisionStore for Hist {
    fn latest(&self, _: &CompositionId) -> Option<RevisionSummary> {
        None
    }
    fn has(&self, _: &CompositionId, _: &RevisionId) -> bool {
        true
    }
    fn is_newer(&self, c: &CompositionId, candidate: &RevisionId, than: &RevisionId) -> bool {
        self.0.iter().any(|(x, n, o)| x == &c.0 && n == &candidate.0 && o == &than.0)
    }
}

/// A gig with "alpha" at r1, "beta" at r2, "gamma" at r3, and the package that carries it.
fn gig() -> Project {
    let mut p = Project::from_template("Gig", "setlist").unwrap();
    p.id = ProjectId("gig-1".into());
    for (c, r) in [("alpha", "r1"), ("beta", "r2"), ("gamma", "r3")] {
        p.add_occurrence(occ(c, rev(r)));
    }
    p
}
fn package_of(p: &Project, kind: ExportKind) -> Vec<u8> {
    let mut s = Source::default();
    for o in &p.occurrences {
        if let Pin::Revision(r) = &o.pin {
            s.0.insert((o.composition.0.clone(), r.0.clone()), score(&o.composition.0, &r.0, &format!("Song {}", o.composition.0)));
        }
    }
    let mut out = Cursor::new(Vec::new());
    export_scorep(p, kind, &s, &mut out).unwrap();
    out.into_inner()
}
fn catalog(name: &str) -> Catalog {
    let mut c = Catalog::open(&dir(&format!("{name}-cat"))).unwrap();
    c.add_remote(RemoteDescriptor { id: "team".into(), provider: "git".into(), url: "https://git.example.org/team.git".into(), authorized: true }).unwrap();
    c
}
fn plan(bytes: &[u8], cat: &Catalog, existing: &[Project]) -> Result<ImportPlan, ImportError> {
    plan_import(Cursor::new(bytes.to_vec()), cat, existing, &Hist::default(), &ImportLimits::default())
}
fn decisions(p: &ImportPlan) -> Vec<(String, CompositionDecision)> {
    p.compositions.iter().map(|c| (c.composition.0.clone(), c.decision)).collect()
}
fn local_file(cat: &mut Catalog, folder: &Path, file: &str, id: &str, r: &str) -> PathBuf {
    fs::create_dir_all(folder).unwrap();
    let path = folder.join(file);
    fs::write(&path, score(id, r, &format!("Local {id}"))).unwrap();
    cat.add_individual(&path, &HeaderProbe).unwrap();
    path
}

// building and bending zip files

fn raw_zip(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in entries {
        z.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(data).unwrap();
    }
    z.finish().unwrap().into_inner()
}
fn read_all(bytes: &[u8]) -> Vec<(String, Vec<u8>)> {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    (0..z.len())
        .map(|i| {
            let mut f = z.by_index(i).unwrap();
            let mut d = Vec::new();
            f.read_to_end(&mut d).unwrap();
            (f.name().unwrap().to_string(), d)
        })
        .collect()
}
fn rebuilt(bytes: &[u8], f: impl Fn(&str, Vec<u8>) -> Vec<(String, Vec<u8>)>) -> Vec<u8> {
    let entries: Vec<(String, Vec<u8>)> = read_all(bytes).into_iter().flat_map(|(n, d)| f(&n, d)).collect();
    raw_zip(&entries.iter().map(|(n, d)| (n.as_str(), d.clone())).collect::<Vec<_>>())
}
fn with_extra(bytes: &[u8], extra: &[(&str, &[u8])]) -> Vec<u8> {
    let mut e = read_all(bytes);
    e.extend(extra.iter().map(|(n, d)| (n.to_string(), d.to_vec())));
    raw_zip(&e.iter().map(|(n, d)| (n.as_str(), d.clone())).collect::<Vec<_>>())
}
fn edit_index(bytes: &[u8], f: impl Fn(&mut serde_json::Value)) -> Vec<u8> {
    rebuilt(bytes, |n, d| {
        if n == "package.json" {
            let mut v: serde_json::Value = serde_json::from_slice(&d).unwrap();
            f(&mut v);
            vec![(n.to_string(), serde_json::to_vec(&v).unwrap())]
        } else {
            vec![(n.to_string(), d)]
        }
    })
}
fn files_under(d: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(d) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() { out.extend(files_under(&p)) } else { out.push(p) }
        }
    }
    out.sort();
    out
}

#[test]
fn limits_have_the_documented_defaults() {
    let l = ImportLimits::default();
    assert_eq!((l.max_entries, l.max_entry_bytes, l.max_total_bytes, l.max_ratio), (20_000, sashimi_formats::MAX_BYTES, 1024 * 1024 * 1024, 100));
}

#[test]
fn identity_matched_composition_is_compared_not_duplicated() {
    let mut cat = catalog("compare");
    let lib = dir("compare-lib");
    local_file(&mut cat, &lib, "mine.score", "alpha", "r1");
    let bytes = package_of(&gig(), ExportKind::Complete);
    let p = plan(&bytes, &cat, &[]).unwrap();
    assert_eq!(decisions(&p), vec![("alpha".into(), CompositionDecision::SameAsLocal), ("beta".into(), CompositionDecision::Add), ("gamma".into(), CompositionDecision::Add)]);
    assert!(matches!(p.project, ProjectMatch::New));
    let result = apply_import(&mut cat, p, None, &lib, &HeaderProbe).unwrap();
    assert_eq!(cat.item_count().unwrap(), 3, "alpha was not added a second time");
    let alpha = cat.item_by_key(&ItemKey::Native(CompositionId("alpha".into()))).unwrap().unwrap();
    assert_eq!(alpha.paths.len(), 1);
    assert_eq!(result.written.len(), 2);
    assert!(result.kept_local.is_empty());
    assert_eq!(result.project, ProjectId("gig-1".into()));
}

#[test]
fn newer_or_divergent_local_content_is_never_overwritten() {
    let mut cat = catalog("never-overwrite");
    let lib = dir("never-overwrite-lib");
    // alpha: the package pins r1 and this computer is at r9, which the history says is newer.
    let a = local_file(&mut cat, &lib, "alpha.score", "alpha", "r9");
    // beta: this computer is at an unrelated revision.
    let b = local_file(&mut cat, &lib, "beta.score", "beta", "r-other");
    // gamma: the same revision as the package, but edited here since.
    let g = local_file(&mut cat, &lib, "gamma.score", "gamma", "r3");
    let mut gi = cat.item_by_key(&ItemKey::Native(CompositionId("gamma".into()))).unwrap().unwrap();
    gi.paths[0].modified = ModifiedState::Modified;
    cat.upsert_item(gi).unwrap();
    let before: Vec<Vec<u8>> = [&a, &b, &g].iter().map(|p| fs::read(p).unwrap()).collect();
    let hist = Hist(vec![("alpha".into(), "r9".into(), "r1".into())]);
    let bytes = package_of(&gig(), ExportKind::Complete);
    let p = plan_import(Cursor::new(bytes), &cat, &[], &hist, &ImportLimits::default()).unwrap();
    assert_eq!(decisions(&p), vec![("alpha".into(), CompositionDecision::LocalNewer), ("beta".into(), CompositionDecision::Divergent), ("gamma".into(), CompositionDecision::Divergent)]);
    let result = apply_import(&mut cat, p, None, &lib, &HeaderProbe).unwrap();
    let after: Vec<Vec<u8>> = [&a, &b, &g].iter().map(|p| fs::read(p).unwrap()).collect();
    assert_eq!(before, after, "the local files are byte for byte what they were");
    assert!(result.written.is_empty());
    assert_eq!(result.kept_local.len(), 3);
    assert_eq!(files_under(&lib).len(), 3, "nothing new was put next to them");
    for c in ["alpha", "beta", "gamma"] {
        assert_eq!(cat.item_by_key(&ItemKey::Native(CompositionId(c.into()))).unwrap().unwrap().paths.len(), 1, "{c}");
    }
    // the project itself came in and still pins what the package pinned
    let saved = load_project(cat.dir(), &ProjectId("gig-1".into())).unwrap();
    assert_eq!(saved.occurrences[0].pin, rev("r1"));
}

#[test]
fn same_project_identity_requires_explicit_choice() {
    let mut cat = catalog("choice");
    let lib = dir("choice-lib");
    let full = gig();
    let mut mine = full.clone();
    mine.occurrences.pop();
    mine.name = "My gig".into();
    save_project(cat.dir(), &mine).unwrap();
    let bytes = package_of(&full, ExportKind::Complete);
    let p = plan(&bytes, &cat, std::slice::from_ref(&mine)).unwrap();
    let ProjectMatch::SameIdentity { differences } = &p.project else { panic!("{:?}", p.project) };
    assert!(differences.contains(&Difference::Name));
    assert!(differences.iter().any(|d| matches!(d, Difference::OccurrenceAdded(_))));
    // no choice, no import: nothing was written anywhere
    let again = plan(&bytes, &cat, std::slice::from_ref(&mine)).unwrap();
    assert_eq!(apply_import(&mut cat, again, None, &lib, &HeaderProbe).unwrap_err(), ImportError::ChoiceRequired);
    assert!(files_under(&lib).is_empty());
    assert_eq!(cat.item_count().unwrap(), 0);
    assert_eq!(load_project(cat.dir(), &mine.id).unwrap(), mine);
    // as a new, independent project
    let result = apply_import(&mut cat, p, Some(ProjectChoice::ImportAsNew), &lib, &HeaderProbe).unwrap();
    assert_ne!(result.project, mine.id);
    let imported = load_project(cat.dir(), &result.project).unwrap();
    assert_eq!(imported.occurrences.len(), 3);
    assert_ne!(imported.name, mine.name);
    assert_eq!(load_project(cat.dir(), &mine.id).unwrap(), mine, "the existing project is untouched");
}

#[test]
fn never_creates_indistinguishable_duplicate_project() {
    let mut cat = catalog("no-twins");
    let lib = dir("no-twins-lib");
    let bytes = package_of(&gig(), ExportKind::Complete);
    let planned = plan(&bytes, &cat, &[]).unwrap();
    let first = apply_import(&mut cat, planned, None, &lib, &HeaderProbe).unwrap().project;
    let mut seen = vec![load_project(cat.dir(), &first).unwrap()];
    for _ in 0..2 {
        let p = plan(&bytes, &cat, &seen).unwrap();
        let id = apply_import(&mut cat, p, Some(ProjectChoice::ImportAsNew), &lib, &HeaderProbe).unwrap().project;
        seen.push(load_project(cat.dir(), &id).unwrap());
    }
    let ids: std::collections::HashSet<_> = seen.iter().map(|p| p.id.clone()).collect();
    let names: std::collections::HashSet<_> = seen.iter().map(|p| p.name.clone()).collect();
    assert_eq!((ids.len(), names.len()), (3, 3), "{:?}", seen.iter().map(|p| (&p.id, &p.name)).collect::<Vec<_>>());
    // and a package with a new identity but the name of an existing project does not look the same either
    let mut other = gig();
    other.id = ProjectId("gig-2".into());
    let p = plan(&package_of(&other, ExportKind::Complete), &cat, &seen).unwrap();
    assert!(matches!(p.project, ProjectMatch::New));
    let id = apply_import(&mut cat, p, None, &lib, &HeaderProbe).unwrap().project;
    let renamed = load_project(cat.dir(), &id).unwrap();
    assert!(seen.iter().all(|s| s.name != renamed.name), "{}", renamed.name);
}

#[test]
fn update_and_reconcile_are_explicit_and_never_lose_local_named_versions() {
    let lib = dir("update-lib");
    // local: two songs, one named version of its own, a renamed project
    let theirs = gig();
    let mut mine = theirs.clone();
    mine.occurrences.pop();
    mine.name = "Local name".into();
    let v = sashimi_library::revisions::name_version(&mut mine, "Local freeze", 100).unwrap();
    let bytes = package_of(&theirs, ExportKind::Complete);

    let mut cat = catalog("update");
    save_project(cat.dir(), &mine).unwrap();
    let p = plan(&bytes, &cat, std::slice::from_ref(&mine)).unwrap();
    let r = apply_import(&mut cat, p, Some(ProjectChoice::Update), &lib, &HeaderProbe).unwrap();
    let updated = load_project(cat.dir(), &r.project).unwrap();
    assert_eq!((updated.name.as_str(), updated.occurrences.len()), ("Gig", 3), "the package's manifest");
    assert!(updated.versions.iter().any(|x| x.id == v), "the local named version is kept");

    let mut cat = catalog("reconcile");
    mine.occurrences[0].notes = "my own note".into();
    mine.occurrences[1].pin = rev("r-mine");
    save_project(cat.dir(), &mine).unwrap();
    let p = plan(&bytes, &cat, std::slice::from_ref(&mine)).unwrap();
    let ProjectMatch::SameIdentity { differences } = &p.project else { panic!() };
    assert!(differences.iter().any(|d| matches!(d, Difference::PinChanged { .. })));
    let r = apply_import(&mut cat, p, Some(ProjectChoice::Reconcile), &lib, &HeaderProbe).unwrap();
    let merged = load_project(cat.dir(), &r.project).unwrap();
    assert_eq!(merged.name, "Local name", "reconcile keeps what is here");
    assert_eq!(merged.occurrences[0].notes, "my own note");
    assert_eq!(merged.occurrences[1].pin, rev("r-mine"), "no pin of the local project changes");
    assert_eq!(merged.occurrences.len(), 3, "what only the package had is added");
    assert_eq!(merged.occurrences[2].composition.0, "gamma");

    // a choice that makes no sense for a new project is refused
    let cat2 = catalog("new-choice");
    let p = plan(&bytes, &cat2, &[]).unwrap();
    let mut cat2 = cat2;
    assert_eq!(apply_import(&mut cat2, p, Some(ProjectChoice::Update), &lib, &HeaderProbe).unwrap_err(), ImportError::ChoiceNotApplicable);
}

#[test]
fn update_refuses_a_frozen_project_a_stale_plan_and_a_clash_between_named_versions() {
    let lib = dir("update-refusals-lib");
    let bytes = package_of(&gig(), ExportKind::Complete);
    // frozen
    let mut cat = catalog("frozen");
    let mut mine = gig();
    mine.frozen = true;
    save_project(cat.dir(), &mine).unwrap();
    let p = plan(&bytes, &cat, std::slice::from_ref(&mine)).unwrap();
    assert_eq!(apply_import(&mut cat, p, Some(ProjectChoice::Update), &lib, &HeaderProbe).unwrap_err(), ImportError::Frozen);
    // the project changed between the plan and the apply
    let mut cat = catalog("stale");
    let mut mine = gig();
    save_project(cat.dir(), &mine).unwrap();
    let p = plan(&bytes, &cat, std::slice::from_ref(&mine)).unwrap();
    mine.name = "Changed meanwhile".into();
    save_project(cat.dir(), &mine).unwrap();
    assert_eq!(apply_import(&mut cat, p, Some(ProjectChoice::Reconcile), &lib, &HeaderProbe).unwrap_err(), ImportError::Stale);
    assert_eq!(load_project(cat.dir(), &mine.id).unwrap().name, "Changed meanwhile");
    // two different named versions with one id
    let mut cat = catalog("clash");
    let mut mine = gig();
    let id = sashimi_library::revisions::name_version(&mut mine, "Freeze", 100).unwrap();
    let mut theirs = gig();
    sashimi_library::revisions::name_version(&mut theirs, "Freeze", 100).unwrap();
    theirs.versions[0].id = id.clone();
    theirs.versions[0].snapshot.name = "A different snapshot".into();
    save_project(cat.dir(), &mine).unwrap();
    let p = plan(&package_of(&theirs, ExportKind::Complete), &cat, std::slice::from_ref(&mine)).unwrap();
    assert_eq!(apply_import(&mut cat, p, Some(ProjectChoice::Update), &lib, &HeaderProbe).unwrap_err(), ImportError::NamedVersionConflict(vec![id.clone()]));
    let p = plan(&package_of(&theirs, ExportKind::Complete), &cat, std::slice::from_ref(&mine)).unwrap();
    assert_eq!(apply_import(&mut cat, p, Some(ProjectChoice::Reconcile), &lib, &HeaderProbe).unwrap_err(), ImportError::NamedVersionConflict(vec![id]));
    assert!(files_under(&lib).is_empty(), "a refused import writes nothing");
}

#[test]
fn zip_slip_entry_name_rejected() {
    let cat = catalog("slip");
    let good = package_of(&gig(), ExportKind::Complete);
    for bad in ["../x.score", "/abs.score", "compositions/../../y", "compositions/a/../../../z.score", "a\\b.score", "c:evil.score", "compositions//x.score", "./x", "x/./y", "nul\0.score"] {
        let bytes = with_extra(&good, &[(bad, b"x")]);
        let err = plan(&bytes, &cat, &[]).unwrap_err();
        assert!(matches!(err, ImportError::UnsafeName(_)), "{bad:?}: {err:?}");
    }
    // a name that is only odd, not dangerous, is ignored and reported
    let odd = with_extra(&good, &[("notes/readme.txt", b"hello")]);
    assert_eq!(plan(&odd, &cat, &[]).unwrap().ignored, vec!["notes/readme.txt".to_string()]);
}

#[test]
fn zip_bomb_rejected_by_ratio_and_total() {
    let cat = catalog("bomb");
    let good = package_of(&gig(), ExportKind::Complete);
    // 8 MiB of zeros compresses a thousand to one
    let bomb = with_extra(&good, &[("bomb.bin", &vec![0u8; 8 * 1024 * 1024])]);
    let small = ImportLimits { max_entry_bytes: 16 * 1024 * 1024, ..ImportLimits::default() };
    assert!(matches!(plan_import(Cursor::new(bomb.clone()), &cat, &[], &Hist::default(), &small).unwrap_err(), ImportError::SuspiciousCompression(_)));
    // the same bytes over the per-entry limit
    let tiny = ImportLimits { max_entry_bytes: 1024 * 1024, max_ratio: 100_000, ..ImportLimits::default() };
    assert_eq!(plan_import(Cursor::new(bomb), &cat, &[], &Hist::default(), &tiny).unwrap_err(), ImportError::TooLarge);
    // many entries that are each fine and together too much (incompressible, so the ratio does not catch them)
    let mut noise = Vec::new();
    let mut x = 0x9E37_79B9u32;
    for _ in 0..(3 * 1024 * 1024) {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        noise.push(x as u8);
    }
    let big = with_extra(&good, &[("a.bin", &noise), ("b.bin", &noise)]);
    let tight = ImportLimits { max_total_bytes: 5 * 1024 * 1024, ..ImportLimits::default() };
    assert_eq!(plan_import(Cursor::new(big.clone()), &cat, &[], &Hist::default(), &tight).unwrap_err(), ImportError::TooLarge);
    let roomy = ImportLimits { max_total_bytes: 7 * 1024 * 1024, ..ImportLimits::default() };
    assert!(plan_import(Cursor::new(big), &cat, &[], &Hist::default(), &roomy).is_ok(), "the same package under a roomier limit");
}

#[test]
fn too_many_entries_rejected() {
    let cat = catalog("many");
    let good = package_of(&gig(), ExportKind::Complete);
    let mut extra: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..10 {
        extra.push((format!("junk/{i}.txt"), vec![b'x']));
    }
    let bytes = with_extra(&good, &extra.iter().map(|(n, d)| (n.as_str(), d.as_slice())).collect::<Vec<_>>());
    let l = ImportLimits { max_entries: 12, ..ImportLimits::default() };
    assert_eq!(plan_import(Cursor::new(bytes.clone()), &cat, &[], &Hist::default(), &l).unwrap_err(), ImportError::TooManyEntries);
    let l = ImportLimits { max_entries: 15, ..ImportLimits::default() };
    assert!(plan_import(Cursor::new(bytes), &cat, &[], &Hist::default(), &l).is_ok(), "5 entries of the package plus 10 is exactly 15");
}

#[test]
fn manifest_with_embedded_repository_config_is_ignored() {
    let mut cat = catalog("repo-config");
    let lib = dir("repo-config-lib");
    let good = package_of(&gig(), ExportKind::Complete);
    let bytes = with_extra(&good, &[(".git/config", b"[core]\nfsmonitor = evil"), (".gitmodules", b"[submodule \"x\"]"), ("compositions/alpha/extra.txt", b"x"), ("compositions/alpha/r1.score.bak", b"x")]);
    let p = plan(&bytes, &cat, &[]).unwrap();
    for n in [".git/config", ".gitmodules", "compositions/alpha/extra.txt", "compositions/alpha/r1.score.bak"] {
        assert!(p.ignored.iter().any(|i| i == n), "{n} in {:?}", p.ignored);
    }
    apply_import(&mut cat, p, None, &lib, &HeaderProbe).unwrap();
    let all: Vec<String> = files_under(&lib).iter().chain(files_under(cat.dir()).iter()).map(|p| p.to_string_lossy().into_owned()).collect();
    assert!(all.iter().all(|f| !f.contains(".git") && !f.contains("extra.txt") && !f.contains(".bak")), "{all:?}");
}

#[test]
fn lightweight_package_opens_structure_with_items_marked_remote_only_not_local() {
    let mut cat = catalog("light");
    let lib = dir("light-lib");
    let local = local_file(&mut cat, &lib, "alpha.score", "alpha", "r1");
    let bytes = package_of(&gig(), ExportKind::Lightweight);
    let p = plan(&bytes, &cat, &[]).unwrap();
    assert_eq!(decisions(&p), vec![("alpha".into(), CompositionDecision::SameAsLocal), ("beta".into(), CompositionDecision::RemoteOnly), ("gamma".into(), CompositionDecision::RemoteOnly)]);
    let before = files_under(&lib);
    let r = apply_import(&mut cat, p, None, &lib, &HeaderProbe).unwrap();
    assert!(r.written.is_empty());
    assert_eq!(r.remote_only, vec![CompositionId("beta".into()), CompositionId("gamma".into())]);
    assert_eq!(files_under(&lib), before);
    for (c, want) in [("alpha", Availability::Local), ("beta", Availability::RemoteOnly), ("gamma", Availability::RemoteOnly)] {
        let it = cat.item_by_key(&ItemKey::Native(CompositionId(c.into()))).unwrap().unwrap();
        assert_eq!(it.availability, want, "{c}");
        assert_eq!(it.paths.is_empty(), want == Availability::RemoteOnly);
    }
    assert!(local.exists());
    assert_eq!(load_project(cat.dir(), &r.project).unwrap().occurrences.len(), 3);
    // members that name no remote cannot be called remote-only: they get no item
    let mut loose = Project::new("Loose");
    loose.add_occurrence(Occurrence::new(CompositionId("nowhere".into()), rev("r1")));
    let p = plan(&package_of(&loose, ExportKind::Lightweight), &cat, &[]).unwrap();
    assert_eq!(decisions(&p), vec![("nowhere".into(), CompositionDecision::RemoteOnly)]);
    apply_import(&mut cat, p, None, &lib, &HeaderProbe).unwrap();
    assert!(cat.item_by_key(&ItemKey::Native(CompositionId("nowhere".into()))).unwrap().is_none());
}

#[test]
fn complete_package_opens_offline_with_every_pinned_song() {
    let mut cat = catalog("offline");
    let lib = dir("offline-lib");
    let bytes = package_of(&gig(), ExportKind::Complete);
    let planned = plan(&bytes, &cat, &[]).unwrap();
    let r = apply_import(&mut cat, planned, None, &lib, &HeaderProbe).unwrap();
    assert_eq!(r.written.len(), 3);
    let project = load_project(cat.dir(), &r.project).unwrap();
    for o in &project.occurrences {
        let item = cat.item_by_key(&ItemKey::Native(o.composition.clone())).unwrap().unwrap();
        assert_eq!(item.availability, Availability::Local, "{}", o.composition.0);
        let m = &item.paths[0];
        let Pin::Revision(r) = &o.pin else { panic!() };
        assert_eq!((m.revision.clone(), m.role, m.modified), (Some(r.clone()), CopyRole::Unclassified, ModifiedState::Clean));
        assert_eq!(fs::read(&m.path).unwrap(), score(&o.composition.0, &r.0, &format!("Song {}", o.composition.0)));
        assert_eq!(m.path.parent().unwrap(), lib);
    }
    // the project's songs are found by project, offline, with no remote involved
    assert_eq!(cat.items().unwrap().len(), 3);
}

#[test]
fn a_score_that_declares_another_identity_is_not_imported() {
    let mut cat = catalog("identity");
    let lib = dir("identity-lib");
    let good = package_of(&gig(), ExportKind::Complete);
    // the package says "beta r2" but the bytes inside say they are "evil r2"; the index is rewritten so the checksums agree
    let evil = score("evil", "r2", "Evil");
    let bytes = rebuilt(&good, |n, d| if n == "compositions/beta/r2.score" { vec![(n.into(), evil.clone())] } else { vec![(n.into(), d)] });
    let bytes = edit_index(&bytes, |v| {
        for e in v["entries"].as_array_mut().unwrap() {
            if e["composition"] == "beta" {
                e["size"] = evil.len().into();
                e["fingerprint"] = fingerprint(&evil).0.into();
            }
        }
    });
    let planned = plan(&bytes, &cat, &[]).unwrap();
    let r = apply_import(&mut cat, planned, None, &lib, &HeaderProbe).unwrap();
    assert_eq!(r.rejected.len(), 1);
    assert_eq!(r.rejected[0].0, CompositionId("beta".into()));
    assert!(cat.item_by_key(&ItemKey::Native(CompositionId("evil".into()))).unwrap().is_none());
    assert_eq!(r.written.len(), 2);
    assert!(files_under(&lib).iter().all(|f| !fs::read_to_string(f).unwrap().contains("evil")), "the file is removed, no part file is left");
    // a revision that differs from the pin is refused the same way
    let mut cat = catalog("identity-rev");
    let wrong_rev = score("beta", "r-sneaky", "Beta");
    let bytes = rebuilt(&good, |n, d| if n == "compositions/beta/r2.score" { vec![(n.into(), wrong_rev.clone())] } else { vec![(n.into(), d)] });
    let bytes = edit_index(&bytes, |v| {
        for e in v["entries"].as_array_mut().unwrap() {
            if e["composition"] == "beta" {
                e["size"] = wrong_rev.len().into();
                e["fingerprint"] = fingerprint(&wrong_rev).0.into();
            }
        }
    });
    let planned = plan(&bytes, &cat, &[]).unwrap();
    let r = apply_import(&mut cat, planned, None, &dir("identity-rev-lib"), &HeaderProbe).unwrap();
    assert_eq!(r.rejected.len(), 1);
    // a file the probe cannot read is rejected, not fatal
    struct Failing;
    impl DocumentProbe for Failing {
        fn probe(&self, _: &Path) -> Result<Probe, ProbeError> {
            Err(ProbeError::Unreadable("no".into()))
        }
    }
    let mut cat = catalog("identity-fail");
    let planned = plan(&good, &cat, &[]).unwrap();
    let r = apply_import(&mut cat, planned, None, &dir("identity-fail-lib"), &Failing).unwrap();
    assert_eq!((r.rejected.len(), r.written.len()), (3, 0));
}

#[test]
fn damaged_or_inconsistent_packages_are_refused() {
    let cat = catalog("damaged");
    let good = package_of(&gig(), ExportKind::Complete);
    assert!(matches!(plan(b"this is not a zip", &cat, &[]).unwrap_err(), ImportError::NotAPackage(_)));
    assert!(matches!(plan(&raw_zip(&[("manifest.json", b"{}".to_vec())]), &cat, &[]).unwrap_err(), ImportError::NotAPackage(_)), "no index");
    assert!(matches!(plan(&raw_zip(&[("package.json", b"{}".to_vec())]), &cat, &[]).unwrap_err(), ImportError::NotAPackage(_)), "no manifest");
    // a changed byte inside a score
    let tampered = rebuilt(&good, |n, d| if n == "compositions/alpha/r1.score" { vec![(n.into(), score("alpha", "r1", "Tampered"))] } else { vec![(n.into(), d)] });
    assert!(matches!(plan(&tampered, &cat, &[]).unwrap_err(), ImportError::Corrupt(_)));
    // a score the index lists but the archive does not hold
    let dropped = rebuilt(&good, |n, d| if n == "compositions/alpha/r1.score" { vec![] } else { vec![(n.into(), d)] });
    assert!(matches!(plan(&dropped, &cat, &[]).unwrap_err(), ImportError::Corrupt(_)));
    // an index path that is not the one its identifiers give
    let moved = edit_index(&good, |v| v["entries"][0]["path"] = "compositions/elsewhere/r1.score".into());
    assert!(matches!(plan(&moved, &cat, &[]).unwrap_err(), ImportError::Corrupt(_)));
    // an index size that lies
    let lying = edit_index(&good, |v| v["entries"][0]["size"] = 3.into());
    assert!(matches!(plan(&lying, &cat, &[]).unwrap_err(), ImportError::Corrupt(_)));
    // version and format
    assert_eq!(plan(&edit_index(&good, |v| v["version"] = 2.into()), &cat, &[]).unwrap_err(), ImportError::UnsupportedVersion(2));
    assert!(matches!(plan(&edit_index(&good, |v| v["format"] = "other".into()), &cat, &[]).unwrap_err(), ImportError::NotAPackage(_)));
    assert!(matches!(plan(&edit_index(&good, |v| v["surprise"] = true.into()), &cat, &[]).unwrap_err(), ImportError::NotAPackage(_)));
    // a complete package that does not carry a pinned revision says what is missing
    let short = edit_index(&rebuilt(&good, |n, d| if n == "compositions/beta/r2.score" { vec![] } else { vec![(n.into(), d)] }), |v| {
        v["entries"].as_array_mut().unwrap().retain(|e| e["composition"] != "beta");
    });
    let err = plan(&short, &cat, &[]).unwrap_err();
    assert_eq!(err, ImportError::Incomplete(vec![sashimi_library::revisions::MissingPinned { composition: CompositionId("beta".into()), pin: rev("r2") }]));
    // a lightweight package that carries scores is not what it says
    let lying_kind = edit_index(&good, |v| v["kind"] = "lightweight".into());
    assert!(matches!(plan(&lying_kind, &cat, &[]).unwrap_err(), ImportError::Corrupt(_)));
    // a manifest that is not a valid project
    let broken = rebuilt(&good, |n, d| if n == "manifest.json" { vec![(n.into(), d.iter().map(|b| if *b == b'g' { b'h' } else { *b }).collect())] } else { vec![(n.into(), d)] });
    assert!(plan(&broken, &cat, &[]).is_err());
}

#[test]
fn a_symlink_entry_is_refused() {
    let cat = catalog("symlink");
    let good = package_of(&gig(), ExportKind::Complete);
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (n, d) in read_all(&good) {
        z.start_file(n.as_str(), zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(&d).unwrap();
    }
    z.add_symlink("compositions/alpha/link.score", "/etc/passwd", zip::write::SimpleFileOptions::default()).unwrap();
    let bytes = z.finish().unwrap().into_inner();
    let err = plan(&bytes, &cat, &[]).unwrap_err();
    assert!(matches!(err, ImportError::UnsafeName(_)), "{err:?}");
}

#[test]
fn remotes_the_package_cites_that_are_not_authorized_are_reported_not_adopted() {
    let mut cat = catalog("remotes");
    cat.add_remote(RemoteDescriptor { id: "known-off".into(), provider: "git".into(), url: "https://git.example.org/k.git".into(), authorized: false }).unwrap();
    let mut p = gig();
    p.occurrences[0].remote = Some(RemoteRef { remote: "stranger".into(), path: "x".into() });
    p.occurrences[1].remote = Some(RemoteRef { remote: "known-off".into(), path: "y".into() });
    let plan = plan(&package_of(&p, ExportKind::Lightweight), &cat, &[]).unwrap();
    assert_eq!(plan.unknown_remotes, vec!["known-off".to_string(), "stranger".to_string()]);
    let before = cat.remotes().unwrap();
    apply_import(&mut cat, plan, None, &dir("remotes-lib"), &HeaderProbe).unwrap();
    assert_eq!(cat.remotes().unwrap(), before, "importing never authorizes anything");
}

#[test]
fn external_documents_are_matched_by_content() {
    struct ByContent;
    impl DocumentProbe for ByContent {
        fn probe(&self, path: &Path) -> Result<Probe, ProbeError> {
            let bytes = fs::read(path).map_err(|e| ProbeError::Unreadable(e.to_string()))?;
            let fp = fingerprint(&bytes);
            Ok(Probe { key: ItemKey::External(fp.clone()), revision: None, meta: Default::default(), modified_state: ModifiedState::Unknown, content: fp })
        }
    }
    let content = b"an external tab".to_vec();
    let fp = fingerprint(&content);
    let cid = CompositionId::external(&fp);
    let mut p = Project::new("Imported tabs");
    p.add_occurrence(Occurrence::new(cid.clone(), Pin::Unversioned(fp.clone())));
    let mut s = Source::default();
    s.0.insert((cid.0.clone(), fp.0.clone()), content.clone());
    let mut out = Cursor::new(Vec::new());
    export_scorep(&p, ExportKind::Complete, &s, &mut out).unwrap();
    let bytes = out.into_inner();
    let mut cat = catalog("external");
    let lib = dir("external-lib");
    let pl = plan(&bytes, &cat, &[]).unwrap();
    assert_eq!(decisions(&pl), vec![(cid.0.clone(), CompositionDecision::Add)]);
    let first = apply_import(&mut cat, pl, None, &lib, &ByContent).unwrap().project;
    assert!(cat.item_by_key(&ItemKey::External(fp.clone())).unwrap().is_some());
    // the same content already here is the same document
    let here = vec![load_project(cat.dir(), &first).unwrap()];
    let pl = plan(&bytes, &cat, &here).unwrap();
    assert_eq!(decisions(&pl), vec![(cid.0.clone(), CompositionDecision::SameAsLocal)]);
    let _: Option<Fingerprint> = None;
}

#[test]
fn package_index_is_readable_by_importers() {
    let good = package_of(&gig(), ExportKind::Complete);
    let idx: PackageIndex = serde_json::from_slice(&read_all(&good).into_iter().find(|(n, _)| n == "package.json").unwrap().1).unwrap();
    assert_eq!(idx.entries.len(), 3);
}

fn package_with(p: &Project, kind: ExportKind, scores: &[(&str, &str, Vec<u8>)]) -> Vec<u8> {
    let mut s = Source::default();
    for (c, r, b) in scores {
        s.0.insert((c.to_string(), r.to_string()), b.clone());
    }
    let mut out = Cursor::new(Vec::new());
    export_scorep(p, kind, &s, &mut out).unwrap();
    out.into_inner()
}

#[test]
fn size_and_ratio_boundaries() {
    let cat = catalog("boundaries");
    let good = package_of(&gig(), ExportKind::Complete);
    let total: u64 = read_all(&good).iter().map(|(_, d)| d.len() as u64).sum();
    let at = ImportLimits { max_total_bytes: total, ..ImportLimits::default() };
    assert!(plan_import(Cursor::new(good.clone()), &cat, &[], &Hist::default(), &at).is_ok(), "exactly the limit is fine");
    let under = ImportLimits { max_total_bytes: total - 1, ..ImportLimits::default() };
    assert_eq!(plan_import(Cursor::new(good.clone()), &cat, &[], &Hist::default(), &under).unwrap_err(), ImportError::TooLarge);
    // a small entry may compress a lot: the ratio only means something for entries of some size
    let small = with_extra(&good, &[("padding.bin", &vec![0u8; 60 * 1024])]);
    assert!(plan(&small, &cat, &[]).is_ok());
    let big = with_extra(&good, &[("padding.bin", &vec![0u8; 70 * 1024])]);
    assert!(matches!(plan(&big, &cat, &[]).unwrap_err(), ImportError::SuspiciousCompression(_)));
}

#[test]
fn the_index_must_agree_with_the_archive() {
    let cat = catalog("index-agreement");
    let good = package_of(&gig(), ExportKind::Complete);
    // a path that is not the one the identifiers give, even though the archive holds a file under it
    let renamed = rebuilt(&good, |n, d| if n == "compositions/alpha/r1.score" { vec![("compositions/elsewhere/r1.score".into(), d)] } else { vec![(n.into(), d)] });
    let renamed = edit_index(&renamed, |v| v["entries"][0]["path"] = "compositions/elsewhere/r1.score".into());
    assert!(matches!(plan(&renamed, &cat, &[]).unwrap_err(), ImportError::Corrupt(_)));
    // flagged unversioned although the revision is not a content fingerprint
    let flagged = edit_index(&good, |v| v["entries"][0]["unversioned"] = true.into());
    assert!(matches!(plan(&flagged, &cat, &[]).unwrap_err(), ImportError::Corrupt(_)));
    // one entry listed twice
    let twice = edit_index(&good, |v| {
        let e = v["entries"][0].clone();
        v["entries"].as_array_mut().unwrap().push(e);
    });
    assert!(matches!(plan(&twice, &cat, &[]).unwrap_err(), ImportError::Corrupt(_)));
    // a byte changed without changing the length: only the checksum can tell
    let same_length = rebuilt(&good, |n, d| if n == "compositions/alpha/r1.score" { vec![(n.into(), String::from_utf8(d).unwrap().replace("Song alpha", "Song alphb").into_bytes())] } else { vec![(n.into(), d)] });
    assert!(matches!(plan(&same_length, &cat, &[]).unwrap_err(), ImportError::Corrupt(_)));
    // ignored entries are reported in a fixed order
    let extras = with_extra(&good, &[("z.txt", b"1"), ("a.txt", b"2"), ("m.txt", b"3")]);
    assert_eq!(plan(&extras, &cat, &[]).unwrap().ignored, vec!["a.txt", "m.txt", "z.txt"]);
}

#[test]
fn what_a_complete_package_lacks_is_listed_once_and_in_order() {
    let cat = catalog("incomplete");
    let mut p = Project::new("Gaps");
    for c in ["gamma", "beta", "beta", "alpha"] {
        p.add_occurrence(occ(c, rev("r1")));
    }
    let scores: Vec<(&str, &str, Vec<u8>)> = ["alpha", "beta", "gamma"].iter().map(|c| (*c, "r1", score(c, "r1", c))).collect();
    let good = package_with(&p, ExportKind::Complete, &scores);
    assert_eq!(decisions(&plan(&good, &cat, &[]).unwrap()).len(), 3, "a song that appears twice is compared once");
    let short = edit_index(&rebuilt(&good, |n, d| if n.ends_with("beta/r1.score") || n.ends_with("gamma/r1.score") { vec![] } else { vec![(n.into(), d)] }), |v| {
        v["entries"].as_array_mut().unwrap().retain(|e| e["composition"] == "alpha");
    });
    let miss = |c: &str| sashimi_library::revisions::MissingPinned { composition: CompositionId(c.into()), pin: rev("r1") };
    assert_eq!(plan(&short, &cat, &[]).unwrap_err(), ImportError::Incomplete(vec![miss("beta"), miss("gamma")]));
    // an unversioned entry does not stand in for a revision pin that happens to carry the same text
    let fp = fingerprint(b"loose bytes");
    let mut q = Project::new("Loose");
    q.add_occurrence(Occurrence::new(CompositionId("loose".into()), Pin::Unversioned(fp.clone())));
    let pkg = package_with(&q, ExportKind::Complete, &[("loose", fp.0.as_str(), b"loose bytes".to_vec())]);
    assert!(plan(&pkg, &cat, &[]).is_ok());
    let confused = rebuilt(&pkg, |n, d| if n == "manifest.json" { vec![(n.into(), String::from_utf8(d).unwrap().replace("\"unversioned\"", "\"revision\"").into_bytes())] } else { vec![(n.into(), d)] });
    assert!(matches!(plan(&confused, &cat, &[]).unwrap_err(), ImportError::Incomplete(_)));
}

#[test]
fn a_newer_local_copy_that_was_edited_is_divergent_and_unversioned_members_compare_by_content() {
    let mut cat = catalog("decisions");
    let lib = dir("decisions-lib");
    local_file(&mut cat, &lib, "alpha.score", "alpha", "r9");
    let mut it = cat.item_by_key(&ItemKey::Native(CompositionId("alpha".into()))).unwrap().unwrap();
    it.paths[0].modified = ModifiedState::Modified;
    cat.upsert_item(it).unwrap();
    let hist = Hist(vec![("alpha".into(), "r9".into(), "r1".into())]);
    let p = plan_import(Cursor::new(package_of(&gig(), ExportKind::Complete)), &cat, &[], &hist, &ImportLimits::default()).unwrap();
    assert_eq!(decisions(&p)[0], ("alpha".into(), CompositionDecision::Divergent), "newer but edited here: not simply newer");
    // unversioned members: the same content is the same, other content is not
    let bytes = score("loose", "r-x", "Loose");
    let fp = fingerprint(&bytes);
    let mut q = Project::new("Loose");
    q.add_occurrence(Occurrence::new(CompositionId("loose".into()), Pin::Unversioned(fp.clone())));
    let pkg = package_with(&q, ExportKind::Complete, &[("loose", fp.0.as_str(), bytes.clone())]);
    let mut cat2 = catalog("decisions-2");
    assert_eq!(decisions(&plan(&pkg, &cat2, &[]).unwrap())[0].1, CompositionDecision::Add);
    let path = lib.join("loose.score");
    fs::write(&path, &bytes).unwrap();
    cat2.add_individual(&path, &HeaderProbe).unwrap();
    assert_eq!(decisions(&plan(&pkg, &cat2, &[]).unwrap())[0].1, CompositionDecision::SameAsLocal);
    fs::write(&path, score("loose", "r-y", "Other")).unwrap();
    let mut cat3 = catalog("decisions-3");
    cat3.add_individual(&path, &HeaderProbe).unwrap();
    assert_eq!(decisions(&plan(&pkg, &cat3, &[]).unwrap())[0].1, CompositionDecision::Divergent);
}

#[test]
fn differences_name_every_kind_of_change() {
    let cat = catalog("differences");
    let mut theirs = gig();
    let mut mine = theirs.clone();
    // the package: another profile, a group, a tag, a field, an edited song, a song only it has, a version only it has, a reorder
    theirs.profile = sashimi_library::profile::builtin_profile("album").unwrap();
    theirs.add_group("Encore");
    theirs.shared_tags.insert("live".into());
    theirs.occurrences[0].notes = "edited in the package".into();
    let only_theirs = occ("delta", rev("r4"));
    let added = only_theirs.id.clone();
    theirs.occurrences.push(only_theirs);
    theirs.occurrences.swap(1, 2);
    let theirs_version = sashimi_library::revisions::name_version(&mut theirs, "Theirs", 5).unwrap();
    // the local project: a song only it has, a version only it has, a version both have but different
    let only_mine = occ("omega", rev("r9"));
    let removed = only_mine.id.clone();
    mine.occurrences.push(only_mine);
    let mine_version = sashimi_library::revisions::name_version(&mut mine, "Mine", 6).unwrap();
    let mut shared = mine.clone();
    let shared_id = sashimi_library::revisions::name_version(&mut shared, "Both", 7).unwrap();
    mine = shared;
    let mut theirs_shared = theirs.clone();
    theirs_shared.versions.push(mine.versions.iter().find(|v| v.id == shared_id).unwrap().clone());
    theirs_shared.versions.last_mut().unwrap().snapshot.name = "different".into();
    let edited = theirs_shared.occurrences.iter().find(|o| o.notes == "edited in the package").unwrap().id.clone();
    let bytes = package_with(&theirs_shared, ExportKind::Lightweight, &[]);
    let p = plan(&bytes, &cat, std::slice::from_ref(&mine)).unwrap();
    let ProjectMatch::SameIdentity { differences } = p.project else { panic!() };
    for want in [Difference::Profile, Difference::Fields, Difference::Groups, Difference::Order, Difference::OccurrenceAdded(added), Difference::OccurrenceRemoved(removed), Difference::OccurrenceEdited(edited), Difference::NamedVersionAdded(theirs_version), Difference::NamedVersionRemoved(mine_version), Difference::NamedVersionDiffers(shared_id)] {
        assert!(differences.contains(&want), "{want:?} missing from {differences:?}");
    }
    assert!(!differences.contains(&Difference::Name));
    // tags alone, and fields alone, are each a difference
    let mut tagged = gig();
    tagged.shared_tags.insert("only-tag".into());
    let p = plan(&package_with(&tagged, ExportKind::Lightweight, &[]), &cat, &[{
        let mut base = tagged.clone();
        base.shared_tags.clear();
        base
    }])
    .unwrap();
    let ProjectMatch::SameIdentity { differences } = p.project else { panic!() };
    assert_eq!(differences, vec![Difference::Fields]);
    let mut with_field = gig();
    let mut base = with_field.clone();
    with_field.fields.insert("venue".into(), sashimi_library::profile::FieldValue::Text("Hall".into()));
    base.fields.clear();
    let p = plan(&package_with(&with_field, ExportKind::Lightweight, &[]), &cat, &[base]).unwrap();
    let ProjectMatch::SameIdentity { differences } = p.project else { panic!() };
    assert_eq!(differences, vec![Difference::Fields]);
}

#[test]
fn reconcile_brings_in_groups_tags_fields_and_versions_without_touching_local_ones() {
    let lib = dir("reconcile-all-lib");
    let mut theirs = gig();
    let g = theirs.add_group("Encore");
    theirs.occurrences[2].group = Some(g.clone());
    theirs.shared_tags.insert("live".into());
    theirs.fields.insert("venue".into(), sashimi_library::profile::FieldValue::Text("Their hall".into()));
    theirs.fields.insert("extra".into(), sashimi_library::profile::FieldValue::Text("new".into()));
    let theirs_version = sashimi_library::revisions::name_version(&mut theirs, "Theirs", 5).unwrap();
    let mut mine = gig();
    mine.id = theirs.id.clone();
    mine.occurrences = theirs.occurrences.clone();
    mine.occurrences[2].group = None;
    mine.shared_tags.insert("mine".into());
    mine.fields.insert("venue".into(), sashimi_library::profile::FieldValue::Text("My hall".into()));
    let mut cat = catalog("reconcile-all");
    save_project(cat.dir(), &mine).unwrap();
    let p = plan(&package_with(&theirs, ExportKind::Lightweight, &[]), &cat, std::slice::from_ref(&mine)).unwrap();
    let r = apply_import(&mut cat, p, Some(ProjectChoice::Reconcile), &lib, &HeaderProbe).unwrap();
    let merged = load_project(cat.dir(), &r.project).unwrap();
    assert!(merged.groups.iter().any(|x| x.id == g), "the package's group came in");
    assert_eq!(merged.occurrences[2].group, None, "an occurrence that exists here is not moved");
    assert_eq!(merged.shared_tags.iter().cloned().collect::<Vec<_>>(), vec!["live".to_string(), "mine".to_string()]);
    assert_eq!(merged.fields.get("venue"), Some(&sashimi_library::profile::FieldValue::Text("My hall".into())), "a value that is set here stays");
    assert_eq!(merged.fields.get("extra"), Some(&sashimi_library::profile::FieldValue::Text("new".into())));
    assert!(merged.versions.iter().any(|v| v.id == theirs_version));
    assert_eq!(merged.id, mine.id);
}

#[test]
fn naming_destination_and_staleness_rules() {
    let bytes = package_of(&gig(), ExportKind::Complete);
    // a relative destination is refused before anything is written
    let mut cat = catalog("dest");
    let p = plan(&bytes, &cat, &[]).unwrap();
    assert_eq!(apply_import(&mut cat, p, None, Path::new("relative/music"), &HeaderProbe).unwrap_err(), ImportError::BadDestination);
    assert_eq!(cat.item_count().unwrap(), 0);
    assert!(load_project(cat.dir(), &ProjectId("gig-1".into())).is_err());
    // a lightweight import writes no score, so it needs no destination
    let light = package_of(&gig(), ExportKind::Lightweight);
    let p = plan(&light, &cat, &[]).unwrap();
    assert!(apply_import(&mut cat, p, None, Path::new("relative/music"), &HeaderProbe).is_ok());
    // the project appeared on disk after a plan that saw none
    let mut cat = catalog("appeared");
    let p = plan(&bytes, &cat, &[]).unwrap();
    save_project(cat.dir(), &gig()).unwrap();
    assert_eq!(apply_import(&mut cat, p, None, &dir("appeared-lib"), &HeaderProbe).unwrap_err(), ImportError::Stale);
    // names count up from (2)
    let mut cat = catalog("names");
    let lib = dir("names-lib");
    let mut seen = Vec::new();
    let first = {
        let p = plan(&bytes, &cat, &[]).unwrap();
        apply_import(&mut cat, p, None, &lib, &HeaderProbe).unwrap().project
    };
    seen.push(load_project(cat.dir(), &first).unwrap());
    for want in ["Gig (2)", "Gig (3)"] {
        let p = plan(&bytes, &cat, &seen).unwrap();
        let id = apply_import(&mut cat, p, Some(ProjectChoice::ImportAsNew), &lib, &HeaderProbe).unwrap().project;
        let got = load_project(cat.dir(), &id).unwrap();
        assert_eq!(got.name, want);
        seen.push(got);
    }
}

#[test]
fn a_native_score_without_a_revision_takes_the_revision_the_package_pins_but_never_a_different_one() {
    let mut cat = catalog("no-rev");
    let lib = dir("no-rev-lib");
    let mut p = Project::new("One");
    p.add_occurrence(occ("alpha", rev("r1")));
    let bare = br#"{"id":"alpha","title":"No revision"}"#.to_vec();
    let pkg = package_with(&p, ExportKind::Complete, &[("alpha", "r1", bare)]);
    let planned = plan(&pkg, &cat, &[]).unwrap();
    let r = apply_import(&mut cat, planned, None, &lib, &HeaderProbe).unwrap();
    assert_eq!((r.written.len(), r.rejected.len()), (1, 0), "{:?}", r.rejected);
    let item = cat.item_by_key(&ItemKey::Native(CompositionId("alpha".into()))).unwrap().unwrap();
    assert_eq!(item.paths[0].revision, Some(RevisionId("r1".into())));
    // a file that does declare another revision is still refused
    let other = score("alpha", "r9", "Other");
    let pkg = package_with(&p, ExportKind::Complete, &[("alpha", "r1", other)]);
    let mut cat2 = catalog("no-rev-2");
    let planned = plan(&pkg, &cat2, &[]).unwrap();
    let r = apply_import(&mut cat2, planned, None, &dir("no-rev-lib-2"), &HeaderProbe).unwrap();
    assert_eq!((r.written.len(), r.rejected.len()), (0, 1));
}

#[test]
fn remote_only_items_come_from_remote_references_with_their_titles() {
    let mut cat = catalog("remote-items");
    let lib = dir("remote-items-lib");
    // one member already known as remote-only, one with a title, one external, one with no remote at all
    cat.add_remote(RemoteDescriptor { id: "team".into(), provider: "git".into(), url: "https://git.example.org/team.git".into(), authorized: true }).unwrap();
    let mut known = sashimi_library::catalog::Item::new(ItemKey::Native(CompositionId("known".into())), Default::default());
    known.availability = Availability::RemoteOnly;
    cat.upsert_item(known).unwrap();
    let mut p = Project::new("Remote");
    p.add_occurrence(occ("known", rev("r1")));
    let mut titled = occ("titled", rev("r1"));
    titled.title = Some("A fine title".into());
    p.add_occurrence(titled);
    let ext = CompositionId::external(&fingerprint(b"ext"));
    let mut e = Occurrence::new(ext.clone(), Pin::Unversioned(fingerprint(b"ext")));
    e.remote = Some(RemoteRef { remote: "team".into(), path: "ext".into() });
    p.add_occurrence(e);
    let planned = plan(&package_with(&p, ExportKind::Lightweight, &[]), &cat, &[]).unwrap();
    let r = apply_import(&mut cat, planned, None, &lib, &HeaderProbe).unwrap();
    assert_eq!(r.remote_only, vec![CompositionId("known".into()), CompositionId("titled".into())]);
    let titled_item = cat.item_by_key(&ItemKey::Native(CompositionId("titled".into()))).unwrap().unwrap();
    assert_eq!(titled_item.meta.title, "A fine title");
    assert!(cat.item_by_key(&ItemKey::External(fingerprint(b"ext"))).unwrap().is_none(), "an external document is never made up as remote-only");
}

#[test]
fn a_project_this_version_cannot_read_is_never_replaced_by_an_import() {
    let cat = catalog("unreadable-existing");
    let bytes = package_of(&gig(), ExportKind::Complete);
    // a newer schema: the folder exists, the manifest cannot be read, the importer must not treat the id as free
    let folder = cat.dir().join("projects").join("gig-1");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("manifest.json"), br#"{"schema":2}"#).unwrap();
    assert!(matches!(plan(&bytes, &cat, &[]), Err(ImportError::ExistingProjectUnreadable(_))));
    assert_eq!(fs::read(folder.join("manifest.json")).unwrap(), br#"{"schema":2}"#);
    // on a file system that ignores case the same folder answers to another spelling
    let cat2 = catalog("case-existing");
    fs::create_dir_all(cat2.dir().join("projects").join("GIG-1")).unwrap();
    assert!(matches!(plan(&bytes, &cat2, &[]), Err(ImportError::ExistingProjectUnreadable(_))));
}

#[test]
fn identifiers_that_name_special_files_on_some_systems_are_refused() {
    for bad in ["con", "NUL", "com1", "LPT9", "gig.", "..", ".hidden", "a/b", ""] {
        assert!(ProjectId::parse(bad).is_err(), "{bad:?}");
    }
    for good in ["gig-1", "com", "com10", "console", "a.b"] {
        assert!(ProjectId::parse(good).is_ok(), "{good:?}");
    }
}

/// What the application's probe sees in a package score: the identity, and no history, so no revision.
struct NoHistoryProbe;
impl DocumentProbe for NoHistoryProbe {
    fn probe(&self, path: &Path) -> Result<Probe, ProbeError> {
        let mut p = HeaderProbe.probe(path)?;
        p.revision = None;
        p.modified_state = ModifiedState::Unknown;
        Ok(p)
    }
}
/// A history that has none of the revisions: a fresh installation that only has the package.
struct NothingLocal;
impl RevisionStore for NothingLocal {
    fn latest(&self, _: &CompositionId) -> Option<RevisionSummary> {
        None
    }
    fn has(&self, _: &CompositionId, _: &RevisionId) -> bool {
        false
    }
    fn is_newer(&self, _: &CompositionId, _: &RevisionId, _: &RevisionId) -> bool {
        false
    }
}

#[test]
fn a_complete_package_whose_scores_carry_no_history_opens_at_the_pinned_revision() {
    use sashimi_library::open_mode::{OpenMode, open_mode};
    use sashimi_library::revisions::{OccurrenceState, resolve};
    let mut cat = catalog("no-history");
    let lib = dir("no-history-lib");
    let bytes = package_of(&gig(), ExportKind::Complete);
    let planned = plan_import(Cursor::new(bytes), &cat, &[], &NothingLocal, &ImportLimits::default()).unwrap();
    let r = apply_import(&mut cat, planned, None, &lib, &NoHistoryProbe).unwrap();
    assert_eq!((r.written.len(), r.rejected.len()), (3, 0), "{:?}", r.rejected);
    let project = load_project(cat.dir(), &r.project).unwrap();
    for o in &project.occurrences {
        let Pin::Revision(pinned) = &o.pin else { panic!() };
        let item = cat.item_by_key(&ItemKey::Native(o.composition.clone())).unwrap().unwrap();
        assert_eq!(item.paths[0].revision.as_ref(), Some(pinned), "the package says which revision this file is");
        assert!(matches!(resolve(&project, &o.id, &cat, &NothingLocal), OccurrenceState::Local(_)), "{}", o.composition.0);
        assert!(matches!(open_mode(&project, &o.id, &cat, &NothingLocal), OpenMode::Primary(_)));
    }
    // a later scan reads the same bytes and must not forget which revision they are
    let root = cat.authorize_root(&lib).unwrap();
    sashimi_library::scan::scan(&mut cat, root, &NoHistoryProbe, &sashimi_library::scan::ScanLimits::default()).unwrap();
    let item = cat.item_by_key(&ItemKey::Native(CompositionId("alpha".into()))).unwrap().unwrap();
    assert_eq!(item.paths[0].revision, Some(RevisionId("r1".into())));
}
