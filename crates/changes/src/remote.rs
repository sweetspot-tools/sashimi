//! The remote of a versioned document (Spec 005, "Remote collaboration modes"), as a trait: what a server holds under its references, with
//! no network in this crate. A real transport (a Git server, a shared folder) implements `Remote`; credentials come from the operating system's
//! secure store through the application and never pass through here.
//!
//! Fetching reads and checks, and takes the history by shared reference, so it cannot change the composition. Publishing never believes the
//! remote: a revision becomes synchronized only after the remote reference is read back and resolves to exactly that revision (Spec 003).
//! Who may publish where is checked here, by meaning, before the remote is asked, so a server that accepts anything still gets nothing it should not.
use sashimi_formats::gitpack::{self, ObjKind};
use sashimi_formats::history::{Category, History, STATE_FILE};
use std::collections::BTreeSet;
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteError(pub String);
impl fmt::Display for RemoteError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for RemoteError {}
impl From<&str> for RemoteError {
    fn from(s: &str) -> Self {
        RemoteError(s.to_owned())
    }
}
impl From<String> for RemoteError {
    fn from(s: String) -> Self {
        RemoteError(s)
    }
}

/// A reference on the remote: the primary state, or one proposal under a name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    Primary,
    Proposal(String),
}

/// What a reference holds: the tip revision and a pack with it and the ancestors the sender had. Untrusted when it comes from a remote.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Offer {
    pub id: String,
    pub pack: Vec<u8>,
}

pub trait Remote {
    fn read(&self, target: &Target) -> Result<Option<Offer>, RemoteError>;
    /// `Ok` is a claim and not proof: a server may keep nothing and still answer well. `resolve` is what tells.
    fn write(&mut self, target: &Target, offer: Offer) -> Result<(), RemoteError>;
    /// The tip the reference points to now.
    fn resolve(&self, target: &Target) -> Result<Option<String>, RemoteError>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    View,
    Comment,
    Edit,
    Owner,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    ReviewRequired,
    Direct,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Access {
    pub role: Role,
    pub mode: Mode,
    /// The person is a designated reviewer: in Review required mode an editor who is one integrates proposals into the main version.
    pub reviewer: bool,
}

/// The primary state of the remote as fetched: its tip, the state it holds and the parents it names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fetched {
    pub id: String,
    pub state: String,
    pub parents: Vec<String>,
}

/// How the remote primary stands against the local line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Relation {
    /// The remote has no primary state yet.
    NoPrimary,
    /// The remote primary is the local head.
    InSync,
    /// The local line has revisions the remote has not.
    Ahead,
    /// The remote has revisions on top of the local head.
    Behind,
    /// Both went on from a point, or have nothing in common.
    Divergent,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchOutcome {
    pub primary: Option<Fetched>,
    pub relation: Relation,
}

/// What an offer holds: its objects, the links of its tip and the state of the tip. Nothing in it is trusted.
fn read_offer(offer: &Offer) -> Result<(gitpack::Objects, gitpack::CommitLinks, String), RemoteError> {
    let objects = gitpack::decode_pack(&offer.pack)?;
    let tip = objects.get(&offer.id).ok_or("The remote did not send the revision it names.")?;
    let links = gitpack::commit_links(tip)?;
    let tree = objects.get(&links.tree).ok_or("The remote sent a revision without its content.")?;
    let blob = gitpack::tree_entries(tree)?.into_iter().find(|(n, _)| n == STATE_FILE).ok_or("The remote sent a revision without a state.")?.1;
    let blob = objects.get(&blob).filter(|o| o.kind == ObjKind::Blob).ok_or("The remote sent a revision without its content.")?;
    let state = String::from_utf8(blob.data.clone()).map_err(|_| "The remote sent a state that cannot be read.")?;
    Ok((objects, links, state))
}

/// Reads the primary state of the remote and says how it stands. The history is only read: an open composition changes only after the
/// user has reviewed what came (Spec 005).
pub fn fetch(h: &History, remote: &dyn Remote) -> Result<FetchOutcome, RemoteError> {
    let Some(offer) = remote.read(&Target::Primary)? else {
        return Ok(FetchOutcome { primary: None, relation: Relation::NoPrimary });
    };
    let (objects, links, state) = read_offer(&offer)?;
    let relation = match h.head() {
        None => Relation::Behind,
        Some(head) if head.id == offer.id => Relation::InSync,
        Some(_) if h.entries().iter().any(|e| e.id == offer.id) => Relation::Ahead,
        Some(head) => {
            let mut seen = BTreeSet::new();
            let mut next = links.parents.clone();
            let mut found = false;
            while let Some(id) = next.pop() {
                if id == head.id {
                    found = true;
                    break;
                }
                if let Some(o) = objects.get(&id)
                    && seen.insert(id)
                {
                    next.extend(gitpack::commit_links(o)?.parents);
                }
            }
            if found { Relation::Behind } else { Relation::Divergent }
        }
    };
    Ok(FetchOutcome { primary: Some(Fetched { id: offer.id, state, parents: links.parents }), relation })
}

