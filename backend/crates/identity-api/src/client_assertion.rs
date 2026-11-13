//! RFC 7523 / OpenID Connect Core 1.0 section 9 `private_key_jwt` client authentication.
//!
//! A confidential client registers an inline public JWK set. It then authenticates with a
//! signed JWT (`client_assertion`) instead of a shared secret. Remote `jwks_uri` fetching is
//! deliberately not supported: the server never dereferences a client-supplied URL.
use super::*;
use jsonwebtoken::{
    Algorithm, DecodingKey, Validation, decode, decode_header,
    jwk::{AlgorithmParameters, EllipticCurve, Jwk, JwkSet},
};
use serde::Deserialize;
use serde_json::Value;

pub(super) const ASSERTION_TYPE: &str = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
pub(super) const SIGNING_ALGS: [&str; 3] = ["RS256", "PS256", "ES256"];
/// Assertions may not be valid for longer than this, which also bounds the replay store.
const MAX_LIFETIME_SECONDS: i64 = 300;
const LEEWAY_SECONDS: u64 = 30;
const MAX_ASSERTION_BYTES: usize = 8192;
const MIN_RSA_BITS: usize = 2048;

fn invalid_client() -> ApiError {
    (StatusCode::UNAUTHORIZED, "invalid_client".into())
}

/// Checks a client-registered JWK set: 1-10 public RSA (>= 2048 bits) or P-256 keys, unique kids.
pub(super) fn validate_jwks(jwks: &Value) -> Result<(), ApiError> {
    let bad = |m: &str| -> ApiError { (StatusCode::BAD_REQUEST, format!("invalid jwks: {m}")) };
    if serde_json::to_vec(jwks)
        .map(|v| v.len())
        .unwrap_or(usize::MAX)
        > 32768
    {
        return Err(bad("too large"));
    }
    let raw = jwks
        .get("keys")
        .and_then(Value::as_array)
        .ok_or_else(|| bad("keys array required"))?;
    if raw.is_empty() || raw.len() > 10 {
        return Err(bad("1 to 10 keys required"));
    }
    let mut kids = std::collections::HashSet::new();
    for key in raw {
        let object = key
            .as_object()
            .ok_or_else(|| bad("key must be an object"))?;
        // Private or symmetric material must never be registered.
        for private in ["d", "p", "q", "dp", "dq", "qi", "oth", "k"] {
            if object.contains_key(private) {
                return Err(bad("private or symmetric key material is not accepted"));
            }
        }
        if object.get("use").is_some_and(|u| u.as_str() != Some("sig")) {
            return Err(bad("key use must be sig"));
        }
        let jwk: Jwk = serde_json::from_value(key.clone()).map_err(|_| bad("unparseable key"))?;
        match &jwk.algorithm {
            AlgorithmParameters::RSA(rsa) => {
                use base64::Engine;
                let n = base64::engine::general_purpose::URL_SAFE_NO_PAD
                    .decode(&rsa.n)
                    .map_err(|_| bad("invalid RSA modulus"))?;
                let bits = n.iter().skip_while(|b| **b == 0).count() * 8;
                if bits < MIN_RSA_BITS {
                    return Err(bad("RSA keys must be at least 2048 bits"));
                }
            }
            AlgorithmParameters::EllipticCurve(ec) if ec.curve == EllipticCurve::P256 => {}
            _ => return Err(bad("only RSA and EC P-256 keys are accepted")),
        }
        if let Some(alg) = object.get("alg")
            && !alg.as_str().is_some_and(|a| SIGNING_ALGS.contains(&a))
        {
            return Err(bad("key alg must be RS256, PS256 or ES256"));
        }
        DecodingKey::from_jwk(&jwk).map_err(|_| bad("unusable key"))?;
        if let Some(kid) = &jwk.common.key_id
            && (kid.is_empty() || kid.len() > 128 || !kids.insert(kid.clone()))
        {
            return Err(bad("kid must be 1-128 characters and unique"));
        }
    }
    Ok(())
}

#[derive(Deserialize)]
struct Claims {
    sub: String,
    exp: i64,
    jti: String,
}

