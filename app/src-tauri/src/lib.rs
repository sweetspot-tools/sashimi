mod catalog;
mod pdf;
use sashimi_audio::{Clock, Engine, Sound, Voice};
use sashimi_changes::package::{Limits, Package};
use sashimi_formats::history::Incoming;
use sashimi_formats::native::{NativeDoc, OpaqueEntry};
use sashimi_formats::recovery::{self, Policy, Ring};
use sashimi_formats::{Loaded, MAX_BYTES, fsio, lock, profile};
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

/// Where an opened document came from and what can be done with that file.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Source {
    path: String,
    format: String,
    version: String,
    /// sha256 of the bytes that were read, in hexadecimal.
    fingerprint: String,
    identity: Option<String>,
    read_only: bool,
}

#[derive(Serialize)]
struct OpenedFile {
    name: String,
    #[serde(flatten)]
    document: Loaded,
    source: Source,
}

/// What an open in progress needs from the rest of the application: the cache of documents already read, and the token that stops the open now running.
#[derive(Default)]
struct OpenOps {
    cache: std::sync::Mutex<sashimi_formats::cache::Cache>,
    current: std::sync::Mutex<Option<sashimi_formats::CancelToken>>,
}

impl OpenOps {
    /// Starts an open: a fresh token, remembered so `cancel_open` can reach it.
    fn begin(&self) -> sashimi_formats::CancelToken {
        let token = sashimi_formats::CancelToken::new();
        *self.current.lock().unwrap_or_else(|p| p.into_inner()) = Some(token.clone());
        token
    }

    fn end(&self) {
        *self.current.lock().unwrap_or_else(|p| p.into_inner()) = None;
    }

    fn cancel(&self) {
        if let Some(t) = self.current.lock().unwrap_or_else(|p| p.into_inner()).as_ref() {
            t.cancel();
        }
    }
}

/// Stops the open that is running. Nothing is opened and nothing on disk changes.
#[tauri::command]
fn cancel_open(ops: tauri::State<OpenOps>) {
    ops.cancel();
}

fn read(path: &Path, ops: &OpenOps) -> Result<OpenedFile, String> {
    let token = ops.begin();
    let result = read_with(path, ops, &token);
    ops.end();
    result
}

fn read_with(path: &Path, ops: &OpenOps, token: &sashimi_formats::CancelToken) -> Result<OpenedFile, String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let fail = |e: std::io::Error| format!("Non riesco a leggere «{name}»: {e}.");
    let file = std::fs::File::open(path).map_err(fail)?;
    if !file.metadata().map_err(fail)?.is_file() {
        return Err(format!("«{name}» non è un file."));
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(fail)?;
    let document = {
        let mut cache = ops.cache.lock().unwrap_or_else(|p| p.into_inner());
        sashimi_formats::read_cached(&bytes, &sashimi_formats::limits::Limits::default(), token, &mut cache)?
    };
    let id = profile::FormatId { family: document.family, version: document.version.clone() };
    let source = Source {
        path: path.to_string_lossy().into_owned(),
        format: document.family.as_str().into(),
        version: document.version.clone(),
        fingerprint: fsio::to_hex(&fsio::fingerprint(&bytes)),
        identity: document.identity.clone(),
        read_only: !profile::capabilities(&id).write_same,
    };
    Ok(OpenedFile { name, document, source })
}

/// Opens a dropped file. The source is only ever read.
#[tauri::command(async)]
fn open_path(path: PathBuf, ops: tauri::State<OpenOps>) -> Result<OpenedFile, String> {
    read(&path, &ops)
}

/// Shows the system chooser; `None` when it is cancelled.
#[tauri::command(async)]
fn choose_and_open(app: tauri::AppHandle, ops: tauri::State<OpenOps>) -> Result<Option<OpenedFile>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Apri una tablatura")
        .add_filter("Tablature", &["score", "SCORE", "gp", "GP", "gpx", "GPX", "gp5", "GP5"])
        .add_filter("Tutti i file", &["*"])
        .blocking_pick_file();
    match picked {
        Some(p) => read(&p.into_path().map_err(|e| e.to_string())?, &ops).map(Some),
        None => Ok(None),
    }
}

