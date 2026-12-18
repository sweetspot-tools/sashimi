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
    /// A comment, a review decision or a proposal state recorded without changing the music. It is never part of the safety window
    /// and never dropped: it holds who decided what.
    Technical,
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
/// Technical revisions are always kept and never count. Always kept: the head (the last musical revision), branch tips and merge data (`tips_and_merge`), objects pinned offline, and, when a remote exists,
/// every revision it does not have yet. Besides the head the window keeps the newest `preceding_synchronized` revisions of
/// kind automatic, safety or recovered. A named revision outside those rules is kept unless a remote can supply it again.
/// Without a remote nothing can be synchronized, so the window counts by recency alone.
pub fn retained(all: &[Revision], w: &Window, has_remote: bool, tips_and_merge: &[String]) -> BTreeSet<String> {
    let mut keep: BTreeSet<String> = tips_and_merge.iter().cloned().collect();
    // technical revisions are always kept and never count: the window is over the musical ones
    keep.extend(all.iter().filter(|r| r.kind == Kind::Technical).map(|r| r.id.clone()));
    let revs: Vec<&Revision> = all.iter().filter(|r| r.kind != Kind::Technical).collect();
    let Some((head, older)) = revs.split_last() else { return keep };
    keep.insert(head.id.clone());
    for r in revs.iter() {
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

// ---- the stored history of a versioned document ----

use crate::Result;
use crate::fsio::{from_hex, to_hex};
use crate::gitpack::{self, ObjKind, Object, ObjectId, Objects};
use serde::{Deserialize, Serialize};

/// Revisions listed in one document.
pub const MAX_ENTRIES: usize = 10_000;

pub type RevisionId = String;

/// What the document remembers about a revision, kept even when its content lives only on the remote.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: RevisionId,
    pub kind: KindName,
    pub state_hash: String,
    pub synced: bool,
    pub offline_pinned: bool,
    /// The objects of this revision are in the local pack.
    pub local: bool,
    pub name: Option<String>,
    /// Musical revisions are the history the musician reads; technical ones are hidden records of comments and review decisions.
    /// The category lives here, not only in the commit text, so a name written into a commit cannot change it.
    #[serde(default)]
    pub category: Category,
    /// Declared author, as the revision was made.
    #[serde(default)]
    pub author: String,
    /// When the revision was made, in milliseconds.
    #[serde(default)]
    pub at: i64,
    /// What a technical revision records (`comment-only`, `review-decision`, `proposal-state`).
    #[serde(default)]
    pub technical: Option<String>,
    /// What the musician wrote about a named revision.
    #[serde(default)]
    pub description: Option<String>,
    /// Marked important by the musician.
    #[serde(default)]
    pub important: bool,
    /// How long the editing session that made the revision lasted, in milliseconds.
    #[serde(default)]
    pub session_ms: Option<u64>,
    /// The author's declared e-mail, if any.
    #[serde(default)]
    pub email: Option<String>,
    /// The id the application gave the revision. Comments point at revisions by it, so it is kept as it was and the application finds
    /// its revision again after the file is read; the commit id is the document's own.
    #[serde(default)]
    pub app_id: Option<String>,
}

/// Labels written by people are short: longer ones are refused when written and when read.
pub const MAX_LABEL: usize = 4096;
pub const MAX_DESCRIPTION: usize = 64 * 1024;
pub const MAX_APP_ID: usize = 128;

fn labels_ok(e: &Entry) -> bool {
    e.author.len() <= MAX_LABEL
        && e.name.as_ref().is_none_or(|n| n.len() <= MAX_LABEL)
        && e.email.as_ref().is_none_or(|n| n.len() <= MAX_LABEL)
        && e.description.as_ref().is_none_or(|n| n.len() <= MAX_DESCRIPTION)
        && e.technical.as_ref().is_none_or(|n| n.len() <= 32)
        && e.app_id.as_ref().is_none_or(|n| n.len() <= MAX_APP_ID)
}

/// The labels of a musical revision beyond its kind, name, author and time.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Details {
    pub description: Option<String>,
    pub important: bool,
    pub offline_pinned: bool,
    pub session_ms: Option<u64>,
    pub email: Option<String>,
    pub app_id: Option<String>,
}

