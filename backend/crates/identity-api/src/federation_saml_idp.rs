use crate::audit_user;
use crate::buyer::owner;
use crate::*;
use axum::extract::Query;
use axum::http::{Method, header};
use axum::response::{Html, IntoResponse, Response};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use flate2::read::DeflateDecoder;
use openssl::asn1::Asn1Time;
use openssl::bn::BigNum;
use openssl::hash::MessageDigest;
use openssl::pkey::PKey;
use openssl::sign::Signer;
use openssl::x509::{X509Builder, X509NameBuilder};
use std::io::Read;

#[derive(Serialize)]
pub(crate) struct SamlIdpClient {
    id: Uuid,
    entity_id: String,
    acs_url: String,
    name_id_format: String,
    enabled: bool,
}

#[derive(Deserialize)]
pub(crate) struct CreateSamlIdpClient {
    entity_id: String,
    acs_url: String,
    name_id_format: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct SsoQuery {
    #[serde(rename = "SAMLRequest")]
    saml_request: String,
    #[serde(rename = "RelayState")]
    relay_state: Option<String>,
}

/// Text node escaping exactly as Exclusive XML Canonicalization 1.0 renders it.
fn c14n_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('\r', "&#xD;")
}

/// Attribute value escaping exactly as Exclusive XML Canonicalization 1.0 renders it.
fn c14n_attr(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('"', "&quot;")
        .replace('\t', "&#x9;")
        .replace('\n', "&#xA;")
        .replace('\r', "&#xD;")
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

async fn realm_signing_cert_and_key(
    s: &AppState,
    realm: Uuid,
) -> Result<(PKey<openssl::pkey::Private>, String), ApiError> {
    let key = sqlx::query(
        "SELECT encrypted_seed, extract(epoch FROM created_at)::bigint AS created FROM realm_signing_keys
         WHERE realm_id=$1 AND state='active' AND algorithm='RS256'",
    )
    .bind(realm)
    .fetch_optional(&s.pool)
    .await
    .map_err(db_error)?
    .ok_or((StatusCode::SERVICE_UNAVAILABLE, "no active realm signing key".into()))?;
    let encrypted: Vec<u8> = key.try_get("encrypted_seed").map_err(db_error)?;
    let created: i64 = key.try_get("created").map_err(db_error)?;
    let der = oidc::decrypted_seed(&s.oidc, &encrypted)?;
    let rsa = openssl::rsa::Rsa::private_key_from_der(&der).map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "invalid realm signing key".into(),
        )
    })?;
    let pkey = PKey::from_rsa(rsa).map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "invalid realm signing key".into(),
        )
    })?;
    let mut name = X509NameBuilder::new().map_err(|_| invalid("x509 builder error"))?;
    name.append_entry_by_text("CN", &format!("realm-{realm}"))
        .map_err(|_| invalid("x509 cn error"))?;
    let name = name.build();
    let mut builder = X509Builder::new().map_err(|_| invalid("x509 builder error"))?;
    builder
        .set_version(2)
        .map_err(|_| invalid("x509 version error"))?;
    let serial = BigNum::from_u32(1)
        .and_then(|n| n.to_asn1_integer())
        .map_err(|_| invalid("serial error"))?;
    builder
        .set_serial_number(&serial)
        .map_err(|_| invalid("serial error"))?;
    builder
        .set_subject_name(&name)
        .map_err(|_| invalid("subject error"))?;
    builder
        .set_issuer_name(&name)
        .map_err(|_| invalid("issuer error"))?;
    builder
        .set_pubkey(&pkey)
        .map_err(|_| invalid("pubkey error"))?;
    // Validity derives from the key's creation time, so the certificate (and its fingerprint)
    // is identical on every call until the realm key rotates. RSA PKCS#1 v1.5 is deterministic.
    let not_before = Asn1Time::from_unix(created).map_err(|_| invalid("time error"))?;
    let not_after =
        Asn1Time::from_unix(created + 10 * 365 * 86_400).map_err(|_| invalid("time error"))?;
    builder
        .set_not_before(&not_before)
        .map_err(|_| invalid("time error"))?;
    builder
        .set_not_after(&not_after)
        .map_err(|_| invalid("time error"))?;
    builder
        .sign(&pkey, MessageDigest::sha256())
        .map_err(|_| invalid("cert sign error"))?;
    let cert_der = builder
        .build()
        .to_der()
        .map_err(|_| invalid("cert der error"))?;
    Ok((pkey, STANDARD.encode(cert_der)))
}