/// File named on the command line, if any.
#[tauri::command(async)]
fn startup_file(ops: tauri::State<OpenOps>) -> Result<Option<OpenedFile>, String> {
    std::env::args_os().nth(1).map(|p| read(Path::new(&p), &ops)).transpose()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedFile {
    path: String,
    /// sha256 of the bytes now on disk, in hexadecimal.
    fingerprint: String,
    identity: String,
    /// For a document that keeps its history: the id the file gave to each revision that was sent, in the same order, `None` for one that was dropped.
    history: Option<Vec<Option<String>>>,
}

/// Writes the native document. The previous file stays intact on any failure.
/// Writes a document in `format`. Native `.score` is the only writer so far; the external writers of plan 008 register here
/// through `sashimi_formats::transaction::Writer`, which gives each of them the same verified, fingerprint-checked write.
#[tauri::command(async)]
fn save_document(format: String, path: PathBuf, identity: Option<String>, current: String, expected: Option<String>, opaque: Vec<OpaqueEntry>, history: Option<Vec<Incoming>>) -> Result<SavedFile, String> {
    match format.as_str() {
        "score" => save_score(path, identity, current, expected, opaque, history),
        other => Err(format!("Non c'è ancora uno scrittore per il formato «{other}».")),
    }
}

/// The message for a write that did not happen: the previous file is never touched.
fn write_failed(e: fsio::WriteError) -> String {
    match e {
        fsio::WriteError::DestinationChanged => "Il file è cambiato dopo l'ultima lettura: non è stato sovrascritto.".to_string(),
        fsio::WriteError::Cancelled => "Annullato. Il file precedente non è stato toccato.".to_string(),
        other => format!("Non riesco a salvare: {other}. Il file precedente non è stato toccato."),
    }
}

/// `expected` is the fingerprint last seen for the destination; a file changed since then is never overwritten.
fn expected_of(path: &Path, expected: Option<String>) -> Result<Option<fsio::Fingerprint>, String> {
    match expected.as_deref() {
        // a name that gained its extension after the chooser confirmed it: an existing file of that name is not replaced
        Some("absent") if path.exists() => Err("Esiste già un file con questo nome: scegline un altro.".into()),
        // the name is free now, and the write itself refuses to replace a file that appears before it lands
        Some("absent") => Ok(Some(fsio::MUST_BE_ABSENT)),
        None => Ok(None),
        Some(text) => fsio::from_hex(text).map(Some).ok_or_else(|| "L'impronta del file non è valida.".to_string()),
    }
}

fn save_score(path: PathBuf, identity: Option<String>, current: String, expected: Option<String>, opaque: Vec<OpaqueEntry>, history: Option<Vec<Incoming>>) -> Result<SavedFile, String> {
    let expected = expected_of(&path, expected)?;
    let (saved, ids) = match history {
        Some(revisions) => {
            let (saved, ids) = sashimi_formats::native::save_score_versioned(&path, identity.as_deref(), &current, &opaque, expected, &revisions).map_err(write_failed)?;
            (saved, Some(ids))
        }
        None => (sashimi_formats::native::save_score(&path, identity.as_deref(), &current, &opaque, expected).map_err(write_failed)?, None),
    };
    Ok(SavedFile { path: saved.path.to_string_lossy().into_owned(), fingerprint: fsio::to_hex(&saved.fingerprint), identity: saved.identity, history: ids })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HistorySaved {
    fingerprint: String,
    history: Vec<Option<String>>,
}

/// Writes only the history of a `.score` that is already on disk: the music of the file is not touched. `expected` is the fingerprint last seen.
#[tauri::command(async)]
fn save_history(path: PathBuf, expected: Option<String>, history: Vec<Incoming>) -> Result<HistorySaved, String> {
    let expected = expected_of(&path, expected)?;
    let (fingerprint, ids) = sashimi_formats::native::save_history(&path, &history, expected).map_err(write_failed)?;
    Ok(HistorySaved { fingerprint: fsio::to_hex(&fingerprint), history: ids })
}

/// Shows the system "save as" chooser; `None` when it is cancelled.
#[tauri::command(async)]
fn choose_save_path(app: tauri::AppHandle, suggested: String) -> Result<Option<String>, String> {
    let picked = app.dialog().file().set_title("Salva con nome").set_file_name(&suggested).add_filter("Partitura Sashimi", &["score"]).blocking_save_file();
    match picked {
        Some(p) => Ok(Some(p.into_path().map_err(|e| e.to_string())?.to_string_lossy().into_owned())),
        None => Ok(None),
    }
}

/// Shows the system "save as" chooser for a PDF; `None` when it is cancelled.
#[tauri::command(async)]
fn choose_pdf_path(app: tauri::AppHandle, suggested: String) -> Result<Option<String>, String> {
    let picked = app.dialog().file().set_title("Esporta PDF").set_file_name(&suggested).add_filter("PDF", &["pdf"]).blocking_save_file();
    match picked {
        Some(p) => Ok(Some(p.into_path().map_err(|e| e.to_string())?.to_string_lossy().into_owned())),
        None => Ok(None),
    }
}

/// Writes the printed pages (one SVG each) as one PDF. `fonts` are font files the pages need and the system may lack (the music font).
#[tauri::command(async)]
fn export_pdf(path: String, svg_pages: Vec<String>, fonts: Option<Vec<Vec<u8>>>) -> Result<(), String> {
    pdf::write_pdf(Path::new(&path), &svg_pages, &fonts.unwrap_or_default())
}

/// A MIDI path always ends in `.mid`: the chooser may hand back a bare name, and `export_file` only writes such files.
fn midi_path(p: PathBuf) -> PathBuf {
    if p.extension().map_or(false, |e| e.eq_ignore_ascii_case("mid")) { return p; }
    let mut name = p.into_os_string();
    name.push(".mid");
    PathBuf::from(name)
}

/// Shows the system "save as" chooser for a MIDI file; `None` when it is cancelled.
#[tauri::command(async)]
fn choose_midi_path(app: tauri::AppHandle, suggested: String) -> Result<Option<String>, String> {
    let picked = app.dialog().file().set_title("Esporta MIDI").set_file_name(&suggested).add_filter("MIDI", &["mid"]).blocking_save_file();
    match picked {
        Some(p) => Ok(Some(midi_path(p.into_path().map_err(|e| e.to_string())?).to_string_lossy().into_owned())),
        None => Ok(None),
    }
}

/// Candidate writes held between the review and the placing.
#[derive(Default)]
struct Candidates(std::sync::Mutex<sashimi_formats::candidates::CandidateStore>);

/// Builds a candidate file for `song` in `family` and `version` and reads it back, without touching any file. What the file would read back as
/// comes with it, for the comparison; `token` names the candidate for `commit_candidate`.
#[tauri::command(async)]
fn write_candidate(song: serde_json::Value, family: String, version: String, held: tauri::State<Candidates>) -> Result<sashimi_formats::candidates::CandidateInfo, String> {
    let song: sashimi_formats::model::Song = serde_json::from_value(song).map_err(|e| format!("Il brano non si può convertire: {e}."))?;
    held.0.lock().unwrap_or_else(|p| p.into_inner()).prepare(&song, &family, &version, &sashimi_formats::CancelToken::new())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CommittedFile {
    path: String,
    fingerprint: String,
}

/// Places the candidate `token` names at `dest`. `expected` is the fingerprint the destination had when it was last seen (`"absent"` for a new name).
/// A destination that changed since is never overwritten, and a failure leaves the previous file as it was.
#[tauri::command(async)]
fn commit_candidate(token: String, dest: PathBuf, expected: Option<String>, held: tauri::State<Candidates>) -> Result<CommittedFile, String> {
    let expected = expected_of(&dest, expected)?;
    let fp = held.0.lock().unwrap_or_else(|p| p.into_inner()).commit(&token, &dest, expected, &sashimi_formats::CancelToken::new()).map_err(write_failed)?;
    Ok(CommittedFile { path: dest.to_string_lossy().into_owned(), fingerprint: fsio::to_hex(&fp) })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChosenPath {
    path: String,
    /// The extension was added after the chooser confirmed the name: the chooser never asked about overwriting the file that name now points at.
    added: bool,
}

/// Shows the system "save as" chooser for a file of another format; the name always ends in `.<ext>`. `None` when it is cancelled.
#[tauri::command(async)]
fn choose_target_path(app: tauri::AppHandle, suggested: String, ext: String, label: String) -> Result<Option<ChosenPath>, String> {
    if ext.is_empty() || !ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Estensione non valida.".into());
    }
    let picked = app.dialog().file().set_title("Salva con nome").set_file_name(&suggested).add_filter(&label, &[ext.as_str()]).blocking_save_file();
    match picked {
        Some(p) => {
            let chosen = p.into_path().map_err(|e| e.to_string())?;
            let named = with_extension(chosen.clone(), &ext);
            Ok(Some(ChosenPath { added: named != chosen, path: named.to_string_lossy().into_owned() }))
        }
        None => Ok(None),
    }
}

/// `p` with `.ext` at the end, whatever case it had: a name that already ends so is left as it is.
fn with_extension(p: PathBuf, ext: &str) -> PathBuf {
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if name.to_lowercase().ends_with(&format!(".{}", ext.to_lowercase())) { p } else { p.with_file_name(format!("{name}.{ext}")) }
}

/// What each built-in adapter declares it can do, per family and version, for the target chooser and the capability view.
#[tauri::command]
fn adapter_registry() -> Vec<sashimi_formats::manifest::Manifest> {
    sashimi_formats::manifest::registry().into_iter().filter(|m| sashimi_formats::manifest::usable(m).is_ok()).collect()
}

/// Writes a Standard MIDI File. The bytes are checked once more after they reach the disk; a bad write leaves the old file as it was.
#[tauri::command(async)]
fn export_file(path: PathBuf, bytes: Vec<u8>) -> Result<(), String> {
    if !path.is_absolute() || midi_path(path.clone()) != path { return Err("export_file writes only absolute paths ending in .mid".into()); }
    fsio::write_atomic(&path, &bytes, None, &fsio::check_midi).map(|_| ()).map_err(write_failed)
}

// Single-writer lock of the open `.score` and detection of foreign writes.

#[derive(Default)]
struct Held(std::sync::Mutex<std::collections::HashMap<PathBuf, lock::Lock>>);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LockState {
    read_only: bool,
    holder_pid: u32,
}

/// Every open document keeps the lock of its own file. Takes the lock of `path` (already ours: nothing to do), after letting go of `release`.
/// Neither given lets go of all of them, as the window closes.
#[tauri::command(async)]
fn lock_acquire(app: tauri::AppHandle, held: tauri::State<Held>, path: Option<PathBuf>, release: Option<PathBuf>) -> Result<LockState, String> {
    let mut slots = held.0.lock().map_err(|_| "Il blocco dei file non è disponibile.".to_string())?;
    if path.is_none() && release.is_none() { slots.clear(); }
    if let Some(r) = &release { slots.remove(r); }
    let Some(path) = path else { return Ok(LockState { read_only: false, holder_pid: 0 }) };
    if slots.contains_key(&path) { return Ok(LockState { read_only: false, holder_pid: std::process::id() }); }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("locks");
    match lock::acquire(&path, &dir).map_err(|e| format!("Blocco del file: {e}"))? {
        lock::Access::ReadWrite(l) => {
            slots.insert(path, l);
            Ok(LockState { read_only: false, holder_pid: std::process::id() })
        }
        lock::Access::ReadOnly { holder_pid } => Ok(LockState { read_only: true, holder_pid }),
    }
}

/// Has the file at `path` stopped having the content `known` (hex fingerprint)?
#[tauri::command(async)]
fn changed_on_disk(path: PathBuf, known: String) -> Result<bool, String> {
    let known = fsio::from_hex(&known).ok_or("L'impronta del file non è valida.")?;
    lock::changed_on_disk(&path, known).map_err(|e| e.to_string())
}

// Crash recovery: one ring of rotating states per document, kept in the application data area.

struct Rings(std::sync::Mutex<std::collections::HashMap<String, Ring>>);

/// Names this launch, so its rings never mix with those of another window or of a crashed earlier launch.
fn launch() -> &'static str {
    static LAUNCH: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    LAUNCH.get_or_init(|| sashimi_formats::native::new_identity("launch"))
}

fn recovery_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("recovery"))
}
/// `create` is false for notifications: a document that never captured a state has no ring to settle, and none is made for it.
fn with_ring(app: &tauri::AppHandle, rings: &Rings, key: &str, create: bool, f: impl FnOnce(&mut Ring) -> std::io::Result<()>) -> Result<(), String> {
    let scoped = recovery::scoped_key(launch(), key);
    let key = scoped.as_str();
    let mut map = rings.0.lock().map_err(|_| "Il recupero automatico non è disponibile.".to_string())?;
    if !map.contains_key(key) {
        if !create && !recovery::dir_for(&recovery_root(app)?, key).exists() {
            return Ok(());
        }
        let ring = Ring::open(&recovery::dir_for(&recovery_root(app)?, key), Policy::default()).map_err(|e| e.to_string())?;
        map.insert(key.to_owned(), ring);
    }
    f(map.get_mut(key).expect("just inserted")).map_err(|e| format!("Recupero automatico: {e}"))
}