/// A revision as the application holds it, to be written into the document. `id` is the application's id for the revision, the one
/// recorded for it (`Entry::app_id`); a revision without one, or with one the history does not know, is new.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Incoming {
    pub id: Option<RevisionId>,
    pub kind: KindName,
    pub name: Option<String>,
    pub description: Option<String>,
    pub important: bool,
    pub offline_pinned: bool,
    pub session_ms: Option<u64>,
    pub email: Option<String>,
    pub author: String,
    pub at: i64,
    /// The canonical state, as text.
    pub state: String,
}

/// A musical revision as the application reads it: what the document remembers, and the state when it is in the local pack.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exported {
    #[serde(flatten)]
    pub entry: Entry,
    pub state: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Category {
    #[default]
    Musical,
    Technical,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KindName {
    Automatic,
    Named,
    Safety,
    Recovered,
    Technical,
}
impl From<Kind> for KindName {
    fn from(k: Kind) -> Self {
        match k {
            Kind::Automatic => KindName::Automatic,
            Kind::Named => KindName::Named,
            Kind::Safety => KindName::Safety,
            Kind::Recovered => KindName::Recovered,
            Kind::Technical => KindName::Technical,
        }
    }
}
impl From<KindName> for Kind {
    fn from(k: KindName) -> Self {
        match k {
            KindName::Automatic => Kind::Automatic,
            KindName::Named => Kind::Named,
            KindName::Safety => Kind::Safety,
            KindName::Recovered => Kind::Recovered,
            KindName::Technical => Kind::Technical,
        }
    }
}

/// The `history/meta.json` entry.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub head: Option<RevisionId>,
    /// Oldest local revision: its parents are not in the pack.
    pub boundary: Option<RevisionId>,
    pub has_remote: bool,
    pub pack_sha256: String,
    pub entries: Vec<Entry>,
    /// Unique to this history and part of every commit message: a history started again after versioning was removed
    /// shares no revision id with the one before, even for the same state in the same second.
    #[serde(default)]
    pub lineage: String,
}

/// Revisions oldest first, and the packed objects of the local ones. The pack is parsed only when needed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct History {
    pub meta: Meta,
    pub pack: Vec<u8>,
}

const BAD: &str = "La cronologia nel file è danneggiata.";
/// The file of a revision's tree that holds its state.
pub const STATE_FILE: &str = "current.json";
const FILE: &str = STATE_FILE;
const TECHNICAL_FILE: &str = "technical.json";
/// A technical record is a few comments or decisions, not a score.
pub const MAX_TECHNICAL_BYTES: usize = 1024 * 1024;

impl History {
    /// A history with no revisions yet.
    pub fn empty(has_remote: bool) -> History {
        let mut h = History { meta: Meta { head: None, boundary: None, has_remote, pack_sha256: String::new(), entries: Vec::new(), lineage: crate::native::new_identity("lineage") }, pack: Vec::new() };
        h.seal();
        h
    }

    fn seal(&mut self) {
        self.meta.pack_sha256 = to_hex(&crate::fsio::fingerprint(&self.pack));
    }