/// A browser login may resume exactly an SSO request: `/realms/{uuid}/protocol/saml/sso` with one
/// `SAMLRequest` and at most one `RelayState`, bounded like other return URLs.
pub(crate) fn valid_return(uri: &str) -> bool {
    if uri.len() >= 4096 || uri.contains(['\r', '\n']) {
        return false;
    }
    let Some((path, query)) = uri.split_once('?') else {
        return false;
    };
    let p: Vec<_> = path.split('/').collect();
    if p.len() != 6
        || !p[0].is_empty()
        || p[1] != "realms"
        || Uuid::parse_str(p[2]).map(|u| u.to_string()) != Ok(p[2].to_string())
        || p[3..] != ["protocol", "saml", "sso"]
    {
        return false;
    }
    let Ok(pairs) = serde_urlencoded::from_str::<Vec<(String, String)>>(query) else {
        return false;
    };
    let requests = pairs.iter().filter(|(k, _)| k == "SAMLRequest").count();
    let relays = pairs.iter().filter(|(k, _)| k == "RelayState").count();
    requests == 1 && relays <= 1 && pairs.len() == requests + relays
}

pub(crate) async fn list_clients(
    State(s): State<Shared>,
    headers: HeaderMap,
    method: Method,
    Path(realm): Path<Uuid>,
) -> Result<Json<Vec<SamlIdpClient>>, ApiError> {
    let c = owner(&s, &headers, &method, realm, "admin:applications:manage").await?;
    let rows = sqlx::query(
        "SELECT id, entity_id, acs_url, name_id_format, enabled FROM saml_idp_clients WHERE tenant_id=$1 AND realm_id=$2 ORDER BY entity_id",
    )
    .bind(c.tenant)
    .bind(realm)
    .fetch_all(&s.pool)
    .await
    .map_err(db_error)?;
    Ok(Json(
        rows.into_iter()
            .map(|r| {
                Ok(SamlIdpClient {
                    id: r.try_get("id").map_err(db_error)?,
                    entity_id: r.try_get("entity_id").map_err(db_error)?,
                    acs_url: r.try_get("acs_url").map_err(db_error)?,
                    name_id_format: r.try_get("name_id_format").map_err(db_error)?,
                    enabled: r.try_get("enabled").map_err(db_error)?,
                })
            })
            .collect::<Result<Vec<_>, ApiError>>()?,
    ))
}

pub(crate) async fn create_client(
    State(s): State<Shared>,
    headers: HeaderMap,
    method: Method,
    Path(realm): Path<Uuid>,
    Json(req): Json<CreateSamlIdpClient>,
) -> Result<(StatusCode, Json<SamlIdpClient>), ApiError> {
    let c = owner(&s, &headers, &method, realm, "admin:applications:manage").await?;
    let entity_id = req.entity_id.trim();
    let acs_url = req.acs_url.trim();
    if entity_id.is_empty() || entity_id.len() > 512 {
        return Err(invalid("invalid SP entity_id"));
    }
    if !acs_url.starts_with("https://") || acs_url.len() > 2048 || acs_url.contains('#') {
        return Err(invalid("acs_url must be an HTTPS URL"));
    }
    let name_id_format = req
        .name_id_format
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress");
    let mut tx = s.pool.begin().await.map_err(db_error)?;
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO saml_idp_clients(id, tenant_id, realm_id, entity_id, acs_url, name_id_format) VALUES($1,$2,$3,$4,$5,$6)",
    )
    .bind(id)
    .bind(c.tenant)
    .bind(realm)
    .bind(entity_id)
    .bind(acs_url)
    .bind(name_id_format)
    .execute(&mut *tx)
    .await
    .map_err(db_error)?;
    audit_user(
        &mut tx,
        c.tenant,
        c.user,
        "saml_idp.client_created",
        id,
        serde_json::json!({ "realm_id": realm, "entity_id": entity_id }),
    )
    .await?;
    tx.commit().await.map_err(db_error)?;
    Ok((
        StatusCode::CREATED,
        Json(SamlIdpClient {
            id,
            entity_id: entity_id.to_owned(),
            acs_url: acs_url.to_owned(),
            name_id_format: name_id_format.to_owned(),
            enabled: true,
        }),
    ))
}

