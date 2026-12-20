//! OpenAI "Sign in with ChatGPT" (SIWC) OAuth 2.0 + PKCE + Dynamic Client Registration flow.
//!
//! Uses official OpenAI OIDC/OAuth endpoints (`https://auth.openai.com`), loopback `127.0.0.1`
//! callback, PKCE S256, CSRF state, OIDC nonce, persistent `ext_agent_host_id`, and verifies the
//! `chatgpt.tokens.use.direct` scope for ChatGPT Plus/Pro/Team subscription plan sharing.

use super::keyring_store::{normalize_host_id, CredentialVault, OpenAiSiwcSession};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Mutex;
use url::Url;

pub const OPENAI_DISCOVERY_URL: &str = "https://auth.openai.com/.well-known/openid-configuration";
pub const OPENAI_DEFAULT_AUTHORIZE_URL: &str = "https://auth.openai.com/api/accounts/authorize";
pub const OPENAI_DEFAULT_TOKEN_URL: &str = "https://auth.openai.com/api/accounts/oauth/token";
pub const OPENAI_DYNAMIC_CLIENT_ID: &str = "dynamic_agent_client";
pub const OPENAI_PLAN_USAGE_SCOPE: &str = "chatgpt.tokens.use.direct";
pub const OPENAI_REQUESTED_SCOPE: &str =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
pub const OPENAI_RESOURCE_URI: &str = "https://api.openai.com/v1";
const AGENT_NAME_HINT: &str = "Wraeclast Ledger (PoE 2 Build Coach)";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Deserialize)]
struct OidcDiscovery {
    authorization_endpoint: Option<String>,
    token_endpoint: Option<String>,
}

