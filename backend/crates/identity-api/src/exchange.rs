//! Owner-approved, one-hop, same-realm exchange. No impersonation or external tokens.
use crate::*;
#[derive(Deserialize)]
pub(super) struct Permission {
    source_client: Uuid,
    target_client: Uuid,
}
pub(super) async fn allow(
    Path(realm): Path<Uuid>,
    State(s): State<Shared>,
    Json(q): Json<Permission>,
) -> Result<StatusCode, ApiError> {
    let found:i64=sqlx::query_scalar("SELECT count(*) FROM oauth_clients WHERE realm_id=$1 AND id=ANY($2) AND client_type='confidential' AND enabled")
        .bind(realm).bind(vec![q.source_client,q.target_client]).fetch_one(&s.pool).await.map_err(db_error)?;
    if found != 2 {
        return Err(invalid(
            "exchange requires two distinct confidential clients in this realm",
        ));
    }
    sqlx::query("INSERT INTO oauth_exchange_permissions(realm_id,source_client,target_client) VALUES($1,$2,$3)").bind(realm).bind(q.source_client).bind(q.target_client).execute(&s.pool).await.map_err(db_error)?;
    Ok(StatusCode::CREATED)
}
pub(super) async fn disallow(
    Path((realm, source, target)): Path<(Uuid, Uuid, Uuid)>,
    State(s): State<Shared>,
) -> Result<StatusCode, ApiError> {
    sqlx::query("DELETE FROM oauth_exchange_permissions WHERE realm_id=$1 AND source_client=$2 AND target_client=$3").bind(realm).bind(source).bind(target).execute(&s.pool).await.map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}
