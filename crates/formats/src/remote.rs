//! Remote policy of a versioned document: private only, no secret in the file, fetch that never changes anything.
//! The network and the operating-system credential store are behind the `Remote` trait and `CredentialRef` and live in the
//! application layer. Everything here is decision and validation, so it is tested without a network.

use crate::history::is_synchronized;
use crate::native::NativeDoc;
use serde::{Deserialize, Serialize};
use std::io;

/// A remote repository is private. There is no other variant, so no code path can ask for a public one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Visibility {
    Private,
}

/// Where the operating system keeps the secret. Names the entry, never holds the secret.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CredentialRef {
    pub service: String,
    pub account: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct RemoteConfig {
    pub url: String,
    pub visibility: Visibility,
    pub credential: CredentialRef,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawConfig {
    url: String,
    /// Read only so that anything but "private" fails to parse.
    #[allow(dead_code)]
    visibility: Visibility,
    credential: CredentialRef,
}
impl TryFrom<RawConfig> for RemoteConfig {
    type Error = String;
    fn try_from(r: RawConfig) -> Result<Self, String> {
        RemoteConfig::new(&r.url, r.credential)
    }
}
impl<'de> Deserialize<'de> for RemoteConfig {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        RemoteConfig::try_from(RawConfig::deserialize(d)?).map_err(serde::de::Error::custom)
    }
}

const MAX_URL: usize = 2048;
const MAX_NAME: usize = 256;

fn plain(s: &str) -> bool {
    !s.is_empty() && !s.chars().any(|c| c.is_control() || c.is_whitespace())
}

/// Accepted: `https://host/path`, `ssh://user@host/path`, `user@host:path`. Refused: any plaintext or local scheme,
/// and any address that carries a password or token.
fn check_url(url: &str) -> Result<(), String> {
    if url.len() > MAX_URL || !plain(url) {
        return Err("L'indirizzo del repository non è valido.".into());
    }
    let (authority, rest) = if let Some(r) = url.strip_prefix("https://") {
        let (a, p) = r.split_once('/').unwrap_or((r, ""));
        if a.contains('@') {
            return Err("L'indirizzo non deve contenere nome utente o password: le credenziali stanno nel portachiavi del sistema.".into());
        }
        (a, p)
    } else if let Some(r) = url.strip_prefix("ssh://") {
        let (a, p) = r.split_once('/').unwrap_or((r, ""));
        let host = match a.split_once('@') {
            Some((user, host)) if !user.is_empty() && !user.contains(':') => host,
            Some(_) => return Err("L'indirizzo non deve contenere una password.".into()),
            None => a,
        };
        (host, p)
    } else if url.contains("://") {
        return Err("Sono ammessi solo repository privati raggiunti con https o ssh.".into());
    } else if let Some((user_host, path)) = url.split_once(':') {
        match user_host.split_once('@') {
            Some((user, host)) if !user.is_empty() && !host.is_empty() && !path.is_empty() && !user.contains('/') && !host.contains('/') => (host, path),
            _ => return Err("L'indirizzo del repository non è valido.".into()),
        }
    } else {
        return Err("Sono ammessi solo repository privati raggiunti con https o ssh.".into());
    };
    let host = authority.rsplit_once(':').map_or(authority, |(h, port)| if port.chars().all(|c| c.is_ascii_digit()) { h } else { authority });
    if host.is_empty() || !host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') || rest.is_empty() {
        return Err("L'indirizzo del repository non è valido.".into());
    }
    Ok(())
}

impl RemoteConfig {
    /// A private remote at `url`, whose secret lives in the system credential store under `credential`.
    pub fn new(url: &str, credential: CredentialRef) -> Result<RemoteConfig, String> {
        check_url(url)?;
        for part in [&credential.service, &credential.account] {
            if part.is_empty() || part.len() > MAX_NAME || part.chars().any(char::is_control) {
                return Err("Il riferimento alle credenziali non è valido.".into());
            }
        }
        Ok(RemoteConfig { url: url.to_owned(), visibility: Visibility::Private, credential })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FetchTrigger {
    Open,
    Periodic,
    Reconnect,
    BeforePush,
    Explicit,
}

/// What a fetch found: shown as a discreet indicator, never applied.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Incoming {
    pub authors: Vec<String>,
    pub revisions: Vec<String>,
    /// Affected `[track, bar]` areas.
    pub areas: Vec<[usize; 2]>,
}

/// The network side. There is deliberately no method that applies, merges or accepts: that is a separate, manual operation.
pub trait Remote {
    /// Downloads what the remote has into a store of its own and reports it. Never touches the open document.
    fn fetch(&mut self) -> io::Result<Incoming>;
    /// The commit a reference of the remote resolves to, `None` when it does not exist.
    fn resolve_ref(&self, name: &str) -> io::Result<Option<String>>;
    /// Owner only: takes access away from everyone invited. Refused unless the provider layer supports it.
    fn revoke_access(&mut self) -> Result<(), String> {
        Err("Questo collegamento non permette di revocare l'accesso.".into())
    }
    /// Owner only: deletes the private repository. Refused unless the provider layer supports it.
    fn delete_repository(&mut self) -> Result<(), String> {
        Err("Questo collegamento non permette di eliminare il repository.".into())
    }
}

/// Fetches for any of the five triggers. The document is only read: the returned copy equals it.
pub fn fetch(doc: &NativeDoc, r: &mut dyn Remote, why: FetchTrigger) -> io::Result<(Incoming, NativeDoc)> {
    match &doc.history {
        Some(h) if h.meta.has_remote => {}
        Some(_) => return Err(io::Error::new(io::ErrorKind::InvalidInput, "Il documento non ha un server collegato.")),
        None => return Err(io::Error::new(io::ErrorKind::InvalidInput, "Solo un documento con cronologia può avere un server.")),
    }
    let incoming = r.fetch().map_err(|e| io::Error::new(e.kind(), format!("Controllo del server ({why:?}) non riuscito: {e}")))?;
    Ok((incoming, doc.clone()))
}

/// A push counts only when the remote reference resolves to exactly the pushed commit. Not a save, not a fetch, not an unconfirmed push.
pub fn push_confirmed(r: &dyn Remote, reference: &str, commit: &str) -> io::Result<bool> {
    Ok(is_synchronized(commit, r.resolve_ref(reference)?.as_deref()))
}