    /// Cheap checks done when a file is opened: shape and seal. The objects are not parsed.
    pub fn from_parts(meta: Meta, pack: Vec<u8>) -> Result<History> {
        if meta.entries.len() > MAX_ENTRIES {
            return Err("La cronologia nel file contiene troppe revisioni.".into());
        }
        let ids_ok = meta.entries.iter().all(|e| gitpack::is_id(&e.id) && from_hex(&e.state_hash).is_some())
            && meta.head.iter().chain(meta.boundary.iter()).all(|i| gitpack::is_id(i));
        if !ids_ok || !meta.entries.iter().all(labels_ok) || from_hex(&meta.pack_sha256).is_none() || meta.lineage.len() > 64 {
            return Err(BAD.into());
        }
        // one entry per revision and one per application id: two of either make a lookup answer the wrong revision
        let (mut ids, mut apps) = (std::collections::HashSet::new(), std::collections::HashSet::new());
        if !meta.entries.iter().all(|e| ids.insert(e.id.as_str()) && e.app_id.as_deref().is_none_or(|a| apps.insert(a))) {
            return Err(BAD.into());
        }
        let h = History { meta, pack };
        if to_hex(&crate::fsio::fingerprint(&h.pack)) != h.meta.pack_sha256 {
            return Err(BAD.into());
        }
        Ok(h)
    }

    pub fn entries(&self) -> &[Entry] {
        &self.meta.entries
    }
    pub fn head(&self) -> Option<&Entry> {
        self.meta.head.as_ref().and_then(|h| self.meta.entries.iter().find(|e| &e.id == h))
    }

    fn objects(&self) -> Result<Objects> {
        if self.pack.is_empty() { Ok(Objects::new()) } else { gitpack::decode_pack(&self.pack) }
    }

    /// Parses the pack and checks the graph: every local revision resolves to a tree holding a state whose hash is the one recorded.
    /// A parent that is not in the pack is the shallow boundary and is fine.
    pub fn verify(&self) -> Result<()> {
        let objects = self.objects()?;
        for e in self.meta.entries.iter().filter(|e| e.local) {
            let commit = objects.get(&e.id).ok_or(BAD)?;
            let links = gitpack::commit_links(commit)?;
            let tree = objects.get(&links.tree).ok_or(BAD)?;
            let files = gitpack::tree_entries(tree)?;
            let blob_id = files.iter().find(|(n, _)| n == FILE).map(|(_, id)| id.clone()).ok_or(BAD)?;
            let blob: &Object = objects.get(&blob_id).filter(|o| o.kind == ObjKind::Blob).ok_or(BAD)?;
            if to_hex(&crate::fsio::fingerprint(&blob.data)) != e.state_hash {
                return Err(BAD.into());
            }
            // the category is the entry's word, and the tree has to agree with it: a technical revision carries its payload, a musical one has none
            let payload = files.iter().find(|(n, _)| n == TECHNICAL_FILE);
            match (e.category, payload) {
                (Category::Technical, Some((_, id))) if objects.get(id).is_some_and(|o| o.kind == ObjKind::Blob) => {}
                (Category::Musical, None) => {}
                _ => return Err(BAD.into()),
            }
        }
        if let Some(h) = &self.meta.head
            && !self.meta.entries.iter().any(|e| &e.id == h)
        {
            return Err(BAD.into());
        }
        Ok(())
    }

    /// The state a local revision holds.
    pub fn state_of(&self, id: &str) -> Result<String> {
        let objects = self.objects()?;
        let e = self.meta.entries.iter().find(|e| e.id == id).ok_or("Revisione sconosciuta.")?;
        if !e.local {
            return Err("Il contenuto di questa revisione è solo sul server.".into());
        }
        Self::state_in(&objects, id)
    }

    fn state_in(objects: &Objects, id: &str) -> Result<String> {
        let links = gitpack::commit_links(objects.get(id).ok_or(BAD)?)?;
        let blob = gitpack::tree_entries(objects.get(&links.tree).ok_or(BAD)?)?.into_iter().find(|(n, _)| n == FILE).ok_or(BAD)?.1;
        String::from_utf8(objects.get(&blob).ok_or(BAD)?.data.clone()).map_err(|_| BAD.into())
    }

