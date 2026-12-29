//! Provider connectors and credential storage for the AI assistant.
//!
//! Nothing here reads or writes a score. A connector sends one stateless request, carrying the whole approved
//! context, and returns what the provider said as untrusted data: the app validates it before it can become a change.
//! Credentials live only in the operating system's secure storage and are never part of a request, a reply or an error.

mod anthropic;
mod config;
mod connector;
mod credentials;
pub mod folder;
mod openai_compat;

pub use anthropic::Anthropic;
pub use config::{ConnectorConfig, build, send_with, valid_account};
pub use connector::{Connector, ConnectorError, ProviderRequest, ProviderResponse};
pub use credentials::{MemorySecrets, OsKeyring, SecretStore};
pub use openai_compat::OpenAiCompat;
