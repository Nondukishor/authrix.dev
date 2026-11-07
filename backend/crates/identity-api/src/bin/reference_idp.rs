//! Disposable OIDC and SAML identity provider for the local suites.
//! Keycloak 26.4.2 is the behavior reference. This process does not link or run it.
//! It listens on loopback TLS only.

use axum::{
    Form, Json, Router,
    body::Bytes,
    extract::{Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use axum_server::tls_rustls::RustlsConfig;
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use chrono::{Duration, Utc};
use flate2::{Compression, read::DeflateDecoder, write::DeflateEncoder};
use jsonwebtoken::{EncodingKey, Header, encode};
use openssl::{
    asn1::{Asn1Integer, Asn1Time},
    bn::{BigNum, MsbOption},
    hash::MessageDigest,
    nid::Nid,
    pkey::PKey,
    rsa::Rsa,
    x509::{X509, X509Name},
};
use roxmltree::{Document, Node};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    env, fs,
    io::{Read, Write},
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use subtle::ConstantTimeEq;
use uuid::Uuid;

const RSA_SHA256: &str = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
const SAML: &str = "urn:oasis:names:tc:SAML:2.0:assertion";
const SAMLP: &str = "urn:oasis:names:tc:SAML:2.0:protocol";
const MD: &str = "urn:oasis:names:tc:SAML:2.0:metadata";
const SUCCESS: &str = "urn:oasis:names:tc:SAML:2.0:status:Success";

struct App {
    admin: String,
    issuer: String,
    sso: String,
    dir: PathBuf,
    key_pem: String,
    cert_pem: String,
    cert_b64: String,
    inner: Mutex<Inner>,
}
struct Inner {
    users: HashMap<String, User>,
    oidc: HashMap<String, OidcClient>,
    saml: HashMap<String, SamlClient>,
    auth_tx: HashMap<String, AuthTx>,
    codes: HashMap<String, Code>,
    sessions: HashMap<String, Session>,
    parts: Vec<Part>,
    saml_pending: HashMap<String, SamlPending>,
    logout: HashMap<String, LogoutJob>,
}
#[derive(Clone)]
struct User {
    password: String,
    sub: String,
}
#[derive(Clone)]
struct OidcClient {
    secret: String,
    redirects: Vec<String>,
    post_logout: Vec<String>,
}
#[derive(Clone)]
struct SamlClient {
    entity: String,
    acs: String,
    slo: String,
    signing_pem: String,
    encryption_pem: Option<String>,
    sign_response: bool,
    encrypt: bool,
    force_post: bool,
}
struct AuthTx {
    client_id: String,
    redirect: String,
    state: String,
    nonce: String,
    challenge: String,
}
struct Code {
    client_id: String,
    redirect: String,
    nonce: String,
    challenge: String,
    sub: String,
    username: String,
    sid: String,
    exp: u64,
}
#[derive(Clone)]
struct Session {
    username: String,
    sub: String,
    index: String,
}
struct Part {
    index: String,
    entity: String,
}
struct SamlPending {
    entity: String,
    request_id: String,
    relay: String,
}
struct LogoutJob {
    initiator_slo: String,
    initiator_request: String,
    relay: Option<String>,
    index: String,
    name_id: String,
    queue: Vec<String>,
}
struct RedirectMessage {
    kind: String,
    xml: String,
    relay: Option<String>,
    signed_input: String,
    signature: Vec<u8>,
}

#[derive(Deserialize)]
struct AuthQuery {
    client_id: String,
    redirect_uri: String,
    state: String,
    nonce: String,
    code_challenge: String,
    code_challenge_method: String,
    response_type: String,
}
#[derive(Deserialize)]
struct TxQuery {
    tx: String,
}
#[derive(Deserialize)]
struct LoginForm {
    username: String,
    password: String,
}
#[derive(Deserialize)]
struct TokenForm {
    grant_type: String,
    code: String,
    redirect_uri: String,
    code_verifier: String,
}
#[derive(Deserialize)]
struct EndSession {
    post_logout_redirect_uri: String,
    state: Option<String>,
}
#[derive(Deserialize)]
struct NewUser {
    username: String,
    password: String,
    sub: Option<String>,
}
#[derive(Deserialize)]
struct NewOidc {
    client_id: String,
    secret: String,
    redirect_uris: Vec<String>,
    post_logout_redirect_uris: Vec<String>,
}
#[derive(Deserialize)]
struct NewSaml {
    entity_id: String,
    acs: String,
    slo: String,
    signing_certificate: String,
    encryption_certificate: Option<String>,
    sign_response: bool,
    encrypt: bool,
    force_post: bool,
}
#[derive(Deserialize)]
struct ImportFlags {
    sign_response: Option<bool>,
    encrypt: Option<bool>,
    force_post: Option<bool>,
}

#[tokio::main]
async fn main() {
    rustls::crypto::ring::default_provider()
        .install_default()
        .ok();
    let listen = env::var("REFERENCE_IDP_LISTEN").unwrap_or_else(|_| "127.0.0.1:8443".into());
    let addr: SocketAddr = listen.parse().expect("REFERENCE_IDP_LISTEN");
    if !addr.ip().is_loopback() {
        panic!("reference IdP refuses a non-loopback address");
    }
    let issuer = env::var("REFERENCE_IDP_ISSUER")
        .unwrap_or_else(|_| format!("https://localhost:{}/realms/upstream", addr.port()));
    let dir = env::temp_dir().join(format!("reference-idp-{}", std::process::id()));
    fs::create_dir_all(&dir).expect("work directory");
    let (key_pem, cert_pem, cert_b64) = identity(&dir);
    if let Ok(path) = env::var("REFERENCE_IDP_CERT_OUT") {
        fs::write(path, &cert_pem).expect("cert output");
    }
    let app = Arc::new(App {
        admin: env::var("REFERENCE_IDP_ADMIN").expect("REFERENCE_IDP_ADMIN"),
        sso: format!("{issuer}/protocol/saml"),
        issuer,
        dir,
        key_pem,
        cert_pem,
        cert_b64,
        inner: Mutex::new(Inner {
            users: HashMap::new(),
            oidc: HashMap::new(),
            saml: HashMap::new(),
            auth_tx: HashMap::new(),
            codes: HashMap::new(),
            sessions: HashMap::new(),
            parts: Vec::new(),
            saml_pending: HashMap::new(),
            logout: HashMap::new(),
        }),
    });
    let router = Router::new()
        .route(
            "/realms/upstream/.well-known/openid-configuration",
            get(discovery),
        )
        .route("/realms/upstream/protocol/openid-connect/certs", get(jwks))
        .route(
            "/realms/upstream/protocol/openid-connect/auth",
            get(authorize),
        )
        .route(
            "/realms/upstream/protocol/openid-connect/token",
            post(token),
        )
        .route(
            "/realms/upstream/protocol/openid-connect/logout",
            get(end_session),
        )
        .route("/realms/upstream/login", post(oidc_login))
        .route("/realms/upstream/protocol/saml/descriptor", get(descriptor))
        .route(
            "/realms/upstream/protocol/saml",
            get(saml_redirect).post(saml_login),
        )
        .route("/admin/users", post(add_user))
        .route("/admin/oidc-clients", post(add_oidc))
        .route("/admin/saml-clients", post(add_saml))
        .route("/admin/saml-clients/import", post(import_metadata))
        .with_state(app);
    let tls = RustlsConfig::from_pem_file(
        env::var("REFERENCE_IDP_TLS_CERT").expect("REFERENCE_IDP_TLS_CERT"),
        env::var("REFERENCE_IDP_TLS_KEY").expect("REFERENCE_IDP_TLS_KEY"),
    )
    .await
    .expect("tls");
    axum_server::bind_rustls(addr, tls)
        .serve(router.into_make_service())
        .await
        .expect("server");
}

fn identity(dir: &Path) -> (String, String, String) {
    let rsa = Rsa::generate(2048).expect("rsa");
    let pkey = PKey::from_rsa(rsa).expect("pkey");
    let mut name = X509Name::builder().expect("name");
    name.append_entry_by_text("CN", "reference-idp")
        .expect("cn");
    let name = name.build();
    let mut builder = X509::builder().expect("x509");
    builder.set_version(2).expect("version");
    builder.set_subject_name(&name).expect("subject");
    builder.set_issuer_name(&name).expect("issuer");
    builder.set_pubkey(&pkey).expect("pubkey");
    let mut serial = BigNum::new().expect("serial");
    serial.rand(64, MsbOption::MAYBE_ZERO, false).expect("rand");
    let serial = Asn1Integer::from_bn(&serial).expect("asn1");
    builder.set_serial_number(&serial).expect("set serial");
    builder
        .set_not_before(Asn1Time::days_from_now(0).expect("nb").as_ref())
        .expect("nb");
    builder
        .set_not_after(Asn1Time::days_from_now(2).expect("na").as_ref())
        .expect("na");
    builder
        .sign(&pkey, MessageDigest::from_nid(Nid::SHA256).expect("sha"))
        .expect("sign cert");
    let cert = builder.build();
    let key_pem = String::from_utf8(pkey.private_key_to_pem_pkcs8().expect("key")).expect("utf8");
    let cert_pem = String::from_utf8(cert.to_pem().expect("cert")).expect("utf8");
    fs::write(dir.join("idp.key"), &key_pem).expect("write key");
    fs::write(dir.join("idp.pem"), &cert_pem).expect("write cert");
    (
        key_pem,
        cert_pem,
        STANDARD.encode(cert.to_der().expect("der")),
    )
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock")
        .as_secs()
}
fn stamp() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}
fn future(seconds: i64) -> String {
    (Utc::now() + Duration::seconds(seconds))
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}
fn rid() -> String {
    format!("_{}", Uuid::new_v4().simple())
}
fn same(left: &str, right: &str) -> bool {
    Sha256::digest(left.as_bytes())
        .ct_eq(&Sha256::digest(right.as_bytes()))
        .into()
}
fn login_action(issuer: &str) -> String {
    let origin = issuer
        .rsplit_once("/realms/")
        .map(|(origin, _)| origin)
        .unwrap_or(issuer);
    format!("{origin}/realms/upstream/login")
}
fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
fn found(url: &str) -> Response {
    (
        StatusCode::FOUND,
        [(header::LOCATION, url), (header::CACHE_CONTROL, "no-store")],
    )
        .into_response()
}
fn text(status: StatusCode, body: &'static str) -> Response {
    (status, [(header::CACHE_CONTROL, "no-store")], body).into_response()
}
fn cookie_header(value: &str, age: u32) -> header::HeaderValue {
    header::HeaderValue::from_str(&format!(
        "reference_sso={value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age={age}"
    ))
    .expect("cookie")
}
fn session_cookie(headers: &HeaderMap) -> Option<String> {
    headers
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|part| {
            part.trim()
                .strip_prefix("reference_sso=")
                .map(str::to_owned)
        })
}
fn authorized(state: &App, headers: &HeaderMap) -> bool {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .is_some_and(|token| same(token, &state.admin))
}
fn basic(headers: &HeaderMap) -> Option<(String, String)> {
    let encoded = headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Basic ")?;
    let text = String::from_utf8(STANDARD.decode(encoded).ok()?).ok()?;
    let (id, secret) = text.split_once(':')?;
    Some((id.to_owned(), secret.to_owned()))
}
fn pem_cert(body: &str) -> String {
    let compact: String = body.chars().filter(|c| !c.is_whitespace()).collect();
    let lines = compact
        .as_bytes()
        .chunks(64)
        .map(|c| str::from_utf8(c).unwrap_or(""))
        .collect::<Vec<_>>()
        .join("\n");
    format!("-----BEGIN CERTIFICATE-----\n{lines}\n-----END CERTIFICATE-----\n")
}
fn child_text(node: Node<'_, '_>, name: &str) -> Option<String> {
    node.children()
        .find(|n| n.tag_name().name() == name)
        .and_then(|n| n.text())
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
}
fn signature_placeholder(id: &str) -> String {
    format!(
        r##"<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/><ds:SignatureMethod Algorithm="{RSA_SHA256}"/><ds:Reference URI="#{id}"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue/></ds:Reference></ds:SignedInfo><ds:SignatureValue/><ds:KeyInfo><ds:KeyName>idp</ds:KeyName></ds:KeyInfo></ds:Signature>"##
    )
}