#[tauri::command(async)]
fn recovery_capture(app: tauri::AppHandle, rings: tauri::State<Rings>, key: String, current: String, opaque: Vec<OpaqueEntry>) -> Result<(), String> {
    let mut doc = NativeDoc::new(sashimi_formats::native::new_identity(&key), current);
    doc.opaque = opaque;
    with_ring(&app, &rings, &key, true, |r| r.capture(&doc, std::time::SystemTime::now()))
}

#[tauri::command(async)]
fn recovery_saved(app: tauri::AppHandle, rings: tauri::State<Rings>, key: String) -> Result<(), String> {
    with_ring(&app, &rings, &key, false, |r| r.on_verified_save())
}

#[tauri::command(async)]
fn recovery_closed(app: tauri::AppHandle, rings: tauri::State<Rings>, key: String) -> Result<(), String> {
    with_ring(&app, &rings, &key, false, |r| r.on_closure())?;
    // the ring is let go: if the same document is opened again it starts with no closure mark, so a save alone cannot delete its states
    let scoped = recovery::scoped_key(launch(), &key);
    rings.0.lock().map_err(|_| "Il recupero automatico non è disponibile.".to_string())?.remove(&scoped);
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PendingState {
    dir: String,
    n: u64,
    states: usize,
    captured_secs: u64,
    title: String,
}

/// Documents that left recovery states behind, newest first; also drops what is past its retention.
#[tauri::command(async)]
fn recovery_pending(app: tauri::AppHandle) -> Result<Vec<PendingState>, String> {
    let root = recovery_root(&app)?;
    let now = std::time::SystemTime::now();
    if let Ok(dirs) = std::fs::read_dir(&root) {
        for d in dirs.flatten().filter(|d| d.file_type().is_ok_and(|t| t.is_dir())) {
            if let Ok(mut ring) = Ring::open(&d.path(), Policy::default()) {
                ring.purge_expired(now);
            }
        }
    }
    Ok(recovery::scan(&root, Policy::default(), now).into_iter().map(|p| PendingState { dir: p.dir, n: p.n, states: p.states, captured_secs: p.captured_secs, title: p.title }).collect())
}

#[derive(Serialize)]
struct RecoveredFile {
    song: serde_json::Value,
    opaque: Vec<OpaqueEntry>,
}

/// The newest state of a document, for the user who chose to recover it.
#[tauri::command(async)]
fn recovery_load(app: tauri::AppHandle, dir: String) -> Result<RecoveredFile, String> {
    if dir.is_empty() || dir.contains(['/', '\\']) || dir.starts_with('.') {
        return Err("Nome non valido.".into());
    }
    let ring = Ring::open(&recovery_root(&app)?.join(&dir), Policy::default()).map_err(|e| e.to_string())?;
    let slot = ring.pending(std::time::SystemTime::now()).into_iter().next().ok_or("Non c'è più nulla da recuperare.")?;
    let doc = ring.load(&slot).map_err(|e| e.to_string())?;
    let song = serde_json::from_str(&doc.current).map_err(|_| "Lo stato recuperato non è leggibile.".to_string())?;
    Ok(RecoveredFile { song, opaque: doc.opaque })
}

/// Deletes every state of one document, after the user chose to discard them.
#[tauri::command(async)]
fn recovery_discard(app: tauri::AppHandle, rings: tauri::State<Rings>, dir: String) -> Result<(), String> {
    let root = recovery_root(&app)?;
    recovery::discard(&root, &dir).map_err(|e| e.to_string())?;
    // only a ring that pointed at the removed directory is forgotten: the others keep their saved and closed marks
    let gone = root.join(&dir);
    rings.0.lock().map_err(|_| "Il recupero automatico non è disponibile.".to_string())?.retain(|key, _| recovery::dir_for(&root, key) != gone);
    Ok(())
}

fn library_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("library.json"))
}

