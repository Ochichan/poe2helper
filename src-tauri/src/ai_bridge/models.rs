//! Live provider model catalog discovery (`GET /v1/models`) so available OpenAI, ChatGPT
//! subscription (SIWC), Anthropic API, and Claude CLI models stay automatically up-to-date.

use super::keyring_store::{CredentialVault, SLOT_ANTHROPIC_API_KEY, SLOT_OPENAI_API_KEY};
use super::openai_siwc;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::time::Duration;
use tokio::sync::Mutex as AsyncMutex;

const OPENAI_MODELS_URL: &str = "https://api.openai.com/v1/models";
const ANTHROPIC_MODELS_URL: &str = "https://api.anthropic.com/v1/models?limit=50";
const ANTHROPIC_VERSION: &str = "2023-06-01";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteModelInfo {
    pub id: String,
    pub provider: String,
    pub label_ko: String,
    pub summary_ko: String,
    pub supports_web_search: bool,
    pub supports_reasoning_effort: bool,
}

fn is_openai_chat_candidate(id: &str) -> bool {
    let lower = id.to_ascii_lowercase();
    let allowed_prefix = lower.starts_with("gpt-")
        || lower.starts_with("chatgpt-")
        || lower.starts_with("o1")
        || lower.starts_with("o3")
        || lower.starts_with("o4");
    if !allowed_prefix {
        return false;
    }
    const EXCLUDED: &[&str] = &[
        "embedding",
        "whisper",
        "tts",
        "dall-e",
        "moderation",
        "transcribe",
        "realtime",
        "audio",
        "image",
        "sora",
        "babbage",
        "davinci",
        "instruct",
        "search-preview",
        "search-api",
        "diarize",
    ];
    !EXCLUDED.iter().any(|bad| lower.contains(bad))
}

fn supports_openai_reasoning(id: &str) -> bool {
    let lower = id.to_ascii_lowercase();
    lower.starts_with("gpt-5")
        || lower.starts_with("o1")
        || lower.starts_with("o3")
        || lower.starts_with("o4")
        || lower.contains("codex")
}

