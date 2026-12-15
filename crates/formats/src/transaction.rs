//! The verified write transaction shared by every writer: serialize, write to a temporary beside the destination,
//! read the temporary back through the format's own reader, compare, check the destination was not changed by someone else,
//! then replace it atomically. Any failure leaves the destination as it was. The writers of plan 008 plug in through `Writer`.

use crate::Result;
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
}

fn same(a: &Song, b: &Song) -> bool {
    match (serde_json::to_value(a), serde_json::to_value(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

/// Writes `song` to `dest` through `w`. `expected` is the fingerprint of `dest` the caller last saw, `None` for a new file.
/// Returns the fingerprint of the file now at `dest`.
pub fn commit(w: &dyn Writer, song: &Song, dest: &Path, expected: Option<Fingerprint>) -> std::result::Result<Fingerprint, WriteError> {
    let bytes = w.serialize(song).map_err(WriteError::Verify)?;
    let promised = w.expected(song);
    write_atomic(dest, &bytes, expected, &|written| {
        let back = w.reread(written).map_err(|e| format!("il file scritto non si rilegge: {e}"))?;
        if same(&back, &promised) { Ok(()) } else { Err("il brano riletto non coincide con quello promesso dallo scrittore".into()) }
    })
}