fn no(why: &str) -> Result<(), RemoteError> {
    Err(RemoteError(why.into()))
}

/// Who may publish to the main version, by meaning. `technical` is a record of comments, decisions or proposal states: it carries the
/// head's music unchanged. Anyone who may take part may publish one, but a commenter only on top of the music the remote already holds
/// (checked by the caller), since the record carries whatever music the local head has.
fn may_publish_primary(a: &Access, technical: bool) -> Result<(), RemoteError> {
    match a.role {
        Role::View => no("Can view allows reading only."),
        Role::Comment if technical => Ok(()),
        Role::Comment => no("Can comment cannot change the music: only the record of a comment may be published to the main version."),
        Role::Edit if technical || a.mode == Mode::Direct || a.reviewer => Ok(()),
        Role::Edit => no("In Review required mode editors publish proposals; only the owner or a designated reviewer integrates them."),
        Role::Owner => Ok(()),
    }
}

fn may_publish_proposal(a: &Access) -> Result<(), RemoteError> {
    match a.role {
        Role::View => no("Can view allows reading only."),
        Role::Comment => no("Can comment cannot change the music: a proposal carries musical changes."),
        Role::Edit | Role::Owner => Ok(()),
    }
}

/// A proposal's name: ordinary letters, digits, dash and underscore, so it can never be a path or another reference.
fn name_ok(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn publish(h: &History, remote: &mut dyn Remote, target: &Target, rev: &str) -> Result<(), RemoteError> {
    let pack = h.pack_of(rev)?;
    remote.write(target, Offer { id: rev.to_owned(), pack })?;
    // the answer of the remote is not enough: the reference is read back
    if remote.resolve(target)?.as_deref() != Some(rev) {
        return Err(RemoteError("The remote did not keep this revision: its reference does not point to it.".into()));
    }
    Ok(())
}

fn local<'a>(h: &'a History, rev: &str) -> Result<&'a sashimi_formats::history::Entry, RemoteError> {
    h.entries().iter().find(|e| e.id == rev && e.local).ok_or_else(|| RemoteError("This revision is not in this document.".into()))
}

/// Publishes `rev` as the primary state. Only a reference seen to resolve to it makes it synchronized.
pub fn publish_primary(h: &mut History, remote: &mut dyn Remote, rev: &str, who: &Access) -> Result<(), RemoteError> {
    let technical = local(h, rev)?.category == Category::Technical;
    may_publish_primary(who, technical)?;
    // the main version is only ever moved forward: what the remote holds now has to be a revision of this document that `rev` follows or is
    let position = |id: &str| h.entries().iter().position(|e| e.id == id);
    let held = remote.resolve(&Target::Primary)?;
    if let Some(held) = &held {
        let Some(at) = position(held) else {
            return Err(RemoteError("The main version on the remote holds work this document does not have: fetch it first.".into()));
        };
        if Some(at) > position(rev) {
            return Err(RemoteError("The main version on the remote is newer than this revision: fetch it first.".into()));
        }
    }
    if who.role == Role::Comment {
        // a record carries the local head's music: a commenter publishes it only when that music is what the remote already holds
        let Some(offer) = remote.read(&Target::Primary)? else {
            return Err(RemoteError("Can comment cannot start the main version: there is no music on the remote to comment on.".into()));
        };
        let (_, _, theirs) = read_offer(&offer)?;
        if h.state_of(rev)? != theirs {
            return Err(RemoteError("Can comment cannot change the music: this record carries music the remote does not hold.".into()));
        }
    }
    publish(h, remote, &Target::Primary, rev)?;
    h.mark_synced(rev);
    Ok(())
}

/// Publishes `rev` as a proposal under `name`. A proposal is not the primary state, so nothing becomes synchronized.
pub fn publish_proposal(h: &mut History, remote: &mut dyn Remote, name: &str, rev: &str, who: &Access) -> Result<(), RemoteError> {
    local(h, rev)?;
    may_publish_proposal(who)?;
    if !name_ok(name) {
        return Err(RemoteError("A proposal name uses letters, digits, dashes and underscores, up to 64.".into()));
    }
    publish(h, remote, &Target::Proposal(name.to_owned()), rev)
}
