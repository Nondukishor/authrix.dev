//! External OIDC broker. Credentials are provisioned through environment variables.
//! Never auto-link by email: only an existing explicit provider-subject link is accepted.
use crate::federation_net::{bounded_json, client, remote_url};
use crate::*;
use axum::{
    extract::{Path, Query},
    http::{HeaderValue, header::SET_COOKIE},
    response::{IntoResponse, Redirect},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use rand::{RngCore, rngs::OsRng};
use serde_json::Value;

const BINDING_COOKIE: &str = "identity_broker_binding";

#[derive(Deserialize)]
pub(crate) struct StartQuery {
    pub return_to: String,
}
#[derive(Deserialize)]
pub(crate) struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}
#[derive(Deserialize)]
struct Discovery {
    issuer: String,
    authorization_endpoint: String,
    token_endpoint: String,
    jwks_uri: String,
    end_session_endpoint: Option<String>,
}
#[derive(Deserialize)]
struct TokenResponse {
    id_token: String,
}
fn random_b64(n: usize) -> String {
    let mut b = vec![0u8; n];
    OsRng.fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(&b)
}
fn sha_b64(v: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(v.as_bytes()))
}
pub(crate) fn browser_base() -> Result<String, ApiError> {
    let base = env::var("BROWSER_ORIGIN").map_err(|_| invalid("BROWSER_ORIGIN required"))?;
    let u = url::Url::parse(&base).map_err(|_| invalid("invalid browser origin"))?;
    if u.host_str().is_none()
        || (u.scheme() != "https" && u.host_str() != Some("localhost"))
        || u.path() != "/"
        || u.query().is_some()
        || u.fragment().is_some()
    {
        return Err(invalid("browser origin must be HTTPS origin"));
    }
    Ok(base.trim_end_matches('/').to_owned())
}
fn callback_url(realm: Uuid, alias: &str) -> Result<String, ApiError> {
    Ok(format!(
        "{}/realms/{realm}/broker/{alias}/endpoint",
        browser_base()?
    ))
}
fn binding_cookie(
    realm: Uuid,
    alias: &str,
    value: &str,
    max_age: u32,
) -> Result<HeaderValue, ApiError> {
    let secure = if browser::secure_cookie() {
        "; Secure"
    } else {
        ""
    };
    HeaderValue::from_str(&format!(
        "{BINDING_COOKIE}={value}; Path=/realms/{realm}/broker/{alias}/; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure}"
    ))
    .map_err(|_| invalid("invalid cookie"))
}
async fn discovery(issuer: &str) -> Result<Discovery, ApiError> {
    let base = remote_url(issuer)?;
    let url = format!(
        "{}/.well-known/openid-configuration",
        base.as_str().trim_end_matches('/')
    );
    let resp = client()?.get(url).send().await.map_err(|_| {
        (
            StatusCode::BAD_GATEWAY,
            "provider discovery unavailable".into(),
        )
    })?;
    let d: Discovery = bounded_json(resp, "discovery").await?;
    // OIDC Discovery 1.0 section 4.3: the issuer must be identical to the configured one.
    if d.issuer != issuer {
        return Err(invalid("issuer mismatch"));
    }
    for u in [&d.authorization_endpoint, &d.token_endpoint, &d.jwks_uri] {
        remote_url(u)?;
    }
    Ok(d)
}
pub(crate) async fn validate_discovery(issuer: &str) -> Result<(), ApiError> {
    discovery(issuer).await.map(|_| ())
}

