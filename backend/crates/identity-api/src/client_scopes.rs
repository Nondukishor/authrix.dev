//! Client scopes, protocol mappers and the claims they may add.
//! A mapper runs only for a scope that was granted and consented. It cannot overwrite
//! protocol claims, and a realm role is included only when this client maps it and the
//! user holds it. Clients with no scope assignments keep the historical openid-only grant.
use crate::*;
use serde::Deserialize;
use serde_json::{Map, Value, json};

const RESERVED: &[&str] = &[
    "acr",
    "amr",
    "at_hash",
    "aud",
    "auth_time",
    "azp",
    "c_hash",
    "exp",
    "iat",
    "iss",
    "jti",
    "nbf",
    "nonce",
    "sub",
    "sid",
    "typ",
];

pub(crate) struct Prepared {
    pub scope: String,
    pub consented: bool,
}

fn scope_name(v: &str) -> bool {
    let b = v.as_bytes();
    (1..=64).contains(&b.len())
        && b[0].is_ascii_lowercase()
        && b.iter().all(|c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'_' | b':' | b'-' | b'.')
        })
}
fn mapper_name(v: &str) -> bool {
    let b = v.as_bytes();
    (1..=64).contains(&b.len())
        && b[0].is_ascii_lowercase()
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_' || *c == b'-')
}
fn claim_name(v: &str) -> bool {
    let b = v.as_bytes();
    (1..=32).contains(&b.len())
        && b[0].is_ascii_lowercase()
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
        && !RESERVED.contains(&v)
}

/// `assigned` is `(name, kind)`. `blocked` scopes fail a role policy and are left out.
/// An empty assignment list is the legacy client: the only legal request is `openid`.
pub(crate) fn resolve(
    requested: &str,
    assigned: &[(&str, &str)],
    blocked: &[&str],
) -> Result<Vec<String>, ()> {
    let parts: Vec<&str> = requested.split_ascii_whitespace().collect();
    if assigned.is_empty() {
        return if parts == ["openid"] {
            Ok(vec!["openid".into()])
        } else {
            Err(())
        };
    }
    let mut seen = HashSet::new();
    for part in &parts {
        if !seen.insert(*part) || !assigned.iter().any(|(name, _)| name == part) {
            return Err(());
        }
    }
    let mut out: Vec<String> = assigned
        .iter()
        .filter(|(name, kind)| {
            (*kind == "default" || parts.contains(name)) && !blocked.contains(name)
        })
        .map(|(name, _)| (*name).to_string())
        .collect();
    if !out.iter().any(|s| s == "openid") {
        return Err(());
    }
    out.sort();
    Ok(out)
}

/// Client-level scope validation before any user is authenticated (PAR/device).
pub(crate) async fn validate_requested(
    pool: &PgPool,
    realm: Uuid,
    client: Uuid,
    requested: &str,
) -> Result<(), ApiError> {
    let rows = sqlx::query("SELECT s.name,a.kind FROM client_scope_assignments a JOIN client_scopes s ON s.id=a.scope_id AND s.tenant_id=a.tenant_id WHERE a.client_pk=$1 AND a.realm_id=$2")
        .bind(client).bind(realm).fetch_all(pool).await.map_err(db_error)?;
    let assigned: Vec<(String, String)> = rows
        .iter()
        .map(|r| Ok((r.try_get("name")?, r.try_get("kind")?)))
        .collect::<Result<_, sqlx::Error>>()
        .map_err(db_error)?;
    let refs: Vec<(&str, &str)> = assigned
        .iter()
        .map(|(n, k)| (n.as_str(), k.as_str()))
        .collect();
    resolve(requested, &refs, &[])
        .map_err(|()| (StatusCode::BAD_REQUEST, "invalid_scope".into()))?;
    Ok(())
}