async fn discovery(State(state): State<Arc<App>>) -> Json<Value> {
    let base = &state.issuer;
    Json(json!({
        "issuer": base,
        "authorization_endpoint": format!("{base}/protocol/openid-connect/auth"),
        "token_endpoint": format!("{base}/protocol/openid-connect/token"),
        "jwks_uri": format!("{base}/protocol/openid-connect/certs"),
        "end_session_endpoint": format!("{base}/protocol/openid-connect/logout"),
        "response_types_supported": ["code"],
        "subject_types_supported": ["public"],
        "id_token_signing_alg_values_supported": ["RS256"],
        "code_challenge_methods_supported": ["S256"],
    }))
}
async fn jwks(State(state): State<Arc<App>>) -> Json<Value> {
    let cert = X509::from_pem(state.cert_pem.as_bytes()).expect("cert");
    let rsa = cert.public_key().expect("pk").rsa().expect("rsa");
    Json(json!({"keys": [{
        "kty": "RSA", "use": "sig", "alg": "RS256", "kid": "reference",
        "n": unsigned_b64(rsa.n()), "e": unsigned_b64(rsa.e()),
    }]}))
}
fn unsigned_b64(bn: &openssl::bn::BigNumRef) -> String {
    let mut bytes = bn.to_vec();
    while bytes.len() > 1 && bytes[0] == 0 {
        bytes.remove(0);
    }
    URL_SAFE_NO_PAD.encode(bytes)
}
async fn authorize(
    State(state): State<Arc<App>>,
    headers: HeaderMap,
    Query(q): Query<AuthQuery>,
) -> Response {
    if q.response_type != "code" || q.code_challenge_method != "S256" || q.code_challenge.len() < 40
    {
        return text(StatusCode::BAD_REQUEST, "unsupported authorize request");
    }
    let known = state
        .inner
        .lock()
        .expect("lock")
        .oidc
        .get(&q.client_id)
        .is_some_and(|c| c.redirects.iter().any(|u| u == &q.redirect_uri));
    if !known {
        return text(StatusCode::BAD_REQUEST, "unknown client or redirect");
    }
    if let Some(cookie) = session_cookie(&headers)
        && let Some(session) = state
            .inner
            .lock()
            .expect("lock")
            .sessions
            .get(&cookie)
            .cloned()
    {
        return issue_code(&state, &q, &session);
    }
    let tx = rid();
    state.inner.lock().expect("lock").auth_tx.insert(
        tx.clone(),
        AuthTx {
            client_id: q.client_id,
            redirect: q.redirect_uri,
            state: q.state,
            nonce: q.nonce,
            challenge: q.code_challenge,
        },
    );
    let action = format!(
        "{}?tx={}",
        login_action(&state.issuer),
        urlencoding::encode(&tx)
    );
    Html(format!(
        r#"<!doctype html><form id="idp-form-login" method="post" action="{action}"><input name="username"><input type="password" name="password"><button type="submit">Sign in</button></form>"#
    )).into_response()
}
fn issue_code(state: &App, q: &AuthQuery, session: &Session) -> Response {
    let code = rid();
    state.inner.lock().expect("lock").codes.insert(
        code.clone(),
        Code {
            client_id: q.client_id.clone(),
            redirect: q.redirect_uri.clone(),
            nonce: q.nonce.clone(),
            challenge: q.code_challenge.clone(),
            sub: session.sub.clone(),
            username: session.username.clone(),
            sid: session.index.clone(),
            exp: now() + 120,
        },
    );
    found(&format!(
        "{}?code={}&state={}",
        q.redirect_uri,
        urlencoding::encode(&code),
        urlencoding::encode(&q.state)
    ))
}
async fn oidc_login(
    State(state): State<Arc<App>>,
    Query(q): Query<TxQuery>,
    Form(form): Form<LoginForm>,
) -> Response {
    let opened = {
        let mut inner = state.inner.lock().expect("lock");
        let Some(tx) = inner.auth_tx.remove(&q.tx) else {
            return text(StatusCode::BAD_REQUEST, "unknown login");
        };
        let Some(user) = inner.users.get(&form.username).cloned() else {
            return text(StatusCode::UNAUTHORIZED, "invalid credentials");
        };
        if !same(&user.password, &form.password) {
            return text(StatusCode::UNAUTHORIZED, "invalid credentials");
        }
        let session = Session {
            username: form.username,
            sub: user.sub,
            index: rid(),
        };
        let cookie = rid();
        inner.sessions.insert(cookie.clone(), session.clone());
        (tx, session, cookie)
    };
    let mut response = issue_code(
        &state,
        &AuthQuery {
            client_id: opened.0.client_id,
            redirect_uri: opened.0.redirect,
            state: opened.0.state,
            nonce: opened.0.nonce,
            code_challenge: opened.0.challenge,
            code_challenge_method: "S256".into(),
            response_type: "code".into(),
        },
        &opened.1,
    );
    response
        .headers_mut()
        .insert(header::SET_COOKIE, cookie_header(&opened.2, 3600));
    response
}
async fn token(
    State(state): State<Arc<App>>,
    headers: HeaderMap,
    Form(form): Form<TokenForm>,
) -> Response {
    if form.grant_type != "authorization_code" {
        return text(StatusCode::BAD_REQUEST, "unsupported grant");
    }
    let Some((client_id, secret)) = basic(&headers) else {
        return text(StatusCode::UNAUTHORIZED, "client authentication required");
    };
    let mut inner = state.inner.lock().expect("lock");
    let Some(client) = inner.oidc.get(&client_id).cloned() else {
        return text(StatusCode::UNAUTHORIZED, "unknown client");
    };
    if !same(&client.secret, &secret) {
        return text(StatusCode::UNAUTHORIZED, "invalid client");
    }
    let Some(code) = inner.codes.remove(&form.code) else {
        return text(StatusCode::BAD_REQUEST, "invalid code");
    };
    if code.exp < now() || code.client_id != client_id || code.redirect != form.redirect_uri {
        return text(StatusCode::BAD_REQUEST, "invalid code");
    }
    let digest = URL_SAFE_NO_PAD.encode(Sha256::digest(form.code_verifier.as_bytes()));
    if !same(&digest, &code.challenge) {
        return text(StatusCode::BAD_REQUEST, "invalid code verifier");
    }
    drop(inner);
    let issued = now();
    let claims = json!({
        "iss": state.issuer, "aud": client_id, "azp": client_id, "sub": code.sub,
        "exp": issued + 300, "iat": issued, "nonce": code.nonce,
        "preferred_username": code.username, "sid": code.sid,
    });
    let mut header = Header::new(jsonwebtoken::Algorithm::RS256);
    header.kid = Some("reference".into());
    let id_token = encode(
        &header,
        &claims,
        &EncodingKey::from_rsa_pem(state.key_pem.as_bytes()).expect("key"),
    )
    .expect("jwt");
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::CONTENT_TYPE, "application/json"),
        ],
        json!({"id_token": id_token, "token_type": "Bearer", "expires_in": 300}).to_string(),
    )
        .into_response()
}
async fn end_session(
    State(state): State<Arc<App>>,
    headers: HeaderMap,
    Query(q): Query<EndSession>,
) -> Response {
    let allowed = state.inner.lock().expect("lock").oidc.values().any(|c| {
        c.post_logout
            .iter()
            .any(|u| u == &q.post_logout_redirect_uri)
    });
    if !allowed {
        return text(StatusCode::BAD_REQUEST, "unregistered logout redirect");
    }
    if let Some(cookie) = session_cookie(&headers) {
        let mut inner = state.inner.lock().expect("lock");
        if let Some(session) = inner.sessions.remove(&cookie) {
            inner.parts.retain(|p| p.index != session.index);
        }
    }
    let mut url = q.post_logout_redirect_uri;
    if let Some(value) = q.state {
        url = format!("{url}?state={}", urlencoding::encode(&value));
    }
    let mut response = found(&url);
    response
        .headers_mut()
        .insert(header::SET_COOKIE, cookie_header("", 0));
    response
}

