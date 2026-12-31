use crate::connector::*;
use std::fmt;

const VERSION: &str = "2023-06-01";
/// Sotto il massimo di uscita di ogni modello Claude elencato nella documentazione (il più basso è 32K): un arrangiamento lungo ci sta.
const MAX_TOKENS: u32 = 16000;

pub struct Anthropic {
    pub model: String,
    pub key: String,
    /// Only for tests and compatible gateways; `None` is the provider's own address.
    pub base_url: Option<String>,
}

impl fmt::Debug for Anthropic {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Anthropic").field("model", &self.model).field("base_url", &self.base_url).field("key", &"<impostata>").finish()
    }
}

impl Anthropic {
    fn base(&self) -> &str {
        self.base_url.as_deref().unwrap_or("https://api.anthropic.com")
    }
}

impl Connector for Anthropic {
    fn id(&self) -> &str {
        "anthropic"
    }

    fn destination(&self) -> String {
        destination_of(self.base())
    }

    fn send(&self, r: &ProviderRequest) -> Result<ProviderResponse, ConnectorError> {
        let mut url = parse_base(self.base())?;
        if self.key.is_empty() {
            return Err(ConnectorError::Config("manca la chiave".into()));
        }
        check_key_transport(&url)?;
        let path = url.path().trim_end_matches('/').to_string();
        url.set_path(&format!("{path}/v1/messages"));
        let body = serde_json::json!({
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            "system": r.contract,
            "messages": [{ "role": "user", "content": user_message(r) }],
        });
        let resp = client()?
            .post(url)
            .header("x-api-key", &self.key)
            .header("anthropic-version", VERSION)
            .json(&body)
            .send()
            .map_err(|e| ConnectorError::Network(scrub(&e.without_url().to_string())))?;
        let (status, text) = read_body(resp)?;
        if !(200..300).contains(&status) {
            return Err(status_error(status, &text));
        }
        let v: serde_json::Value = serde_json::from_str(&text).map_err(|_| ConnectorError::Malformed("la risposta non è JSON".into()))?;
        if v["stop_reason"] == "max_tokens" {
            return Err(ConnectorError::Malformed("la risposta è stata troncata dal limite di lunghezza: chiedi un intervallo più corto".into()));
        }
        let content = v["content"].as_array().and_then(|a| a.iter().find(|b| b["type"] == "text")).and_then(|b| b["text"].as_str()).ok_or_else(|| ConnectorError::Malformed("manca il testo della risposta".into()))?;
        parse_model_text(content)
    }
}
