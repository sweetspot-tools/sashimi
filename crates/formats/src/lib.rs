//! Read-only adapters: source bytes in, interchange document and report out.
//! Input is untrusted: every read is bounded and no failure may panic.

mod b64;
pub mod cache;
pub mod candidates;
pub mod host;
/// The base64 helper, exposed so tests can read opaque payloads.
#[doc(hidden)]
pub mod b64_for_tests {
    pub use crate::b64::{decode, encode};
}
mod gp5;
pub mod gp5_write;
pub mod detach;
pub mod detect;
pub mod fsio;
pub mod gitpack;
pub mod history;
pub mod limits;
pub mod lock;
pub mod manifest;
mod gpif;
mod gpx;
pub mod model;
pub mod native;
pub mod workcopy;
pub mod profile;
pub mod quota;
pub mod remote;
pub mod transaction;
pub mod recovery;

use model::Opened;
use std::io::{Cursor, Read};

/// Upper bound for a source file and for any expanded container entry.
pub const MAX_BYTES: u64 = 64 * 1024 * 1024;

pub type Result<T> = std::result::Result<T, String>;

/// Detects the format from content, never from the extension.
pub fn open(bytes: &[u8]) -> Result<Opened> {
    open_with(bytes, &limits::Limits::default())
}

/// `open` under explicit resource ceilings.
pub fn open_with(bytes: &[u8], limits: &limits::Limits) -> Result<Opened> {
    open_budget(bytes, &limits::Budget::new(limits))
}

/// What a cancelled operation reports.
pub const CANCELLED: &str = "Annullato.";

/// A request to stop a long operation, shared between whoever asks and whoever works. Cloning shares the request.
#[derive(Clone, Debug, Default)]
pub struct CancelToken(std::sync::Arc<std::sync::atomic::AtomicBool>);

impl CancelToken {
    pub fn new() -> CancelToken {
        CancelToken::default()
    }

    pub fn cancel(&self) {
        self.0.store(true, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(std::sync::atomic::Ordering::SeqCst)
    }
}

/// `open_with` that stops at the next bar or track once `cancel` is asked, and returns "Annullato." with no document at all.
pub fn open_cancellable(bytes: &[u8], limits: &limits::Limits, cancel: &CancelToken) -> Result<Opened> {
    if cancel.is_cancelled() {
        return Err(CANCELLED.into());
    }
    open_budget(bytes, &limits::Budget::with_cancel(limits, cancel.clone()))
}

/// The reading itself, under a budget the caller built: the budget carries the ceilings and the cancellation.
#[doc(hidden)]
pub fn open_budget(bytes: &[u8], budget: &limits::Budget) -> Result<Opened> {
    let limits = &budget.limits;
    if bytes.len() as u64 > limits.max_bytes {
        return Err("Il file è troppo grande per essere una tablatura.".into());
    }
    use profile::Family;
    // an archive the application cannot look into is reported before any parser runs
    let candidate = match detect::detect(bytes, None) {
        detect::Detection::Inaccessible(why) => return Err(why),
        detect::Detection::Ambiguous(_) => return Err("Il formato del file è ambiguo: più lettori lo riconoscono.".into()),
        detect::Detection::Single(c) => Some(c),
        detect::Detection::Unknown => None,
    };
    let mut opened = match profile::detect(bytes).map(|id| id.family) {
        Some(Family::Gp) => gpif::parse(&zip_score(bytes, budget)?, "Guitar Pro 7/8 (.gp)", budget)?,
        Some(Family::Gpx) => gpif::parse(&gpx::score(bytes, budget)?, "Guitar Pro 6 (.gpx)", budget)?,
        Some(Family::Gp5) => gp5::parse(bytes, budget)?,
        Some(Family::Score) => return Err("Un file .score è un documento nativo: si apre con il suo lettore, non con un adattatore esterno.".into()),
        _ => return Err("Formato non riconosciuto. Per ora Sashimi apre i file .gp, .gpx e .gp5.".into()),
    };
    opened.song.validate()?;
    opened.provenance = provenance_of(bytes, candidate);
    Ok(opened)
}

fn provenance_of(bytes: &[u8], candidate: Option<detect::Candidate>) -> model::Provenance {
    let fallback = || {
        let id = profile::detect(bytes);
        detect::Candidate {
            adapter: "sashimi.unknown",
            family: id.as_ref().map_or("unknown", |i| i.family.as_str()),
            version: id.map(|i| i.version).unwrap_or_default(),
            confidence: 0,
            evidence: Vec::new(),
        }
    };
    let c = candidate.unwrap_or_else(fallback);
    model::Provenance {
        adapter_id: c.adapter.into(),
        adapter_version: env!("CARGO_PKG_VERSION").into(),
        family: c.family.into(),
        version: c.version,
        fingerprint: fsio::to_hex(&fsio::fingerprint(bytes)),
        evidence: c.evidence,
        schema: model::PROVENANCE_SCHEMA,
    }
}

fn zip_score(bytes: &[u8], budget: &limits::Budget) -> Result<String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "L'archivio .gp è danneggiato.")?;
    let file = zip
        .by_name("Content/score.gpif")
        .map_err(|_| "L'archivio non contiene una partitura di Guitar Pro leggibile.")?;
    // the cap follows the compressed size, so a few KiB of deflate cannot become megabytes of XML
    let cap = budget.limits.expansion_cap(file.compressed_size());
    let mut xml = Vec::new();
    file.take(cap + 1).read_to_end(&mut xml).map_err(|_| "La partitura nell'archivio è danneggiata.")?;
    if xml.len() as u64 > cap {
        return Err(if cap < budget.limits.max_bytes { "L'espansione della partitura nell'archivio è sproporzionata rispetto alla sua dimensione compressa." } else { "La partitura nell'archivio supera la dimensione massima." }.into());
    }
    String::from_utf8(xml).map_err(|_| "La partitura non è testo UTF-8 valido.".into())
}

