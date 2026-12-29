use crate::{Anthropic, Connector, ConnectorError, OpenAiCompat, ProviderRequest, ProviderResponse, SecretStore};
use serde::Deserialize;

/// What the app tells the backend about a connection. The key is not part of it: it is looked up in the secret store by `id`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorConfig {
    pub id: String,
    /// `local` (an OpenAI compatible server) or `anthropic`.
    pub kind: String,
    pub base_url: Option<String>,
    pub model: String,
}

/// The names under which keys are stored: short, plain, never a path.
pub fn valid_account(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn build(cfg: &ConnectorConfig, secrets: &dyn SecretStore) -> Result<Box<dyn Connector>, ConnectorError> {
    if !valid_account(&cfg.id) {
        return Err(ConnectorError::Config("nome della connessione non valido".into()));
    }
    let key = secrets.get(&cfg.id).map_err(ConnectorError::Config)?.filter(|k| !k.is_empty());
    match cfg.kind.as_str() {
        "local" => {
            let base_url = cfg.base_url.clone().filter(|b| !b.trim().is_empty()).ok_or_else(|| ConnectorError::Config("manca l'indirizzo del modello".into()))?;
            Ok(Box::new(OpenAiCompat { base_url, model: cfg.model.clone(), key }))
        }
        "anthropic" => {
            let key = key.ok_or_else(|| ConnectorError::Config("manca la chiave: salvala nelle impostazioni dell'assistente".into()))?;
            Ok(Box::new(Anthropic { model: cfg.model.clone(), key, base_url: None }))
        }
        other => Err(ConnectorError::Config(format!("tipo di connessione sconosciuto: {}", other.chars().take(20).collect::<String>()))),
    }
}

/// Builds the connector, sends one request, and turns any failure into a message safe to show.
pub fn send_with(cfg: &ConnectorConfig, secrets: &dyn SecretStore, r: &ProviderRequest) -> Result<ProviderResponse, String> {
    build(cfg, secrets).and_then(|c| c.send(r)).map_err(|e| e.to_string())
}
