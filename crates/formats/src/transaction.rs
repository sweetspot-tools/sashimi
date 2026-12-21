//! The verified write transaction shared by every writer: serialize, write to a temporary beside the destination,
//! read the temporary back through the format's own reader, compare, check the destination was not changed by someone else,
//! then replace it atomically. Any failure leaves the destination as it was. The writers of plan 008 plug in through `Writer`.

use crate::{CancelToken, Result};
use crate::fsio::{Fingerprint, WriteError, write_atomic};
use crate::model::Song;
use std::path::Path;

pub trait Writer {
    /// The bytes of `song` in this writer's format.
    fn serialize(&self, song: &Song) -> Result<Vec<u8>>;
    /// Reads bytes of this format back into a song, as an opener would.
    fn reread(&self, bytes: &[u8]) -> Result<Song>;
    /// What a correct write of `song` reads back as. A writer that cannot hold everything (a loss the user accepted)
    /// returns its own projection here, so the check compares against what it promised and not against the original.
    fn expected(&self, song: &Song) -> Song {
        song.clone()
    }
    /// Checks the re-read song with something other than the writer's own reader: a stricter or independent validator.
    /// The default accepts. An error aborts the write before any file is touched.
    fn validate(&self, _reread: &Song) -> Result<()> {
        Ok(())
    }
}

/// A write that has been built and checked but not yet placed: the bytes, what they read back as, and their fingerprint.
/// Nothing on disk has changed when a candidate exists, so a caller can compare `reread` with the song and show what would be lost.
#[derive(Debug, Clone)]
pub struct Candidate {
    pub bytes: Vec<u8>,
    pub reread: Song,
    pub fingerprint: Fingerprint,
}

fn same(a: &Song, b: &Song) -> bool {
    match (serde_json::to_value(a), serde_json::to_value(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

/// Phase one: serializes `song`, reads the bytes back as a fresh opener would, and checks the result against what the writer promised
/// and against its validator. Touches no file.
pub fn prepare(w: &dyn Writer, song: &Song) -> Result<Candidate> {
    prepare_cancellable(w, song, &CancelToken::new())
}

/// `prepare` that looks at `cancel` between its stages and returns "Annullato." with no candidate.
pub fn prepare_cancellable(w: &dyn Writer, song: &Song, cancel: &CancelToken) -> Result<Candidate> {
    let stop = || if cancel.is_cancelled() { Err(crate::CANCELLED.to_string()) } else { Ok(()) };
    stop()?;
    let bytes = w.serialize(song)?;
    stop()?;
    let back = w.reread(&bytes).map_err(|e| format!("il file scritto non si rilegge: {e}"))?;
    stop()?;
    if !same(&back, &w.expected(song)) {
        return Err("il brano riletto non coincide con quello promesso dallo scrittore".into());
    }
    w.validate(&back)?;
    stop()?;
    let fingerprint = crate::fsio::fingerprint(&bytes);
    Ok(Candidate { bytes, reread: back, fingerprint })
}

/// Phase two: writes the candidate beside `dest`, reads that file back once more and requires the same song as the candidate,
/// checks `dest` still has the content the caller last saw, then replaces it atomically. Any failure leaves `dest` as it was.
/// Returns the fingerprint of the file now at `dest`.
pub fn commit_prepared(c: &Candidate, w: &dyn Writer, dest: &Path, expected: Option<Fingerprint>) -> std::result::Result<Fingerprint, WriteError> {
    commit_prepared_cancellable(c, w, dest, expected, &CancelToken::new())
}

/// `commit_prepared` that stops once the temporary is written and before `dest` is replaced, leaving `dest` as it was and no temporary behind.
/// Once the replace has begun it is one atomic step: a later cancel changes nothing.
pub fn commit_prepared_cancellable(c: &Candidate, w: &dyn Writer, dest: &Path, expected: Option<Fingerprint>, cancel: &CancelToken) -> std::result::Result<Fingerprint, WriteError> {
    write_atomic(dest, &c.bytes, expected, &|written| {
        if cancel.is_cancelled() {
            return Err(crate::CANCELLED.to_string());
        }
        let back = w.reread(written).map_err(|e| format!("il file scritto non si rilegge: {e}"))?;
        if same(&back, &c.reread) { Ok(()) } else { Err("il file scritto non si rilegge come il candidato verificato".into()) }
    })
}

/// Both phases in one call, for callers that need no review between them.
pub fn commit(w: &dyn Writer, song: &Song, dest: &Path, expected: Option<Fingerprint>) -> std::result::Result<Fingerprint, WriteError> {
    let c = prepare(w, song).map_err(WriteError::Verify)?;
    commit_prepared(&c, w, dest, expected)
}
