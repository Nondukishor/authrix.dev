use super::*;
#[derive(Serialize)]
pub(super) struct SessionSummary {
    id: Uuid,
    created_at: String,
    expires_at: String,
    current: bool,
}
use axum::response::IntoResponse;
pub(super) async fn active(
    s: &AppState,
    tenant: Uuid,
    user: Uuid,
    hash: &[u8],
) -> Result<Vec<SessionSummary>, ApiError> {
    let rows=sqlx::query("SELECT id,created_at::text AS created,refresh_expires_at::text AS expires,token_hash FROM user_sessions WHERE tenant_id=$1 AND user_id=$2 AND refresh_expires_at>now() ORDER BY created_at DESC LIMIT 100")
 .bind(tenant).bind(user).fetch_all(&s.pool).await.map_err(db_error)?;
    rows.into_iter()
        .map(|r| {
            Ok(SessionSummary {
                id: r.try_get("id").map_err(db_error)?,
                created_at: r.try_get("created").map_err(db_error)?,
                expires_at: r.try_get("expires").map_err(db_error)?,
                current: r.try_get::<Vec<u8>, _>("token_hash").map_err(db_error)? == hash,
            })
        })
        .collect()
}
pub(super) async fn list(
    State(s): State<Shared>,
    headers: HeaderMap,
) -> Result<Json<Vec<SessionSummary>>, ApiError> {
    let (tenant, user, hash) = session_identity(&s, &headers).await?;
    Ok(Json(active(&s, tenant, user, &hash).await?))
}
pub(super) async fn revoke(
    State(s): State<Shared>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let (tenant, user, session) = session_identity(&s, &headers).await?;
    crate::impersonation::reject_impersonated(&s, &session).await?;
    sqlx::query("DELETE FROM user_sessions WHERE id=$1 AND tenant_id=$2 AND user_id=$3")
        .bind(id)
        .bind(tenant)
        .bind(user)
        .execute(&s.pool)
        .await
        .map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}
#[derive(Deserialize)]
pub(super) struct LogoutAllQuery {
    #[serde(default)]
    keep_offline: bool,
}
pub(super) async fn logout_all(
    State(s): State<Shared>,
    headers: HeaderMap,
    axum::extract::Query(q): axum::extract::Query<LogoutAllQuery>,
) -> Result<StatusCode, ApiError> {
    let (tenant, user, session) = session_identity(&s, &headers).await?;
    crate::impersonation::reject_impersonated(&s, &session).await?;
    if q.keep_offline {
        // KC-LOGOUT-ALL-SESSIONS-V1: legacy opt-in mode revokes regular sessions and
        // non-offline tokens while preserving active offline_access refresh tokens.
        let mut tx = s.pool.begin().await.map_err(db_error)?;
        sqlx::query(
            "UPDATE oauth_tokens SET revoked_at=now()
             WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL
               AND NOT (kind='refresh' AND (' ' || scope || ' ') LIKE '% offline_access %')",
        )
        .bind(tenant)
        .bind(user)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
        sqlx::query(
            "DELETE FROM user_sessions s
             WHERE s.tenant_id=$1 AND s.user_id=$2
               AND NOT EXISTS(
                 SELECT 1 FROM oauth_tokens t
                 WHERE t.session_hash=s.token_hash
                   AND t.kind='refresh'
                   AND t.revoked_at IS NULL
                   AND t.expires_at>now()
                   AND (' ' || t.scope || ' ') LIKE '% offline_access %'
               )",
        )
        .bind(tenant)
        .bind(user)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
        tx.commit().await.map_err(db_error)?;
    } else {
        sqlx::query("DELETE FROM user_sessions WHERE tenant_id=$1 AND user_id=$2")
            .bind(tenant)
            .bind(user)
            .execute(&s.pool)
            .await
            .map_err(db_error)?;
    }
    Ok(StatusCode::NO_CONTENT)
}
#[derive(Deserialize)]
pub(super) struct LogoutQuery {
    return_to: Option<String>,
}
pub(super) async fn browser_logout(
    State(s): State<Shared>,
    headers: HeaderMap,
    axum::extract::Query(q): axum::extract::Query<LogoutQuery>,
) -> Result<impl axum::response::IntoResponse, ApiError> {
    use axum::{http::header::SET_COOKIE, response::Redirect};
    if !browser::origin_ok(&headers) {
        return Err((StatusCode::FORBIDDEN, "invalid origin".into()));
    }
    let next = match q.return_to.as_deref() {
        None => "/browser/login".to_string(),
        Some(r) if browser::valid_return(r) => {
            format!("/browser/login?return_to={}", urlencoding::encode(r))
        }
        Some(_) => return Err(invalid("invalid return URL")),
    };
    let hash = session_refresh::cookie_binding(&s, &headers, false)
        .await?
        .ok_or((StatusCode::UNAUTHORIZED, "browser login required".into()))?;
    let mut tx = s.pool.begin().await.map_err(db_error)?;
    sqlx::query("SELECT set_config('identity.bcl_initiator','idp_logout',true)")
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    sqlx::query("DELETE FROM user_sessions WHERE token_hash=$1")
        .bind(hash)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    telemetry::record_session_event("logout");
    let secure = if browser::secure_cookie() {
        "; Secure"
    } else {
        ""
    };
    let mut response = Redirect::to(&next).into_response();
    response.headers_mut().insert(
        SET_COOKIE,
        format!("identity_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}")
            .parse()
            .map_err(|_| invalid("cookie"))?,
    );
    Ok(response)
}