    /// A pack with the commit `id`, its tree and blobs, and every ancestor that is still in the local pack (the shallow boundary stops it).
    /// It is what a remote is given when a revision is published.
    pub fn pack_of(&self, id: &str) -> Result<Vec<u8>> {
        let e = self.meta.entries.iter().find(|e| e.id == id).ok_or("Revisione sconosciuta.")?;
        if !e.local {
            return Err("Il contenuto di questa revisione è solo sul server.".into());
        }
        let objects = self.objects()?;
        let mut out = Objects::new();
        let mut next = vec![id.to_owned()];
        while let Some(commit_id) = next.pop() {
            let Some(commit) = objects.get(&commit_id) else { continue };
            let links = gitpack::commit_links(commit)?;
            let tree = objects.get(&links.tree).ok_or(BAD)?;
            for (_, blob) in gitpack::tree_entries(tree)? {
                out.insert(blob.clone(), objects.get(&blob).ok_or(BAD)?.clone());
            }
            out.insert(links.tree.clone(), tree.clone());
            out.insert(commit_id, commit.clone());
            next.extend(links.parents);
        }
        gitpack::encode_pack(&out)
    }

    /// Adds a revision holding `state`. A state equal to the head's adds nothing and gives `None`.
    pub fn commit_state(&mut self, state: &str, kind: Kind, name: Option<String>, secs: u64) -> Result<Option<RevisionId>> {
        self.commit_revision(state, kind, name, "", 0, secs)
    }

    /// `commit_state` that also records who made the revision and when (`at`, in milliseconds). Technical is not a kind of musical revision.
    pub fn commit_revision(&mut self, state: &str, kind: Kind, name: Option<String>, author: &str, at: i64, secs: u64) -> Result<Option<RevisionId>> {
        self.commit_detailed(state, kind.into(), name, author, at, Details::default(), secs)
    }

    /// `commit_revision` with every label the application keeps. A state equal to the head's adds nothing, except for a named revision:
    /// a milestone the musician asked for on the state the head already holds is a revision of its own.
    #[allow(clippy::too_many_arguments)]
    pub fn commit_detailed(&mut self, state: &str, kind: KindName, name: Option<String>, author: &str, at: i64, d: Details, secs: u64) -> Result<Option<RevisionId>> {
        if kind == KindName::Technical {
            return Err("Una revisione musicale non può essere tecnica.".into());
        }
        let hash = to_hex(&crate::fsio::fingerprint(state.as_bytes()));
        if kind != KindName::Named && self.head().is_some_and(|h| h.state_hash == hash) {
            return Ok(None);
        }
        let entry = Entry {
            id: String::new(), kind, state_hash: hash, synced: false, offline_pinned: d.offline_pinned, local: true, name, category: Category::Musical, author: author.to_owned(), at,
            technical: None, description: d.description, important: d.important, session_ms: d.session_ms, email: d.email, app_id: d.app_id,
        };
        self.append(state, None, entry, secs).map(Some)
    }

    /// Writes into this history what the application holds. Revisions it already has keep their ids and only their labels may change; the
    /// others are added after the head, in order. Gives one entry per incoming revision: its id, or `None` when it made nothing because its
    /// state equals the head's. Nothing changes unless all of it worked.
    pub fn sync_with(&mut self, incoming: &[Incoming], secs: u64) -> Result<Vec<Option<RevisionId>>> {
        let mut next = self.clone();
        let mut out = Vec::with_capacity(incoming.len());
        for r in incoming {
            let known = r.id.as_ref().and_then(|id| next.meta.entries.iter().position(|e| e.app_id.as_ref() == Some(id) && e.category == Category::Musical));
            if let Some(i) = known {
                let e = &mut next.meta.entries[i];
                (e.name, e.description, e.important, e.offline_pinned) = (r.name.clone(), r.description.clone(), r.important, r.offline_pinned);
                if !labels_ok(e) {
                    return Err("Un'etichetta della cronologia è troppo lunga.".into());
                }
                out.push(Some(e.id.clone()));
                continue;
            }
            let d = Details { description: r.description.clone(), important: r.important, offline_pinned: r.offline_pinned, session_ms: r.session_ms, email: r.email.clone(), app_id: r.id.clone() };
            let made = next.commit_detailed(&r.state, r.kind, r.name.clone(), &r.author, r.at, d, secs)?;
            if let Some(id) = &made {
                let e = next.meta.entries.last().expect("a revision was just added");
                if !labels_ok(e) {
                    return Err("Un'etichetta della cronologia è troppo lunga.".into());
                }
                debug_assert_eq!(&e.id, id);
            }
            out.push(made);
        }
        *self = next;
        Ok(out)
    }

