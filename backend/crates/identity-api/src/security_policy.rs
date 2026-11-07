use crate::*;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
pub(crate) struct TenantSecurityPolicy {
    pub(crate) password_min_bytes: i16,
    pub(crate) session_lifetime_minutes: i16,
    pub(crate) login_max_attempts: i16,
    pub(crate) login_window_minutes: i16,
    pub(crate) login_lockout_minutes: i16,
}

impl Default for TenantSecurityPolicy {
    fn default() -> Self {
        Self {
            password_min_bytes: 12,
            session_lifetime_minutes: 60,
            login_max_attempts: 5,
            login_window_minutes: 15,
            login_lockout_minutes: 15,
        }
    }
}

impl TenantSecurityPolicy {
    pub(crate) fn validate(self) -> Result<(), ApiError> {
        if !(12..=128).contains(&self.password_min_bytes)
            || !(5..=1440).contains(&self.session_lifetime_minutes)
            || !(3..=20).contains(&self.login_max_attempts)
            || !(1..=60).contains(&self.login_window_minutes)
            || !(1..=1440).contains(&self.login_lockout_minutes)
        {
            return Err(invalid(
                "security policy value is outside its allowed range",
            ));
        }
        Ok(())
    }

    pub(crate) fn session_lifetime_seconds(self) -> i64 {
        i64::from(self.session_lifetime_minutes) * 60
    }
}

pub(crate) async fn load(pool: &PgPool, tenant: Uuid) -> Result<TenantSecurityPolicy, ApiError> {
    let row = sqlx::query("SELECT password_min_bytes,session_lifetime_minutes,login_max_attempts,login_window_minutes,login_lockout_minutes FROM tenant_security_policies WHERE tenant_id=$1")
        .bind(tenant)
        .fetch_optional(pool)
        .await
        .map_err(db_error)?;
    let Some(row) = row else {
        return Ok(TenantSecurityPolicy::default());
    };
    Ok(TenantSecurityPolicy {
        password_min_bytes: row.try_get("password_min_bytes").map_err(db_error)?,
        session_lifetime_minutes: row.try_get("session_lifetime_minutes").map_err(db_error)?,
        login_max_attempts: row.try_get("login_max_attempts").map_err(db_error)?,
        login_window_minutes: row.try_get("login_window_minutes").map_err(db_error)?,
        login_lockout_minutes: row.try_get("login_lockout_minutes").map_err(db_error)?,
    })
}

pub(crate) async fn validate_password(
    pool: &PgPool,
    tenant: Uuid,
    password: &str,
) -> Result<(), ApiError> {
    let minimum = load(pool, tenant).await?.password_min_bytes as usize;
    if password.len() < minimum || password.len() > 1024 {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("password must be {minimum}-1024 bytes for this workspace"),
        ));
    }
    Ok(())
}

pub(crate) async fn session_lifetime_seconds(pool: &PgPool, tenant: Uuid) -> Result<i64, ApiError> {
    Ok(load(pool, tenant).await?.session_lifetime_seconds())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tenant_security_policy_defaults_are_safe_and_valid() {
        let policy = TenantSecurityPolicy::default();
        assert_eq!(policy.password_min_bytes, 12);
        assert_eq!(policy.session_lifetime_seconds(), 3600);
        assert_eq!(policy.login_max_attempts, 5);
        assert!(policy.validate().is_ok());
    }

    #[test]
    fn tenant_security_policy_rejects_out_of_range_values() {
        let policy = TenantSecurityPolicy {
            password_min_bytes: 11,
            ..TenantSecurityPolicy::default()
        };
        assert!(policy.validate().is_err());
        let policy = TenantSecurityPolicy {
            session_lifetime_minutes: 1441,
            ..TenantSecurityPolicy::default()
        };
        assert!(policy.validate().is_err());
        let policy = TenantSecurityPolicy {
            login_max_attempts: 2,
            ..TenantSecurityPolicy::default()
        };
        assert!(policy.validate().is_err());
    }
}