fn key_matches(jwk: &Jwk, alg: Algorithm) -> bool {
    let family = match (&jwk.algorithm, alg) {
        (AlgorithmParameters::RSA(_), Algorithm::RS256 | Algorithm::PS256) => true,
        (AlgorithmParameters::EllipticCurve(ec), Algorithm::ES256) => {
            ec.curve == EllipticCurve::P256
        }
        _ => false,
    };
    let declared = jwk
        .common
        .key_algorithm
        .map(|k| format!("{k:?}") == format!("{alg:?}"))
        .unwrap_or(true);
    family && declared
}

/// Verifies the signature and claims of a client assertion and returns its `jti` and `exp`.
fn verify_signed(
    jwks: &Value,
    client_id: &str,
    audiences: &[String],
    assertion: &str,
    now: i64,
) -> Result<(String, i64), ApiError> {
    if assertion.len() > MAX_ASSERTION_BYTES {
        return Err(invalid_client());
    }
    let header = decode_header(assertion).map_err(|_| invalid_client())?;
    if !matches!(
        header.alg,
        Algorithm::RS256 | Algorithm::PS256 | Algorithm::ES256
    ) {
        return Err(invalid_client());
    }
    let set: JwkSet = serde_json::from_value(jwks.clone()).map_err(|_| invalid_client())?;
    let mut candidates = set
        .keys
        .iter()
        .filter(|k| key_matches(k, header.alg))
        .filter(|k| {
            header
                .kid
                .as_deref()
                .is_none_or(|kid| k.common.key_id.as_deref() == Some(kid))
        });
    // Without a kid the choice must be unambiguous.
    let jwk = candidates.next().ok_or_else(invalid_client)?;
    if header.kid.is_none() && candidates.next().is_some() {
        return Err(invalid_client());
    }
    let key = DecodingKey::from_jwk(jwk).map_err(|_| invalid_client())?;
    let mut validation = Validation::new(header.alg);
    validation.leeway = LEEWAY_SECONDS;
    validation.validate_nbf = true;
    validation.set_issuer(&[client_id]);
    validation.set_audience(audiences);
    validation.set_required_spec_claims(&["exp", "iss", "sub", "aud"]);
    let claims = decode::<Claims>(assertion, &key, &validation)
        .map_err(|_| invalid_client())?
        .claims;
    if claims.sub != client_id
        || claims.jti.is_empty()
        || claims.jti.len() > 256
        || claims.exp > now + MAX_LIFETIME_SECONDS
    {
        return Err(invalid_client());
    }
    Ok((claims.jti, claims.exp))
}