pub(crate) async fn prepare(
    pool: &PgPool,
    realm: Uuid,
    client: Uuid,
    tenant: Uuid,
    user: Uuid,
    requested: &str,
) -> Result<Prepared, ApiError> {
    let rows = sqlx::query(
        "SELECT s.name, a.kind, NOT EXISTS (SELECT 1 FROM client_scope_policies p WHERE p.scope_id=s.id AND p.tenant_id=s.tenant_id AND NOT user_has_role($4,$5,p.role_id)) AS allowed FROM client_scope_assignments a JOIN client_scopes s ON s.id=a.scope_id AND s.tenant_id=a.tenant_id WHERE a.client_pk=$1 AND a.realm_id=$2 AND a.tenant_id=$3",
    )
    .bind(client)
    .bind(realm)
    .bind(tenant)
    .bind(tenant)
    .bind(user)
    .fetch_all(pool)
    .await
    .map_err(db_error)?;
    let assigned: Vec<(String, String)> = rows
        .iter()
        .map(|r| Ok((r.try_get("name")?, r.try_get("kind")?)))
        .collect::<Result<_, sqlx::Error>>()
        .map_err(db_error)?;
    let blocked: Vec<String> = rows
        .iter()
        .filter(|r| r.try_get::<bool, _>("allowed").ok() == Some(false))
        .map(|r| r.try_get("name"))
        .collect::<Result<_, _>>()
        .map_err(db_error)?;
    let pairs: Vec<(&str, &str)> = assigned
        .iter()
        .map(|(n, k)| (n.as_str(), k.as_str()))
        .collect();
    let blocked_ref: Vec<&str> = blocked.iter().map(String::as_str).collect();
    let scopes = resolve(requested, &pairs, &blocked_ref)
        .map_err(|()| (StatusCode::BAD_REQUEST, "invalid_scope".into()))?;
    // A built-in client (the account console) never asks for consent, as in Keycloak.
    let count: i64 = sqlx::query_scalar(
        "SELECT CASE WHEN EXISTS(SELECT 1 FROM oauth_clients WHERE id=$2 AND realm_id=$1 AND builtin IS NOT NULL) THEN cardinality($5::text[]) ELSE (SELECT count(*) FROM oauth_consents WHERE realm_id=$1 AND client_pk=$2 AND tenant_id=$3 AND user_id=$4 AND scope = ANY($5)) END",
    )
    .bind(realm)
    .bind(client)
    .bind(tenant)
    .bind(user)
    .bind(&scopes)
    .fetch_one(pool)
    .await
    .map_err(db_error)?;
    Ok(Prepared {
        consented: count == scopes.len() as i64,
        scope: scopes.join(" "),
    })
}

/// Claims for the granted scope names. `id_token` selects the ID-token destination;
/// otherwise the claim is for UserInfo. Policy failure and a missing grant both omit the claim.
pub(crate) async fn claims(
    pool: &PgPool,
    realm: Uuid,
    client: Uuid,
    tenant: Uuid,
    user: Uuid,
    scope: &str,
    id_token: bool,
) -> Result<Map<String, Value>, ApiError> {
    let granted: Vec<&str> = scope.split_ascii_whitespace().collect();
    let user_row = sqlx::query(
        "SELECT username,email,email_verified,first_name,last_name,user_metadata,app_metadata FROM users WHERE tenant_id=$1 AND id=$2 AND enabled",
    )
    .bind(tenant)
    .bind(user)
    .fetch_optional(pool)
    .await
    .map_err(db_error)?
    .ok_or((StatusCode::UNAUTHORIZED, "invalid_token".into()))?;
    let mappers = sqlx::query(
        "SELECT s.name, m.mapper_type, m.config FROM client_scope_mappers m JOIN client_scopes s ON s.id=m.scope_id AND s.tenant_id=m.tenant_id JOIN client_scope_assignments a ON a.scope_id=s.id AND a.tenant_id=s.tenant_id AND a.client_pk=$1 AND a.realm_id=$2 WHERE s.realm_id=$2 AND NOT EXISTS (SELECT 1 FROM client_scope_policies p WHERE p.scope_id=s.id AND p.tenant_id=s.tenant_id AND NOT user_has_role($3,$4,p.role_id))",
    )
    .bind(client)
    .bind(realm)
    .bind(tenant)
    .bind(user)
    .fetch_all(pool)
    .await
    .map_err(db_error)?;
    let roles: Vec<String> = sqlx::query_scalar(
        "SELECT r.name FROM client_role_mappings m JOIN roles r ON r.tenant_id=m.tenant_id AND r.id=m.role_id WHERE m.client_pk=$1 AND m.realm_id=$2 AND m.tenant_id=$3 AND user_has_role($3,$4,r.id) ORDER BY r.name",
    )
    .bind(client)
    .bind(realm)
    .bind(tenant)
    .bind(user)
    .fetch_all(pool)
    .await
    .map_err(db_error)?;
    let username: String = user_row.try_get("username").map_err(db_error)?;
    let email: Option<String> = user_row.try_get("email").map_err(db_error)?;
    let verified: bool = user_row.try_get("email_verified").map_err(db_error)?;
    let given: Option<String> = user_row.try_get("first_name").map_err(db_error)?;
    let family: Option<String> = user_row.try_get("last_name").map_err(db_error)?;
    let user_metadata: Value = user_row.try_get("user_metadata").map_err(db_error)?;
    let app_metadata: Value = user_row.try_get("app_metadata").map_err(db_error)?;
    let mut out = Map::new();
    for row in mappers {
        let name: String = row.try_get("name").map_err(db_error)?;
        if !granted.iter().any(|g| *g == name) {
            continue;
        }
        let kind: String = row.try_get("mapper_type").map_err(db_error)?;
        let config: Value = row.try_get("config").map_err(db_error)?;
        let Some(claim) = config["claim"].as_str().filter(|c| claim_name(c)) else {
            continue;
        };
        let wanted = if id_token {
            config["id_token"].as_bool() == Some(true)
        } else {
            config["userinfo"].as_bool() == Some(true)
        };
        if !wanted {
            continue;
        }
        let value = match kind.as_str() {
            "user_property" => match config["property"].as_str() {
                Some("username") => Some(json!(username)),
                Some("email") => email.clone().map(|v| json!(v)),
                Some("email_verified") => email.is_some().then(|| json!(verified)),
                Some("given_name") => given.clone().map(|v| json!(v)),
                Some("family_name") => family.clone().map(|v| json!(v)),
                _ => None,
            },
            "realm_roles" if !roles.is_empty() => Some(json!(roles)),
            "user_metadata" => metadata_claim(&user_metadata, config["property"].as_str()),
            "app_metadata" => metadata_claim(&app_metadata, config["property"].as_str()),
            _ => None,
        };
        if let Some(value) = value
            && out.insert(claim.to_string(), value).is_some()
        {
            return Err((StatusCode::INTERNAL_SERVER_ERROR, "server_error".into()));
        }
    }
    Ok(out)
}

