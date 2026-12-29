use std::collections::HashMap;
use std::sync::Mutex;

const SERVICE: &str = "sashimi-assist";

/// Where API keys live. Implementations never log, return in an error or persist a secret anywhere else.
pub trait SecretStore {
    fn set(&self, account: &str, secret: &str) -> Result<(), String>;
    fn get(&self, account: &str) -> Result<Option<String>, String>;
    fn delete(&self, account: &str) -> Result<(), String>;
}

/// The operating system's secure credential storage (Keychain, Credential Manager, Secret Service).
pub struct OsKeyring;

fn entry(account: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, account).map_err(|e| format!("L'archivio sicuro del sistema non è disponibile: {e}"))
}

impl SecretStore for OsKeyring {
    fn set(&self, account: &str, secret: &str) -> Result<(), String> {
        entry(account)?.set_password(secret).map_err(|e| format!("Non riesco a salvare la chiave nell'archivio sicuro: {e}"))
    }

    fn get(&self, account: &str) -> Result<Option<String>, String> {
        match entry(account)?.get_password() {
            Ok(s) => Ok(Some(s)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("Non riesco a leggere la chiave dall'archivio sicuro: {e}")),
        }
    }

    fn delete(&self, account: &str) -> Result<(), String> {
        match entry(account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Non riesco a togliere la chiave dall'archivio sicuro: {e}")),
        }
    }
}

/// For tests and for sessions without a system store: lives in memory only and is gone when the process ends.
#[derive(Default)]
pub struct MemorySecrets(Mutex<HashMap<String, String>>);

impl SecretStore for MemorySecrets {
    fn set(&self, account: &str, secret: &str) -> Result<(), String> {
        self.0.lock().map_err(|_| "archivio non disponibile".to_string())?.insert(account.to_string(), secret.to_string());
        Ok(())
    }

    fn get(&self, account: &str) -> Result<Option<String>, String> {
        Ok(self.0.lock().map_err(|_| "archivio non disponibile".to_string())?.get(account).cloned())
    }

    fn delete(&self, account: &str) -> Result<(), String> {
        self.0.lock().map_err(|_| "archivio non disponibile".to_string())?.remove(account);
        Ok(())
    }
}
