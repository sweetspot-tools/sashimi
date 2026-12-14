use sashimi_formats::{MAX_BYTES, model::Opened};
use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
struct OpenedFile {
    name: String,
    #[serde(flatten)]
    document: Opened,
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
    let document = sashimi_formats::open(&bytes)?;
    Ok(OpenedFile { name, document })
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
        .add_filter("Tablature", &["gp", "gpx", "gp5"])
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![open_path, choose_and_open, startup_file, library_load, library_save])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
