//! OpenBao Transit unwraps AES envelope roots at startup. No fallback when selected.
use crate::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::json;
use std::{path::Path, time::Duration};

pub(super) struct RootKeys {
    pub oidc: [u8; 32],
    pub mfa: [u8; 32],
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Wrapped {
    version: u32,
    oidc_ciphertext: String,
    mfa_ciphertext: String,
}
fn error() -> String {
    "OpenBao key backend unavailable or invalid".into()
}
fn private_file(name: &str) -> Result<String, String> {
    let value = env::var(name).map_err(|_| error())?;
    let path = Path::new(&value);
    if !path.is_absolute() {
        return Err(error());
    }
    let metadata = std::fs::metadata(path).map_err(|_| error())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return Err(error());
        }
    }
    if metadata.len() > 16384 {
        return Err(error());
    }
    std::fs::read_to_string(path).map_err(|_| error())
}
fn endpoint() -> Result<url::Url, String> {
    let raw = env::var("OPENBAO_ADDR").map_err(|_| error())?;
    let url = url::Url::parse(&raw).map_err(|_| error())?;
    let loopback = url
        .host_str()
        .and_then(|h| h.trim_matches(['[', ']']).parse::<std::net::IpAddr>().ok())
        .is_some_and(|ip| ip.is_loopback());
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
        || (url.scheme() != "https"
            && !(url.scheme() == "http"
                && loopback
                && env::var("ALLOW_INSECURE_OPENBAO_LOOPBACK").ok().as_deref() == Some("true")))
    {
        return Err(error());
    }
    Ok(url)
}
async fn unwrap(
    client: &reqwest::Client,
    base: &url::Url,
    name: &str,
    token: &str,
    ciphertext: &str,
) -> Result<[u8; 32], String> {
    if ciphertext.len() > 8192
        || !(ciphertext.starts_with("vault:v") || ciphertext.starts_with("bao:v"))
    {
        return Err(error());
    }
    let url = base
        .join(&format!("v1/transit/decrypt/{name}"))
        .map_err(|_| error())?;
    let mut response = client
        .post(url)
        .header("X-Vault-Token", token)
        .json(&json!({"ciphertext":ciphertext}))
        .send()
        .await
        .map_err(|_| error())?;
    if !response.status().is_success() {
        return Err(error());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| error())? {
        if bytes.len() + chunk.len() > 16384 {
            return Err(error());
        }
        bytes.extend_from_slice(&chunk);
    }
    let response: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| error())?;
    let plaintext = response["data"]["plaintext"].as_str().ok_or_else(error)?;
    STANDARD
        .decode(plaintext)
        .map_err(|_| error())?
        .try_into()
        .map_err(|_| error())
}
pub(super) async fn load() -> Result<Option<RootKeys>, String> {
    let selected = env::var("IDENTITY_KEY_BACKEND").unwrap_or_else(|_| "env".into());
    if selected == "env" {
        return Ok(None);
    }
    if selected != "openbao"
        || env::var_os("OIDC_KEY_ENCRYPTION_KEY_HEX").is_some()
        || env::var_os("MFA_ENCRYPTION_KEY_HEX").is_some()
    {
        return Err(error());
    }
    let base = endpoint()?;
    let name = env::var("OPENBAO_TRANSIT_KEY").unwrap_or_else(|_| "identity-roots".into());
    if name.is_empty()
        || name.len() > 64
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err(error());
    }
    let token = private_file("OPENBAO_TOKEN_FILE")?;
    let token = token.trim();
    if !(16..=4096).contains(&token.len()) || !token.is_ascii() {
        return Err(error());
    }
    let wrapped: Wrapped =
        serde_json::from_str(&private_file("OPENBAO_WRAPPED_KEYS_FILE")?).map_err(|_| error())?;
    if wrapped.version != 1 {
        return Err(error());
    }
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5));
    if let Ok(path) = env::var("OPENBAO_CA_FILE") {
        let bytes = std::fs::read(path).map_err(|_| error())?;
        builder = builder
            .add_root_certificate(reqwest::Certificate::from_pem(&bytes).map_err(|_| error())?);
    }
    let client = builder.build().map_err(|_| error())?;
    let oidc = unwrap(&client, &base, &name, token, &wrapped.oidc_ciphertext).await?;
    let mfa = unwrap(&client, &base, &name, token, &wrapped.mfa_ciphertext).await?;
    Ok(Some(RootKeys { oidc, mfa }))
}
