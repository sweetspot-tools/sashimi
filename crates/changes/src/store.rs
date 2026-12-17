//! The revision store of a versioned document (Spec 005, "Storage and integrity"). It is a thin layer over the history the `.score`
//! container already holds (`sashimi_formats::history::History`, Spec 003): one integrity-checked history in which musical revisions are
//! the history the musician reads and technical revisions are hidden, attributable records of comments, review decisions and proposal
//! states. Technical revisions are never shown as musical history, never count in the safety window, and are never pruned.
//!
//! Every commit is built on a copy and checked before it replaces the history, so a failure leaves the document as it was.
use sashimi_formats::history::{History, Kind, Window};
use std::fmt;

pub use sashimi_formats::history::Category;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoreError(pub String);
impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for StoreError {}
impl From<String> for StoreError {
    fn from(s: String) -> Self {
        StoreError(s)
    }
}

/// What a technical revision records. None of them changes the music.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TechnicalKind {
    CommentOnly,
    ReviewDecision,
    ProposalState,
}
impl TechnicalKind {
    pub fn as_str(self) -> &'static str {
        match self {
            TechnicalKind::CommentOnly => "comment-only",
            TechnicalKind::ReviewDecision => "review-decision",
            TechnicalKind::ProposalState => "proposal-state",
        }
    }
}

/// Who made a musical revision, when (milliseconds), and of which kind.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RevisionMeta {
    pub kind: Kind,
    pub name: Option<String>,
    pub author: String,
    pub at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredRevision {
    pub id: String,
    pub category: Category,
    pub author: String,
    pub at: i64,
}

/// Revisions that may never be pruned, by the reason they are needed.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Protected {
    /// Not yet on the remote.
    pub unpushed: Vec<String>,
    /// The base and the head of a proposal that has not been decided.
    pub pending_proposals: Vec<String>,
    pub unresolved_conflicts: Vec<String>,
    /// Named revisions of a document that has no remote to supply them again.
    pub named_without_remote: Vec<String>,
    /// What a later merge or comparison still needs.
    pub merge_bases: Vec<String>,
}
impl Protected {
    pub fn ids(&self) -> Vec<String> {
        [&self.unpushed, &self.pending_proposals, &self.unresolved_conflicts, &self.named_without_remote, &self.merge_bases].into_iter().flatten().cloned().collect()
    }
}

/// Builds the new history on a copy, lets `verify` look at it, and only then replaces `h`. `None` from `build` is "nothing to add".
fn publish<T>(h: &mut History, build: impl FnOnce(&mut History) -> Result<Option<T>, String>, verify: impl FnOnce(&History) -> Result<(), String>) -> Result<Option<T>, StoreError> {
    let mut next = h.clone();
    let Some(out) = build(&mut next)? else { return Ok(None) };
    verify(&next)?;
    *h = next;
    Ok(Some(out))
}

/// A musical revision of `song_json` (the canonical state, text). A state equal to the head's makes none and gives `None`:
/// a technical revision in between does not make the same state new again.
pub fn commit_musical(h: &mut History, song_json: &[u8], rev: &RevisionMeta, secs: u64) -> Result<Option<String>, StoreError> {
    commit_musical_checked(h, song_json, rev, secs, |c| c.verify())
}

/// `commit_musical` with a check of the finished history before it replaces the old one: a refusal leaves `h` untouched.
pub fn commit_musical_checked(h: &mut History, song_json: &[u8], rev: &RevisionMeta, secs: u64, verify: impl FnOnce(&History) -> Result<(), String>) -> Result<Option<String>, StoreError> {
    let state = std::str::from_utf8(song_json).map_err(|_| StoreError("Lo stato del brano non è testo valido.".into()))?;
    publish(h, |next| next.commit_revision(state, rev.kind, rev.name.clone(), &rev.author, rev.at, secs), verify)
}

/// A hidden technical revision: a comment-only change, a review decision or a proposal state, with the music of the head unchanged.
pub fn commit_technical(h: &mut History, kind: TechnicalKind, author: &str, at: i64, payload: &[u8], secs: u64) -> Result<String, StoreError> {
    commit_technical_checked(h, kind, author, at, payload, secs, |c| c.verify())
}

pub fn commit_technical_checked(h: &mut History, kind: TechnicalKind, author: &str, at: i64, payload: &[u8], secs: u64, verify: impl FnOnce(&History) -> Result<(), String>) -> Result<String, StoreError> {
    let id = publish(h, |next| next.commit_technical(kind.as_str(), author, at, payload, secs).map(Some), verify)?;
    Ok(id.expect("a technical commit always adds a revision"))
}

/// The payload a technical revision was made with.
pub fn technical_payload(h: &History, id: &str) -> Result<Vec<u8>, StoreError> {
    Ok(h.technical_payload(id)?)
}

/// The history the musician reads: musical revisions only, oldest first.
pub fn musical_history(h: &History) -> Vec<StoredRevision> {
    h.entries().iter().filter(|e| e.category == Category::Musical).map(|e| StoredRevision { id: e.id.clone(), category: e.category, author: e.author.clone(), at: e.at }).collect()
}

fn window(keep_musical: usize) -> Window {
    Window { preceding_synchronized: keep_musical }
}

/// The musical revisions whose content may be dropped: outside the window of `keep_musical` revisions before the head, and not
/// protected. The rule is `retained` of Spec 003, which keeps every technical revision and does not count them.
pub fn prunable(h: &History, keep_musical: usize, protected: &Protected) -> Vec<String> {
    let keep = h.retained_ids(&window(keep_musical), &protected.ids());
    h.entries().iter().filter(|e| e.local && !keep.contains(&e.id)).map(|e| e.id.clone()).collect()
}

/// Drops what `prunable` offers and gives the ids dropped. The history is replaced only if what remains verifies.
pub fn prune(h: &mut History, keep_musical: usize, protected: &Protected) -> Result<Vec<String>, StoreError> {
    prune_checked(h, keep_musical, protected, |c| c.verify())
}

/// `prune` with a check of what remains, given by the caller, before it replaces the history.
pub fn prune_checked(h: &mut History, keep_musical: usize, protected: &Protected, verify: impl FnOnce(&History) -> Result<(), String>) -> Result<Vec<String>, StoreError> {
    let gone = prunable(h, keep_musical, protected);
    let ids = protected.ids();
    let done = publish(h, |next| next.compact(&window(keep_musical), &ids).map(|()| Some(())), verify)?;
    debug_assert!(done.is_some());
    Ok(gone)
}
