//! Preset social connections (GAP-SOCIAL).
//!
//! OIDC presets (Google, Microsoft, Apple, LinkedIn) fix the issuer and use the OIDC broker with
//! validated discovery, ID-token signature/issuer/audience/nonce checks, state and PKCE.
//! GitHub and Facebook are OAuth 2.0 without ID tokens: their authorize, token and profile
//! endpoints are pinned here and never come from configuration or a provider response; the
//! external subject is the provider's stable numeric account ID. Every preset ends in the same
//! explicit-link / first-broker-login path, so no account is linked on email alone.
//!
//! `FEDERATION_SOCIAL_TEST_ORIGIN` points every preset at one disposable mock for tests. It is
//! accepted only for an HTTPS origin whose host is also listed in
//! `FEDERATION_ALLOW_PRIVATE_HOSTS`, so it cannot silently redirect a production deployment.
use crate::*;
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Preset {
    Google,
    Microsoft,
    Apple,
    Linkedin,
    Github,
    Facebook,
    /// Deprecated legacy Instagram OAuth 2.0 broker (KC-INSTAGRAM-BROKER).
    Instagram,
}

/// How the token endpoint authenticates this client.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TokenAuth {
    /// `client_secret_basic`.
    Basic,
    /// `client_secret_post`.
    Post,
    /// `client_secret_post` with an ES256 client-secret JWT signed by the stored Apple key.
    AppleJwt,
}

pub(crate) struct OAuth2Endpoints {
    pub authorize: &'static str,
    pub token: &'static str,
    pub profile: &'static str,
}

impl Preset {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Google => "google",
            Self::Microsoft => "microsoft",
            Self::Apple => "apple",
            Self::Linkedin => "linkedin",
            Self::Github => "github",
            Self::Facebook => "facebook",
            Self::Instagram => "instagram",
        }
    }

    pub(crate) fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "google" => Self::Google,
            "microsoft" => Self::Microsoft,
            "apple" => Self::Apple,
            "linkedin" => Self::Linkedin,
            "github" => Self::Github,
            "facebook" => Self::Facebook,
            "instagram" => Self::Instagram,
            _ => return None,
        })
    }

    pub(crate) fn is_oidc(self) -> bool {
        !matches!(self, Self::Github | Self::Facebook | Self::Instagram)
    }

    pub(crate) fn protocol(self) -> &'static str {
        if self.is_oidc() { "oidc" } else { "oauth2" }
    }

    /// The canonical issuer (OIDC) or provider identifier (OAuth 2.0), stored on the connection
    /// and on account links. Microsoft needs a specific Entra tenant: the multi-tenant endpoints
    /// publish a templated issuer that cannot be validated exactly.
    pub(crate) fn issuer(self, microsoft_tenant: Option<&str>) -> Result<String, ApiError> {
        Ok(match self {
            Self::Google => "https://accounts.google.com".into(),
            Self::Microsoft => {
                let tenant = microsoft_tenant
                    .filter(|t| Uuid::parse_str(t).is_ok_and(|u| u.to_string() == *t))
                    .ok_or_else(|| invalid("Microsoft connections need the directory (tenant) ID as a lowercase GUID"))?;
                format!("https://login.microsoftonline.com/{tenant}/v2.0")
            }
            Self::Apple => "https://appleid.apple.com".into(),
            Self::Linkedin => "https://www.linkedin.com/oauth".into(),
            Self::Github => "https://github.com".into(),
            Self::Facebook => "https://www.facebook.com".into(),
            Self::Instagram => "https://www.instagram.com".into(),
        })
    }

    pub(crate) fn scope(self) -> &'static str {
        match self {
            // Requesting name or email makes Apple require response_mode=form_post.
            Self::Apple => "openid",
            Self::Github => "read:user user:email",
            Self::Facebook => "public_profile email",
            Self::Instagram => "user_profile",
            Self::Google | Self::Microsoft | Self::Linkedin => "openid profile email",
        }
    }

    pub(crate) fn token_auth(self) -> TokenAuth {
        match self {
            Self::Google | Self::Microsoft => TokenAuth::Basic,
            Self::Apple => TokenAuth::AppleJwt,
            Self::Linkedin | Self::Github | Self::Facebook | Self::Instagram => TokenAuth::Post,
        }
    }

    pub(crate) fn oauth2_endpoints(self) -> Option<OAuth2Endpoints> {
        match self {
            Self::Github => Some(OAuth2Endpoints {
                authorize: "https://github.com/login/oauth/authorize",
                token: "https://github.com/login/oauth/access_token",
                profile: "https://api.github.com/user",
            }),
            Self::Facebook => Some(OAuth2Endpoints {
                authorize: "https://www.facebook.com/v19.0/dialog/oauth",
                token: "https://graph.facebook.com/v19.0/oauth/access_token",
                profile: "https://graph.facebook.com/v19.0/me?fields=id,name,first_name,last_name,email",
            }),
            Self::Instagram => Some(OAuth2Endpoints {
                authorize: "https://api.instagram.com/oauth/authorize",
                token: "https://api.instagram.com/oauth/access_token",
                profile: "https://graph.instagram.com/me?fields=id,username",
            }),
            _ => None,
        }
    }
}