/// One top-level attribute, or the whole object when no property is configured. Absent, null
/// and empty values add no claim.
fn metadata_claim(metadata: &Value, property: Option<&str>) -> Option<Value> {
    let value = match property {
        Some(key) => metadata.get(key)?.clone(),
        None => metadata.clone(),
    };
    match &value {
        Value::Null => None,
        Value::Object(map) if map.is_empty() => None,
        _ => Some(value),
    }
}

pub(crate) async fn discovery_lists(
    pool: &PgPool,
    realm: Uuid,
) -> Result<(Vec<String>, Vec<String>), ApiError> {
    let mut scopes: Vec<String> =
        sqlx::query_scalar("SELECT name FROM client_scopes WHERE realm_id=$1")
            .bind(realm)
            .fetch_all(pool)
            .await
            .map_err(db_error)?;
    if !scopes.iter().any(|s| s == "openid") {
        scopes.push("openid".into());
    }
    scopes.sort();
    let mut claims = [
        "iss",
        "sub",
        "sid",
        "aud",
        "exp",
        "iat",
        "auth_time",
        "nonce",
        "amr",
        "acr",
    ]
    .into_iter()
    .map(str::to_string)
    .collect::<Vec<_>>();
    let extra: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT m.config->>'claim' FROM client_scope_mappers m JOIN client_scopes s ON s.id=m.scope_id AND s.tenant_id=m.tenant_id WHERE s.realm_id=$1 AND m.config->>'claim' IS NOT NULL",
    )
    .bind(realm)
    .fetch_all(pool)
    .await
    .map_err(db_error)?;
    for claim in extra {
        if claim_name(&claim) && !claims.iter().any(|c| c == &claim) {
            claims.push(claim);
        }
    }
    Ok((scopes, claims))
}

fn not_found() -> ApiError {
    (StatusCode::NOT_FOUND, "not found".into())
}
fn bad(message: &'static str) -> ApiError {
    (StatusCode::BAD_REQUEST, message.into())
}