/// What the application receives after opening any supported file: the song as JSON, where it came from and what could not be carried.
#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Loaded {
    pub song: serde_json::Value,
    pub format: String,
    pub version: String,
    #[serde(skip)]
    pub family: profile::Family,
    /// Identity of a native document.
    pub identity: Option<String>,
    pub issues: Vec<model::Issue>,
    /// Where an external file came from; `None` for a native document, which carries its own identity.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provenance: Option<model::Provenance>,
    pub opaque: Vec<native::OpaqueEntry>,
    pub level: model::Level,
    /// Why a document is at the recovery level when it is not damaged: a recognized future version.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recovery_reason: Option<String>,
    /// Damaged regions as `[track, bar]`, for the review pane.
    pub damaged: Vec<[usize; 2]>,
    /// The musical revisions of a versioned `.score`, oldest first. `None` for a file that keeps no history.
    pub history: Option<Vec<history::Exported>>,
}

/// Opens a native `.score` or an external file, detected from content. Never writes anything.
pub fn read(bytes: &[u8]) -> Result<Loaded> {
    read_via(bytes, &mut |b| open(b))
}

/// `read` that stops when `cancel` is asked: a cancelled read gives "Annullato." and no document.
pub fn read_cancellable(bytes: &[u8], limits: &limits::Limits, cancel: &CancelToken) -> Result<Loaded> {
    read_via(bytes, &mut |b| open_cancellable(b, limits, cancel))
}

/// `read_cancellable` that answers an external file it has already read from `cache`. The key is the fingerprint of these very bytes with the adapter
/// and schema that read them, so a hit is always for the content in hand. A failed or cancelled read is never stored. A native document is not cached.
pub fn read_cached(bytes: &[u8], limits: &limits::Limits, cancel: &CancelToken, cache: &mut cache::Cache) -> Result<Loaded> {
    read_via(bytes, &mut |b| {
        if cancel.is_cancelled() {
            return Err(CANCELLED.into());
        }
        let fingerprint = fsio::to_hex(&fsio::fingerprint(b));
        let adapter = profile::detect(b).map_or("unknown", |i| i.family.as_str());
        let key = cache::CacheKey { fingerprint: fingerprint.clone(), adapter: format!("sashimi.{adapter}"), adapter_version: env!("CARGO_PKG_VERSION").into(), schema: model::PROVENANCE_SCHEMA, options: String::new() };
        if let Some(hit) = cache.get(&key, &fingerprint) {
            return Ok(hit);
        }
        let opened = open_cancellable(b, limits, cancel)?;
        cache.put(key, opened.clone());
        Ok(opened)
    })
}

fn read_via(bytes: &[u8], open: &mut dyn FnMut(&[u8]) -> Result<Opened>) -> Result<Loaded> {
    let id = profile::detect(bytes).ok_or("Formato non riconosciuto. Sashimi apre i file .score, .gp, .gpx e .gp5.")?;
    if id.family == profile::Family::Score {
        let doc = native::unpack(bytes)?;
        let song = serde_json::from_str(&doc.current).map_err(|_| "Lo stato corrente del file .score non è leggibile.")?;
        // a history that does not check out is refused here, before anything is built from it
        let history = doc.history.as_ref().map(|h| h.verify().and_then(|()| h.export())).transpose()?;
        return Ok(Loaded { song, format: "Sashimi (.score)".into(), version: id.version, family: id.family, identity: Some(doc.id), issues: Vec::new(), provenance: None, opaque: doc.opaque, level: model::Level::Normal, recovery_reason: None, damaged: Vec::new(), history });
    }
    let opened = open(bytes)?;
    let song = serde_json::to_value(&opened.song).map_err(|e| e.to_string())?;
    Ok(Loaded { song, format: opened.format, version: id.version, family: id.family, identity: None, issues: opened.issues, provenance: Some(opened.provenance), opaque: opened.opaque, level: opened.level, recovery_reason: opened.recovery_reason, damaged: opened.damaged, history: None })
}