async fn descriptor(State(state): State<Arc<App>>) -> Response {
    let xml = format!(
        r##"<md:EntityDescriptor xmlns:md="{MD}" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="{}"><md:IDPSSODescriptor protocolSupportEnumeration="{SAMLP}"><md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>{}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="{}"/><md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="{}"/></md:IDPSSODescriptor></md:EntityDescriptor>"##,
        escape(&state.issuer),
        state.cert_b64,
        escape(&state.sso),
        escape(&state.sso)
    );
    (
        [(header::CONTENT_TYPE, "application/samlmetadata+xml")],
        xml,
    )
        .into_response()
}

async fn saml_redirect(State(state): State<Arc<App>>, request: axum::extract::Request) -> Response {
    let headers = request.headers().clone();
    let Some(raw) = request.uri().query().map(str::to_owned) else {
        return text(StatusCode::BAD_REQUEST, "missing request");
    };
    let Ok(message) = redirect_message(&raw) else {
        return text(StatusCode::BAD_REQUEST, "malformed request");
    };
    if message.kind == "SAMLResponse" {
        return finish_logout(&state, &message).await;
    }
    let Ok(doc) = Document::parse(&message.xml) else {
        return text(StatusCode::BAD_REQUEST, "malformed xml");
    };
    let root = doc.root_element();
    let Some(entity) = child_text(root, "Issuer") else {
        return text(StatusCode::BAD_REQUEST, "missing issuer");
    };
    let Some(client) = state.inner.lock().expect("lock").saml.get(&entity).cloned() else {
        return text(StatusCode::BAD_REQUEST, "unknown service provider");
    };
    if !verify_query(&state, &message, &client.signing_pem).await {
        return text(StatusCode::BAD_REQUEST, "signed request rejected");
    }
    if root.tag_name().name() == "LogoutRequest" {
        return start_logout(&state, &client, root, message.relay).await;
    }
    if root.tag_name().name() != "AuthnRequest" {
        return text(StatusCode::BAD_REQUEST, "unsupported saml message");
    }
    let Some(request_id) = root.attribute("ID") else {
        return text(StatusCode::BAD_REQUEST, "missing request id");
    };
    let acs = root.attribute("AssertionConsumerServiceURL").unwrap_or("");
    if acs != client.acs || root.attribute("Destination").unwrap_or("") != state.sso {
        return text(StatusCode::BAD_REQUEST, "unexpected destination");
    }
    let relay = message.relay.unwrap_or_default();
    let existing = session_cookie(&headers).and_then(|cookie| {
        state
            .inner
            .lock()
            .expect("lock")
            .sessions
            .get(&cookie)
            .cloned()
    });
    if let Some(session) = existing {
        return saml_post(&state, &client, &session, request_id, &relay).await;
    }
    let tx = rid();
    state.inner.lock().expect("lock").saml_pending.insert(
        tx.clone(),
        SamlPending {
            entity,
            request_id: request_id.to_owned(),
            relay,
        },
    );
    let action = format!("{}?tx={}", state.sso, urlencoding::encode(&tx));
    Html(format!(
        r#"<!doctype html><form id="idp-form-login" method="post" action="{action}"><input name="username"><input type="password" name="password"><button type="submit">Sign in</button></form>"#
    )).into_response()
}
async fn saml_login(
    State(state): State<Arc<App>>,
    Query(q): Query<TxQuery>,
    Form(form): Form<LoginForm>,
) -> Response {
    let opened = {
        let mut inner = state.inner.lock().expect("lock");
        let Some(pending) = inner.saml_pending.remove(&q.tx) else {
            return text(StatusCode::BAD_REQUEST, "unknown login");
        };
        let Some(user) = inner.users.get(&form.username).cloned() else {
            return text(StatusCode::UNAUTHORIZED, "invalid credentials");
        };
        if !same(&user.password, &form.password) {
            return text(StatusCode::UNAUTHORIZED, "invalid credentials");
        }
        let session = Session {
            username: form.username,
            sub: user.sub,
            index: rid(),
        };
        let cookie = rid();
        inner.sessions.insert(cookie.clone(), session.clone());
        (pending, session, cookie)
    };
    let Some(client) = state
        .inner
        .lock()
        .expect("lock")
        .saml
        .get(&opened.0.entity)
        .cloned()
    else {
        return text(StatusCode::BAD_REQUEST, "unknown service provider");
    };
    let mut response = saml_post(
        &state,
        &client,
        &opened.1,
        &opened.0.request_id,
        &opened.0.relay,
    )
    .await;
    response
        .headers_mut()
        .insert(header::SET_COOKIE, cookie_header(&opened.2, 3600));
    response
}
async fn saml_post(
    state: &App,
    client: &SamlClient,
    session: &Session,
    request_id: &str,
    relay: &str,
) -> Response {
    let assertion_id = rid();
    let response_id = rid();
    let when = stamp();
    let assertion = format!(
        r#"<saml:Assertion xmlns:saml="{SAML}" ID="{assertion_id}" Version="2.0" IssueInstant="{when}"><saml:Issuer>{}</saml:Issuer>{}<saml:Subject><saml:NameID>{}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData InResponseTo="{request_id}" Recipient="{}" NotOnOrAfter="{}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="{}" NotOnOrAfter="{}"><saml:AudienceRestriction><saml:Audience>{}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="{when}" SessionIndex="{}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement></saml:Assertion>"#,
        escape(&state.issuer),
        signature_placeholder(&assertion_id),
        escape(&session.username),
        escape(&client.acs),
        future(300),
        future(-30),
        future(300),
        escape(&client.entity),
        escape(&session.index)
    );
    let Ok(mut body) = sign_xml(state, &assertion, &format!("{SAML}:Assertion")).await else {
        return text(StatusCode::INTERNAL_SERVER_ERROR, "signing failed");
    };
    if client.encrypt {
        let Some(cert) = &client.encryption_pem else {
            return text(StatusCode::BAD_REQUEST, "encryption certificate required");
        };
        let Ok(encrypted) = encrypt_assertion(state, &body, cert).await else {
            return text(StatusCode::INTERNAL_SERVER_ERROR, "encryption failed");
        };
        body = encrypted;
    }
    let response_sig = if client.sign_response {
        signature_placeholder(&response_id)
    } else {
        String::new()
    };
    let wrapped = format!(
        r#"<samlp:Response xmlns:samlp="{SAMLP}" xmlns:saml="{SAML}" ID="{response_id}" Version="2.0" IssueInstant="{when}" Destination="{}" InResponseTo="{request_id}"><saml:Issuer>{}</saml:Issuer>{response_sig}<samlp:Status><samlp:StatusCode Value="{SUCCESS}"/></samlp:Status>{body}</samlp:Response>"#,
        escape(&client.acs),
        escape(&state.issuer)
    );
    let xml = if client.sign_response {
        match sign_xml(state, &wrapped, &format!("{SAMLP}:Response")).await {
            Ok(value) => value,
            Err(()) => return text(StatusCode::INTERNAL_SERVER_ERROR, "signing failed"),
        }
    } else {
        wrapped
    };
    state.inner.lock().expect("lock").parts.push(Part {
        index: session.index.clone(),
        entity: client.entity.clone(),
    });
    post_form(
        &client.acs,
        "SAMLResponse",
        &STANDARD.encode(xml.as_bytes()),
        relay,
    )
}
fn post_form(action: &str, field: &str, value: &str, relay: &str) -> Response {
    Html(format!(
        r#"<!doctype html><form method="post" action="{}"><input name="{field}" value="{}"><input name="RelayState" value="{}"></form>"#,
        escape(action), escape(value), escape(relay)
    )).into_response()
}

