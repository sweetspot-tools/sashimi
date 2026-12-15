//! Read-only adapters: source bytes in, interchange document and report out.
//! Input is untrusted: every read is bounded and no failure may panic.

mod gp5;
pub mod fsio;
mod gpif;
mod gpx;
pub mod model;
pub mod native;
pub mod profile;

use model::Opened;
use std::io::{Cursor, Read};

/// Upper bound for a source file and for any expanded container entry.
pub const MAX_BYTES: u64 = 64 * 1024 * 1024;

pub type Result<T> = std::result::Result<T, String>;

/// Detects the format from content, never from the extension.
pub fn open(bytes: &[u8]) -> Result<Opened> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Il file è troppo grande per essere una tablatura.".into());
    }
    use profile::Family;
    let opened = match profile::detect(bytes).map(|id| id.family) {
        Some(Family::Gp) => gpif::parse(&zip_score(bytes)?, "Guitar Pro 7/8 (.gp)")?,
        Some(Family::Gpx) => gpif::parse(&gpx::score(bytes)?, "Guitar Pro 6 (.gpx)")?,
        Some(Family::Gp5) => gp5::parse(bytes)?,
        Some(Family::Score) => return Err("Un file .score è un documento nativo: si apre con il suo lettore, non con un adattatore esterno.".into()),
        _ => return Err("Formato non riconosciuto. Per ora Sashimi apre i file .gp, .gpx e .gp5.".into()),
    };
    opened.song.validate()?;
    Ok(opened)
}

fn zip_score(bytes: &[u8]) -> Result<String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "L'archivio .gp è danneggiato.")?;
    let file = zip
        .by_name("Content/score.gpif")
        .map_err(|_| "L'archivio non contiene una partitura di Guitar Pro leggibile.")?;
    let mut xml = Vec::new();
    file.take(MAX_BYTES + 1).read_to_end(&mut xml).map_err(|_| "La partitura nell'archivio è danneggiata.")?;
    if xml.len() as u64 > MAX_BYTES {
        return Err("La partitura nell'archivio supera la dimensione massima.".into());
    }
    String::from_utf8(xml).map_err(|_| "La partitura non è testo UTF-8 valido.".into())
}
