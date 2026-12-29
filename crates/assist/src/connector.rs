use reqwest::Url;
use reqwest::blocking::{Client, Response};
use reqwest::redirect::Policy;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::time::Duration;

/// Everything one request carries. There is deliberately no field for a credential.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProviderRequest {
    /// The Sashimi prompt and the response contract.
    pub contract: String,
    pub mode: String,
    pub preset: Option<String>,
    pub instruction: String,
    /// The approved score context, as data.
    pub context: serde_json::Value,
    pub notes: Vec<String>,
    pub profile: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProviderResponse {
    /// The `candidates` array exactly as the provider wrote it. Untrusted.
    pub candidates: serde_json::Value,
    pub explanation: Option<String>,
}

#[derive(Debug)]
pub enum ConnectorError {
    /// The connector is not configured correctly (address, missing key).
    Config(String),
    /// A credential would travel unprotected to another machine.
    InsecureKey,
    Network(String),
    Status(u16, String),
    Malformed(String),
}

impl std::fmt::Display for ConnectorError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Config(m) => write!(f, "Connessione non configurata: {m}"),
            Self::InsecureKey => write!(f, "La chiave non viene inviata a un altro computer senza HTTPS"),
            Self::Network(m) => write!(f, "Connessione non riuscita: {m}"),
            Self::Status(code, m) => write!(f, "Il servizio ha risposto {code}: {m}"),
            Self::Malformed(m) => write!(f, "Risposta non valida: {m}"),
        }
    }
}
impl std::error::Error for ConnectorError {}

pub trait Connector: Send + Sync {
    fn id(&self) -> &str;
    /// Where the request goes, as shown beside Send: host and port, never a path, never credentials.
    fn destination(&self) -> String;
    fn send(&self, r: &ProviderRequest) -> Result<ProviderResponse, ConnectorError>;
}

const MAX_REPLY: u64 = 8 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(180);

/// A client that never follows a redirect, so a credential cannot be forwarded to a host the musician did not see.
pub(crate) fn client() -> Result<Client, ConnectorError> {
    Client::builder().redirect(Policy::none()).timeout(TIMEOUT).build().map_err(|e| ConnectorError::Network(scrub(&e.to_string())))
}

pub(crate) fn parse_base(base: &str) -> Result<Url, ConnectorError> {
    let url = Url::parse(base.trim()).map_err(|_| ConnectorError::Config("indirizzo non valido".into()))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(ConnectorError::Config("l'indirizzo deve essere http o https".into()));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(ConnectorError::Config("l'indirizzo non deve contenere nome utente o password".into()));
    }
    Ok(url)
}

/// What to show beside Send for an address: host and port only, even for an address that `send` would refuse.
pub(crate) fn destination_of(base: &str) -> String {
    match Url::parse(base.trim()) {
        Ok(u) if u.host_str().is_some() && matches!(u.scheme(), "http" | "https") => host_port(&u),
        _ => "indirizzo non valido".into(),
    }
}

pub(crate) fn host_port(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default();
    match url.port() {
        Some(p) => format!("{host}:{p}"),
        None => host.to_string(),
    }
}

pub(crate) fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(d)) => d.eq_ignore_ascii_case("localhost"),
        Some(url::Host::Ipv4(a)) => a.is_loopback(),
        Some(url::Host::Ipv6(a)) => a.is_loopback(),
        None => false,
    }
}

/// A credential goes only over HTTPS, or to this same computer.
pub(crate) fn check_key_transport(url: &Url) -> Result<(), ConnectorError> {
    if url.scheme() == "https" || is_loopback(url) { Ok(()) } else { Err(ConnectorError::InsecureKey) }
}

/// The message handed to the provider as the one user turn: every role in its own field, the score only under `context`.
pub(crate) fn user_message(r: &ProviderRequest) -> String {
    serde_json::json!({
        "mode": r.mode,
        "preset": r.preset,
        "instruction": r.instruction,
        "notes": r.notes,
        "profile": r.profile,
        "context": r.context,
    })
    .to_string()
}

/// Reads at most `MAX_REPLY` bytes of the reply, whatever its status.
pub(crate) fn read_body(resp: Response) -> Result<(u16, String), ConnectorError> {
    let status = resp.status().as_u16();
    let mut text = String::new();
    resp.take(MAX_REPLY + 1).read_to_string(&mut text).map_err(|e| ConnectorError::Malformed(scrub(&e.to_string())))?;
    if text.len() as u64 > MAX_REPLY {
        return Err(ConnectorError::Malformed("risposta troppo grande".into()));
    }
    Ok((status, text))
}

/// Error text from a provider is shown to the musician, so it is cut short and stripped of anything key-like.
pub(crate) fn scrub(text: &str) -> String {
    let mut out = String::new();
    for word in text.split_whitespace().take(60) {
        let secretish = word.contains("sk-") || word.to_lowercase().starts_with("bearer") || word.len() > 40 && word.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(if secretish { "[nascosto]" } else { word });
    }
    out.chars().take(300).collect()
}

pub(crate) fn status_error(code: u16, body: &str) -> ConnectorError {
    let message = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_owned))
        .unwrap_or_else(|| body.to_string());
    ConnectorError::Status(code, scrub(&message))
}

/// Finds the response object in the text a model wrote: bare JSON, or JSON inside a code fence or after a sentence.
pub(crate) fn parse_model_text(text: &str) -> Result<ProviderResponse, ConnectorError> {
    let bad = |m: &str| ConnectorError::Malformed(m.to_string());
    let trimmed = text.trim();
    let value = serde_json::from_str::<serde_json::Value>(trimmed)
        .or_else(|_| match (trimmed.find('{'), trimmed.rfind('}')) {
            (Some(a), Some(b)) if a < b => serde_json::from_str::<serde_json::Value>(&trimmed[a..=b]),
            _ => serde_json::from_str::<serde_json::Value>("!"),
        })
        .map_err(|_| bad("la risposta non contiene JSON"))?;
    let candidates = value.get("candidates").filter(|c| c.is_array()).cloned().ok_or_else(|| bad("manca l'elenco delle proposte"))?;
    let explanation = value.get("explanation").and_then(|e| e.as_str()).map(str::to_owned);
    Ok(ProviderResponse { candidates, explanation })
}
