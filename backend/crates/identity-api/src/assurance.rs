//! Authentication context is written only by completed authentication ceremonies.
use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Assurance {
    pub amr: Vec<String>,
    pub acr: String,
}
impl Assurance {
    pub fn password() -> Self {
        Self {
            amr: vec!["pwd".into()],
            acr: "urn:identity:loa:1".into(),
        }
    }
    pub fn password_totp() -> Self {
        Self {
            amr: vec!["pwd".into(), "otp".into()],
            acr: "urn:identity:loa:2".into(),
        }
    }
    pub fn passkey() -> Self {
        Self {
            amr: vec!["hwk".into(), "user".into()],
            acr: "urn:identity:loa:2".into(),
        }
    }
    /// A one-time code or link sent to the user's verified email address (passwordless).
    /// RFC 8176 `otp`; one factor, like a password.
    pub fn email() -> Self {
        Self {
            amr: vec!["otp".into()],
            acr: "urn:identity:loa:1".into(),
        }
    }
    /// Passwordless email followed by an authenticator app or recovery code.
    pub fn email_totp() -> Self {
        Self {
            amr: vec!["otp".into(), "mfa".into()],
            acr: "urn:identity:loa:2".into(),
        }
    }
    /// A validated Kerberos ticket is one factor. It does not satisfy loa2 on its own.
    pub fn kerberos() -> Self {
        Self {
            amr: vec!["kerberos".into()],
            acr: "urn:identity:loa:1".into(),
        }
    }
    pub fn kerberos_totp() -> Self {
        Self {
            amr: vec!["kerberos".into(), "otp".into()],
            acr: "urn:identity:loa:2".into(),
        }
    }
    pub fn meets(&self, requested: &str) -> bool {
        match requested {
            "urn:identity:loa:1" => true,
            "urn:identity:loa:2" => self.acr == "urn:identity:loa:2",
            _ => false,
        }
    }
}
pub(super) fn valid_acr_request(v: Option<&str>) -> bool {
    v.is_none_or(|v| v == "urn:identity:loa:1" || v == "urn:identity:loa:2")
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn weaker_session_denied() {
        assert!(!Assurance::password().meets("urn:identity:loa:2"));
        assert!(!Assurance::kerberos().meets("urn:identity:loa:2"));
        assert!(Assurance::kerberos_totp().meets("urn:identity:loa:2"));
        assert!(Assurance::password_totp().meets("urn:identity:loa:2"));
        assert!(Assurance::passkey().meets("urn:identity:loa:2"));
        assert!(!Assurance::email().meets("urn:identity:loa:2"));
        assert!(!Assurance::email().amr.contains(&"pwd".to_string()));
        assert!(Assurance::email_totp().meets("urn:identity:loa:2"));
        assert!(!valid_acr_request(Some("unknown")));
    }
}