#[derive(Deserialize)]
pub(crate) struct NewScope {
    name: String,
}
pub(crate) async fn create_scope(
    Path(realm): Path<Uuid>,
    State(s): State<Shared>,
    Json(req): Json<NewScope>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    if !scope_name(&req.name) {
        return Err(bad("invalid scope name"));
    }
    let id = Uuid::new_v4();
    let done = sqlx::query(
        "INSERT INTO client_scopes(id,realm_id,tenant_id,name) SELECT $1,r.id,r.tenant_id,$3 FROM realms r WHERE r.id=$2 AND r.enabled",
    )
    .bind(id)
    .bind(realm)
    .bind(&req.name)
    .execute(&s.pool)
    .await
    .map_err(db_error)?;
    if done.rows_affected() == 0 {
        return Err(not_found());
    }
    audit(
        &s.pool,
        realm_tenant(&s.pool, realm).await?,
        "client_scope.created",
        id,
    )
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({"id": id, "name": req.name})),
    ))
}

/// The realm's client scopes, including the built-in `openid` and `account` ones.
pub(crate) async fn list_scopes(
    Path(realm): Path<Uuid>,
    State(s): State<Shared>,
) -> Result<Json<Vec<Value>>, ApiError> {
    realm_tenant(&s.pool, realm).await?;
    let rows = sqlx::query("SELECT id,name FROM client_scopes WHERE realm_id=$1 ORDER BY name")
        .bind(realm)
        .fetch_all(&s.pool)
        .await
        .map_err(db_error)?;
    rows.iter()
        .map(|r| {
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id").map_err(db_error)?,
                "name": r.try_get::<String, _>("name").map_err(db_error)?,
            }))
        })
        .collect::<Result<Vec<_>, ApiError>>()
        .map(Json)
}

async fn realm_tenant(pool: &PgPool, realm: Uuid) -> Result<Uuid, ApiError> {
    sqlx::query_scalar("SELECT tenant_id FROM realms WHERE id=$1 AND enabled")
        .bind(realm)
        .fetch_optional(pool)
        .await
        .map_err(db_error)?
        .ok_or_else(not_found)
}

#[derive(Deserialize)]
pub(crate) struct NewMapper {
    name: String,
    mapper_type: String,
    config: Value,
}
pub(crate) fn canonical_mapper(kind: &str, config: &Value) -> Result<Value, &'static str> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Fields {
        claim: String,
        #[serde(default)]
        property: Option<String>,
        id_token: bool,
        userinfo: bool,
    }
    let fields: Fields = serde_json::from_value(config.clone()).map_err(|_| "invalid mapper")?;
    if !claim_name(&fields.claim) || (!fields.id_token && !fields.userinfo) {
        return Err("invalid mapper");
    }
    match kind {
        "user_property" => {
            if !matches!(
                fields.property.as_deref(),
                Some("username" | "email" | "email_verified" | "given_name" | "family_name")
            ) {
                return Err("invalid mapper");
            }
            Ok(
                json!({"claim": fields.claim, "property": fields.property, "id_token": fields.id_token, "userinfo": fields.userinfo}),
            )
        }
        "user_metadata" | "app_metadata" => {
            // `property` names one top-level metadata key; without it the whole object is mapped.
            if fields
                .property
                .as_deref()
                .is_some_and(|key| !crate::user_metadata::key_ok(key))
            {
                return Err("invalid mapper");
            }
            let mut out = json!({"claim": fields.claim, "id_token": fields.id_token, "userinfo": fields.userinfo});
            if let Some(property) = fields.property {
                out["property"] = json!(property);
            }
            Ok(out)
        }
        "realm_roles" => {
            if fields.property.is_some() {
                return Err("invalid mapper");
            }
            Ok(
                json!({"claim": fields.claim, "id_token": fields.id_token, "userinfo": fields.userinfo}),
            )
        }
        _ => Err("invalid mapper"),
    }
}
pub(crate) async fn create_mapper(
    Path((realm, scope)): Path<(Uuid, Uuid)>,
    State(s): State<Shared>,
    Json(req): Json<NewMapper>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    if !mapper_name(&req.name) {
        return Err(bad("invalid mapper"));
    }
    let config = canonical_mapper(&req.mapper_type, &req.config).map_err(bad)?;
    let claim = config["claim"]
        .as_str()
        .ok_or_else(|| bad("invalid mapper"))?;
    let clash: Option<i32> = sqlx::query_scalar(
        "SELECT 1 FROM client_scope_mappers WHERE scope_id=$1 AND tenant_id=(SELECT tenant_id FROM client_scopes WHERE id=$1 AND realm_id=$2) AND config->>'claim'=$3",
    )
    .bind(scope)
    .bind(realm)
    .bind(claim)
    .fetch_optional(&s.pool)
    .await
    .map_err(db_error)?;
    if clash.is_some() {
        return Err((StatusCode::CONFLICT, "duplicate claim".into()));
    }
    let id = Uuid::new_v4();
    let done = sqlx::query(
        "INSERT INTO client_scope_mappers(id,scope_id,tenant_id,name,mapper_type,config) SELECT $1,s.id,s.tenant_id,$4,$5,$6 FROM client_scopes s WHERE s.id=$2 AND s.realm_id=$3",
    )
    .bind(id)
    .bind(scope)
    .bind(realm)
    .bind(&req.name)
    .bind(&req.mapper_type)
    .bind(&config)
    .execute(&s.pool)
    .await
    .map_err(db_error)?;
    if done.rows_affected() == 0 {
        return Err(not_found());
    }
    Ok((StatusCode::CREATED, Json(json!({"id": id}))))
}