/// Parses both the Sign-in-with-ChatGPT (`models: [{ slug, display_name, visibility }]`) schema
/// and the standard OpenAI Platform API (`data: [{ id, created }]`) schema.
pub fn parse_openai_models_response(val: &Value, provider: &str) -> Vec<RemoteModelInfo> {
    let tag_suffix = if provider == "openai_siwc" {
        "ChatGPT 구독"
    } else {
        "OpenAI API"
    };

    // 1) SIWC direct-token catalog format: `{ "models": [ { slug, display_name, visibility, ... } ] }`
    if let Some(models) = val.get("models").and_then(Value::as_array) {
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        for item in models {
            let visibility = item
                .get("visibility")
                .and_then(Value::as_str)
                .unwrap_or("list");
            if visibility != "list" {
                continue;
            }
            let Some(slug) = item
                .get("slug")
                .or_else(|| item.get("id"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            if !seen.insert(slug.to_string()) {
                continue;
            }
            let display = item
                .get("display_name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(slug);
            let desc = item
                .get("description")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("실시간 동기화된 ChatGPT 구독 지원 모델");
            out.push(RemoteModelInfo {
                id: slug.to_string(),
                provider: provider.to_string(),
                label_ko: format!("{display} ({tag_suffix})"),
                summary_ko: desc.chars().take(120).collect(),
                supports_web_search: true,
                supports_reasoning_effort: supports_openai_reasoning(slug),
            });
        }
        if !out.is_empty() {
            return out.into_iter().take(20).collect();
        }
    }

    // 2) Standard OpenAI Platform API format: `{ "data": [ { id, created } ] }`
    if let Some(data) = val.get("data").and_then(Value::as_array) {
        let mut scored: Vec<(i64, bool, String)> = Vec::new();
        let mut seen = HashSet::new();
        for item in data {
            let Some(id) = item
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && is_openai_chat_candidate(s))
            else {
                continue;
            };
            if !seen.insert(id.to_string()) {
                continue;
            }
            let created = item.get("created").and_then(Value::as_i64).unwrap_or(0);
            // Prefer canonical aliases (no `-202x-xx-xx` date suffix) slightly over dated snapshots.
            let is_dated_snapshot = id.len() >= 11
                && id.as_bytes()[id.len() - 11] == b'-'
                && id[id.len() - 10..].starts_with("202");
            scored.push((created, !is_dated_snapshot, id.to_string()));
        }
        scored.sort_by(|a, b| {
            b.1.cmp(&a.1)
                .then_with(|| b.0.cmp(&a.0))
                .then_with(|| a.2.cmp(&b.2))
        });

        return scored
            .into_iter()
            .take(18)
            .map(|(_, _, id)| {
                let reasoning = supports_openai_reasoning(&id);
                RemoteModelInfo {
                    label_ko: format!("{id} ({tag_suffix})"),
                    summary_ko: "OpenAI 실시간 모델 목록 동기화 · Responses API".to_string(),
                    supports_web_search: true,
                    supports_reasoning_effort: reasoning,
                    id,
                    provider: provider.to_string(),
                }
            })
            .collect();
    }

    Vec::new()
}

/// Parses Anthropic `GET /v1/models` (`{ "data": [{ id, display_name, created_at, lifecycle }] }`).
pub fn parse_anthropic_models_response(val: &Value) -> Vec<RemoteModelInfo> {
    let Some(data) = val.get("data").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut rows: Vec<(String, RemoteModelInfo)> = Vec::new();
    let mut seen = HashSet::new();
    for item in data {
        let lifecycle = item
            .get("lifecycle")
            .and_then(Value::as_str)
            .unwrap_or("active");
        if lifecycle == "retired" {
            continue;
        }
        let Some(id) = item
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if !seen.insert(id.to_string()) {
            continue;
        }
        let display = item
            .get("display_name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(id);
        let created_at = item
            .get("created_at")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        rows.push((
            created_at,
            RemoteModelInfo {
                id: id.to_string(),
                provider: "anthropic_api".to_string(),
                label_ko: format!("{display} (Anthropic API)"),
                summary_ko: "Anthropic 실시간 모델 목록 동기화 · Prompt Caching 지원".to_string(),
                supports_web_search: false,
                supports_reasoning_effort: false,
            },
        ));
    }
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    rows.into_iter().take(18).map(|(_, m)| m).collect()
}

pub fn claude_cli_auto_models() -> Vec<RemoteModelInfo> {
    vec![
        RemoteModelInfo {
            id: "sonnet".to_string(),
            provider: "claude_cli".to_string(),
            label_ko: "Claude Sonnet (구독 최신 자동 · 로컬 CLI)".to_string(),
            summary_ko: "별칭 자동 추적 · 항상 최신 Sonnet으로 PoE 2 빌드 코칭".to_string(),
            supports_web_search: true,
            supports_reasoning_effort: true,
        },
        RemoteModelInfo {
            id: "opus".to_string(),
            provider: "claude_cli".to_string(),
            label_ko: "Claude Opus (구독 최신 자동 · 로컬 CLI)".to_string(),
            summary_ko: "별칭 자동 추적 · 복잡한 엔드게임 시너지·심층 이론 권장".to_string(),
            supports_web_search: true,
            supports_reasoning_effort: true,
        },
        RemoteModelInfo {
            id: "haiku".to_string(),
            provider: "claude_cli".to_string(),
            label_ko: "Claude Haiku (구독 최신 자동 · 로컬 CLI)".to_string(),
            summary_ko: "별칭 자동 추적 · 빠른 1.0 기믹·아이템 질답".to_string(),
            supports_web_search: true,
            supports_reasoning_effort: false,
        },
    ]
}

pub async fn fetch_provider_models(
    vault: &CredentialVault,
    client: &reqwest::Client,
    siwc_refresh_lock: &AsyncMutex<()>,
    provider: &str,
) -> Result<Vec<RemoteModelInfo>, String> {
    match provider {
        "openai_siwc" => {
            let token =
                openai_siwc::get_valid_siwc_access_token(vault, client, siwc_refresh_lock).await?;
            let resp = client
                .get(OPENAI_MODELS_URL)
                .bearer_auth(&token)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("OpenAI 모델 목록 조회 실패: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!(
                    "OpenAI 모델 목록 오류 (HTTP {})",
                    resp.status().as_u16()
                ));
            }
            let val: Value = resp
                .json()
                .await
                .map_err(|e| format!("OpenAI 모델 응답 파싱 실패: {e}"))?;
            Ok(parse_openai_models_response(&val, "openai_siwc"))
        }
        "openai_api" => {
            let key = vault
                .get_secret(SLOT_OPENAI_API_KEY)?
                .ok_or_else(|| "OpenAI API 키가 등록되지 않았습니다.".to_string())?;
            let resp = client
                .get(OPENAI_MODELS_URL)
                .bearer_auth(&key)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("OpenAI 모델 목록 조회 실패: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!(
                    "OpenAI 모델 목록 오류 (HTTP {})",
                    resp.status().as_u16()
                ));
            }
            let val: Value = resp
                .json()
                .await
                .map_err(|e| format!("OpenAI 모델 응답 파싱 실패: {e}"))?;
            Ok(parse_openai_models_response(&val, "openai_api"))
        }
        "anthropic_api" => {
            let key = vault
                .get_secret(SLOT_ANTHROPIC_API_KEY)?
                .ok_or_else(|| "Anthropic API 키가 등록되지 않았습니다.".to_string())?;
            let resp = client
                .get(ANTHROPIC_MODELS_URL)
                .header("x-api-key", key)
                .header("anthropic-version", ANTHROPIC_VERSION)
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|e| format!("Anthropic 모델 목록 조회 실패: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!(
                    "Anthropic 모델 목록 오류 (HTTP {})",
                    resp.status().as_u16()
                ));
            }
            let val: Value = resp
                .json()
                .await
                .map_err(|e| format!("Anthropic 모델 응답 파싱 실패: {e}"))?;
            Ok(parse_anthropic_models_response(&val))
        }
        "claude_cli" => Ok(claude_cli_auto_models()),
        "local_coach" => Ok(vec![RemoteModelInfo {
            id: "poe2-local-coach".to_string(),
            provider: "local_coach".to_string(),
            label_ko: "내장 로컬 빌드 코치 (오프라인)".to_string(),
            summary_ko: "외부 로그인 없이 실측 PoB2 엔진 + A2UI 위젯 즉시 체험".to_string(),
            supports_web_search: false,
            supports_reasoning_effort: false,
        }]),
        other => Err(format!("알 수 없는 프로바이더입니다: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_openai_siwc_models_schema_with_visibility_filter() {
        let payload = json!({
            "models": [
                { "slug": "gpt-5.4", "display_name": "GPT-5.4", "visibility": "list", "description": "Flagship" },
                { "slug": "internal-hidden", "display_name": "Hidden", "visibility": "hide" },
                { "slug": "gpt-5.4-mini", "display_name": "GPT-5.4 Mini", "visibility": "list" }
            ]
        });
        let list = parse_openai_models_response(&payload, "openai_siwc");
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, "gpt-5.4");
        assert!(list[0].label_ko.contains("ChatGPT 구독"));
        assert!(list[0].supports_reasoning_effort);
        assert_eq!(list[1].id, "gpt-5.4-mini");
    }

    #[test]
    fn parses_openai_platform_data_schema_and_filters_non_chat() {
        let payload = json!({
            "data": [
                { "id": "text-embedding-3-large", "created": 1900000000 },
                { "id": "whisper-1", "created": 1900000000 },
                { "id": "gpt-5.4-2026-08-01", "created": 1785000000 },
                { "id": "gpt-5.4", "created": 1785000000 },
                { "id": "o4-mini", "created": 1780000000 }
            ]
        });
        let list = parse_openai_models_response(&payload, "openai_api");
        assert_eq!(list.len(), 3);
        // Canonical non-dated aliases come before dated snapshots.
        assert_eq!(list[0].id, "gpt-5.4");
        assert_eq!(list[1].id, "o4-mini");
        assert_eq!(list[2].id, "gpt-5.4-2026-08-01");
    }

    #[test]
    fn parses_anthropic_models_schema_newest_first_excluding_retired() {
        let payload = json!({
            "data": [
                { "id": "claude-old", "display_name": "Claude Old", "created_at": "2024-01-01T00:00:00Z", "lifecycle": "retired" },
                { "id": "claude-sonnet-4-6", "display_name": "Claude Sonnet 4.6", "created_at": "2026-05-01T00:00:00Z", "lifecycle": "active" },
                { "id": "claude-opus-5-0", "display_name": "Claude Opus 5.0", "created_at": "2026-10-01T00:00:00Z", "lifecycle": "active" }
            ]
        });
        let list = parse_anthropic_models_response(&payload);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, "claude-opus-5-0");
        assert_eq!(list[1].id, "claude-sonnet-4-6");
    }
}