pub(crate) async fn metadata(
    State(s): State<Shared>,
    Path(realm): Path<Uuid>,
) -> Result<Response, ApiError> {
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM realms WHERE id=$1 AND enabled)")
            .bind(realm)
            .fetch_one(&s.pool)
            .await
            .map_err(db_error)?;
    if !exists {
        return Err((StatusCode::NOT_FOUND, "realm not found".into()));
    }
    let (_, cert_b64) = realm_signing_cert_and_key(&s, realm).await?;
    let issuer = s.oidc.issuer(realm);
    let sso_url = format!("{issuer}/protocol/saml/sso");
    let xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<md:EntityDescriptor xmlns:md=\"urn:oasis:names:tc:SAML:2.0:metadata\" entityID=\"{issuer}\">\n\
  <md:IDPSSODescriptor protocolSupportEnumeration=\"urn:oasis:names:tc:SAML:2.0:protocol\">\n\
    <md:KeyDescriptor use=\"signing\">\n\
      <ds:KeyInfo xmlns:ds=\"http://www.w3.org/2000/09/xmldsig#\">\n\
        <ds:X509Data><ds:X509Certificate>{cert_b64}</ds:X509Certificate></ds:X509Data>\n\
      </ds:KeyInfo>\n\
    </md:KeyDescriptor>\n\
    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>\n\
    <md:SingleSignOnService Binding=\"urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect\" Location=\"{sso_url}\"/>\n\
  </md:IDPSSODescriptor>\n\
</md:EntityDescriptor>",
        issuer = xml_escape(&issuer),
        cert_b64 = cert_b64,
        sso_url = xml_escape(&sso_url),
    );
    Ok((
        [(
            header::CONTENT_TYPE,
            "application/samlmetadata+xml; charset=utf-8",
        )],
        xml,
    )
        .into_response())
}