/// `https://host/path?query` rewritten under `origin/<preset>`; the input must be a preset URL.
fn rewrite(origin: &str, preset: Preset, url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://")?;
    let tail = rest.find(['/', '?']).map_or("", |i| &rest[i..]);
    Some(format!(
        "{}/{}{tail}",
        origin.trim_end_matches('/'),
        preset.as_str()
    ))
}

fn test_origin() -> Result<Option<String>, ApiError> {
    let Some(origin) = env::var("FEDERATION_SOCIAL_TEST_ORIGIN")
        .ok()
        .filter(|v| !v.trim().is_empty())
    else {
        return Ok(None);
    };
    let refused = || {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            "social provider test origin is not allowed".into(),
        )
    };
    let parsed = url::Url::parse(&origin).map_err(|_| refused())?;
    let host = match parsed.host() {
        Some(url::Host::Domain(host)) => host.to_owned(),
        _ => return Err(refused()),
    };
    if parsed.scheme() != "https"
        || parsed.path() != "/"
        || parsed.query().is_some()
        || !parsed.username().is_empty()
        || !federation_net::private_host_allowed(&host)
    {
        return Err(refused());
    }
    Ok(Some(origin))
}

/// The URL actually contacted for a preset URL (the URL itself outside test environments).
pub(crate) fn effective(preset: Preset, url: &str) -> Result<String, ApiError> {
    match test_origin()? {
        Some(origin) => rewrite(&origin, preset, url).ok_or_else(|| invalid("invalid preset URL")),
        None => Ok(url.to_owned()),
    }
}

pub(crate) fn valid_apple_id(value: &str) -> bool {
    value.len() == 10
        && value
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

/// Apple's client secret: a short-lived ES256 JWT signed with the team's private key.
pub(crate) fn apple_client_secret(
    private_key_pem: &str,
    team_id: &str,
    key_id: &str,
    client_id: &str,
    audience: &str,
) -> Result<String, ApiError> {
    let key = jsonwebtoken::EncodingKey::from_ec_pem(private_key_pem.as_bytes())
        .map_err(|_| invalid("the Apple private key is not a valid ES256 PEM key"))?;
    let mut header = jsonwebtoken::Header::new(jsonwebtoken::Algorithm::ES256);
    header.kid = Some(key_id.to_owned());
    let now = chrono::Utc::now().timestamp();
    jsonwebtoken::encode(
        &header,
        &serde_json::json!({"iss": team_id, "iat": now, "exp": now + 300, "aud": audience, "sub": client_id}),
        &key,
    )
    .map_err(|_| invalid("Apple client secret could not be signed"))
}

/// What a social profile may contribute. Only `subject` identifies the account; the rest are
/// hints for first broker login and never link accounts.
#[derive(Debug, PartialEq)]
pub(crate) struct Profile {
    pub subject: String,
    pub username: Option<String>,
    pub email: Option<String>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
}

fn text(v: &Value, key: &str, max: usize) -> Option<String> {
    v[key]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= max && !s.chars().any(char::is_control))
        .map(str::to_owned)
}

