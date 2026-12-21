//! Candidates held between "build and check" and "place". The application asks for a candidate, reviews what it would lose, and then
//! asks for that same candidate to be placed: the bytes it reviewed are the bytes that land, and nothing is rebuilt in between.

use crate::fsio::{Fingerprint, WriteError, to_hex};
use crate::model::Song;
use crate::transaction::{Candidate, Writer, commit_prepared_cancellable, prepare_cancellable};
use crate::{CancelToken, Result, manifest};
use std::collections::VecDeque;
use std::path::Path;

/// The writer of a family and version, only when the manifest says that family writes that version.
pub fn writer_for(family: &str, version: &str) -> Option<Box<dyn Writer>> {
    let declared = manifest::family(family, Some(version)).filter(|f| f.version == version && f.writable())?;
    match (declared.family, declared.version) {
        ("gp5", "5.10") => Some(Box::new(crate::gp5_write::Gp5Writer)),
        _ => None,
    }
}

/// What the application gets back from `prepare`: the token to place it with, what the file reads back as, and what it weighs.
#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CandidateInfo {
    pub token: String,
    pub reread: Song,
    pub fingerprint: String,
    pub bytes: usize,
}

struct Held {
    token: String,
    family: String,
    version: String,
    candidate: Candidate,
}

/// A few candidates at a time: one per Save in progress, never a growing pile.
const KEEP: usize = 8;

#[derive(Default)]
pub struct CandidateStore {
    held: VecDeque<Held>,
    counter: u64,
}

impl CandidateStore {
    pub fn len(&self) -> usize {
        self.held.len()
    }

    pub fn is_empty(&self) -> bool {
        self.held.is_empty()
    }

    /// Stages 1 to 6 of the write: serialize, re-read with a fresh adapter, validate. No file is touched.
    pub fn prepare(&mut self, song: &Song, family: &str, version: &str, cancel: &CancelToken) -> Result<CandidateInfo> {
        let w = writer_for(family, version).ok_or_else(|| format!("Non c'è uno scrittore per {family} {version}."))?;
        let candidate = prepare_cancellable(w.as_ref(), song, cancel)?;
        self.counter += 1;
        let token = format!("{}-{}", self.counter, to_hex(&candidate.fingerprint));
        // the blocks the file carries come back with the song, so the comparison can tell the ones that were kept from the ones that were dropped
        let mut reread = candidate.reread.clone();
        if let Ok(o) = crate::open(&candidate.bytes)
            && !o.opaque.is_empty()
        {
            reread.extra.insert("opaque".into(), serde_json::to_value(&o.opaque).unwrap_or_default());
        }
        let info = CandidateInfo { token: token.clone(), reread, fingerprint: to_hex(&candidate.fingerprint), bytes: candidate.bytes.len() };
        self.held.push_back(Held { token, family: family.into(), version: version.into(), candidate });
        while self.held.len() > KEEP {
            self.held.pop_front();
        }
        Ok(info)
    }

    /// Stages 8 and 9: places the candidate named by `token` at `dest`, refusing a destination that is not what `expected` says. A token is spent once.
    pub fn commit(&mut self, token: &str, dest: &Path, expected: Option<Fingerprint>, cancel: &CancelToken) -> std::result::Result<Fingerprint, WriteError> {
        let at = self.held.iter().position(|h| h.token == token).ok_or_else(|| WriteError::Verify("il candidato non c'è più: va preparato di nuovo".into()))?;
        let held = self.held.remove(at).expect("position is in range");
        let w = writer_for(&held.family, &held.version).ok_or_else(|| WriteError::Verify("lo scrittore non c'è più".into()))?;
        commit_prepared_cancellable(&held.candidate, w.as_ref(), dest, expected, cancel)
    }
}