#[derive(Debug, Deserialize)]
struct OAuthTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    id_token: Option<String>,
    expires_in: Option<i64>,
    scope: Option<String>,
    client_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PkcePair {
    pub verifier: String,
    pub challenge: String,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn random_urlsafe_token(byte_len: usize) -> Result<String, String> {
    let mut bytes = vec![0u8; byte_len];
    getrandom::fill(&mut bytes).map_err(|e| format!("cannot generate secure random bytes: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(&bytes))
}

pub fn generate_pkce_pair() -> Result<PkcePair, String> {
    let verifier = random_urlsafe_token(32)?;
    let digest = Sha256::digest(verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(digest);
    Ok(PkcePair {
        verifier,
        challenge,
    })
}

pub fn build_authorize_url(
    authorize_endpoint: &str,
    client_id: &str,
    host_id: &str,
    redirect_uri: &str,
    state: &str,
    nonce: &str,
    code_challenge: &str,
) -> Result<String, String> {
    let mut url = Url::parse(authorize_endpoint)
        .map_err(|e| format!("invalid OpenAI authorize endpoint: {e}"))?;
    validate_openai_auth_url(&url)?;
    let normalized_host = normalize_host_id(host_id);
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("response_type", "code");
        q.append_pair("client_id", client_id);
        q.append_pair("redirect_uri", redirect_uri);
        q.append_pair("scope", OPENAI_REQUESTED_SCOPE);
        q.append_pair("resource", OPENAI_RESOURCE_URI);
        q.append_pair("state", state);
        q.append_pair("nonce", nonce);
        q.append_pair("code_challenge", code_challenge);
        q.append_pair("code_challenge_method", "S256");
        q.append_pair("ext_agent_host_id", &normalized_host);
        if client_id == OPENAI_DYNAMIC_CLIENT_ID {
            q.append_pair("agent_name_hint", AGENT_NAME_HINT);
        }
    }
    Ok(url.to_string())
}

pub fn validate_openai_auth_url(url: &Url) -> Result<(), String> {
    if url.scheme() != "https" || url.host_str() != Some("auth.openai.com") {
        return Err("Refused non-OpenAI authorization endpoint.".to_string());
    }
    Ok(())
}

pub fn has_plan_usage_scope(scopes: &[String]) -> bool {
    scopes.iter().any(|s| s == OPENAI_PLAN_USAGE_SCOPE)
}

pub fn parse_scopes(scope_str: Option<&str>) -> Vec<String> {
    scope_str
        .unwrap_or("")
        .split_whitespace()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

/// Extracts display metadata (`email`, `name`, `nonce`) from an OIDC JWT payload.
/// Signature validation is not relied upon for authorization — only the token endpoint's HTTPS
/// response over TLS is trusted for the bearer access token.
pub fn parse_id_token_claims(
    id_token: &str,
) -> Option<(Option<String>, Option<String>, Option<String>)> {
    let payload_b64 = id_token.split('.').nth(1)?;
    let decoded = URL_SAFE_NO_PAD.decode(payload_b64).ok()?;
    let val: serde_json::Value = serde_json::from_slice(&decoded).ok()?;
    let email = val
        .get("email")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let name = val.get("name").and_then(|v| v.as_str()).map(str::to_string);
    let nonce = val
        .get("nonce")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    Some((email, name, nonce))
}

#[derive(Debug, PartialEq, Eq)]
pub struct CallbackParams {
    pub code: Option<String>,
    pub state: Option<String>,
    pub client_id: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

pub fn parse_callback_request_target(request_line: &str) -> Result<CallbackParams, String> {
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    if method != "GET" || !target.starts_with("/oauth/callback") {
        return Err("Unexpected callback path".to_string());
    }
    let full = Url::parse(&format!("http://127.0.0.1{target}"))
        .map_err(|e| format!("invalid callback URL: {e}"))?;
    let params: HashMap<String, String> = full.query_pairs().into_owned().collect();
    Ok(CallbackParams {
        code: params.get("code").cloned(),
        state: params.get("state").cloned(),
        client_id: params
            .get("client_id")
            .cloned()
            .filter(|s| !s.trim().is_empty()),
        error: params.get("error").cloned(),
        error_description: params.get("error_description").cloned(),
    })
}

async fn resolve_endpoints(client: &reqwest::Client) -> (String, String) {
    let fallback = (
        OPENAI_DEFAULT_AUTHORIZE_URL.to_string(),
        OPENAI_DEFAULT_TOKEN_URL.to_string(),
    );
    let Ok(resp) = client
        .get(OPENAI_DISCOVERY_URL)
        .timeout(Duration::from_secs(6))
        .send()
        .await
    else {
        return fallback;
    };
    let Ok(meta) = resp.json::<OidcDiscovery>().await else {
        return fallback;
    };
    let auth = meta
        .authorization_endpoint
        .filter(|u| {
            Url::parse(u)
                .ok()
                .is_some_and(|p| validate_openai_auth_url(&p).is_ok())
        })
        .unwrap_or(fallback.0);
    let tok = meta
        .token_endpoint
        .filter(|u| {
            Url::parse(u)
                .ok()
                .is_some_and(|p| validate_openai_auth_url(&p).is_ok())
        })
        .unwrap_or(fallback.1);
    (auth, tok)
}

// tokio-rustls wraps handshake errors in io::Error. Inspect typed causes only,
// since URLs, proxy details and OAuth request data should stay out of the UI.
fn tls_failure(mut cause: &(dyn std::error::Error + 'static)) -> Option<&'static str> {
    loop {
        if let Some(error) = cause.downcast_ref::<rustls::Error>() {
            return Some(match error {
                rustls::Error::InvalidCertificate(_) =>
                    "인증서 검증 실패. PC 날짜와 시간을 확인하고, 공용 PC에서는 관리자에게 HTTPS 검사 설정을 문의하세요.",
                _ => "TLS 연결 실패. 네트워크 관리자에게 보안 연결 설정을 문의하세요.",
            });
        }
        cause = match cause
            .downcast_ref::<std::io::Error>()
            .and_then(|io| io.get_ref())
        {
            Some(inner) => inner,
            None => cause.source()?,
        };
    }
}

async fn send_token_request(
    request: reqwest::RequestBuilder,
    operation: &str,
) -> Result<reqwest::Response, String> {
    request
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| {
            let reason = if e.is_timeout() {
                "연결 시간 초과. 잠시 후 다시 시도하세요."
            } else if let Some(reason) = tls_failure(&e) {
                reason
            } else if e.is_connect() {
                "연결 실패. auth.openai.com 접속 허용 여부와 프록시 설정을 확인하세요."
            } else {
                "요청을 완료하지 못했습니다. 네트워크 상태를 확인하고 다시 시도하세요."
            };
            format!("OpenAI 토큰 {operation} 요청 실패: {reason}")
        })
}

pub async fn run_siwc_login(
    vault: &CredentialVault,
    client: &reqwest::Client,
) -> Result<OpenAiSiwcSession, String> {
    let (authorize_ep, token_ep) = resolve_endpoints(client).await;
    let host_id = vault.get_or_create_host_id()?;
    let existing_client_id = vault
        .load_openai_siwc()
        .ok()
        .flatten()
        .map(|s| s.client_id)
        .filter(|id| !id.trim().is_empty())
        .unwrap_or_else(|| OPENAI_DYNAMIC_CLIENT_ID.to_string());

    let pkce = generate_pkce_pair()?;
    let expected_state = random_urlsafe_token(24)?;
    let nonce = random_urlsafe_token(24)?;

    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("로컬 OAuth 콜백 포트를 열지 못했습니다: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}/oauth/callback");

    let auth_url = build_authorize_url(
        &authorize_ep,
        &existing_client_id,
        &host_id,
        &redirect_uri,
        &expected_state,
        &nonce,
        &pkce.challenge,
    )?;

    super::open_system_browser(&auth_url)?;

    let (code, callback_client_id) = wait_for_oauth_callback(&listener, &expected_state).await?;
    let exchange_client_id = callback_client_id.unwrap_or_else(|| existing_client_id.clone());

    let mut form = HashMap::new();
    form.insert("grant_type", "authorization_code".to_string());
    form.insert("code", code);
    form.insert("redirect_uri", redirect_uri);
    form.insert("client_id", exchange_client_id.clone());
    form.insert("code_verifier", pkce.verifier);
    form.insert("ext_agent_host_id", host_id.clone());
    form.insert("resource", OPENAI_RESOURCE_URI.to_string());

    let resp = send_token_request(client.post(&token_ep).form(&form), "교환").await?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "OpenAI OAuth 토큰 교환 실패 (HTTP {status}): {}",
            text.chars().take(280).collect::<String>()
        ));
    }

    let tok: OAuthTokenResponse = resp
        .json()
        .await
        .map_err(|e| format!("OpenAI 토큰 응답 파싱 실패: {e}"))?;

    let scopes = parse_scopes(tok.scope.as_deref());
    let plan_usage_granted = has_plan_usage_scope(&scopes);
    let (account_email, account_name, token_nonce) = tok
        .id_token
        .as_deref()
        .and_then(parse_id_token_claims)
        .unwrap_or((None, None, None));
    if let Some(ref got_nonce) = token_nonce {
        if got_nonce != &nonce {
            return Err("OIDC nonce 검증에 실패했습니다. 로그인을 다시 시도해 주세요.".to_string());
        }
    }
    let expires_in_sec = tok.expires_in.unwrap_or(3600).max(60);
    let issued_client_id = tok
        .client_id
        .filter(|id| !id.trim().is_empty())
        .unwrap_or(exchange_client_id);

    let session = OpenAiSiwcSession {
        client_id: issued_client_id,
        ext_agent_host_id: host_id,
        access_token: tok.access_token,
        refresh_token: tok.refresh_token,
        expires_at_ms: now_ms() + expires_in_sec * 1000,
        scopes,
        account_email,
        account_name,
        plan_usage_granted,
    };

    vault.save_openai_siwc(&session)?;
    Ok(session)
}

async fn wait_for_oauth_callback(
    listener: &TcpListener,
    expected_state: &str,
) -> Result<(String, Option<String>), String> {
    let deadline = tokio::time::Instant::now() + LOGIN_TIMEOUT;
    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err(
                "ChatGPT 로그인 시간이 초과되었습니다(3분). 다시 시도해 주세요.".to_string(),
            );
        }
        let accepted = tokio::time::timeout(remaining, listener.accept())
            .await
            .map_err(|_| {
                "ChatGPT 로그인 시간이 초과되었습니다(3분). 다시 시도해 주세요.".to_string()
            })?
            .map_err(|e| format!("콜백 연결 오류: {e}"))?;

        let (mut stream, _) = accepted;
        let mut req_bytes = Vec::with_capacity(2048);
        let mut chunk = [0u8; 2048];
        let read_deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while req_bytes.len() < 16_384 && !req_bytes.windows(2).any(|w| w == b"\r\n") {
            let left = read_deadline.saturating_duration_since(tokio::time::Instant::now());
            if left.is_zero() {
                break;
            }
            match tokio::time::timeout(left, stream.read(&mut chunk)).await {
                Ok(Ok(0)) | Err(_) | Ok(Err(_)) => break,
                Ok(Ok(n)) => req_bytes.extend_from_slice(&chunk[..n]),
            }
        }
        if req_bytes.is_empty() {
            continue;
        }
        let req_text = String::from_utf8_lossy(&req_bytes);
        let first_line = req_text.lines().next().unwrap_or("");
        if first_line.contains("/favicon.ico") {
            let _ = write_http_html(&mut stream, 404, "Not Found").await;
            continue;
        }

        match parse_callback_request_target(first_line) {
            Ok(params) => {
                if let Some(err) = params.error {
                    let desc = params.error_description.unwrap_or_default();
                    let _ = write_http_html(
                        &mut stream,
                        400,
                        "<h1>인증이 취소되었거나 거부되었습니다</h1><p>레이클라스트 수첩으로 돌아가 다시 시도해 주세요.</p>",
                    )
                    .await;
                    return Err(format!("OpenAI 인증 거부: {err} {desc}").trim().to_string());
                }
                if params.state.as_deref() != Some(expected_state) {
                    let _ = write_http_html(
                        &mut stream,
                        400,
                        "<h1>보안 상태(state) 검증 실패</h1><p>앱에서 로그인을 다시 시작해 주세요.</p>",
                    )
                    .await;
                    return Err("OAuth CSRF state 검증에 실패했습니다.".to_string());
                }
                if let Some(code) = params.code {
                    let _ = write_http_html(
                        &mut stream,
                        200,
                        "<h1>ChatGPT 구독 연결 완료</h1><p>이 브라우저 탭을 닫고 <strong>레이클라스트 수첩</strong>으로 돌아가세요.</p>",
                    )
                    .await;
                    return Ok((code, params.client_id));
                }
                let _ = write_http_html(&mut stream, 400, "<h1>인증 코드가 없습니다</h1>").await;
                return Err("OAuth 콜백에 authorization code가 없습니다.".to_string());
            }
            Err(_) => {
                let _ = write_http_html(&mut stream, 404, "Not Found").await;
            }
        }
    }
}

async fn write_http_html(
    stream: &mut tokio::net::TcpStream,
    status: u16,
    inner_html: &str,
) -> Result<(), std::io::Error> {
    let reason = match status {
        200 => "OK",
        404 => "Not Found",
        _ => "Bad Request",
    };
    let body = format!(
        "<!doctype html><html lang=\"ko\"><head><meta charset=\"utf-8\"><title>Wraeclast Ledger</title><style>body{{background:#0d0f12;color:#e6e8ec;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}}.card{{background:#141820;border:1px solid #d4a85355;border-radius:12px;padding:28px 34px;max-width:440px;text-align:center}}h1{{color:#ecc97c;font-size:20px;margin:0 0 10px}}p{{color:#aab2c0;font-size:14px;line-height:1.5;margin:0}}</style></head><body><div class=\"card\">{inner_html}</div></body></html>"
    );
    let resp = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(resp.as_bytes()).await?;
    stream.shutdown().await
}

/// Returns a valid bearer token for OpenAI SIWC, refreshing automatically if expiring within 60s.
pub async fn get_valid_siwc_access_token(
    vault: &CredentialVault,
    client: &reqwest::Client,
    refresh_lock: &Mutex<()>,
) -> Result<String, String> {
    let session = vault.load_openai_siwc()?.ok_or_else(|| {
        "ChatGPT 구독에 로그인되어 있지 않습니다. 연결 설정에서 로그인해 주세요.".to_string()
    })?;
    if !session.plan_usage_granted {
        return Err(
            "계정에 chatgpt.tokens.use.direct(구독 공유) 권한이 부여되지 않았습니다. Plus/Pro 구독 확인 후 다시 로그인하거나 API 키를 사용해 주세요."
                .to_string(),
        );
    }
    if session.expires_at_ms - 60_000 > now_ms() {
        return Ok(session.access_token);
    }

    let _guard = refresh_lock.lock().await;
    // Re-check after acquiring lock in case another request already refreshed the token.
    let fresh = vault
        .load_openai_siwc()?
        .ok_or_else(|| "ChatGPT 구독 세션이 만료되었습니다. 다시 로그인해 주세요.".to_string())?;
    if fresh.expires_at_ms - 60_000 > now_ms() {
        return Ok(fresh.access_token);
    }

    let refresh_token = fresh
        .refresh_token
        .clone()
        .ok_or_else(|| "리프레시 토큰이 없어 다시 로그인이 필요합니다.".to_string())?;
    let (_, token_ep) = resolve_endpoints(client).await;

    let mut form = HashMap::new();
    form.insert("grant_type", "refresh_token".to_string());
    form.insert("refresh_token", refresh_token);
    form.insert("client_id", fresh.client_id.clone());
    form.insert("ext_agent_host_id", fresh.ext_agent_host_id.clone());
    form.insert("resource", OPENAI_RESOURCE_URI.to_string());

    let resp = send_token_request(client.post(&token_ep).form(&form), "갱신").await?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        return Err(format!(
            "ChatGPT 구독 세션 갱신 실패 (HTTP {status}). 연결 설정에서 다시 로그인해 주세요."
        ));
    }

    let tok: OAuthTokenResponse = resp
        .json()
        .await
        .map_err(|e| format!("토큰 갱신 응답 파싱 실패: {e}"))?;

    let scopes = if tok.scope.is_some() {
        parse_scopes(tok.scope.as_deref())
    } else {
        fresh.scopes.clone()
    };
    let updated = OpenAiSiwcSession {
        client_id: tok.client_id.unwrap_or(fresh.client_id),
        ext_agent_host_id: fresh.ext_agent_host_id,
        access_token: tok.access_token.clone(),
        refresh_token: tok.refresh_token.or(fresh.refresh_token),
        expires_at_ms: now_ms() + tok.expires_in.unwrap_or(3600).max(60) * 1000,
        plan_usage_granted: has_plan_usage_scope(&scopes),
        scopes,
        account_email: fresh.account_email,
        account_name: fresh.account_name,
    };
    vault.save_openai_siwc(&updated)?;
    Ok(tok.access_token)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifies_wrapped_certificate_failure() {
        let error = std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            rustls::Error::InvalidCertificate(rustls::CertificateError::UnknownIssuer),
        );
        assert!(tls_failure(&error).unwrap().contains("인증서 검증 실패"));
    }

    #[tokio::test]
    async fn failed_exchange_explains_connection_without_exposing_url() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let addr = listener.local_addr().unwrap();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        drop(listener);
        let request = client.post(format!("http://{addr}/token?code=private"));
        let message = send_token_request(request, "교환").await.unwrap_err();
        assert!(message.contains("연결 실패"), "{message}");
        assert!(!message.contains("private"));
    }

    #[test]
    fn pkce_challenge_matches_sha256_s256() {
        let pair = generate_pkce_pair().unwrap();
        assert!(pair.verifier.len() >= 43);
        let expected = URL_SAFE_NO_PAD.encode(Sha256::digest(pair.verifier.as_bytes()));
        assert_eq!(pair.challenge, expected);
    }

    #[test]
    fn authorize_url_includes_dynamic_client_and_plan_scope() {
        let url_str = build_authorize_url(
            OPENAI_DEFAULT_AUTHORIZE_URL,
            OPENAI_DYNAMIC_CLIENT_ID,
            "host-uuid-123",
            "http://127.0.0.1:41234/oauth/callback",
            "state-xyz",
            "nonce-abc",
            "challenge-def",
        )
        .unwrap();
        let parsed = Url::parse(&url_str).unwrap();
        let q: HashMap<String, String> = parsed.query_pairs().into_owned().collect();
        assert_eq!(
            q.get("client_id").map(String::as_str),
            Some("dynamic_agent_client")
        );
        assert_eq!(
            q.get("ext_agent_host_id").map(String::as_str),
            Some("urn:uuid:host-uuid-123")
        );
        assert!(q.contains_key("agent_name_hint"));
        assert!(q.get("scope").unwrap().contains(OPENAI_PLAN_USAGE_SCOPE));
        assert_eq!(
            q.get("code_challenge_method").map(String::as_str),
            Some("S256")
        );
    }

    #[test]
    fn rejects_non_openai_authorize_host() {
        let res = build_authorize_url(
            "https://evil.example.com/oauth",
            OPENAI_DYNAMIC_CLIENT_ID,
            "host-1",
            "http://127.0.0.1:1234/oauth/callback",
            "s",
            "n",
            "c",
        );
        assert!(res.is_err());
    }

    #[test]
    fn parses_callback_code_state_client_id_and_errors() {
        let ok = parse_callback_request_target(
            "GET /oauth/callback?code=abc123&state=st99&client_id=oaiapp_xyz HTTP/1.1",
        )
        .unwrap();
        assert_eq!(ok.code.as_deref(), Some("abc123"));
        assert_eq!(ok.state.as_deref(), Some("st99"));
        assert_eq!(ok.client_id.as_deref(), Some("oaiapp_xyz"));

        let err = parse_callback_request_target(
            "GET /oauth/callback?error=access_denied&error_description=User+denied HTTP/1.1",
        )
        .unwrap();
        assert_eq!(err.error.as_deref(), Some("access_denied"));
        assert_eq!(err.error_description.as_deref(), Some("User denied"));

        assert!(parse_callback_request_target("POST /oauth/callback HTTP/1.1").is_err());
    }

    #[test]
    fn detects_plan_usage_scope_and_id_token_claims() {
        let scopes = parse_scopes(Some("openid profile chatgpt.tokens.use.direct"));
        assert!(has_plan_usage_scope(&scopes));
        assert!(!has_plan_usage_scope(&parse_scopes(Some("openid email"))));

        let header = URL_SAFE_NO_PAD.encode(r#"{"alg":"RS256"}"#);
        let payload = URL_SAFE_NO_PAD
            .encode(r#"{"email":"exile@example.com","name":"Exile","nonce":"n-123"}"#);
        let jwt = format!("{header}.{payload}.sig");
        let (email, name, nonce) = parse_id_token_claims(&jwt).unwrap();
        assert_eq!(email.as_deref(), Some("exile@example.com"));
        assert_eq!(name.as_deref(), Some("Exile"));
        assert_eq!(nonce.as_deref(), Some("n-123"));
    }
}