/// The user's own tunings and score presets; `None` until something is saved.
#[tauri::command(async)]
fn library_load(app: tauri::AppHandle) -> Result<Option<String>, String> {
    match std::fs::read_to_string(library_path(&app)?) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Non riesco a leggere i preset personali: {e}.")),
    }
}

/// Replaces the library in one step, so an interrupted write cannot damage it.
#[tauri::command(async)]
fn library_save(app: tauri::AppHandle, text: String) -> Result<(), String> {
    let path = library_path(&app)?;
    sashimi_library::atomic::atomic_write(&path, text.as_bytes()).map_err(|e| format!("Non riesco a salvare i preset personali: {e}."))
}

fn assist_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("assist.json"))
}

/// Unapplied assistant previews and conversations kept on this device; `None` until something is saved.
#[tauri::command(async)]
fn assist_load(app: tauri::AppHandle) -> Result<Option<String>, String> {
    match std::fs::read_to_string(assist_path(&app)?) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Non riesco a leggere le proposte salvate: {e}.")),
    }
}

/// Replaces the assistant file in one step, so an interrupted write cannot damage it. Credentials never pass through here.
#[tauri::command(async)]
fn assist_save(app: tauri::AppHandle, text: String) -> Result<(), String> {
    let path = assist_path(&app)?;
    sashimi_library::atomic::atomic_write(&path, text.as_bytes()).map_err(|e| format!("Non riesco a salvare le proposte: {e}."))
}