pub(crate) async fn sso(
    State(s): State<Shared>,
    headers: HeaderMap,
    Path(realm): Path<Uuid>,
    Query(q): Query<SsoQuery>,
) -> Result<Response, ApiError> {
    let raw = STANDARD
        .decode(q.saml_request.trim())
        .map_err(|_| invalid("invalid SAMLRequest base64"))?;
    let mut decoder = DeflateDecoder::new(&raw[..]);
    let mut xml_bytes = Vec::new();
    if decoder.read_to_end(&mut xml_bytes).is_err() {
        xml_bytes = raw;
    }
    let xml_str = String::from_utf8(xml_bytes).map_err(|_| invalid("invalid SAMLRequest UTF-8"))?;
    let doc =
        roxmltree::Document::parse(&xml_str).map_err(|_| invalid("invalid SAMLRequest XML"))?;
    let root = doc.root_element();
    if root.tag_name().name() != "AuthnRequest" {
        return Err(invalid("expected AuthnRequest"));
    }
    let request_id = root
        .attribute("ID")
        .ok_or_else(|| invalid("AuthnRequest missing ID"))?;
    let claimed_acs = root.attribute("AssertionConsumerServiceURL");
    let sp_entity_id = doc
        .descendants()
        .find(|n| n.tag_name().name() == "Issuer")
        .and_then(|n| n.text())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .ok_or_else(|| invalid("AuthnRequest missing Issuer"))?;

    let sp = sqlx::query(
        "SELECT acs_url, name_id_format FROM saml_idp_clients WHERE realm_id=$1 AND entity_id=$2 AND enabled",
    )
    .bind(realm)
    .bind(sp_entity_id)
    .fetch_optional(&s.pool)
    .await
    .map_err(db_error)?
    .ok_or((StatusCode::FORBIDDEN, "unregistered SAML service provider".into()))?;
    let registered_acs: String = sp.try_get("acs_url").map_err(db_error)?;
    let name_id_format: String = sp.try_get("name_id_format").map_err(db_error)?;
    if let Some(acs) = claimed_acs
        && acs != registered_acs
    {
        return Err((
            StatusCode::FORBIDDEN,
            "AssertionConsumerServiceURL mismatch".into(),
        ));
    }

    if q.relay_state.as_deref().is_some_and(|r| r.len() > 1024) {
        return Err(invalid("RelayState too long"));
    }
    let (tenant, user) = match browser::browser_identity(&s, &headers).await {
        Ok((tenant, user, _, _)) => (tenant, user),
        Err(_) => {
            let mut return_to = format!(
                "/realms/{realm}/protocol/saml/sso?SAMLRequest={}",
                urlencoding::encode(&q.saml_request)
            );
            if let Some(relay) = &q.relay_state {
                return_to.push_str(&format!("&RelayState={}", urlencoding::encode(relay)));
            }
            if !browser::valid_return(&return_to) {
                return Err(invalid("SAML request too large to resume after sign-in"));
            }
            return Ok(screen::redirect(
                &headers,
                &format!(
                    "/browser/login?return_to={}",
                    urlencoding::encode(&return_to)
                ),
            ));
        }
    };
    let user_row = sqlx::query(
        "SELECT username, email FROM users WHERE tenant_id=$1 AND realm_id=$2 AND id=$3 AND enabled",
    )
    .bind(tenant)
    .bind(realm)
    .bind(user)
    .fetch_optional(&s.pool)
    .await
    .map_err(db_error)?
    .ok_or((StatusCode::UNAUTHORIZED, "user not active in realm".into()))?;
    let username: String = user_row.try_get("username").map_err(db_error)?;
    let email: Option<String> = user_row.try_get("email").map_err(db_error)?;
    let name_id = email.as_deref().unwrap_or(&username);

    let now = chrono::Utc::now();
    let issue_instant = now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let not_on_or_after =
        (now + chrono::Duration::minutes(5)).to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let response_id = format!("_resp_{}", Uuid::new_v4().simple());
    let assertion_id = format!("_assert_{}", Uuid::new_v4().simple());
    let issuer = s.oidc.issuer(realm);

    // Every signed element is written already in Exclusive C14N form (sorted attributes,
    // explicit end tags, c14n escaping), so the digest and signature cover the canonical bytes.
    let unsigned_assertion = format!(
        "<saml:Assertion xmlns:saml=\"urn:oasis:names:tc:SAML:2.0:assertion\" ID=\"{assertion_id}\" IssueInstant=\"{issue_instant}\" Version=\"2.0\">\
<saml:Issuer>{issuer}</saml:Issuer>\
<saml:Subject><saml:NameID Format=\"{fmt}\">{name_id}</saml:NameID>\
<saml:SubjectConfirmation Method=\"urn:oasis:names:tc:SAML:2.0:cm:bearer\"><saml:SubjectConfirmationData InResponseTo=\"{in_resp}\" NotOnOrAfter=\"{exp}\" Recipient=\"{acs}\"></saml:SubjectConfirmationData></saml:SubjectConfirmation></saml:Subject>\
<saml:Conditions NotBefore=\"{issue_instant}\" NotOnOrAfter=\"{exp}\"><saml:AudienceRestriction><saml:Audience>{sp}</saml:Audience></saml:AudienceRestriction></saml:Conditions>\
<saml:AuthnStatement AuthnInstant=\"{issue_instant}\" SessionIndex=\"{assertion_id}\"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>\
</saml:Assertion>",
        assertion_id = assertion_id,
        issue_instant = issue_instant,
        issuer = c14n_text(&issuer),
        fmt = c14n_attr(&name_id_format),
        name_id = c14n_text(name_id),
        in_resp = c14n_attr(request_id),
        exp = not_on_or_after,
        acs = c14n_attr(&registered_acs),
        sp = c14n_text(sp_entity_id),
    );
    let (pkey, cert_b64) = realm_signing_cert_and_key(&s, realm).await?;
    let assertion_digest = STANDARD.encode(Sha256::digest(unsigned_assertion.as_bytes()));
    let signed_info = format!(
        "<ds:SignedInfo xmlns:ds=\"http://www.w3.org/2000/09/xmldsig#\">\
<ds:CanonicalizationMethod Algorithm=\"http://www.w3.org/2001/10/xml-exc-c14n#\"></ds:CanonicalizationMethod>\
<ds:SignatureMethod Algorithm=\"http://www.w3.org/2001/04/xmldsig-more#rsa-sha256\"></ds:SignatureMethod>\
<ds:Reference URI=\"#{assertion_id}\">\
<ds:Transforms><ds:Transform Algorithm=\"http://www.w3.org/2000/09/xmldsig#enveloped-signature\"></ds:Transform><ds:Transform Algorithm=\"http://www.w3.org/2001/10/xml-exc-c14n#\"></ds:Transform></ds:Transforms>\
<ds:DigestMethod Algorithm=\"http://www.w3.org/2001/04/xmlenc#sha256\"></ds:DigestMethod>\
<ds:DigestValue>{assertion_digest}</ds:DigestValue>\
</ds:Reference></ds:SignedInfo>"
    );
    let mut signer =
        Signer::new(MessageDigest::sha256(), &pkey).map_err(|_| invalid("signer error"))?;
    signer
        .update(signed_info.as_bytes())
        .map_err(|_| invalid("signer update error"))?;
    let sig_b64 = STANDARD.encode(signer.sign_to_vec().map_err(|_| invalid("sign error"))?);
    let signature_xml = format!(
        "<ds:Signature xmlns:ds=\"http://www.w3.org/2000/09/xmldsig#\">{signed_info}<ds:SignatureValue>{sig_b64}</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>{cert_b64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature>"
    );
    let signed_assertion = unsigned_assertion.replacen(
        "</saml:Issuer>",
        &format!("</saml:Issuer>{signature_xml}"),
        1,
    );
    let saml_response = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
<samlp:Response xmlns:samlp=\"urn:oasis:names:tc:SAML:2.0:protocol\" Destination=\"{acs}\" ID=\"{response_id}\" InResponseTo=\"{in_resp}\" IssueInstant=\"{issue_instant}\" Version=\"2.0\">\
<saml:Issuer xmlns:saml=\"urn:oasis:names:tc:SAML:2.0:assertion\">{issuer}</saml:Issuer>\
<samlp:Status><samlp:StatusCode Value=\"urn:oasis:names:tc:SAML:2.0:status:Success\"/></samlp:Status>\
{signed_assertion}</samlp:Response>",
        acs = xml_escape(&registered_acs),
        response_id = response_id,
        in_resp = xml_escape(request_id),
        issue_instant = issue_instant,
        issuer = xml_escape(&issuer),
    );
    let encoded_response = STANDARD.encode(saml_response.as_bytes());
    let relay_input = q
        .relay_state
        .as_deref()
        .map(|rs| {
            format!(
                "<input type=\"hidden\" name=\"RelayState\" value=\"{}\"/>",
                xml_escape(rs)
            )
        })
        .unwrap_or_default();
    let html = format!(
        "<!doctype html><html><body onload=\"document.forms[0].submit()\"><form method=\"post\" action=\"{acs}\"><input type=\"hidden\" name=\"SAMLResponse\" value=\"{resp}\"/>{relay}<noscript><button type=\"submit\">Continue</button></noscript></form></body></html>",
        acs = xml_escape(&registered_acs),
        resp = encoded_response,
        relay = relay_input,
    );
    Ok(Html(html).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sso_return_is_exact() {
        let realm = Uuid::new_v4();
        assert!(valid_return(&format!(
            "/realms/{realm}/protocol/saml/sso?SAMLRequest=abc"
        )));
        assert!(valid_return(&format!(
            "/realms/{realm}/protocol/saml/sso?SAMLRequest=abc&RelayState=x"
        )));
        assert!(!valid_return(&format!("/realms/{realm}/protocol/saml/sso")));
        assert!(!valid_return(&format!(
            "/realms/{realm}/protocol/saml/sso?SAMLRequest=a&SAMLRequest=b"
        )));
        assert!(!valid_return(&format!(
            "/realms/{realm}/protocol/saml/sso?SAMLRequest=a&next=//evil"
        )));
        assert!(!valid_return(
            "/realms/not-a-uuid/protocol/saml/sso?SAMLRequest=a"
        ));
        assert!(!valid_return(&format!(
            "//realms/{realm}/protocol/saml/sso?SAMLRequest=a"
        )));
    }

    #[test]
    fn c14n_escaping_matches_exclusive_canonicalization() {
        assert_eq!(c14n_text("a&b<c>d\"e'f"), "a&amp;b&lt;c&gt;d\"e'f");
        assert_eq!(c14n_attr("a&b<c>d\"e'f\n"), "a&amp;b&lt;c>d&quot;e'f&#xA;");
    }
}