    /// The musical revisions, oldest first, each with its state when the objects are in the local pack.
    pub fn export(&self) -> Result<Vec<Exported>> {
        self.export_within(crate::MAX_BYTES as usize)
    }

    /// `export` that refuses to hand out more than `max_bytes` of states in all: revisions can share one picture, and the copies add up.
    /// The pack is decoded once.
    pub fn export_within(&self, max_bytes: usize) -> Result<Vec<Exported>> {
        let objects = self.objects()?;
        let mut budget = max_bytes;
        let mut out = Vec::new();
        for e in self.meta.entries.iter().filter(|e| e.category == Category::Musical) {
            let state = if e.local {
                let s = Self::state_in(&objects, &e.id)?;
                budget = budget.checked_sub(s.len()).ok_or("La cronologia nel file contiene troppi dati.")?;
                Some(s)
            } else {
                None
            };
            out.push(Exported { entry: e.clone(), state });
        }
        Ok(out)
    }

    /// Adds a technical revision after the head: the music of the head, unchanged, and `payload` beside it. It is a hidden record of what
    /// was commented, decided or changed in a proposal, and it never changes what the head state is.
    pub fn commit_technical(&mut self, what: &str, author: &str, at: i64, payload: &[u8], secs: u64) -> Result<RevisionId> {
        if what.is_empty() || what.len() > 32 || !what.bytes().all(|b| b.is_ascii_lowercase() || b == b'-') {
            return Err("Tipo di registrazione tecnica non valido.".into());
        }
        if payload.len() > MAX_TECHNICAL_BYTES {
            return Err("La registrazione tecnica è troppo grande.".into());
        }
        if author.len() > MAX_LABEL {
            return Err("Il nome dell'autore è troppo lungo.".into());
        }
        let state = match self.head() {
            Some(h) => self.state_of(&h.id)?,
            None => String::new(),
        };
        let entry = Entry {
            id: String::new(), kind: KindName::Technical, state_hash: to_hex(&crate::fsio::fingerprint(state.as_bytes())), synced: false, offline_pinned: false, local: true,
            name: None, category: Category::Technical, author: author.to_owned(), at, technical: Some(what.to_owned()),
            description: None, important: false, session_ms: None, email: None, app_id: None,
        };
        self.append(&state, Some(payload), entry, secs)
    }

    /// The payload of a technical revision that is in the local pack.
    pub fn technical_payload(&self, id: &str) -> Result<Vec<u8>> {
        let e = self.meta.entries.iter().find(|e| e.id == id).ok_or("Revisione sconosciuta.")?;
        if e.category != Category::Technical || !e.local {
            return Err("Questa revisione non ha una registrazione tecnica locale.".into());
        }
        let objects = self.objects()?;
        let links = gitpack::commit_links(objects.get(id).ok_or(BAD)?)?;
        let blob = gitpack::tree_entries(objects.get(&links.tree).ok_or(BAD)?)?.into_iter().find(|(n, _)| n == TECHNICAL_FILE).ok_or(BAD)?.1;
        Ok(objects.get(&blob).ok_or(BAD)?.data.clone())
    }