/// One stateless request to the connection the musician confirmed. The key is read from the system's secure storage here
/// and never leaves the backend: neither the request nor any reply or error carries it. Runs off the main thread: a model can take minutes.
#[tauri::command(async)]
fn assist_send(config: sashimi_assist::ConnectorConfig, request: sashimi_assist::ProviderRequest) -> Result<sashimi_assist::ProviderResponse, String> {
    sashimi_assist::send_with(&config, &sashimi_assist::OsKeyring, &request)
}

fn assist_account(account: &str) -> Result<(), String> {
    if sashimi_assist::valid_account(account) { Ok(()) } else { Err("Nome della connessione non valido.".into()) }
}

#[tauri::command(async)]
fn assist_secret_set(account: String, secret: String) -> Result<(), String> {
    use sashimi_assist::SecretStore;
    assist_account(&account)?;
    sashimi_assist::OsKeyring.set(&account, &secret)
}

/// Whether a key is stored. The key itself is never returned.
#[tauri::command(async)]
fn assist_secret_has(account: String) -> Result<bool, String> {
    use sashimi_assist::SecretStore;
    assist_account(&account)?;
    Ok(sashimi_assist::OsKeyring.get(&account)?.is_some())
}

#[tauri::command(async)]
fn assist_secret_delete(account: String) -> Result<(), String> {
    use sashimi_assist::SecretStore;
    assist_account(&account)?;
    sashimi_assist::OsKeyring.delete(&account)
}