#[derive(Deserialize)]
pub(crate) struct NewPolicy {
    role_id: Uuid,
}
pub(crate) async fn create_policy(
    Path((realm, scope)): Path<(Uuid, Uuid)>,
    State(s): State<Shared>,
    Json(req): Json<NewPolicy>,
) -> Result<StatusCode, ApiError> {
    let name: Option<String> =
        sqlx::query_scalar("SELECT name FROM client_scopes WHERE id=$1 AND realm_id=$2")
            .bind(scope)
            .bind(realm)
            .fetch_optional(&s.pool)
            .await
            .map_err(db_error)?;
    if name.as_deref() == Some("openid") {
        return Err(bad("openid cannot require a role"));
    }
    let done = sqlx::query(
        "INSERT INTO client_scope_policies(scope_id,role_id,tenant_id) SELECT s.id,r.id,s.tenant_id FROM client_scopes s JOIN realms realm ON realm.id=s.realm_id JOIN roles r ON r.tenant_id=realm.tenant_id AND r.id=$3 WHERE s.id=$1 AND s.realm_id=$2",
    )
    .bind(scope)
    .bind(realm)
    .bind(req.role_id)
    .execute(&s.pool)
    .await
    .map_err(db_error)?;
    if done.rows_affected() == 0 {
        return Err(not_found());
    }
    Ok(StatusCode::CREATED)
}

#[derive(Deserialize)]
pub(crate) struct Assignment {
    scope_id: Uuid,
    kind: String,
}
pub(crate) async fn assign_scope(
    Path((realm, client)): Path<(Uuid, Uuid)>,
    State(s): State<Shared>,
    Json(req): Json<Assignment>,
) -> Result<StatusCode, ApiError> {
    if req.kind != "default" && req.kind != "optional" {
        return Err(bad("invalid scope assignment"));
    }
    let clash: Option<i32> = sqlx::query_scalar(
        "SELECT 1 FROM client_scope_mappers mine JOIN client_scope_mappers other ON other.tenant_id=mine.tenant_id AND other.scope_id<>mine.scope_id AND other.config->>'claim'=mine.config->>'claim' JOIN client_scope_assignments a ON a.scope_id=other.scope_id AND a.client_pk=$1 AND a.realm_id=$2 WHERE mine.scope_id=$3",
    )
    .bind(client)
    .bind(realm)
    .bind(req.scope_id)
    .fetch_optional(&s.pool)
    .await
    .map_err(db_error)?;
    if clash.is_some() {
        return Err((StatusCode::CONFLICT, "duplicate claim".into()));
    }
    let done = sqlx::query(
        "INSERT INTO client_scope_assignments(client_pk,scope_id,realm_id,tenant_id,kind) SELECT c.id,s.id,c.realm_id,realm.tenant_id,$4 FROM oauth_clients c JOIN realms realm ON realm.id=c.realm_id JOIN client_scopes s ON s.id=$3 AND s.realm_id=c.realm_id AND s.tenant_id=realm.tenant_id WHERE c.id=$1 AND c.realm_id=$2 AND c.enabled AND realm.enabled",
    )
    .bind(client)
    .bind(realm)
    .bind(req.scope_id)
    .bind(&req.kind)
    .execute(&s.pool)
    .await
    .map_err(db_error)?;
    if done.rows_affected() == 0 {
        return Err(not_found());
    }
    Ok(StatusCode::CREATED)
}