    /// Writes the objects of a revision (`state` always, `payload` for a technical one), adds the entry and makes it the head.
    /// Nothing of `self` changes unless everything was built.
    fn append(&mut self, state: &str, payload: Option<&[u8]>, mut entry: Entry, secs: u64) -> Result<RevisionId> {
        if self.meta.entries.len() >= MAX_ENTRIES {
            return Err("La cronologia nel file contiene troppe revisioni.".into());
        }
        let mut objects = self.objects()?;
        let blob = gitpack::insert(&mut objects, Object { kind: ObjKind::Blob, data: state.as_bytes().to_vec() });
        let tree = match payload {
            None => gitpack::single_file_tree(FILE, &blob)?,
            Some(p) => {
                let extra = gitpack::insert(&mut objects, Object { kind: ObjKind::Blob, data: p.to_vec() });
                gitpack::tree_of(&[(FILE, &blob), (TECHNICAL_FILE, &extra)])?
            }
        };
        let tree = gitpack::insert(&mut objects, tree);
        let parent: Option<ObjectId> = self.meta.head.clone();
        // the text names the category for whoever reads the commit alone; the entry is what the document believes
        let trailer = match payload {
            None => String::new(),
            Some(_) => format!("\n\nSashimi-Category: technical\nSashimi-Kind: {}\nSashimi-Author: {}", entry.technical.as_deref().unwrap_or(""), entry.author.replace(['\n', '\r'], " ")),
        };
        let id = gitpack::insert(&mut objects, gitpack::commit_object(&tree, parent.as_deref(), secs, &format!("revisione {}{trailer}", self.meta.lineage)));
        let pack = gitpack::encode_pack(&objects)?;
        entry.id = id.clone();
        self.pack = pack;
        self.meta.entries.push(entry);
        self.meta.head = Some(id.clone());
        if self.meta.boundary.is_none() {
            self.meta.boundary = Some(id.clone());
        }
        self.seal();
        Ok(id)
    }

    /// Records that a revision's commit reached the remote and the remote reference was seen to resolve to it.
    pub fn mark_synced(&mut self, id: &str) {
        if let Some(e) = self.meta.entries.iter_mut().find(|e| e.id == id) {
            e.synced = true;
        }
    }

    /// The revisions `compact` would keep, by the rules of `retained`.
    pub fn retained_ids(&self, w: &Window, tips_and_merge: &[String]) -> BTreeSet<String> {
        let revs: Vec<Revision> = self
            .meta
            .entries
            .iter()
            .map(|e| Revision { id: e.id.clone(), state_hash: from_hex(&e.state_hash).unwrap_or_default(), kind: e.kind.into(), synced: e.synced, offline_pinned: e.offline_pinned })
            .collect();
        retained(&revs, w, self.meta.has_remote, tips_and_merge)
    }

    /// Applies the retention rules. A revision that must stay is never dropped, whatever the size.
    /// Dropped revisions with a remote become remote-only (the entry stays, the objects go); without a remote they disappear.
    pub fn compact(&mut self, w: &Window, tips_and_merge: &[String]) -> Result<()> {
        let keep = self.retained_ids(w, tips_and_merge);
        let objects = self.objects()?;
        let mut kept = Objects::new();
        for e in self.meta.entries.iter().filter(|e| e.local && keep.contains(&e.id)) {
            let commit = objects.get(&e.id).ok_or(BAD)?.clone();
            let links = gitpack::commit_links(&commit)?;
            let tree = objects.get(&links.tree).ok_or(BAD)?.clone();
            for (_, blob) in gitpack::tree_entries(&tree)? {
                kept.insert(blob.clone(), objects.get(&blob).ok_or(BAD)?.clone());
            }
            kept.insert(links.tree, tree);
            kept.insert(e.id.clone(), commit);
        }
        let has_remote = self.meta.has_remote;
        self.meta.entries.retain_mut(|e| {
            if keep.contains(&e.id) {
                return true;
            }
            e.local = false;
            has_remote
        });
        self.meta.boundary = self.meta.entries.iter().find(|e| e.local).map(|e| e.id.clone());
        self.pack = if kept.is_empty() { Vec::new() } else { gitpack::encode_pack(&kept)? };
        self.seal();
        Ok(())
    }
}