async fn secret(
    s: &AppState,
    realm: Uuid,
    provider: Uuid,
    alias: &str,
) -> Result<String, ApiError> {
    let encrypted = sqlx::query_scalar::<_, Vec<u8>>(
        "SELECT encrypted_client_secret FROM external_identity_provider_secrets z
         JOIN external_identity_providers p ON p.id=z.provider_id
         JOIN realms r ON r.id=p.realm_id
         WHERE z.provider_id=$1 AND p.realm_id=$2 AND r.enabled",
    )
    .bind(provider)
    .bind(realm)
    .fetch_optional(&s.pool)
    .await
    .map_err(db_error)?;
    if let Some(encrypted) = encrypted {
        return s.oidc.decrypt_provider_secret(realm, provider, &encrypted);
    }
    let name = format!(
        "FEDERATION_OIDC_SECRET_{}",
        alias.to_ascii_uppercase().replace('-', "_")
    );
    env::var(name)
        .ok()
        .filter(|value| (16..=4096).contains(&value.len()))
        .ok_or_else(|| {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                "provider secret not configured".into(),
            )
        })
}

async fn enforce_application_assignment(
    s: &AppState,
    realm: Uuid,
    provider: Uuid,
    return_to: &str,
) -> Result<(), ApiError> {
    let buyer_managed: bool = sqlx::query_scalar(
        "SELECT buyer_managed FROM external_identity_providers WHERE id=$1 AND realm_id=$2 AND enabled",
    )
    .bind(provider)
    .bind(realm)
    .fetch_optional(&s.pool)
    .await
    .map_err(db_error)?
    .unwrap_or(false);
    if !buyer_managed {
        return Ok(());
    }
    let query = return_to.split_once('?').map(|(_, query)| query).ok_or((
        StatusCode::FORBIDDEN,
        "connection is not enabled for this application".into(),
    ))?;
    let mut client_id = None;
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        if key == "client_id" && client_id.replace(value.into_owned()).is_some() {
            return Err(invalid("duplicate application context"));
        }
    }
    let client_id = client_id
        .filter(|value| !value.is_empty() && value.len() <= 250)
        .ok_or((
            StatusCode::FORBIDDEN,
            "connection is not enabled for this application".into(),
        ))?;
    let allowed: bool = sqlx::query_scalar(
        "SELECT EXISTS(
           SELECT 1 FROM external_identity_provider_clients a
           JOIN oauth_clients c ON c.id=a.client_pk AND c.realm_id=a.realm_id
           JOIN external_identity_providers p ON p.id=a.provider_id AND p.realm_id=a.realm_id
           WHERE a.provider_id=$1 AND a.realm_id=$2 AND p.enabled AND p.buyer_managed
             AND c.client_id=$3 AND c.enabled AND c.buyer_deleted_at IS NULL
         )",
    )
    .bind(provider)
    .bind(realm)
    .bind(client_id)
    .fetch_one(&s.pool)
    .await
    .map_err(db_error)?;
    if !allowed {
        return Err((
            StatusCode::FORBIDDEN,
            "connection is not enabled for this application".into(),
        ));
    }
    Ok(())
}
async fn provider(
    s: &AppState,
    realm: Uuid,
    alias: &str,
) -> Result<(Uuid, Uuid, String, String), ApiError> {
    let row=sqlx::query("SELECT p.id,r.tenant_id,p.configuration->>'issuer' issuer,p.configuration->>'client_id' client_id FROM external_identity_providers p JOIN realms r ON r.id=p.realm_id WHERE p.realm_id=$1 AND p.alias=$2 AND p.protocol='oidc' AND p.enabled AND r.enabled")
 .bind(realm).bind(alias).fetch_optional(&s.pool).await.map_err(db_error)?.ok_or((StatusCode::NOT_FOUND,"identity provider unavailable".into()))?;
    Ok((
        row.try_get("id").map_err(db_error)?,
        row.try_get("tenant_id").map_err(db_error)?,
        row.try_get("issuer").map_err(db_error)?,
        row.try_get("client_id").map_err(db_error)?,
    ))
}
pub(crate) async fn start(
    Path((realm, alias)): Path<(Uuid, String)>,
    State(s): State<Shared>,
    Query(q): Query<StartQuery>,
) -> Result<impl IntoResponse, ApiError> {
    if !browser::valid_return(&q.return_to)
        || !q.return_to.starts_with(&format!("/realms/{realm}/"))
    {
        return Err(invalid("invalid OAuth return URL"));
    }
    let (pid, _, issuer, client_id) = provider(&s, realm, &alias).await?;
    enforce_application_assignment(&s, realm, pid, &q.return_to).await?;
    let _secret = secret(&s, realm, pid, &alias).await?;
    let d = discovery(&issuer).await?;
    let callback = callback_url(realm, &alias)?;
    let state = random_b64(32);
    let nonce = random_b64(32);
    let verifier = random_b64(32);
    let binding = random_b64(32);
    sqlx::query("INSERT INTO federation_oidc_transactions(state_hash,realm_id,provider_id,nonce,verifier,return_to,browser_binding) VALUES($1,$2,$3,$4,$5,$6,$7)")
 .bind(Sha256::digest(state.as_bytes()).to_vec()).bind(realm).bind(pid).bind(&nonce).bind(&verifier).bind(&q.return_to)
 .bind(Sha256::digest(binding.as_bytes()).to_vec()).execute(&s.pool).await.map_err(db_error)?;
    let mut u = remote_url(&d.authorization_endpoint)?;
    u.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", &client_id)
        .append_pair("redirect_uri", &callback)
        .append_pair("scope", "openid profile email")
        .append_pair("state", &state)
        .append_pair("nonce", &nonce)
        .append_pair("code_challenge", &sha_b64(&verifier))
        .append_pair("code_challenge_method", "S256");
    let mut response = Redirect::to(u.as_str()).into_response();
    response
        .headers_mut()
        .insert(SET_COOKIE, binding_cookie(realm, &alias, &binding, 300)?);
    Ok(response)
}
pub(crate) async fn callback(
    Path((realm, alias)): Path<(Uuid, String)>,
    State(s): State<Shared>,
    headers: HeaderMap,
    Query(q): Query<CallbackQuery>,
) -> Result<impl IntoResponse, ApiError> {
    if q.error.is_some() {
        return Err((
            StatusCode::UNAUTHORIZED,
            "external authentication rejected".into(),
        ));
    }
    let state = q
        .state
        .as_deref()
        .filter(|v| v.len() > 30 && v.len() < 150)
        .ok_or(invalid("invalid state"))?;
    let code = q
        .code
        .as_deref()
        .filter(|v| !v.is_empty() && v.len() < 4096)
        .ok_or(invalid("invalid code"))?;
    // The state must come back to the browser that started the login (login-CSRF protection).
    let binding = browser::cookie_value(&headers, BINDING_COOKIE)
        .filter(|v| v.len() == 43)
        .ok_or((
            StatusCode::UNAUTHORIZED,
            "login not started in this browser".into(),
        ))?;
    let (pid, tenant, issuer, client_id) = provider(&s, realm, &alias).await?;
    let row=sqlx::query("DELETE FROM federation_oidc_transactions WHERE state_hash=$1 AND realm_id=$2 AND provider_id=$3 AND browser_binding=$4 AND expires_at>now() RETURNING nonce,verifier,return_to")
 .bind(Sha256::digest(state.as_bytes()).to_vec()).bind(realm).bind(pid).bind(Sha256::digest(binding.as_bytes()).to_vec())
 .fetch_optional(&s.pool).await.map_err(db_error)?.ok_or((StatusCode::UNAUTHORIZED,"expired login state".into()))?;
    let nonce: String = row.try_get("nonce").map_err(db_error)?;
    let verifier: String = row.try_get("verifier").map_err(db_error)?;
    let ret: String = row.try_get("return_to").map_err(db_error)?;
    let d = discovery(&issuer).await?;
    let secret = secret(&s, realm, pid, &alias).await?;
    let callback = callback_url(realm, &alias)?;
    let http = client()?;
    let r = http
        .post(&d.token_endpoint)
        .basic_auth(&client_id, Some(secret))
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", callback.as_str()),
            ("code_verifier", verifier.as_str()),
        ])
        .send()
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "token exchange unavailable".into()))?;
    if !r.status().is_success() {
        return Err((
            StatusCode::UNAUTHORIZED,
            "identity provider token exchange failed".into(),
        ));
    }
    let tokens: TokenResponse = bounded_json(r, "token").await?;
    if tokens.id_token.len() > 16384 {
        return Err(invalid("oversized ID token"));
    }
    let resp = http
        .get(&d.jwks_uri)
        .send()
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "JWKS unavailable".into()))?;
    let jwks: Value = bounded_json(resp, "JWKS").await?;
    let h = decode_header(&tokens.id_token).map_err(|_| invalid("malformed ID token"))?;
    if h.alg != Algorithm::RS256 {
        return Err(invalid("unsupported upstream signature algorithm"));
    }
    let kid = h.kid.ok_or(invalid("missing key identifier"))?;
    let k = jwks["keys"]
        .as_array()
        .and_then(|a| {
            a.iter().find(|k| {
                k["kid"].as_str() == Some(&kid)
                    && k["kty"] == "RSA"
                    && k["use"].as_str().is_none_or(|v| v == "sig")
                    && k["alg"].as_str().is_none_or(|v| v == "RS256")
            })
        })
        .ok_or(invalid("verification key not found"))?;
    let n = k["n"].as_str().ok_or(invalid("missing RSA modulus"))?;
    let e = k["e"].as_str().ok_or(invalid("missing RSA exponent"))?;
    let key = DecodingKey::from_rsa_components(n, e).map_err(|_| invalid("invalid RSA key"))?;
    let mut validation = Validation::new(Algorithm::RS256);
    validation.set_issuer(&[issuer.as_str()]);
    validation.set_audience(&[client_id.as_str()]);
    validation.set_required_spec_claims(&["exp", "iat", "iss", "aud", "sub"]);
    validation.leeway = 60;
    let token = decode::<Value>(&tokens.id_token, &key, &validation)
        .map_err(|_| (StatusCode::UNAUTHORIZED, "invalid upstream ID token".into()))?;
    let claims = &token.claims;
    // `iat` is mandatory in OIDC Core 2 but not enforced by jsonwebtoken's required claims.
    let now = chrono::Utc::now().timestamp();
    if claims["iat"].as_i64().is_none_or(|iat| iat > now + 60) {
        return Err((StatusCode::UNAUTHORIZED, "invalid upstream ID token".into()));
    }
    if claims["nonce"].as_str() != Some(nonce.as_str()) {
        return Err((StatusCode::UNAUTHORIZED, "nonce mismatch".into()));
    }
    // OIDC Core 3.1.3.7: with several audiences the token must be authorized for this client.
    let multi_aud = claims["aud"].as_array().is_some_and(|a| a.len() > 1);
    if (multi_aud || !claims["azp"].is_null()) && claims["azp"].as_str() != Some(client_id.as_str())
    {
        return Err((StatusCode::UNAUTHORIZED, "invalid authorized party".into()));
    }
    let sub = claims["sub"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 512)
        .ok_or(invalid("invalid external subject"))?;
    let upstream_sid = claims["sid"].as_str().filter(|s| s.len() <= 512);
    // Explicit link only: do not silently create or merge accounts by email.
    let linked=sqlx::query("SELECT l.user_id FROM external_identity_links l JOIN users u ON u.id=l.user_id AND u.tenant_id=l.tenant_id WHERE l.provider_id=$1 AND l.realm_id=$2 AND l.issuer=$3 AND l.external_sub=$4 AND l.tenant_id=$5 AND u.enabled")
 .bind(pid).bind(realm).bind(&issuer).bind(sub).bind(tenant).fetch_optional(&s.pool).await.map_err(db_error)?;
    let Some(linked) = linked else {
        let (redirect, pending) = crate::first_broker_login::begin(
            &s,
            crate::first_broker_login::Unlinked {
                realm,
                provider: pid,
                tenant,
                protocol: "oidc",
                issuer: &issuer,
                subject: sub,
                username: claims["preferred_username"].as_str(),
                email: claims["email"].as_str(),
                first_name: claims["given_name"].as_str(),
                last_name: claims["family_name"].as_str(),
                session_data: serde_json::json!({ "id_token": tokens.id_token, "sid": upstream_sid }),
                return_to: &ret,
            },
        )
        .await?;
        let mut response = redirect.into_response();
        response.headers_mut().insert(SET_COOKIE, pending);
        response
            .headers_mut()
            .append(SET_COOKIE, binding_cookie(realm, &alias, "", 0)?);
        return Ok(response);
    };
    let user: Uuid = linked.try_get("user_id").map_err(db_error)?;
    let auth_version = current_auth_version(&s.pool, tenant, user).await?;
    let session = issue_session(
        &s,
        tenant,
        user,
        &assurance::Assurance {
            amr: vec!["federated".into()],
            acr: "urn:identity:loa:1".into(),
        },
        auth_version,
    )
    .await?;
    sqlx::query("INSERT INTO federation_oidc_sessions(session_hash,realm_id,provider_id,tenant_id,user_id,id_token,upstream_sid) VALUES($1,$2,$3,$4,$5,$6,$7)")
 .bind(Sha256::digest(session.as_bytes()).to_vec()).bind(realm).bind(pid).bind(tenant).bind(user).bind(&tokens.id_token).bind(upstream_sid)
 .execute(&s.pool).await.map_err(db_error)?;
    let suffix = if browser::secure_cookie() {
        "; Secure"
    } else {
        ""
    };
    let max_age = security_policy::session_lifetime_seconds(&s.pool, tenant).await?;
    let mut response = Redirect::to(&ret).into_response();
    let h = response.headers_mut();
    h.insert(
        SET_COOKIE,
        HeaderValue::from_str(&format!(
            "identity_session={session}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{suffix}"
        ))
        .map_err(|_| invalid("invalid cookie"))?,
    );
    h.append(SET_COOKIE, binding_cookie(realm, &alias, "", 0)?);
    Ok(response)
}