#[derive(Deserialize)]
pub(crate) struct RoleMapping {
    role_id: Uuid,
}
pub(crate) async fn map_role(
    Path((realm, client)): Path<(Uuid, Uuid)>,
    State(s): State<Shared>,
    Json(req): Json<RoleMapping>,
) -> Result<StatusCode, ApiError> {
    let done = sqlx::query(
        "INSERT INTO client_role_mappings(client_pk,role_id,realm_id,tenant_id) SELECT c.id,r.id,c.realm_id,realm.tenant_id FROM oauth_clients c JOIN realms realm ON realm.id=c.realm_id JOIN roles r ON r.tenant_id=realm.tenant_id AND r.id=$3 WHERE c.id=$1 AND c.realm_id=$2 AND c.enabled",
    )
    .bind(client)
    .bind(realm)
    .bind(req.role_id)
    .execute(&s.pool)
    .await
    .map_err(db_error)?;
    if done.rows_affected() == 0 {
        return Err(not_found());
    }
    Ok(StatusCode::CREATED)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scope_resolution_and_legacy_clients() {
        assert_eq!(resolve("openid", &[], &[]).unwrap(), vec!["openid"]);
        assert!(resolve("openid email", &[], &[]).is_err());
        assert!(resolve("openid openid", &[], &[]).is_err());
        let assigned = [
            ("openid", "default"),
            ("profile", "default"),
            ("email", "optional"),
            ("roles", "optional"),
        ];
        assert_eq!(
            resolve("openid", &assigned, &[]).unwrap(),
            vec!["openid", "profile"]
        );
        assert_eq!(
            resolve("openid email roles", &assigned, &["email"]).unwrap(),
            vec!["openid", "profile", "roles"]
        );
        assert!(resolve("openid calendar", &assigned, &[]).is_err());
        assert!(resolve("openid openid", &assigned, &[]).is_err());
        assert_eq!(
            resolve("email", &assigned, &[]).unwrap(),
            vec!["email", "openid", "profile"]
        );
        let optional_openid = [("openid", "optional"), ("email", "optional")];
        assert!(resolve("email", &optional_openid, &[]).is_err());
    }

    #[test]
    fn metadata_claims_skip_absent_and_empty_values() {
        let md = json!({"plan":"pro","empty":{},"none":null});
        assert_eq!(metadata_claim(&md, Some("plan")), Some(json!("pro")));
        assert_eq!(metadata_claim(&md, Some("missing")), None);
        assert_eq!(metadata_claim(&md, Some("empty")), None);
        assert_eq!(metadata_claim(&md, Some("none")), None);
        assert_eq!(metadata_claim(&md, None), Some(md.clone()));
        assert_eq!(metadata_claim(&json!({}), None), None);
    }

    #[test]
    fn mapper_config_cannot_replace_protocol_claims() {
        let ok = json!({"claim":"email","property":"email","id_token":true,"userinfo":true});
        assert!(canonical_mapper("user_property", &ok).is_ok());
        let reserved =
            json!({"claim":"sub","property":"username","id_token":true,"userinfo":false});
        assert!(canonical_mapper("user_property", &reserved).is_err());
        let extra = json!({"claim":"email","property":"email","id_token":true,"userinfo":true,"script":"1"});
        assert!(canonical_mapper("user_property", &extra).is_err());
        let roles = json!({"claim":"roles","id_token":true,"userinfo":true});
        assert!(canonical_mapper("realm_roles", &roles).is_ok());
        assert!(canonical_mapper("script", &roles).is_err());
        let plan = json!({"claim":"plan","property":"plan","id_token":true,"userinfo":true});
        assert!(canonical_mapper("app_metadata", &plan).is_ok());
        assert!(
            canonical_mapper("user_metadata", &roles).is_ok(),
            "whole object"
        );
        let bad_key =
            json!({"claim":"plan","property":"__proto__","id_token":true,"userinfo":false});
        assert!(canonical_mapper("app_metadata", &bad_key).is_err());
        let reserved = json!({"claim":"sub","property":"plan","id_token":true,"userinfo":false});
        assert!(canonical_mapper("user_metadata", &reserved).is_err());
        assert!(canonical_mapper("openid-policy", &json!({})).is_err());
    }
}