/// Suggestions from the audio tags in a folder the musician picks here, in a native dialog: the page never names a path.
/// Only tags are read and links are not followed. Nothing is stored; the app adds a suggestion to the profile only on a click.
#[tauri::command(async)]
fn assist_scan_folder(app: tauri::AppHandle, limit: usize) -> Result<Vec<sashimi_assist::folder::TagSuggestion>, String> {
    let picked = app.dialog().file().set_title("Scegli la cartella della tua musica").blocking_pick_folder();
    let Some(folder) = picked else { return Ok(Vec::new()) };
    let path = folder.into_path().map_err(|e| format!("Non riesco a leggere la cartella scelta: {e}."))?;
    Ok(sashimi_assist::folder::scan(&path, limit.clamp(1, 100)))
}

/// Reads a `.scorec` change package. The file is only ever read: nothing in it is extracted, run or used as a path,
/// and its size is checked from the file's metadata before a byte of it is read.
#[tauri::command(async)]
fn read_package(path: PathBuf) -> Result<Package, String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let fail = |e: std::io::Error| format!("Non riesco a leggere «{name}»: {e}.");
    let limits = Limits::default();
    let file = std::fs::File::open(&path).map_err(fail)?;
    let meta = file.metadata().map_err(fail)?;
    if !meta.is_file() {
        return Err(format!("«{name}» non è un file."));
    }
    if meta.len() > limits.max_bytes {
        return Err(sashimi_changes::package::PackageError::TooLarge.to_string());
    }
    let mut bytes = Vec::new();
    file.take(limits.max_bytes + 1).read_to_end(&mut bytes).map_err(fail)?;
    sashimi_changes::package::read_package(&bytes, &limits).map_err(|e| e.to_string())
}