/// RP-initiated broker logout: ends the local session, then sends the browser to the upstream
/// provider's `end_session_endpoint` (OIDC RP-Initiated Logout 1.0) when it advertises one.
pub(crate) async fn logout_start(
    Path((realm, alias)): Path<(Uuid, String)>,
    State(s): State<Shared>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    if !browser::origin_ok(&headers) {
        return Err((StatusCode::FORBIDDEN, "invalid origin".into()));
    }
    let (_, _, hash, _) = browser::browser_identity(&s, &headers).await?;
    let (pid, _, issuer, client_id) = provider(&s, realm, &alias).await?;
    let row = sqlx::query(
        "DELETE FROM user_sessions ss USING federation_oidc_sessions f WHERE ss.token_hash=$1 AND f.session_hash=ss.token_hash AND f.realm_id=$2 AND f.provider_id=$3 RETURNING f.id_token",
    )
    .bind(&hash)
    .bind(realm)
    .bind(pid)
    .fetch_optional(&s.pool)
    .await
    .map_err(db_error)?
    .ok_or((
        StatusCode::FORBIDDEN,
        "session was not established through this provider".into(),
    ))?;
    let id_token: String = row.try_get("id_token").map_err(db_error)?;
    let secure = if browser::secure_cookie() {
        "; Secure"
    } else {
        ""
    };
    let cleared = HeaderValue::from_str(&format!(
        "identity_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}"
    ))
    .map_err(|_| invalid("cookie"))?;
    // Local sign-out is already committed; upstream propagation is best effort.
    let end_session = discovery(&issuer)
        .await
        .ok()
        .and_then(|d| d.end_session_endpoint)
        .and_then(|u| remote_url(&u).ok());
    let target = match end_session {
        Some(mut u) => {
            let state = random_b64(32);
            sqlx::query("INSERT INTO federation_oidc_logout_transactions(state_hash,realm_id,provider_id) VALUES($1,$2,$3)")
                .bind(Sha256::digest(state.as_bytes()).to_vec()).bind(realm).bind(pid)
                .execute(&s.pool).await.map_err(db_error)?;
            u.query_pairs_mut()
                .append_pair("id_token_hint", &id_token)
                .append_pair("client_id", &client_id)
                .append_pair(
                    "post_logout_redirect_uri",
                    &format!(
                        "{}/realms/{realm}/broker/{alias}/logout/callback",
                        browser_base()?
                    ),
                )
                .append_pair("state", &state);
            u.to_string()
        }
        None => "/browser/login".into(),
    };
    let mut response = Redirect::to(&target).into_response();
    response.headers_mut().insert(SET_COOKIE, cleared);
    Ok(response)
}

