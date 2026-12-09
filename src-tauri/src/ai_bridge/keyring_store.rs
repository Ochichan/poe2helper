//! Secure credential storage for AI providers.
//!
//! Primary backend: OS native keychain (`keyring`: macOS Keychain / Windows Credential Manager).
//! Fallback backend: per-user file with restrictive permissions (`0600` on Unix) when the OS
//! keychain is unavailable (for example headless CI or isolated test runs).
//! Raw tokens and API keys are never exposed to the JS webview.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const KEYRING_SERVICE: &str = "dev.ochichan.poe2helper.ai";
/// Only macOS (`apple-native`) and Windows (`windows-native`) compile a durable OS keychain.
/// Other targets (e.g. Linux builds without D-Bus secret service) use the `0600` file vault directly
/// so credentials are never written to keyring's ephemeral in-memory mock store.
const HAS_NATIVE_KEYRING: bool = cfg!(any(target_os = "macos", target_os = "windows"));
pub const SLOT_OPENAI_SIWC: &str = "openai_siwc_session";
pub const SLOT_OPENAI_API_KEY: &str = "openai_api_key";
pub const SLOT_ANTHROPIC_API_KEY: &str = "anthropic_api_key";
pub const SLOT_HOST_ID: &str = "ext_agent_host_id";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenAiSiwcSession {
    pub client_id: String,
    pub ext_agent_host_id: String,
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at_ms: i64,
    pub scopes: Vec<String>,
    pub account_email: Option<String>,
    pub account_name: Option<String>,
    pub plan_usage_granted: bool,
}

#[derive(Debug, Clone)]
pub struct CredentialVault {
    fallback_path: Option<PathBuf>,
    force_file_only: bool,
}

impl CredentialVault {
    pub fn default_app_vault() -> Self {
        if let Ok(override_path) = std::env::var("POE2HELPER_AI_VAULT_PATH") {
            if !override_path.trim().is_empty() {
                return Self {
                    fallback_path: Some(PathBuf::from(override_path)),
                    force_file_only: true,
                };
            }
        }
        Self {
            fallback_path: default_vault_file_path(),
            force_file_only: false,
        }
    }

    #[cfg(test)]
    pub fn file_only_for_test(path: PathBuf) -> Self {
        Self {
            fallback_path: Some(path),
            force_file_only: true,
        }
    }

    fn use_native_keyring(&self) -> bool {
        HAS_NATIVE_KEYRING && !self.force_file_only
    }

    pub fn set_secret(&self, slot: &str, value: &str) -> Result<(), String> {
        if self.use_native_keyring() {
            if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, slot) {
                if entry.set_password(value).is_ok() {
                    // Clean any legacy fallback entry so only keychain holds the secret.
                    let _ = self.delete_from_file(slot);
                    return Ok(());
                }
                // Keychain write failed; remove any stale keychain entry before falling back to file.
                let _ = entry.delete_credential();
            }
        }
        self.write_to_file(slot, value)
    }

    pub fn get_secret(&self, slot: &str) -> Result<Option<String>, String> {
        // If a fallback file entry exists for this slot, it is newer (keychain success removes it).
        match self.read_from_file(slot) {
            Ok(Some(val)) => return Ok(Some(val)),
            Ok(None) => {}
            Err(file_err) => {
                if !self.use_native_keyring() {
                    return Err(file_err);
                }
            }
        }
        if self.use_native_keyring() {
            if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, slot) {
                match entry.get_password() {
                    Ok(val) => return Ok(Some(val)),
                    Err(keyring::Error::NoEntry) => {}
                    Err(_) => {}
                }
            }
        }
        Ok(None)
    }

    pub fn delete_secret(&self, slot: &str) -> Result<(), String> {
        if self.use_native_keyring() {
            if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, slot) {
                let _ = entry.delete_credential();
            }
        }
        self.delete_from_file(slot)
    }

    pub fn get_or_create_host_id(&self) -> Result<String, String> {
        if let Some(existing) = self.get_secret(SLOT_HOST_ID)? {
            let trimmed = existing.trim();
            if !trimmed.is_empty() {
                let normalized = normalize_host_id(trimmed);
                if normalized != trimmed {
                    self.set_secret(SLOT_HOST_ID, &normalized)?;
                }
                return Ok(normalized);
            }
        }
        let host_id = format!("urn:uuid:{}", generate_uuid_v4()?);
        self.set_secret(SLOT_HOST_ID, &host_id)?;
        Ok(host_id)
    }

    pub fn save_openai_siwc(&self, session: &OpenAiSiwcSession) -> Result<(), String> {
        let json = serde_json::to_string(session).map_err(|e| e.to_string())?;
        self.set_secret(SLOT_OPENAI_SIWC, &json)
    }

    pub fn load_openai_siwc(&self) -> Result<Option<OpenAiSiwcSession>, String> {
        match self.get_secret(SLOT_OPENAI_SIWC)? {
            Some(raw) => serde_json::from_str::<OpenAiSiwcSession>(&raw)
                .map(Some)
                .map_err(|e| format!("stored OpenAI session is corrupt: {e}")),
            None => Ok(None),
        }
    }

    fn read_file_map(&self) -> Result<HashMap<String, String>, String> {
        let Some(path) = self.fallback_path.as_ref() else {
            return Ok(HashMap::new());
        };
        if !path.exists() {
            return Ok(HashMap::new());
        }
        let text = fs::read_to_string(path).map_err(|e| format!("cannot read AI vault: {e}"))?;
        if text.trim().is_empty() {
            return Ok(HashMap::new());
        }
        serde_json::from_str(&text).map_err(|e| format!("corrupt AI vault file: {e}"))
    }

    fn read_from_file(&self, slot: &str) -> Result<Option<String>, String> {
        let map = self.read_file_map()?;
        Ok(map.get(slot).cloned())
    }

    fn write_to_file(&self, slot: &str, value: &str) -> Result<(), String> {
        let Some(path) = self.fallback_path.as_ref() else {
            return Err("cannot determine local vault path for AI credentials".to_string());
        };
        let mut map = self.read_file_map()?;
        map.insert(slot.to_string(), value.to_string());
        persist_vault_file(path, &map)
    }

    fn delete_from_file(&self, slot: &str) -> Result<(), String> {
        let Some(path) = self.fallback_path.as_ref() else {
            return Ok(());
        };
        if !path.exists() {
            return Ok(());
        }
        let mut map = self.read_file_map()?;
        if map.remove(slot).is_some() {
            if map.is_empty() {
                let _ = fs::remove_file(path);
            } else {
                persist_vault_file(path, &map)?;
            }
        }
        Ok(())
    }
}