/// Authenticates `client_pk` with a `private_key_jwt` assertion and consumes its `jti` once.
pub(super) async fn verify(
    s: &AppState,
    realm: Uuid,
    client_pk: Uuid,
    client_id: &str,
    jwks: &Value,
    assertion: &str,
) -> Result<(), ApiError> {
    let issuer = s.oidc.issuer(realm);
    let audiences = [
        issuer.clone(),
        format!("{issuer}/protocol/openid-connect/token"),
    ];
    let now = sqlx::types::chrono::Utc::now().timestamp();
    let (jti, exp) = verify_signed(jwks, client_id, &audiences, assertion, now)?;
    let inserted = sqlx::query(
        "INSERT INTO oauth_client_assertion_replays(client_pk,jti_hash,expires_at)
         VALUES($1,$2,to_timestamp($3) + make_interval(secs=>$4)) ON CONFLICT DO NOTHING",
    )
    .bind(client_pk)
    .bind(oauth::digest(&jti))
    .bind(exp as f64)
    .bind(LEEWAY_SECONDS as f64)
    .execute(&s.pool)
    .await
    .map_err(db_error)?
    .rows_affected();
    if inserted != 1 {
        telemetry::record_oauth_error("client_auth", "assertion_replay");
        return Err(invalid_client());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use jsonwebtoken::{EncodingKey, Header, encode};
    use openssl::{
        bn::BigNumContext,
        ec::{EcGroup, EcKey},
        nid::Nid,
    };

    /// A fresh P-256 key per run: (private PKCS#8 PEM, public JWK set).
    fn key() -> (Vec<u8>, Value) {
        use base64::Engine;
        let group = EcGroup::from_curve_name(Nid::X9_62_PRIME256V1).unwrap();
        let ec = EcKey::generate(&group).unwrap();
        let (mut x, mut y) = (
            openssl::bn::BigNum::new().unwrap(),
            openssl::bn::BigNum::new().unwrap(),
        );
        ec.public_key()
            .affine_coordinates(&group, &mut x, &mut y, &mut BigNumContext::new().unwrap())
            .unwrap();
        let enc = |n: &openssl::bn::BigNum| {
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(n.to_vec_padded(32).unwrap())
        };
        let pem = openssl::pkey::PKey::from_ec_key(ec)
            .unwrap()
            .private_key_to_pem_pkcs8()
            .unwrap();
        let jwks = serde_json::json!({"keys":[{"kty":"EC","crv":"P-256","x":enc(&x),"y":enc(&y),"kid":"k1","use":"sig","alg":"ES256"}]});
        (pem, jwks)
    }
    fn sign(pem: &[u8], claims: &Value, kid: Option<&str>) -> String {
        let mut header = Header::new(Algorithm::ES256);
        header.kid = kid.map(str::to_string);
        encode(&header, claims, &EncodingKey::from_ec_pem(pem).unwrap()).unwrap()
    }

    #[test]
    fn accepts_valid_assertion_and_rejects_tampering() {
        let (pem, jwks) = key();
        validate_jwks(&jwks).unwrap();
        let auds = vec!["https://id.example/realms/r".to_string()];
        let now = sqlx::types::chrono::Utc::now().timestamp();
        let live =
            serde_json::json!({"iss":"app","sub":"app","aud":auds[0],"exp":now+60,"jti":"j1"});
        let token = sign(&pem, &live, Some("k1"));
        assert_eq!(
            verify_signed(&jwks, "app", &auds, &token, now).unwrap().0,
            "j1"
        );
        assert!(verify_signed(&jwks, "app", &auds, &sign(&pem, &live, None), now).is_ok());
        // Wrong client, audience, kid, lifetime, sub, expiry, signature and algorithm all fail.
        assert!(verify_signed(&jwks, "other", &auds, &token, now).is_err());
        assert!(verify_signed(&jwks, "app", &["https://evil".into()], &token, now).is_err());
        assert!(verify_signed(&jwks, "app", &auds, &sign(&pem, &live, Some("k2")), now).is_err());
        let with = |field: &str, v: Value| {
            let mut c = live.clone();
            c[field] = v;
            sign(&pem, &c, None)
        };
        assert!(
            verify_signed(&jwks, "app", &auds, &with("exp", (now + 3600).into()), now).is_err()
        );
        assert!(verify_signed(&jwks, "app", &auds, &with("sub", "victim".into()), now).is_err());
        assert!(verify_signed(&jwks, "app", &auds, &with("exp", (now - 120).into()), now).is_err());
        assert!(verify_signed(&jwks, "app", &auds, &with("jti", "".into()), now).is_err());
        let (other_pem, _) = key();
        assert!(
            verify_signed(
                &jwks,
                "app",
                &auds,
                &sign(&other_pem, &live, Some("k1")),
                now
            )
            .is_err()
        );
        let x = jwks["keys"][0]["x"].as_str().unwrap();
        let hs = encode(
            &Header::new(Algorithm::HS256),
            &live,
            &EncodingKey::from_secret(x.as_bytes()),
        )
        .unwrap();
        assert!(verify_signed(&jwks, "app", &auds, &hs, now).is_err());
    }

    #[test]
    fn rejects_private_symmetric_and_weak_keys() {
        let (_, jwks) = key();
        let mut private = jwks.clone();
        private["keys"][0]["d"] = "secret".into();
        assert!(validate_jwks(&private).is_err());
        assert!(validate_jwks(&serde_json::json!({"keys":[{"kty":"oct","k":"AAAA"}]})).is_err());
        assert!(validate_jwks(&serde_json::json!({"keys":[]})).is_err());
        assert!(
            validate_jwks(&serde_json::json!({"keys":[{"kty":"RSA","n":"AQAB","e":"AQAB"}]}))
                .is_err()
        );
        let mut enc = jwks.clone();
        enc["keys"][0]["use"] = "enc".into();
        assert!(validate_jwks(&enc).is_err());
        let mut dup = jwks.clone();
        dup["keys"] = serde_json::json!([jwks["keys"][0], jwks["keys"][0]]);
        assert!(validate_jwks(&dup).is_err());
    }
}
