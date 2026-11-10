//! RFC 8628 device approval. Off by default; all grants bind to a live browser session.
use crate::*;
use axum::{
    extract::{Form, Query},
    response::{Html, IntoResponse, Redirect, Response},
};
use serde_json::json;

fn error(code: &'static str) -> ApiError {
    (StatusCode::BAD_REQUEST, code.into())
}
fn normalize(code: &str) -> Option<String> {
    let raw = code.replace('-', "").to_ascii_uppercase();
    (code.len() <= 14 && raw.len() == 12 && raw.bytes().all(|b| b.is_ascii_hexdigit()))
        .then_some(raw)
}
pub(super) fn valid_return(uri: &str) -> bool {
    let (path, query) = uri.split_once('?').unwrap_or((uri, ""));
    let p: Vec<_> = path.split('/').collect();
    if p.len() != 4 || p[1] != "realms" || Uuid::parse_str(p[2]).is_err() || p[3] != "device" {
        return false;
    }
    if query.is_empty() {
        return true;
    }
    let Ok(pairs) = serde_urlencoded::from_str::<Vec<(String, String)>>(query) else {
        return false;
    };
    pairs.len() == 1
        && ((pairs[0].0 == "user_code" && normalize(&pairs[0].1).is_some())
            || (pairs[0].0 == "ciba_request" && Uuid::parse_str(&pairs[0].1).is_ok()))
}
pub(super) async fn client(
    s: &AppState,
    realm: Uuid,
    id: &str,
    headers: &HeaderMap,
    secret: Option<&str>,
    ciba: bool,
) -> Result<sqlx::postgres::PgRow, ApiError> {
    let row = sqlx::query("SELECT c.id,c.client_type,c.secret_hash,c.device_authorization_enabled,c.ciba_enabled,r.tenant_id FROM oauth_clients c JOIN realms r ON r.id=c.realm_id WHERE r.id=$1 AND c.client_id=$2 AND c.enabled AND r.enabled")
        .bind(realm).bind(id).fetch_optional(&s.pool).await.map_err(db_error)?.ok_or(error("invalid_client"))?;
    oauth::verify_client(
        &row,
        oauth::client_auth_secret(headers, id, secret)?.as_deref(),
    )?;
    if ciba && row.try_get::<String, _>("client_type").map_err(db_error)? != "confidential" {
        return Err(error("unauthorized_client"));
    }
    if !row
        .try_get::<bool, _>(if ciba {
            "ciba_enabled"
        } else {
            "device_authorization_enabled"
        })
        .map_err(db_error)?
    {
        return Err(error("unauthorized_client"));
    }
    Ok(row)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Start {
    client_id: String,
    client_secret: Option<String>,
    scope: Option<String>,
}
pub(super) async fn start(
    Path(realm): Path<Uuid>,
    State(s): State<Shared>,
    headers: HeaderMap,
    Form(q): Form<Start>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let row = client(
        &s,
        realm,
        &q.client_id,
        &headers,
        q.client_secret.as_deref(),
        false,
    )
    .await?;
    let pk: Uuid = row.try_get("id").map_err(db_error)?;
    let scope = q.scope.as_deref().unwrap_or("openid");
    if !oauth::scope_ok(scope) {
        return Err(error("invalid_scope"));
    }
    client_scopes::validate_requested(&s.pool, realm, pk, scope).await?;
    let device = oauth::opaque();
    // 48 random bits; code lookup requires an authenticated, throttled browser.
    let raw = Uuid::new_v4().simple().to_string()[..12].to_ascii_uppercase();
    let user_code = format!("{}-{}-{}", &raw[..4], &raw[4..8], &raw[8..]);
    sqlx::query("INSERT INTO oauth_device_requests(device_hash,user_code_hash,realm_id,client_pk,requested_scope) VALUES($1,$2,$3,$4,$5)")
        .bind(oauth::digest(&device)).bind(oauth::digest(&raw)).bind(realm).bind(pk).bind(scope).execute(&s.pool).await.map_err(db_error)?;
    let uri = format!("{}/device", s.oidc.issuer(realm));
    Ok(Json(
        json!({"device_code":device,"user_code":user_code,"verification_uri":uri,"verification_uri_complete":format!("{uri}?user_code={user_code}"),"expires_in":600,"interval":5}),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct PageQuery {
    user_code: Option<String>,
    ciba_request: Option<Uuid>,
}

pub(super) fn html(body: String) -> Response {
    let mut r = Html(format!("<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><meta name='referrer' content='origin'><title>Authorize a device</title></head><body><main>{body}</main></body></html>")).into_response();
    r.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    for (name, value) in [
        (
            "content-security-policy",
            "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        ),
        ("x-frame-options", "DENY"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "origin"),
    ] {
        r.headers_mut()
            .insert(name, axum::http::HeaderValue::from_static(value));
    }
    r
}

pub(super) async fn page(
    Path(realm): Path<Uuid>,
    State(s): State<Shared>,
    headers: HeaderMap,
    Query(q): Query<PageQuery>,
) -> Result<Response, ApiError> {
    let code = match q.user_code.as_deref() {
        None => None,
        Some(v) => Some(normalize(v).ok_or(error("invalid_request"))?),
    };
    if code.is_some() && q.ciba_request.is_some() {
        return Err(error("invalid_request"));
    }
    let return_to = if let Some(id) = q.ciba_request {
        format!("/realms/{realm}/device?ciba_request={id}")
    } else {
        match &code {
            Some(c) => format!("/realms/{realm}/device?user_code={c}"),
            None => format!("/realms/{realm}/device"),
        }
    };
    let (tenant, user, session, _) = match browser::browser_identity(&s, &headers).await {
        Ok(v) if !headers.contains_key(AUTHORIZATION) => v,
        _ => {
            return Ok(Redirect::to(&format!(
                "/browser/login?return_to={}",
                urlencoding::encode(&return_to)
            ))
            .into_response());
        }
    };
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM realms WHERE id=$1 AND tenant_id=$2 AND enabled)",
    )
    .bind(realm)
    .bind(tenant)
    .fetch_one(&s.pool)
    .await
    .map_err(db_error)?;
    if !exists {
        return Err((StatusCode::FORBIDDEN, "realm mismatch".into()));
    }
    match flows::gate(
        &s.pool,
        realm,
        tenant,
        user,
        &session_acr(&s, &session).await?,
    )
    .await?
    {
        flows::Gate::Open => {}
        flows::Gate::StepUp => {
            return Ok(Redirect::to(&flows::step_up_url(&return_to)).into_response());
        }
        flows::Gate::Actions(_) => return Ok(flows::actions_redirect(&return_to).into_response()),
    }
    if code.is_none() && q.ciba_request.is_none() {
        return Ok(html(format!(
            "<h1>Connect your device</h1><p>Enter the code shown on the device you are using.</p><form method='get' action='/realms/{realm}/device'><label for='code'>Device code</label><input id='code' name='user_code' required maxlength='14' autocomplete='off' aria-describedby='code-help'><p id='code-help'>For example, ABCD-1234-EF56. Only enter a code from your own device.</p><button type='submit'>Continue</button></form>"
        )));
    };
    let attempts: i32 = sqlx::query_scalar("INSERT INTO oauth_device_lookup_limits(realm_id,session_hash) VALUES($1,$2) ON CONFLICT(realm_id,session_hash) DO UPDATE SET window_start=CASE WHEN oauth_device_lookup_limits.window_start<now()-interval '1 minute' THEN now() ELSE oauth_device_lookup_limits.window_start END, attempts=CASE WHEN oauth_device_lookup_limits.window_start<now()-interval '1 minute' THEN 1 ELSE LEAST(oauth_device_lookup_limits.attempts+1,11) END RETURNING attempts")
        .bind(realm).bind(&session).fetch_one(&s.pool).await.map_err(db_error)?;
    if attempts > 10 {
        return Err((
            StatusCode::TOO_MANY_REQUESTS,
            "Too many device code attempts. Try again in a minute.".into(),
        ));
    }
    if q.ciba_request.is_some() && !ciba::password_session(&s, &session).await? {
        return Err((
            StatusCode::FORBIDDEN,
            "Sign in with password and TOTP before approving a backchannel request.".into(),
        ));
    }
    if q.ciba_request.is_some() && !ciba::assurance(&s, &session).await? {
        return Ok(Redirect::to(&flows::step_up_url(&return_to)).into_response());
    }
    let code = code.unwrap_or_default();
    let row=sqlx::query("SELECT d.kind,d.binding_message,d.device_hash,d.requested_scope,d.client_pk,c.client_id FROM oauth_device_requests d JOIN oauth_clients c ON c.id=d.client_pk AND c.realm_id=d.realm_id WHERE d.realm_id=$2 AND d.status='pending' AND d.expires_at>now() AND c.enabled AND ((d.kind='device' AND d.user_code_hash=$1 AND $3::uuid IS NULL AND c.device_authorization_enabled) OR (d.kind='ciba' AND d.request_id=$3 AND d.target_user_id=$4 AND c.ciba_enabled))")
        .bind(oauth::digest(&code)).bind(realm).bind(q.ciba_request).bind(user).fetch_optional(&s.pool).await.map_err(db_error)?
        .ok_or((StatusCode::BAD_REQUEST,"Device code is invalid, expired or already used.".into()))?;
    let pk: Uuid = row.try_get("client_pk").map_err(db_error)?;
    let prepared = client_scopes::prepare(
        &s.pool,
        realm,
        pk,
        tenant,
        user,
        &row.try_get::<String, _>("requested_scope")
            .map_err(db_error)?,
    )
    .await?;
    let csrf = oauth::opaque();
    sqlx::query("INSERT INTO oauth_device_forms(token_hash,device_hash,session_hash,displayed_scope) VALUES($1,$2,$3,$4)")
        .bind(oauth::digest(&csrf)).bind(row.try_get::<Vec<u8>,_>("device_hash").map_err(db_error)?).bind(&session).bind(&prepared.scope).execute(&s.pool).await.map_err(db_error)?;
    let code = if q.ciba_request.is_some() {
        row.try_get::<String, _>("binding_message")
            .map_err(db_error)?
    } else {
        code
    };
    let description = if q.ciba_request.is_some() {
        "matches the binding message on the requesting device"
    } else {
        "matches the code on your device"
    };
    let approve_label = if q.ciba_request.is_some() {
        "Approve sign-in"
    } else {
        "Approve device"
    };
    Ok(html(format!(
        "<h1>Authorize {}</h1><p>Check that <strong>{}</strong> {description}.</p><p>Requested scope: {}</p><p>Approve only if you started this request. Someone asking you to approve their code could gain access to your account.</p><form method='post' action='/realms/{realm}/device'><input type='hidden' name='csrf' value='{}'><button name='decision' value='approve'>{approve_label}</button><button name='decision' value='deny'>Deny</button></form>",
        browser::esc(&row.try_get::<String, _>("client_id").map_err(db_error)?),
        browser::esc(&code),
        browser::esc(&prepared.scope),
        browser::esc(&csrf)
    )))
}

async fn session_acr(s: &AppState, hash: &[u8]) -> Result<String, ApiError> {
    sqlx::query_scalar("SELECT acr FROM user_sessions WHERE token_hash=$1 AND expires_at>now()")
        .bind(hash)
        .fetch_optional(&s.pool)
        .await
        .map_err(db_error)?
        .ok_or(error("login_required"))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Decision {
    csrf: String,
    decision: String,
}
pub(super) async fn decision(
    Path(realm): Path<Uuid>,
    State(s): State<Shared>,
    headers: HeaderMap,
    Form(q): Form<Decision>,
) -> Result<Response, ApiError> {
    if !browser::origin_ok(&headers)
        || headers.contains_key(AUTHORIZATION)
        || q.csrf.len() != 96
        || !matches!(q.decision.as_str(), "approve" | "deny")
    {
        return Err((StatusCode::FORBIDDEN, "invalid device decision".into()));
    }
    let (tenant, user, session, _) = browser::browser_identity(&s, &headers).await?;
    let mut tx = s.pool.begin().await.map_err(db_error)?;
    let row=sqlx::query("SELECT d.kind,d.target_user_id,d.device_hash,d.client_pk,d.requested_scope,f.displayed_scope FROM oauth_device_forms f JOIN oauth_device_requests d ON d.device_hash=f.device_hash JOIN oauth_clients c ON c.id=d.client_pk AND c.realm_id=d.realm_id JOIN realms r ON r.id=d.realm_id WHERE f.token_hash=$1 AND f.session_hash=$2 AND f.expires_at>now() AND d.realm_id=$3 AND r.tenant_id=$4 AND r.enabled AND c.enabled AND ((d.kind='device' AND c.device_authorization_enabled) OR (d.kind='ciba' AND c.ciba_enabled AND d.target_user_id=$5)) AND d.status='pending' AND d.expires_at>now() FOR UPDATE OF d,f")
        .bind(oauth::digest(&q.csrf)).bind(&session).bind(realm).bind(tenant).bind(user).fetch_optional(&mut *tx).await.map_err(db_error)?.ok_or((StatusCode::FORBIDDEN,"device decision expired".into()))?;
    if flows::gate(
        &s.pool,
        realm,
        tenant,
        user,
        &session_acr(&s, &session).await?,
    )
    .await?
        != flows::Gate::Open
    {
        return Err(error("interaction_required"));
    }
    if row.try_get::<String, _>("kind").map_err(db_error)? == "ciba"
        && !ciba::assurance(&s, &session).await?
    {
        return Err(error("interaction_required"));
    }
    let scope: String = row.try_get("displayed_scope").map_err(db_error)?;
    if q.decision == "approve" {
        let current = client_scopes::prepare(
            &s.pool,
            realm,
            row.try_get("client_pk").map_err(db_error)?,
            tenant,
            user,
            &row.try_get::<String, _>("requested_scope")
                .map_err(db_error)?,
        )
        .await?;
        if current.scope != scope {
            return Err(error("invalid_scope"));
        }
    }
    sqlx::query("UPDATE oauth_device_requests SET status=$2,session_hash=$3,granted_scope=$4 WHERE device_hash=$1")
        .bind(row.try_get::<Vec<u8>,_>("device_hash").map_err(db_error)?).bind(if q.decision=="approve" {"approved"} else {"denied"}).bind(&session).bind(scope).execute(&mut *tx).await.map_err(db_error)?;
    sqlx::query("DELETE FROM oauth_device_forms WHERE device_hash=$1")
        .bind(row.try_get::<Vec<u8>, _>("device_hash").map_err(db_error)?)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(html(if q.decision=="approve" {"<h1>Device approved</h1><p>Return to your device to continue. You can close this page.</p>"} else {"<h1>Device denied</h1><p>No access was granted. You can close this page.</p>"}.into()))
}

pub(super) async fn token(
    s: &AppState,
    realm: Uuid,
    headers: &HeaderMap,
    id: &str,
    secret: Option<&str>,
    code: Option<&str>,
    ciba: bool,
) -> Result<Json<oauth::TokenResponse>, ApiError> {
    let client = client(s, realm, id, headers, secret, ciba).await?;
    let proof = dpop::check(s, realm, headers, "POST", "token", None).await?;
    let pk: Uuid = client.try_get("id").map_err(db_error)?;
    let tenant: Uuid = client.try_get("tenant_id").map_err(db_error)?;
    let code = code
        .filter(|c| c.len() == 96)
        .ok_or(error("invalid_grant"))?;
    let hash = oauth::digest(code);
    let mut tx = s.pool.begin().await.map_err(db_error)?;
    let row=sqlx::query("SELECT target_user_id,status,expires_at<=now() AS expired,last_polled_at IS NOT NULL AND last_polled_at+interval_seconds*interval '1 second'>now() AS fast,session_hash,granted_scope,requested_scope FROM oauth_device_requests WHERE device_hash=$1 AND realm_id=$2 AND client_pk=$3 AND kind=$4 FOR UPDATE")
        .bind(&hash).bind(realm).bind(pk).bind(if ciba {"ciba"} else {"device"}).fetch_optional(&mut *tx).await.map_err(db_error)?.ok_or(error("invalid_grant"))?;
    if row.try_get::<bool, _>("expired").map_err(db_error)? {
        return Err(error("expired_token"));
    }
    let status: String = row.try_get("status").map_err(db_error)?;
    if status == "consumed" {
        return Err(error("invalid_grant"));
    }
    if status == "denied" {
        return Err(error("access_denied"));
    }
    if row.try_get::<bool, _>("fast").map_err(db_error)? {
        sqlx::query("UPDATE oauth_device_requests SET interval_seconds=LEAST(interval_seconds+5,600),last_polled_at=now() WHERE device_hash=$1").bind(&hash).execute(&mut *tx).await.map_err(db_error)?;
        tx.commit().await.map_err(db_error)?;
        return Err(error("slow_down"));
    }
    sqlx::query("UPDATE oauth_device_requests SET last_polled_at=now() WHERE device_hash=$1")
        .bind(&hash)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    if status == "pending" {
        tx.commit().await.map_err(db_error)?;
        return Err(error("authorization_pending"));
    }
    let session: Vec<u8> = row.try_get("session_hash").map_err(db_error)?;
    let info=sqlx::query("SELECT ss.user_id,ss.amr,ss.acr,floor(extract(epoch FROM ss.created_at))::bigint AS auth_time FROM user_sessions ss JOIN users u ON u.id=ss.user_id AND u.tenant_id=ss.tenant_id WHERE ss.token_hash=$1 AND ss.tenant_id=$2 AND ss.expires_at>now() AND u.enabled")
        .bind(&session).bind(tenant).fetch_optional(&mut *tx).await.map_err(db_error)?.ok_or(error("invalid_grant"))?;
    let user: Uuid = info.try_get("user_id").map_err(db_error)?;
    if ciba
        && (row
            .try_get::<Option<Uuid>, _>("target_user_id")
            .map_err(db_error)?
            != Some(user)
            || !crate::ciba::assurance(s, &session).await?)
    {
        return Err(error("invalid_grant"));
    }
    let acr: String = info.try_get("acr").map_err(db_error)?;
    if flows::gate(&s.pool, realm, tenant, user, &acr).await? != flows::Gate::Open {
        return Err(error("invalid_grant"));
    }
    let scope: String = row.try_get("granted_scope").map_err(db_error)?;
    let current = client_scopes::prepare(
        &s.pool,
        realm,
        pk,
        tenant,
        user,
        &row.try_get::<String, _>("requested_scope")
            .map_err(db_error)?,
    )
    .await?;
    if current.scope != scope {
        return Err(error("invalid_grant"));
    }
    let event = serde_json::json!({
        "user": hooks::user_summary(&s.pool, tenant, user).await?,
        "client": { "client_id": id },
        "grant_type": if ciba { "urn:openid:params:grant-type:ciba" } else { "urn:ietf:params:oauth:grant-type:device_code" },
        "scope": scope,
        "authentication": { "amr": info.try_get::<serde_json::Value, _>("amr").map_err(db_error)?, "acr": acr },
    });
    let Some(hook_claims) = hooks::decide(
        s,
        tenant,
        realm,
        hooks::Trigger::PostLogin,
        Some(user),
        event,
    )
    .await?
    else {
        sqlx::query("UPDATE oauth_device_requests SET status='denied' WHERE device_hash=$1")
            .bind(&hash)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
        tx.commit().await.map_err(db_error)?;
        return Err(error("access_denied"));
    };
    let mut response = oauth::issue(
        &mut tx,
        oauth::TokenGrant {
            realm,
            client: pk,
            tenant,
            user,
            scope: scope.clone(),
            family: Uuid::new_v4(),
            session_hash: &session,
            dpop_jkt: proof.as_deref(),
            hook_claims: &hook_claims,
        },
    )
    .await?;
    let mut extra = client_scopes::claims(&s.pool, realm, pk, tenant, user, &scope, true).await?;
    extra.extend(hook_claims);
    let amr: Vec<String> = serde_json::from_value(info.try_get("amr").map_err(db_error)?)
        .map_err(|_| error("invalid_grant"))?;
    response.id_token = Some(
        oidc::id_token(
            &s.pool,
            &s.oidc,
            realm,
            oidc::IdentityClaims {
                user,
                client: id,
                nonce: None,
                auth_time: info.try_get::<i64, _>("auth_time").map_err(db_error)? as u64,
                amr: &amr,
                acr: &acr,
                session_hash: &session,
            },
            &extra,
        )
        .await?,
    );
    sqlx::query("UPDATE oauth_device_requests SET status='consumed' WHERE device_hash=$1")
        .bind(hash)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(Json(response))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn code_and_return_boundaries() {
        assert_eq!(normalize("abcd-1234-EF56").as_deref(), Some("ABCD1234EF56"));
        assert!(normalize("https://evil").is_none());
        let base = "/realms/00000000-0000-0000-0000-000000000000/device";
        assert!(valid_return(base));
        assert!(valid_return(&format!("{base}?user_code=ABCD-1234-EF56")));
        assert!(!valid_return(&format!(
            "{base}?user_code=ABCD-1234-EF56&next=//evil"
        )));
        assert!(!valid_return(&format!("{base}/evil")));
        assert!(!valid_return("//evil/device"));
    }
}
