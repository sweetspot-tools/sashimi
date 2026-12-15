use sashimi_audio::{Clock, Engine, Sound, Voice};
use sashimi_formats::{Loaded, MAX_BYTES, fsio, native::OpaqueEntry, profile};
use serde::Serialize;
use std::io::{Read, Write};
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

fn read(path: &Path) -> Result<OpenedFile, String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let fail = |e: std::io::Error| format!("Non riesco a leggere «{name}»: {e}.");
    let file = std::fs::File::open(path).map_err(fail)?;
    if !file.metadata().map_err(fail)?.is_file() {
        return Err(format!("«{name}» non è un file."));
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(fail)?;
    let document = sashimi_formats::read(&bytes)?;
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
fn open_path(path: PathBuf) -> Result<OpenedFile, String> {
    read(&path)
}

/// Shows the system chooser; `None` when it is cancelled.
#[tauri::command(async)]
fn choose_and_open(app: tauri::AppHandle) -> Result<Option<OpenedFile>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Apri una tablatura")
        .add_filter("Tablature", &["score", "gp", "gpx", "gp5"])
        .add_filter("Tutti i file", &["*"])
        .blocking_pick_file();
    match picked {
        Some(p) => read(&p.into_path().map_err(|e| e.to_string())?).map(Some),
        None => Ok(None),
    }
}

/// File named on the command line, if any.
#[tauri::command(async)]
fn startup_file() -> Result<Option<OpenedFile>, String> {
    std::env::args_os().nth(1).map(|p| read(Path::new(&p))).transpose()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedFile {
    path: String,
    /// sha256 of the bytes now on disk, in hexadecimal.
    fingerprint: String,
    identity: String,
}

/// Writes the native document. The previous file stays intact on any failure.
/// `expected` is the fingerprint last seen for the destination; a file changed since then is never overwritten.
#[tauri::command(async)]
fn save_score(path: PathBuf, identity: Option<String>, current: String, expected: Option<String>, opaque: Vec<OpaqueEntry>) -> Result<SavedFile, String> {
    let expected = match expected.as_deref() {
        // a name that gained its extension after the chooser confirmed it: an existing file of that name is not replaced
        Some("absent") if path.exists() => return Err("Esiste già un file con questo nome: scegline un altro.".into()),
        Some("absent") | None => None,
        Some(text) => Some(fsio::from_hex(text).ok_or("L'impronta del file non è valida.")?),
    };
    let saved = sashimi_formats::native::save_score(&path, identity.as_deref(), &current, &opaque, expected).map_err(|e| match e {
        fsio::WriteError::DestinationChanged => "Il file è cambiato dopo l'ultima lettura: non è stato sovrascritto.".to_string(),
        other => format!("Non riesco a salvare: {other}. Il file precedente non è stato toccato."),
    })?;
    Ok(SavedFile { path: saved.path.to_string_lossy().into_owned(), fingerprint: fsio::to_hex(&saved.fingerprint), identity: saved.identity })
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
    let partial = path.with_extension(format!("{}.tmp", std::process::id()));
    let write = || {
        std::fs::create_dir_all(path.parent().unwrap_or(Path::new(".")))?;
        let mut file = std::fs::File::create(&partial)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        std::fs::rename(&partial, &path)
    };
    write().map_err(|e| {
        let _ = std::fs::remove_file(&partial);
        format!("Non riesco a salvare i preset personali: {e}.")
    })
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
        .invoke_handler(tauri::generate_handler![
            open_path, choose_and_open, startup_file, save_score, choose_save_path, library_load, library_save, audio_wake, audio_sleep, audio_play, audio_mix, audio_halt
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
