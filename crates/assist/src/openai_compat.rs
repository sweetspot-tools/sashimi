use crate::connector::*;
use std::fmt;

/// Any server that speaks the OpenAI chat completions protocol, including a model running on this computer.
pub struct OpenAiCompat {
    pub base_url: String,
    pub model: String,
    pub key: Option<String>,
}

impl fmt::Debug for OpenAiCompat {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OpenAiCompat").field("base_url", &self.base_url).field("model", &self.model).field("key", &self.key.as_ref().map(|_| "<impostata>")).finish()
    }
}

impl Connector for OpenAiCompat {
    fn id(&self) -> &str {
        "openai-compat"
    }

    fn destination(&self) -> String {
        destination_of(&self.base_url)
    }

    fn send(&self, r: &ProviderRequest) -> Result<ProviderResponse, ConnectorError> {
        let mut url = parse_base(&self.base_url)?;
        let key = self.key.as_deref().filter(|k| !k.is_empty());
        if key.is_some() {
            check_key_transport(&url)?;
        }
        let path = url.path().trim_end_matches('/').to_string();
        url.set_path(&if path.ends_with("/v1") { format!("{path}/chat/completions") } else { format!("{path}/v1/chat/completions") });
        let body = serde_json::json!({
            "model": self.model,
            "messages": [
                { "role": "system", "content": r.contract },
                { "role": "user", "content": user_message(r) },
            ],
        });
        let mut req = client()?.post(url).json(&body);
        if let Some(k) = key {
            req = req.bearer_auth(k);
        }
        let resp = req.send().map_err(|e| ConnectorError::Network(scrub(&e.without_url().to_string())))?;
        let (status, text) = read_body(resp)?;
        if !(200..300).contains(&status) {
            return Err(status_error(status, &text));
        }
        let v: serde_json::Value = serde_json::from_str(&text).map_err(|_| ConnectorError::Malformed("la risposta non è JSON".into()))?;
        let content = v["choices"][0]["message"]["content"].as_str().ok_or_else(|| ConnectorError::Malformed("manca il testo della risposta".into()))?;
        parse_model_text(content)
    }
}