/// Writes a `.scorec` in one step. What is written is read back and validated like any package received, so a package
/// that would not be accepted is never left on disk.
#[tauri::command(async)]
fn write_package(path: PathBuf, package: Package) -> Result<(), String> {
    let bytes = sashimi_changes::package::write_package(&package);
    let limits = Limits::default();
    fsio::write_atomic(&path, &bytes, None, &|back| sashimi_changes::package::read_package(back, &limits).map(|_| ()).map_err(|e| e.to_string()))
        .map(|_| ())
        .map_err(|e| format!("Non riesco a salvare il pacchetto: {e}"))
}

/// Shows the chooser for a `.scorec` change package to read; `None` when it is cancelled.
#[tauri::command(async)]
fn choose_package_to_open(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let picked = app.dialog().file().set_title("Apri un file di modifiche").add_filter("Modifiche Sashimi", &["scorec", "SCOREC"]).blocking_pick_file();
    match picked {
        Some(p) => Ok(Some(p.into_path().map_err(|e| e.to_string())?.to_string_lossy().into_owned())),
        None => Ok(None),
    }
}

/// Shows the "save as" chooser for a `.scorec` change package; `None` when it is cancelled.
#[tauri::command(async)]
fn choose_package_to_save(app: tauri::AppHandle, suggested: String) -> Result<Option<String>, String> {
    let picked = app.dialog().file().set_title("Salva le modifiche").set_file_name(&suggested).add_filter("Modifiche Sashimi", &["scorec"]).blocking_save_file();
    match picked {
        Some(p) => Ok(Some(p.into_path().map_err(|e| e.to_string())?.to_string_lossy().into_owned())),
        None => Ok(None),
    }
}

// Playback. `play`, `mix` and `halt` run in order of arrival and take microseconds; opening the output and rendering
// voices take longer, so they run elsewhere and ahead of time.

#[tauri::command(async)]
fn audio_wake(engine: tauri::State<Engine>, voices: Vec<Voice>) -> Result<(), String> {
    engine.wake()?;
    engine.prepare(&voices);
    Ok(())
}

#[tauri::command(async)]
fn audio_sleep(engine: tauri::State<Engine>) {
    engine.sleep();
}

#[tauri::command]
fn audio_play(engine: tauri::State<Engine>, sounds: Vec<Sound>) -> Result<Clock, String> {
    engine.play(&sounds)
}

#[tauri::command]
fn audio_mix(engine: tauri::State<Engine>, gains: Vec<[f32; 2]>) {
    engine.mix(gains);
}