async fn start_logout(
    state: &App,
    client: &SamlClient,
    root: Node<'_, '_>,
    relay: Option<String>,
) -> Response {
    let Some(request_id) = root.attribute("ID") else {
        return text(StatusCode::BAD_REQUEST, "missing request id");
    };
    let Some(name_id) = child_text(root, "NameID") else {
        return text(StatusCode::BAD_REQUEST, "missing name id");
    };
    let index = child_text(root, "SessionIndex").unwrap_or_default();
    let queue = {
        let mut inner = state.inner.lock().expect("lock");
        inner.sessions.retain(|_, session| session.index != index);
        let queue = inner
            .parts
            .iter()
            .filter(|p| p.index == index && p.entity != client.entity)
            .map(|p| p.entity.clone())
            .collect::<Vec<_>>();
        inner.parts.retain(|p| p.index != index);
        queue
    };
    let job = LogoutJob {
        initiator_slo: client.slo.clone(),
        initiator_request: request_id.to_owned(),
        relay,
        index,
        name_id,
        queue,
    };
    next_logout(state, job).await
}
async fn next_logout(state: &App, mut job: LogoutJob) -> Response {
    let client = loop {
        let Some(entity) = job.queue.pop() else {
            return logout_redirect(
                state,
                &job.initiator_slo,
                &job.initiator_request,
                job.relay.as_deref(),
            )
            .await;
        };
        if let Some(client) = state.inner.lock().expect("lock").saml.get(&entity).cloned() {
            break client;
        }
    };
    let request_id = rid();
    let relay = rid();
    let xml = format!(
        r#"<samlp:LogoutRequest xmlns:samlp="{SAMLP}" xmlns:saml="{SAML}" ID="{request_id}" Version="2.0" IssueInstant="{}" Destination="{}"><saml:Issuer>{}</saml:Issuer>{}<saml:NameID>{}</saml:NameID><samlp:SessionIndex>{}</samlp:SessionIndex></samlp:LogoutRequest>"#,
        stamp(),
        escape(&client.slo),
        escape(&state.issuer),
        if client.force_post {
            signature_placeholder(&request_id)
        } else {
            String::new()
        },
        escape(&job.name_id),
        escape(&job.index)
    );
    // POST carries an XML signature. Redirect carries only the detached query signature;
    // an embedded XML signature on that binding is rejected by the service provider.
    if client.force_post {
        let Ok(signed) = sign_xml(state, &xml, &format!("{SAMLP}:LogoutRequest")).await else {
            return text(StatusCode::INTERNAL_SERVER_ERROR, "signing failed");
        };
        state
            .inner
            .lock()
            .expect("lock")
            .logout
            .insert(request_id, job);
        return post_form(
            &client.slo,
            "SAMLRequest",
            &STANDARD.encode(signed.as_bytes()),
            &relay,
        );
    }
    state
        .inner
        .lock()
        .expect("lock")
        .logout
        .insert(request_id, job);
    match signed_redirect(
        &state.dir,
        &state.key_pem,
        &client.slo,
        &xml,
        Some(&relay),
        "SAMLRequest",
    ) {
        Ok(url) => found(&url),
        Err(()) => text(StatusCode::INTERNAL_SERVER_ERROR, "signing failed"),
    }
}
async fn finish_logout(state: &App, message: &RedirectMessage) -> Response {
    let Ok(doc) = Document::parse(&message.xml) else {
        return text(StatusCode::BAD_REQUEST, "malformed xml");
    };
    let root = doc.root_element();
    let Some(entity) = child_text(root, "Issuer") else {
        return text(StatusCode::BAD_REQUEST, "missing issuer");
    };
    let Some(client) = state.inner.lock().expect("lock").saml.get(&entity).cloned() else {
        return text(StatusCode::BAD_REQUEST, "unknown service provider");
    };
    if !verify_query(state, message, &client.signing_pem).await {
        return text(StatusCode::BAD_REQUEST, "signed response rejected");
    }
    let Some(in_response_to) = root.attribute("InResponseTo") else {
        return text(StatusCode::BAD_REQUEST, "missing correlation");
    };
    let Some(job) = state
        .inner
        .lock()
        .expect("lock")
        .logout
        .remove(in_response_to)
    else {
        return text(StatusCode::BAD_REQUEST, "unknown logout");
    };
    next_logout(state, job).await
}
async fn logout_redirect(
    state: &App,
    slo: &str,
    request_id: &str,
    relay: Option<&str>,
) -> Response {
    let id = rid();
    let xml = format!(
        r#"<samlp:LogoutResponse xmlns:samlp="{SAMLP}" xmlns:saml="{SAML}" ID="{id}" Version="2.0" IssueInstant="{}" Destination="{}" InResponseTo="{}"><saml:Issuer>{}</saml:Issuer><samlp:Status><samlp:StatusCode Value="{SUCCESS}"/></samlp:Status></samlp:LogoutResponse>"#,
        stamp(),
        escape(slo),
        escape(request_id),
        escape(&state.issuer)
    );
    match signed_redirect(&state.dir, &state.key_pem, slo, &xml, relay, "SAMLResponse") {
        Ok(url) => found(&url),
        Err(()) => text(StatusCode::INTERNAL_SERVER_ERROR, "signing failed"),
    }
}