fn error(v: &'static str) -> ApiError {
    (StatusCode::BAD_REQUEST, v.into())
}
pub(super) async fn token(
    s: &AppState,
    realm: Uuid,
    headers: &HeaderMap,
    q: &oauth::TokenRequest,
) -> Result<Json<oauth::TokenResponse>, ApiError> {
    if q.subject_token_type.as_deref() != Some("urn:ietf:params:oauth:token-type:access_token")
        || q.requested_token_type
            .as_deref()
            .is_some_and(|v| v != "urn:ietf:params:oauth:token-type:access_token")
        || q.actor_token.is_some()
        || q.actor_token_type.is_some()
        || q.requested_subject.is_some()
        || q.resource.is_some()
    {
        return Err(error("invalid_request"));
    }
    let client=sqlx::query("SELECT c.id,c.client_type,c.secret_hash,c.jwks,r.tenant_id FROM oauth_clients c JOIN realms r ON r.id=c.realm_id WHERE r.id=$1 AND c.client_id=$2 AND c.enabled AND r.enabled AND c.client_type='confidential'")
        .bind(realm).bind(&q.client_id).fetch_optional(&s.pool).await.map_err(db_error)?.ok_or(error("invalid_client"))?;
    oauth::authenticate_client(
        s,
        realm,
        &client,
        headers,
        &q.client_id,
        oauth::ClientAuth {
            secret: q.client_secret.as_deref(),
            assertion_type: q.client_assertion_type.as_deref(),
            assertion: q.client_assertion.as_deref(),
        },
    )
    .await?;
    let proof = dpop::check(s, realm, headers, "POST", "token", None).await?;
    let mut tx = s.pool.begin().await.map_err(db_error)?;
    let source: Uuid = client.try_get("id").map_err(db_error)?;
    let tenant: Uuid = client.try_get("tenant_id").map_err(db_error)?;
    let audience = q.audience.as_deref().ok_or(error("invalid_target"))?;
    let (target,target_third_party):(Uuid,bool)=sqlx::query_as("SELECT c.id,c.third_party FROM oauth_clients c JOIN oauth_exchange_permissions p ON p.realm_id=c.realm_id AND p.target_client=c.id WHERE c.realm_id=$1 AND c.client_id=$2 AND p.source_client=$3 AND c.enabled AND c.client_type='confidential'")
        .bind(realm).bind(audience).bind(source).fetch_optional(&mut *tx).await.map_err(db_error)?.ok_or(error("invalid_target"))?;
    let subject = q
        .subject_token
        .as_deref()
        .filter(|v| v.len() == 96)
        .ok_or(error("invalid_grant"))?;
    let parent = oauth::digest(subject);
    let row=sqlx::query("SELECT t.user_id,t.scope,t.session_hash,t.dpop_jkt,t.expires_at,ss.acr FROM oauth_tokens t JOIN users u ON u.id=t.user_id AND u.tenant_id=t.tenant_id AND u.realm_id=t.realm_id AND u.enabled JOIN user_sessions ss ON ss.token_hash=t.session_hash AND ss.tenant_id=t.tenant_id AND ss.user_id=t.user_id AND ss.realm_id=t.realm_id AND ss.expires_at>now() WHERE t.token_hash=$1 AND t.realm_id=$2 AND t.client_pk=$3 AND t.tenant_id=$4 AND t.kind='access' AND t.revoked_at IS NULL AND t.consumed_at IS NULL AND t.expires_at>now() AND t.parent_token_hash IS NULL FOR UPDATE OF t")
        .bind(&parent).bind(realm).bind(source).bind(tenant).fetch_optional(&mut *tx).await.map_err(db_error)?.ok_or(error("invalid_grant"))?;
    dpop::require(
        row.try_get::<Option<String>, _>("dpop_jkt")
            .map_err(db_error)?
            .as_deref(),
        proof.as_deref(),
    )?;
    let used: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM oauth_tokens WHERE parent_token_hash=$1 AND client_pk=$2)",
    )
    .bind(&parent)
    .bind(target)
    .fetch_one(&mut *tx)
    .await
    .map_err(db_error)?;
    if used {
        return Err(error("invalid_grant"));
    }
    let user: Uuid = row.try_get("user_id").map_err(db_error)?;
    let acr: String = row.try_get("acr").map_err(db_error)?;
    if flows::gate(&s.pool, realm, tenant, user, &acr).await? != flows::Gate::Open {
        return Err(error("invalid_grant"));
    }
    let original: String = row.try_get("scope").map_err(db_error)?;
    let requested = q.scope.as_deref().unwrap_or(&original);
    if !oauth::scope_ok(requested)
        || requested
            .split_ascii_whitespace()
            .any(|v| !original.split_ascii_whitespace().any(|s| s == v))
    {
        return Err(error("invalid_scope"));
    }
    let names:Vec<String>=sqlx::query_scalar("SELECT s.name FROM client_scope_assignments a JOIN client_scopes s ON s.id=a.scope_id AND s.tenant_id=a.tenant_id WHERE a.client_pk=$1 AND a.realm_id=$2").bind(target).bind(realm).fetch_all(&mut *tx).await.map_err(db_error)?;
    let wanted: Vec<_> = requested
        .split_ascii_whitespace()
        .filter(|v| {
            if names.is_empty() {
                *v == "openid"
            } else {
                names.iter().any(|n| n == v)
            }
        })
        .collect();
    if !wanted.contains(&"openid") {
        return Err(error("invalid_scope"));
    }
    let current =
        client_scopes::prepare(&s.pool, realm, target, tenant, user, &wanted.join(" ")).await?;
    let scope = current
        .scope
        .split_ascii_whitespace()
        .filter(|v| wanted.contains(v))
        .collect::<Vec<_>>()
        .join(" ");
    let expires: chrono::DateTime<chrono::Utc> = row.try_get("expires_at").map_err(db_error)?;
    let lifetime = (expires - chrono::Utc::now())
        .num_seconds()
        .min(oauth::token_lifetimes(target_third_party).0);
    if lifetime < 1 {
        return Err(error("invalid_grant"));
    }
    let event = serde_json::json!({
        "user": hooks::user_summary(&s.pool, tenant, user).await?,
        "client": { "client_id": q.client_id },
        "audience": audience,
        "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
        "scope": scope,
    });
    let hook_claims = hooks::decide(
        s,
        tenant,
        realm,
        hooks::Trigger::CredentialsExchange,
        Some(user),
        event,
    )
    .await?
    .ok_or(error("invalid_grant"))?;
    let access = oauth::opaque();
    let session: Vec<u8> = row.try_get("session_hash").map_err(db_error)?;
    sqlx::query("INSERT INTO oauth_tokens(token_hash,family_id,realm_id,client_pk,tenant_id,user_id,kind,scope,expires_at,session_hash,dpop_jkt,parent_token_hash,hook_claims) VALUES($1,$2,$3,$4,$5,$6,'access',$7,LEAST($8,now()+make_interval(secs=>$12)),$9,$10,$11,$13)")
        .bind(oauth::digest(&access)).bind(Uuid::new_v4()).bind(realm).bind(target).bind(tenant).bind(user).bind(&scope).bind(expires).bind(session).bind(proof.as_deref()).bind(parent).bind(lifetime as f64).bind(serde_json::Value::Object(hook_claims)).execute(&mut *tx).await.map_err(db_error)?;
    crate::audit_user(
        &mut tx,
        tenant,
        user,
        "token.issued",
        user,
        serde_json::json!({ "realm_id": realm, "client_pk": target, "scope": scope.clone() }),
    )
    .await?;
    tx.commit().await.map_err(db_error)?;
    Ok(Json(oauth::TokenResponse {
        access_token: access,
        token_type: if proof.is_some() { "DPoP" } else { "Bearer" },
        expires_in: lifetime as u64,
        refresh_token: None,
        scope,
        id_token: None,
        issued_token_type: Some("urn:ietf:params:oauth:token-type:access_token"),
    }))
}