#[derive(Deserialize)]
pub(crate) struct LogoutCallbackQuery {
    state: Option<String>,
}
pub(crate) async fn logout_callback(
    Path((realm, alias)): Path<(Uuid, String)>,
    State(s): State<Shared>,
    Query(q): Query<LogoutCallbackQuery>,
) -> Result<Redirect, ApiError> {
    let state = q
        .state
        .filter(|v| v.len() == 43)
        .ok_or(invalid("invalid state"))?;
    let (pid, ..) = provider(&s, realm, &alias).await?;
    sqlx::query("DELETE FROM federation_oidc_logout_transactions WHERE state_hash=$1 AND realm_id=$2 AND provider_id=$3 AND expires_at>now() RETURNING state_hash")
        .bind(Sha256::digest(state.as_bytes()).to_vec()).bind(realm).bind(pid)
        .fetch_optional(&s.pool).await.map_err(db_error)?
        .ok_or(invalid("unknown or expired logout state"))?;
    Ok(Redirect::to("/browser/login"))
}

#[derive(Deserialize)]
pub(crate) struct LinkExternal {
    realm_id: Uuid,
    alias: String,
    tenant_id: Uuid,
    user_id: Uuid,
    issuer: String,
    external_sub: String,
}
pub(crate) async fn link(
    State(s): State<Shared>,
    Json(q): Json<LinkExternal>,
) -> Result<StatusCode, ApiError> {
    if q.external_sub.is_empty() || q.external_sub.len() > 512 {
        return Err(invalid("invalid external subject"));
    }
    // OIDC providers are keyed by `issuer`, SAML providers by the IdP entity ID.
    let row = sqlx::query("SELECT p.id,r.tenant_id,CASE p.protocol WHEN 'oidc' THEN p.configuration->>'issuer' ELSE p.configuration->>'idp_entity_id' END AS issuer FROM external_identity_providers p JOIN realms r ON r.id=p.realm_id WHERE p.realm_id=$1 AND p.alias=$2 AND p.protocol IN ('oidc','saml') AND p.enabled AND r.enabled")
        .bind(q.realm_id).bind(&q.alias).fetch_optional(&s.pool).await.map_err(db_error)?
        .ok_or((StatusCode::NOT_FOUND, "identity provider unavailable".into()))?;
    let pid: Uuid = row.try_get("id").map_err(db_error)?;
    let tenant: Uuid = row.try_get("tenant_id").map_err(db_error)?;
    let issuer: Option<String> = row.try_get("issuer").map_err(db_error)?;
    let issuer = issuer.ok_or(invalid("provider issuer not configured"))?;
    if tenant != q.tenant_id || issuer != q.issuer {
        return Err(invalid("realm or issuer mismatch"));
    }
    sqlx::query("INSERT INTO external_identity_links(realm_id,provider_id,issuer,external_sub,tenant_id,user_id) SELECT $1,$2,$3,$4,$5,u.id FROM users u WHERE u.id=$6 AND u.tenant_id=$5 AND u.enabled")
 .bind(q.realm_id).bind(pid).bind(issuer).bind(q.external_sub).bind(tenant).bind(q.user_id).execute(&s.pool).await.map_err(db_error)?;
    Ok(StatusCode::CREATED)
}