fn redirect_message(raw: &str) -> Result<RedirectMessage, ()> {
    let mut encoded = HashMap::new();
    for segment in raw.split('&') {
        let Some((key, value)) = segment.split_once('=') else {
            continue;
        };
        if matches!(
            key,
            "SAMLRequest" | "SAMLResponse" | "RelayState" | "SigAlg" | "Signature"
        ) {
            encoded.insert(key, value);
        }
    }
    let kind = match (
        encoded.contains_key("SAMLRequest"),
        encoded.contains_key("SAMLResponse"),
    ) {
        (true, false) => "SAMLRequest",
        (false, true) => "SAMLResponse",
        _ => return Err(()),
    };
    let sig_alg = encoded.get("SigAlg").copied().ok_or(())?;
    let alg = urlencoding::decode(sig_alg).map_err(|_| ())?;
    if alg != RSA_SHA256 {
        return Err(());
    }
    let signature = STANDARD
        .decode(
            urlencoding::decode(encoded["Signature"])
                .map_err(|_| ())?
                .as_bytes(),
        )
        .map_err(|_| ())?;
    let signed_input = format!(
        "{kind}={}{}&SigAlg={sig_alg}",
        encoded[kind],
        encoded
            .get("RelayState")
            .map(|r| format!("&RelayState={r}"))
            .unwrap_or_default()
    );
    let payload = urlencoding::decode(encoded[kind]).map_err(|_| ())?;
    let bytes = STANDARD.decode(payload.as_bytes()).map_err(|_| ())?;
    let mut xml = String::new();
    DeflateDecoder::new(bytes.as_slice())
        .read_to_string(&mut xml)
        .map_err(|_| ())?;
    let relay = encoded
        .get("RelayState")
        .map(|v| urlencoding::decode(v).map(|s| s.into_owned()))
        .transpose()
        .map_err(|_| ())?;
    Ok(RedirectMessage {
        kind: kind.into(),
        xml,
        relay,
        signed_input,
        signature,
    })
}
async fn verify_query(state: &App, message: &RedirectMessage, cert_pem: &str) -> bool {
    let cert_path = state.dir.join(format!("sp-{}.pem", rid()));
    let pub_path = state.dir.join(format!("sp-{}.pub", rid()));
    let input = state.dir.join(format!("in-{}", rid()));
    let sig = state.dir.join(format!("sig-{}", rid()));
    if fs::write(&cert_path, cert_pem).is_err()
        || fs::write(&input, &message.signed_input).is_err()
        || fs::write(&sig, &message.signature).is_err()
    {
        return false;
    }
    let pubkey = tokio::process::Command::new("openssl")
        .args(["x509", "-in"])
        .arg(&cert_path)
        .args(["-pubkey", "-noout"])
        .output()
        .await;
    let Ok(pubkey) = pubkey else { return false };
    if !pubkey.status.success() || fs::write(&pub_path, pubkey.stdout).is_err() {
        return false;
    }
    tokio::process::Command::new("openssl")
        .args(["dgst", "-sha256", "-verify"])
        .arg(&pub_path)
        .arg("-signature")
        .arg(&sig)
        .arg(&input)
        .output()
        .await
        .map(|o| o.status.success())
        .unwrap_or(false)
}
fn signed_redirect(
    dir: &Path,
    key_pem: &str,
    target: &str,
    xml: &str,
    relay: Option<&str>,
    param: &str,
) -> Result<String, ()> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(xml.as_bytes()).map_err(|_| ())?;
    let raw = encoder.finish().map_err(|_| ())?;
    let encoded = STANDARD.encode(raw);
    let encoded_message: String = urlencoding::encode(&encoded).into();
    let encoded_alg: String = urlencoding::encode(RSA_SHA256).into();
    let encoded_relay = relay
        .map(|r| format!("&RelayState={}", urlencoding::encode(r)))
        .unwrap_or_default();
    let signing_input = format!("{param}={encoded_message}{encoded_relay}&SigAlg={encoded_alg}");
    let key = dir.join("idp.key");
    if !key.exists() {
        fs::write(&key, key_pem).map_err(|_| ())?;
    }
    let input = dir.join(format!("sign-{}", rid()));
    fs::write(&input, &signing_input).map_err(|_| ())?;
    let output = std::process::Command::new("openssl")
        .args(["dgst", "-sha256", "-sign"])
        .arg(&key)
        .arg(&input)
        .output()
        .map_err(|_| ())?;
    if !output.status.success() {
        return Err(());
    }
    let signature: String = urlencoding::encode(&STANDARD.encode(output.stdout)).into();
    Ok(format!("{target}?{signing_input}&Signature={signature}"))
}
async fn sign_xml(state: &App, xml: &str, node: &str) -> Result<String, ()> {
    let id = rid();
    let input = state.dir.join(format!("tpl-{id}.xml"));
    let output = state.dir.join(format!("signed-{id}.xml"));
    fs::write(&input, xml).map_err(|_| ())?;
    let key = format!(
        "{},{}",
        state.dir.join("idp.key").display(),
        state.dir.join("idp.pem").display()
    );
    let result = tokio::process::Command::new(xmlsec())
        .args(["--sign", "--id-attr:ID", node, "--privkey-pem:idp"])
        .arg(key)
        .arg("--output")
        .arg(&output)
        .arg(&input)
        .output()
        .await
        .map_err(|_| ())?;
    if !result.status.success() {
        return Err(());
    }
    let mut text = fs::read_to_string(output).map_err(|_| ())?;
    if let Some(rest) = text.strip_prefix("<?xml")
        && let Some(end) = rest.find("?>")
    {
        text = rest[end + 2..].trim().to_owned();
    }
    Ok(text)
}
async fn encrypt_assertion(state: &App, assertion: &str, cert_pem: &str) -> Result<String, ()> {
    let id = rid();
    let data = state.dir.join(format!("assert-{id}.xml"));
    let cert = state.dir.join(format!("enc-{id}.pem"));
    let template = state.dir.join(format!("enc-tpl-{id}.xml"));
    let output = state.dir.join(format!("enc-out-{id}.xml"));
    fs::write(&data, assertion).map_err(|_| ())?;
    fs::write(&cert, cert_pem).map_err(|_| ())?;
    fs::write(&template, format!(
        r##"<saml:EncryptedAssertion xmlns:saml="{SAML}" xmlns:xenc="http://www.w3.org/2001/04/xmlenc#" xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><xenc:EncryptedData Type="http://www.w3.org/2001/04/xmlenc#Element"><xenc:EncryptionMethod Algorithm="http://www.w3.org/2009/xmlenc11#aes256-gcm"/><ds:KeyInfo><xenc:EncryptedKey><xenc:EncryptionMethod Algorithm="http://www.w3.org/2009/xmlenc11#rsa-oaep"/><ds:KeyInfo><ds:KeyName>sp</ds:KeyName></ds:KeyInfo><xenc:CipherData><xenc:CipherValue></xenc:CipherValue></xenc:CipherData></xenc:EncryptedKey></ds:KeyInfo><xenc:CipherData><xenc:CipherValue></xenc:CipherValue></xenc:CipherData></xenc:EncryptedData></saml:EncryptedAssertion>"##
    )).map_err(|_| ())?;
    let result = tokio::process::Command::new(xmlsec())
        .args([
            "encrypt",
            "--session-key",
            "aes-256",
            "--pubkey-cert-pem:sp",
        ])
        .arg(&cert)
        .arg("--xml-data")
        .arg(&data)
        .arg("--output")
        .arg(&output)
        .arg(&template)
        .output()
        .await
        .map_err(|_| ())?;
    if !result.status.success() {
        return Err(());
    }
    let text = fs::read_to_string(output).map_err(|_| ())?;
    let body = text.split("?>").nth(1).unwrap_or(text.as_str()).trim();
    if body.contains("EncryptedAssertion") {
        return Ok(body.to_owned());
    }
    Ok(format!(
        r##"<saml:EncryptedAssertion xmlns:saml="{SAML}" xmlns:xenc="http://www.w3.org/2001/04/xmlenc#" xmlns:ds="http://www.w3.org/2000/09/xmldsig#">{body}</saml:EncryptedAssertion>"##
    ))
}
fn xmlsec() -> String {
    env::var("XMLSEC1_PATH").unwrap_or_else(|_| "xmlsec1".into())
}