pub(crate) fn oauth2_profile(preset: Preset, v: &Value) -> Result<Profile, ApiError> {
    let bad = || invalid("invalid provider profile");
    match preset {
        // The numeric ID is permanent; the login name can be changed and reused.
        Preset::Github => {
            let id = v["id"].as_u64().filter(|id| *id > 0).ok_or_else(bad)?;
            Ok(Profile {
                subject: id.to_string(),
                username: text(v, "login", 200),
                email: text(v, "email", 254),
                first_name: text(v, "name", 100),
                last_name: None,
            })
        }
        Preset::Facebook => {
            let id = text(v, "id", 64)
                .filter(|id| id.bytes().all(|b| b.is_ascii_digit()))
                .ok_or_else(bad)?;
            Ok(Profile {
                subject: id,
                username: None,
                email: text(v, "email", 254),
                first_name: text(v, "first_name", 100),
                last_name: text(v, "last_name", 100),
            })
        }
        Preset::Instagram => {
            // Instagram Basic Display returns numeric string or integer ID; never auto-links by email.
            let id = text(v, "id", 64)
                .or_else(|| v["id"].as_u64().filter(|n| *n > 0).map(|n| n.to_string()))
                .filter(|id| id.bytes().all(|b| b.is_ascii_digit()))
                .ok_or_else(bad)?;
            Ok(Profile {
                subject: id,
                username: text(v, "username", 200),
                email: None,
                first_name: None,
                last_name: None,
            })
        }
        _ => Err(bad()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_round_trip_and_pin_endpoints() {
        for preset in [
            Preset::Google,
            Preset::Microsoft,
            Preset::Apple,
            Preset::Linkedin,
            Preset::Github,
            Preset::Facebook,
        ] {
            assert_eq!(Preset::parse(preset.as_str()), Some(preset));
            assert_eq!(preset.oauth2_endpoints().is_some(), !preset.is_oidc());
            if let Some(e) = preset.oauth2_endpoints() {
                for url in [e.authorize, e.token, e.profile] {
                    assert!(federation_net::remote_url(url).is_ok(), "{url}");
                }
            }
        }
        assert_eq!(Preset::parse("twitter"), None);
        assert_eq!(Preset::Github.protocol(), "oauth2");
        assert_eq!(Preset::Linkedin.protocol(), "oidc");
        assert_eq!(Preset::Apple.scope(), "openid");
        assert_eq!(Preset::Apple.token_auth(), TokenAuth::AppleJwt);
    }

    #[test]
    fn microsoft_requires_an_exact_tenant() {
        let tenant = "9188040d-6c67-4c5b-b112-36a304b66dad";
        assert_eq!(
            Preset::Microsoft.issuer(Some(tenant)).unwrap(),
            format!("https://login.microsoftonline.com/{tenant}/v2.0")
        );
        for bad in [
            None,
            Some("common"),
            Some("organizations"),
            Some("9188040D-6C67-4C5B-B112-36A304B66DAD"),
            Some("x/../y"),
        ] {
            assert!(Preset::Microsoft.issuer(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn test_origin_rewrites_under_the_preset() {
        let o = "https://localhost:8443";
        assert_eq!(
            rewrite(o, Preset::Google, "https://accounts.google.com").unwrap(),
            "https://localhost:8443/google"
        );
        assert_eq!(
            rewrite(o, Preset::Linkedin, "https://www.linkedin.com/oauth").unwrap(),
            "https://localhost:8443/linkedin/oauth"
        );
        assert_eq!(
            rewrite(
                o,
                Preset::Facebook,
                "https://graph.facebook.com/v19.0/me?fields=id,email"
            )
            .unwrap(),
            "https://localhost:8443/facebook/v19.0/me?fields=id,email"
        );
        assert!(rewrite(o, Preset::Google, "http://accounts.google.com").is_none());
    }

    #[test]
    fn oauth2_profiles_use_stable_ids_only() {
        let github = serde_json::json!({"id": 583231, "login": "octocat", "email": "octo@example.test", "name": "Mona"});
        let p = oauth2_profile(Preset::Github, &github).unwrap();
        assert_eq!(
            (p.subject.as_str(), p.username.as_deref()),
            ("583231", Some("octocat"))
        );
        for bad in [
            serde_json::json!({"login": "octocat"}),
            serde_json::json!({"id": "583231"}),
            serde_json::json!({"id": 0}),
            serde_json::json!({"id": -4}),
        ] {
            assert!(oauth2_profile(Preset::Github, &bad).is_err(), "{bad}");
        }
        let facebook = serde_json::json!({"id": "10158", "first_name": "Ada", "last_name": "L", "email": "ada@example.test"});
        assert_eq!(
            oauth2_profile(Preset::Facebook, &facebook).unwrap().subject,
            "10158"
        );
        assert!(oauth2_profile(Preset::Facebook, &serde_json::json!({"id": "abc"})).is_err());
        assert!(oauth2_profile(Preset::Google, &github).is_err());
        let hostile = serde_json::json!({"id": 7, "login": "a\nb", "email": "x".repeat(300)});
        let p = oauth2_profile(Preset::Github, &hostile).unwrap();
        assert_eq!((p.username, p.email), (None, None));
    }

    #[test]
    fn apple_ids_and_secret() {
        assert!(
            valid_apple_id("ABCDE12345") && !valid_apple_id("abcde12345") && !valid_apple_id("ABC")
        );
        assert!(
            apple_client_secret(
                "not a key",
                "ABCDE12345",
                "KEY1234567",
                "com.example",
                "https://appleid.apple.com"
            )
            .is_err()
        );
    }
}
