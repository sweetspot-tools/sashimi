//! Revision rules of a versioned document: when a revision is made, when it counts as synchronized and what must stay in the local file.
//! Pure decisions over plain values. Storage, packing and the remote live elsewhere.
//!
//! Revisions are listed oldest first: the last one is the head, the revision of the current state.

use crate::fsio::Fingerprint;
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Made when a changed composition is closed cleanly.
    Automatic,
    /// Made on request.
    Named,
    /// Made before an operation that could replace substantial work.
    Safety,
    /// Made when a recovered state is accepted and saved.
    Recovered,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Revision {
    pub id: String,
    /// Hash of the canonical musical state this revision holds.
    pub state_hash: Fingerprint,
    pub kind: Kind,
    /// The commit was uploaded and the remote reference was seen to resolve to it.
    pub synced: bool,
    /// The user asked to keep its content available offline.
    pub offline_pinned: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Window {
    /// Synchronized automatic revisions kept besides the current state.
    pub preceding_synchronized: usize,
}
impl Default for Window {
    fn default() -> Self {
        Window { preceding_synchronized: 4 }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    ApplyRemote,
    Restore,
    Convert,
    ReplaceSubstantial,
}

/// A clean close of a composition that changed makes one automatic revision: saves in between leave no trace.
/// A state equal to the head's never makes a revision, even if it was changed and changed back.
pub fn on_clean_close(head: Option<&Revision>, state: Fingerprint, changed: bool) -> Option<Kind> {
    new_state(head, state, changed).then_some(Kind::Automatic)
}

/// Accepting and saving a recovered state makes a revision marked as recovered.
pub fn on_recovered_save(head: Option<&Revision>, state: Fingerprint) -> Option<Kind> {
    new_state(head, state, true).then_some(Kind::Recovered)
}

fn new_state(head: Option<&Revision>, state: Fingerprint, changed: bool) -> bool {
    changed && head.is_none_or(|h| h.state_hash != state)
}

/// Every operation in `Op` could replace substantial work, so each one takes a safety revision first.
pub fn safety_required(op: Op) -> bool {
    matches!(op, Op::ApplyRemote | Op::Restore | Op::Convert | Op::ReplaceSubstantial)
}

/// Only a remote reference seen to resolve to exactly this commit makes it synchronized: not a save, not a fetch, not an unconfirmed push.
pub fn is_synchronized(commit: &str, remote_ref_target: Option<&str>) -> bool {
    remote_ref_target == Some(commit)
}

/// The revisions whose content must stay in the local file. Anything else may be dropped to reach a size target, or kept remote-only.
///
/// Always kept: the head, branch tips and merge data (`tips_and_merge`), objects pinned offline, and, when a remote exists,
/// every revision it does not have yet. Besides the head the window keeps the newest `preceding_synchronized` revisions of
/// kind automatic, safety or recovered. A named revision outside those rules is kept unless a remote can supply it again.
/// Without a remote nothing can be synchronized, so the window counts by recency alone.
pub fn retained(revs: &[Revision], w: &Window, has_remote: bool, tips_and_merge: &[String]) -> BTreeSet<String> {
    let mut keep: BTreeSet<String> = tips_and_merge.iter().cloned().collect();
    let Some((head, older)) = revs.split_last() else { return keep };
    keep.insert(head.id.clone());
    for r in revs {
        let unrecoverable = has_remote && !r.synced || !has_remote && r.kind == Kind::Named;
        if r.offline_pinned || unrecoverable {
            keep.insert(r.id.clone());
        }
    }
    older
        .iter()
        .rev()
        .filter(|r| r.kind != Kind::Named && (r.synced || !has_remote))
        .take(w.preceding_synchronized)
        .for_each(|r| {
            keep.insert(r.id.clone());
        });
    keep
}