async fn add_user(
    State(state): State<Arc<App>>,
    headers: HeaderMap,
    Json(body): Json<NewUser>,
) -> Response {
    if !authorized(&state, &headers) {
        return text(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if body.username.is_empty() || body.password.len() < 12 {
        return text(StatusCode::BAD_REQUEST, "invalid user");
    }
    let sub = body.sub.unwrap_or_else(|| Uuid::new_v4().to_string());
    state.inner.lock().expect("lock").users.insert(
        body.username,
        User {
            password: body.password,
            sub: sub.clone(),
        },
    );
    (StatusCode::CREATED, Json(json!({"id": sub}))).into_response()
}
async fn add_oidc(
    State(state): State<Arc<App>>,
    headers: HeaderMap,
    Json(body): Json<NewOidc>,
) -> Response {
    if !authorized(&state, &headers) {
        return text(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    state.inner.lock().expect("lock").oidc.insert(
        body.client_id,
        OidcClient {
            secret: body.secret,
            redirects: body.redirect_uris,
            post_logout: body.post_logout_redirect_uris,
        },
    );
    text(StatusCode::CREATED, "created")
}
async fn add_saml(
    State(state): State<Arc<App>>,
    headers: HeaderMap,
    Json(body): Json<NewSaml>,
) -> Response {
    if !authorized(&state, &headers) {
        return text(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let client = SamlClient {
        entity: body.entity_id.clone(),
        acs: body.acs,
        slo: body.slo,
        signing_pem: pem_cert(&body.signing_certificate),
        encryption_pem: body.encryption_certificate.map(|c| pem_cert(&c)),
        sign_response: body.sign_response,
        encrypt: body.encrypt,
        force_post: body.force_post,
    };
    state
        .inner
        .lock()
        .expect("lock")
        .saml
        .insert(body.entity_id, client);
    text(StatusCode::CREATED, "created")
}
async fn import_metadata(
    State(state): State<Arc<App>>,
    headers: HeaderMap,
    Query(flags): Query<ImportFlags>,
    body: Bytes,
) -> Response {
    if !authorized(&state, &headers) {
        return text(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let Ok(metadata) = std::str::from_utf8(&body) else {
        return text(StatusCode::BAD_REQUEST, "metadata");
    };
    let Ok(selected) = select_certificates(metadata) else {
        return text(StatusCode::BAD_REQUEST, "metadata");
    };
    let client = SamlClient {
        entity: selected.entity.clone(),
        acs: selected.acs,
        slo: selected.slo,
        signing_pem: pem_cert(&selected.signing),
        encryption_pem: selected.encryption.clone().map(|c| pem_cert(&c)),
        sign_response: flags.sign_response.unwrap_or(false),
        encrypt: flags.encrypt.unwrap_or(false),
        force_post: flags.force_post.unwrap_or(false),
    };
    state
        .inner
        .lock()
        .expect("lock")
        .saml
        .insert(selected.entity.clone(), client);
    Json(json!({"clientId": selected.entity, "attributes": {
        "saml.signing.certificate": selected.signing,
        "saml.encryption.certificate": selected.encryption.unwrap_or_default(),
    }}))
    .into_response()
}
struct Selected {
    entity: String,
    acs: String,
    slo: String,
    signing: String,
    encryption: Option<String>,
}
fn select_certificates(metadata: &str) -> Result<Selected, ()> {
    let doc = Document::parse(metadata).map_err(|_| ())?;
    let root = doc.root_element();
    let entity = root.attribute("entityID").ok_or(())?.to_owned();
    let descriptor = root
        .children()
        .find(|n| n.tag_name().name() == "SPSSODescriptor")
        .ok_or(())?;
    let mut signing = Vec::new();
    let mut encryption = None;
    for key in descriptor
        .children()
        .filter(|n| n.tag_name().name() == "KeyDescriptor")
    {
        let cert = key
            .descendants()
            .find(|n| n.tag_name().name() == "X509Certificate")
            .and_then(|n| n.text())
            .map(|t| t.chars().filter(|c| !c.is_whitespace()).collect::<String>());
        let Some(cert) = cert.filter(|c| !c.is_empty()) else {
            continue;
        };
        match key.attribute("use") {
            Some("encryption") => encryption = Some(cert),
            _ => signing.push(cert),
        }
    }
    let signing = signing.pop().ok_or(())?;
    let acs = descriptor
        .children()
        .find(|n| n.tag_name().name() == "AssertionConsumerService")
        .and_then(|n| n.attribute("Location"))
        .ok_or(())?
        .to_owned();
    let slo = descriptor
        .children()
        .find(|n| n.tag_name().name() == "SingleLogoutService")
        .and_then(|n| n.attribute("Location"))
        .unwrap_or(&acs)
        .to_owned();
    let _ = MD;
    Ok(Selected {
        entity,
        acs,
        slo,
        signing,
        encryption,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn importer_keeps_the_last_signing_certificate() {
        let xml = r##"<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="https://sp">
          <md:SPSSODescriptor><md:KeyDescriptor use="signing"><ds:X509Certificate>NEXT</ds:X509Certificate></md:KeyDescriptor>
          <md:KeyDescriptor use="signing"><ds:X509Certificate>ACTIVE</ds:X509Certificate></md:KeyDescriptor>
          <md:KeyDescriptor use="encryption"><ds:X509Certificate>ENC</ds:X509Certificate></md:KeyDescriptor>
          <md:SingleLogoutService Location="https://sp/slo"/>
          <md:AssertionConsumerService Location="https://sp/acs"/></md:SPSSODescriptor></md:EntityDescriptor>"##;
        let selected = select_certificates(xml).expect("metadata");
        assert_eq!(selected.signing, "ACTIVE");
        assert_eq!(selected.encryption.as_deref(), Some("ENC"));
        assert_eq!(selected.acs, "https://sp/acs");
    }
}