fn default_vault_file_path() -> Option<PathBuf> {
    wraeclast_ctl::control_file_path().and_then(|p| p.parent().map(|dir| dir.join("ai-vault.json")))
}

fn persist_vault_file(path: &Path, map: &HashMap<String, String>) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("cannot create vault dir: {e}"))?;
    }
    let body = serde_json::to_string(map).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    write_private_file(&tmp, body.as_bytes())?;
    fs::rename(&tmp, path).map_err(|e| format!("cannot commit vault file: {e}"))?;
    Ok(())
}

fn write_private_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .map_err(|e| format!("cannot write vault file: {e}"))?;
        file.write_all(bytes)
            .map_err(|e| format!("cannot write vault file: {e}"))?;
        Ok(())
    }
    #[cfg(not(unix))]
    {
        fs::write(path, bytes).map_err(|e| format!("cannot write vault file: {e}"))
    }
}

/// Ensures `ext_agent_host_id` uses an OpenAI SIWC-compliant URI format (`urn:uuid:...`,
/// `urn:ietf:params:oauth:jwk-thumbprint:...`, or `did:key:...`).
pub fn normalize_host_id(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("urn:") || trimmed.starts_with("did:") {
        trimmed.to_string()
    } else {
        format!("urn:uuid:{trimmed}")
    }
}

pub fn generate_uuid_v4() -> Result<String, String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| format!("cannot generate host id: {e}"))?;
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    Ok(format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13],
        b[14], b[15]
    ))
}

/// Returns a display-safe masked preview (never the full secret).
pub fn mask_secret_hint(secret: &str) -> String {
    let trimmed = secret.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "••••".to_string();
    }
    let head: String = chars.iter().take(4).collect();
    let tail: String = chars
        .iter()
        .rev()
        .take(4)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("{head}…{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_round_trips_and_deletes_secrets() {
        let dir = std::env::temp_dir().join(format!("wl-ai-vault-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let vault = CredentialVault::file_only_for_test(dir.join("ai-vault.json"));

        assert_eq!(vault.get_secret(SLOT_OPENAI_API_KEY).unwrap(), None);
        vault
            .set_secret(SLOT_OPENAI_API_KEY, "sk-test-1234567890")
            .unwrap();
        assert_eq!(
            vault.get_secret(SLOT_OPENAI_API_KEY).unwrap().as_deref(),
            Some("sk-test-1234567890")
        );

        let host1 = vault.get_or_create_host_id().unwrap();
        let host2 = vault.get_or_create_host_id().unwrap();
        assert_eq!(host1, host2);
        assert!(host1.starts_with("urn:uuid:"));
        assert_eq!(host1.len(), "urn:uuid:".len() + 36);

        // Legacy bare UUID stored before URI migration is upgraded automatically.
        vault
            .set_secret(SLOT_HOST_ID, "12345678-1234-4123-8123-123456789abc")
            .unwrap();
        let migrated = vault.get_or_create_host_id().unwrap();
        assert_eq!(migrated, "urn:uuid:12345678-1234-4123-8123-123456789abc");

        vault.delete_secret(SLOT_OPENAI_API_KEY).unwrap();
        assert_eq!(vault.get_secret(SLOT_OPENAI_API_KEY).unwrap(), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_vault_file_is_not_silently_overwritten() {
        let dir = std::env::temp_dir().join(format!("wl-ai-vault-corrupt-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("ai-vault.json");
        fs::write(&path, "{not valid json").unwrap();

        let vault = CredentialVault::file_only_for_test(path.clone());
        let err = vault.set_secret(SLOT_OPENAI_API_KEY, "sk-new-secret-12345");
        assert!(err.is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{not valid json");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn masks_secrets_without_leaking_middle() {
        assert_eq!(mask_secret_hint("sk-proj-abcdefgh1234"), "sk-p…1234");
        assert_eq!(mask_secret_hint("short"), "••••");
    }
}