#[tauri::command]
fn audio_halt(engine: tauri::State<Engine>) {
    engine.halt();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // On Wayland GTK 3 only knows whole scales: at 125% it paints at 200% and lets the compositor
    // shrink every frame, over twice the pixels. Through XWayland the window is painted 1:1.
    // Wayland stays as a fallback, and an explicit choice in the environment wins.
    #[cfg(target_os = "linux")]
    if std::env::var_os("GDK_BACKEND").is_none() {
        // SAFETY: first statement of the program, no other thread exists yet.
        unsafe { std::env::set_var("GDK_BACKEND", "x11,wayland") };
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(Engine::default())
        .manage(Rings(Default::default()))
        .manage(Held::default())
        .manage(OpenOps::default())
        .manage(Candidates::default())
        .manage(catalog::CatalogState::default())
        .invoke_handler(tauri::generate_handler![
            open_path, choose_and_open, startup_file, save_document, save_history, choose_save_path, lock_acquire, changed_on_disk, recovery_capture, recovery_saved, recovery_closed, recovery_pending, recovery_load, recovery_discard, library_load, library_save, assist_load, assist_save, assist_send, assist_secret_set, assist_secret_has, assist_secret_delete, assist_scan_folder, audio_wake, audio_sleep, audio_play, audio_mix, audio_halt, read_package, write_package, choose_package_to_open, choose_package_to_save, choose_pdf_path, export_pdf, choose_midi_path, export_file, adapter_registry, cancel_open, write_candidate, commit_candidate, choose_target_path,
            catalog::catalog_startup, catalog::catalog_add_individual, catalog::catalog_roots, catalog::catalog_authorize_root, catalog::catalog_scan, catalog::catalog_search, catalog::catalog_duplicates, catalog::catalog_classify, catalog::catalog_remove, catalog::catalog_restore, catalog::catalog_collections, catalog::catalog_review_delete, catalog::catalog_execute_delete, catalog::catalog_delete_local, catalog::catalog_remove_offline, catalog::project_list, catalog::project_open_mode, catalog::scorep_export, catalog::scorep_plan_import, catalog::scorep_apply_import, catalog::backup_write, catalog::rebuild_plan, catalog::rebuild_apply
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod adapter_registry_tests {
    #[test]
    fn registry_command_lists_the_readers_as_read_only() {
        let v = serde_json::to_value(super::adapter_registry()).unwrap();
        let fams: Vec<_> = v.as_array().unwrap().iter().flat_map(|m| m["families"].as_array().unwrap().clone()).collect();
        for name in ["gp5", "gpx", "gp"] {
            let f = fams.iter().find(|f| f["family"] == name).unwrap_or_else(|| panic!("{name} missing"));
            assert!(f["caps"].as_array().unwrap().iter().any(|c| c == "read"));
            let writes = f["caps"].as_array().unwrap().iter().any(|c| c == "writeSame");
            // only the experimental gp5 5.10 writer writes, and the registry says so
            assert_eq!(writes, name == "gp5" && f["version"] == "5.10", "{name} {}", f["version"]);
            assert_eq!(f["experimental"] == true, writes);
        }
    }
}

#[cfg(test)]
mod midi_path_tests {
    use super::*;

    #[test]
    fn a_bare_name_gets_the_extension_and_a_mid_file_is_left_alone() {
        assert_eq!(midi_path(PathBuf::from("/a/song")), PathBuf::from("/a/song.mid"));
        assert_eq!(midi_path(PathBuf::from("/a/song.score")), PathBuf::from("/a/song.score.mid"));
        assert_eq!(midi_path(PathBuf::from("/a/song.mid")), PathBuf::from("/a/song.mid"));
        assert_eq!(midi_path(PathBuf::from("/a/SONG.MID")), PathBuf::from("/a/SONG.MID"));
    }

    #[test]
    fn export_file_refuses_what_is_not_an_absolute_mid_path() {
        for p in ["/tmp/x.txt", "relative.mid", "/etc/passwd"] {
            let e = export_file(PathBuf::from(p), vec![]).unwrap_err();
            assert!(e.contains("ending in .mid"), "{p}: {e}");
        }
    }
}

#[cfg(test)]
mod open_ops_tests {
    use super::OpenOps;

    #[test]
    fn cancel_reaches_the_open_that_is_running_and_only_that_one() {
        let ops = OpenOps::default();
        ops.cancel(); // nothing running: nothing happens
        let first = ops.begin();
        assert!(!first.is_cancelled());
        ops.cancel();
        assert!(first.is_cancelled());
        ops.end();
        let second = ops.begin();
        assert!(!second.is_cancelled(), "a new open starts clean");
        ops.end();
        ops.cancel();
        assert!(!second.is_cancelled(), "an ended open is out of reach");
    }

    #[test]
    fn a_failed_read_clears_the_running_token() {
        let ops = OpenOps::default();
        assert!(super::read(std::path::Path::new("/nonexistent/x.gp5"), &ops).is_err());
        assert!(ops.current.lock().unwrap().is_none());
    }

    #[test]
    fn a_cancelled_write_has_its_own_message() {
        let m = super::write_failed(sashimi_formats::fsio::WriteError::Cancelled);
        assert!(m.starts_with("Annullato.") && m.contains("non è stato toccato"));
    }
}

#[cfg(test)]
mod candidate_commands_tests {
    use super::with_extension;
    use std::path::PathBuf;

    #[test]
    fn a_name_gets_the_extension_only_when_it_lacks_it() {
        assert_eq!(with_extension(PathBuf::from("/a/b"), "gp5"), PathBuf::from("/a/b.gp5"));
        assert_eq!(with_extension(PathBuf::from("/a/b.gp5"), "gp5"), PathBuf::from("/a/b.gp5"));
        assert_eq!(with_extension(PathBuf::from("/a/B.GP5"), "gp5"), PathBuf::from("/a/B.GP5"));
        assert_eq!(with_extension(PathBuf::from("/a/b.score"), "gp5"), PathBuf::from("/a/b.score.gp5"));
        assert_eq!(with_extension(PathBuf::from("/a/gp5"), "gp5"), PathBuf::from("/a/gp5.gp5"));
    }
}
