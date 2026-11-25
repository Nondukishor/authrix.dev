#!/usr/bin/env python3
"""Positive and negative checks for the Keycloak-parity tracks.

Runs under `scripts/runtime_regression.py --keycloak-gaps`, which supplies a disposable
database (DATABASE_URL), the API (API_URL) and the browser origin. Results are written to
evidence/KC-GAPS/checks.json. SAML responses are verified independently with xmlsec1.
"""
import base64
import hashlib
import json
import os
import re
import secrets
import subprocess
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API = os.environ.get("API_URL", os.environ.get("API_BASE", "http://127.0.0.1:8080"))
ADMIN_TOKEN = os.environ["ADMIN_API_TOKEN"]
ORIGIN = os.environ.get("BROWSER_ORIGIN", "http://localhost:3000")
DB = urllib.parse.urlsplit(os.environ.get("DATABASE_URL", "postgres://x/identity_app")).path.lstrip("/")
EVIDENCE = ROOT / "evidence" / "KC-GAPS" / "checks.json"
CHECKS = []


def check(label, ok, detail=""):
    CHECKS.append({"check": label, "pass": bool(ok)})
    assert ok, f"{label}: {detail}"[:600]


def sql(q):
    return subprocess.check_output(
        ["docker", "compose", "exec", "-T", "postgres", "psql", "-X", "-U", "identity", "-d", DB, "-At",
         "-v", "ON_ERROR_STOP=1", "-c", q],
        text=True, cwd=ROOT,
    ).strip()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


def req(method, path, body=None, headers=None, form=False, full=False):
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        if form:
            data = urllib.parse.urlencode(body).encode()
            hdrs.setdefault("Content-Type", "application/x-www-form-urlencoded")
        else:
            data = json.dumps(body).encode()
            hdrs.setdefault("Content-Type", "application/json")
    r = urllib.request.Request(f"{API}{path}", data=data, headers=hdrs, method=method)
    try:
        resp = HTTP.open(r, timeout=15)
    except urllib.error.HTTPError as e:
        resp = e
    body = resp.read()
    ct = resp.headers.get("Content-Type", "")
    if ct.startswith("image/"):
        return (resp.code, body, resp.headers) if full else (resp.code, body)
    raw = body.decode()
    parsed = json.loads(raw) if "json" in ct and raw else raw
    return (resp.code, parsed, resp.headers) if full else (resp.code, parsed)


admin_hdr = {"Authorization": f"Bearer {ADMIN_TOKEN}"}

# Provision isolated tenant + realm + owner
t_slug = f"kc-gap-{uuid.uuid4().hex[:8]}"
st, t = req("POST", "/v1/tenants", {"name": t_slug, "slug": t_slug}, admin_hdr)
assert st == 201, (st, t)
tenant_id = t["id"]
st, r1 = req("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "primary"}, admin_hdr)
assert st == 201, (st, r1)
realm1 = r1["id"]
st, r2 = req("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "secondary"}, admin_hdr)
assert st == 201, (st, r2)
realm2 = r2["id"]

owner_id = str(uuid.uuid4())
role_id = str(uuid.uuid4())
org_id = str(uuid.uuid4())
sess_tok = secrets.token_hex(48)
sess_hash = hashlib.sha256(sess_tok.encode()).hexdigest()
sql(f"""
INSERT INTO organizations(id, tenant_id, realm_id, name)
VALUES ('{org_id}', '{tenant_id}', '{realm1}', 'Root');
INSERT INTO users(id, tenant_id, realm_id, username, email, email_verified, enabled, user_metadata)
VALUES ('{owner_id}', '{tenant_id}', '{realm1}', 'kcowner', 'kcowner@example.com', true, true, '{{"department":"security"}}'::jsonb);
INSERT INTO memberships(tenant_id, realm_id, organization_id, user_id)
VALUES ('{tenant_id}', '{realm1}', '{org_id}', '{owner_id}');
INSERT INTO roles(id, tenant_id, realm_id, name, workspace_operator)
VALUES ('{role_id}', '{tenant_id}', '{realm1}', 'Workspace owner', true);
INSERT INTO role_permissions(tenant_id, realm_id, role_id, permission) VALUES
  ('{tenant_id}', '{realm1}', '{role_id}', 'admin:realms:manage'),
  ('{tenant_id}', '{realm1}', '{role_id}', 'admin:applications:manage'),
  ('{tenant_id}', '{realm1}', '{role_id}', 'admin:roles:assign');
INSERT INTO role_assignments(tenant_id, realm_id, role_id, user_id, organization_id, scope)
VALUES ('{tenant_id}', '{realm1}', '{role_id}', '{owner_id}', '{org_id}', 'subtree');
INSERT INTO user_sessions(tenant_id, realm_id, user_id, token_hash, cookie_hash, expires_at, acr, amr)
VALUES ('{tenant_id}', '{realm1}', '{owner_id}', decode('{sess_hash}', 'hex'), decode('{sess_hash}', 'hex'), now() + interval '1 hour', 'urn:identity:loa:2', '["pwd","otp"]'::jsonb);
""")
owner_hdr = {"Cookie": f"identity_session={sess_tok}", "Origin": ORIGIN}

try:
    # 1. GAP-RT-LIFETIME + client_credentials
    st, disc = req("GET", f"/realms/{realm1}/.well-known/openid-configuration")
    assert st == 200 and "client_credentials" in disc["grant_types_supported"], disc
    st, cc_client = req(
        "POST",
        "/v1/clients",
        {
            "realm_id": realm1,
            "client_id": "m2m-service",
            "redirect_uris": [],
            "confidential": True,
            "client_credentials_enabled": True,
            "access_token_lifetime_seconds": 120,
            "refresh_token_idle_seconds": 300,
            "refresh_token_absolute_seconds": 600,
            "refresh_token_leeway_seconds": 15,
            "id_token_lifetime_seconds": 180,
        },
        admin_hdr,
    )
    assert st == 201 and cc_client["access_token_lifetime_seconds"] == 120, (st, cc_client)
    st, tok = req(
        "POST",
        f"/realms/{realm1}/protocol/openid-connect/token",
        {
            "grant_type": "client_credentials",
            "client_id": "m2m-service",
            "client_secret": cc_client["client_secret"],
            "scope": "api:read",
        },
        form=True,
    )
    assert st == 200 and tok["expires_in"] == 120 and "refresh_token" not in tok, (st, tok)
    st, bad_scope = req(
        "POST",
        f"/realms/{realm1}/protocol/openid-connect/token",
        {
            "grant_type": "client_credentials",
            "client_id": "m2m-service",
            "client_secret": cc_client["client_secret"],
            "scope": "openid",
        },
        form=True,
    )
    assert st == 400, (st, bad_scope)
    st, intro = req(
        "POST",
        f"/realms/{realm1}/protocol/openid-connect/token/introspect",
        {
            "token": tok["access_token"],
            "client_id": "m2m-service",
            "client_secret": cc_client["client_secret"],
        },
        form=True,
    )
    assert st == 200 and intro["active"] is True and intro["sub"] == "m2m-service", (st, intro)

    # Admin API validation negative case (< 60s access lifetime rejected)
    st, bad_cli = req(
        "POST",
        "/v1/clients",
        {
            "realm_id": realm1,
            "client_id": "bad-lifetime",
            "redirect_uris": ["https://app.example.com/cb"],
            "access_token_lifetime_seconds": 10,
        },
        admin_hdr,
    )
    assert st == 400, (st, bad_cli)

    # Refresh token rotation, ID token lifetime, leeway overlap & absolute expiry
    rt1 = secrets.token_hex(48)
    rt1_hash = hashlib.sha256(rt1.encode()).hexdigest()
    fam_id = str(uuid.uuid4())
    sql(f"""
    INSERT INTO oauth_tokens(token_hash, family_id, realm_id, client_pk, tenant_id, user_id, kind, scope, expires_at, absolute_expires_at, session_hash)
    VALUES (decode('{rt1_hash}','hex'), '{fam_id}', '{realm1}', '{cc_client["id"]}', '{tenant_id}', '{owner_id}', 'refresh', 'openid profile', now() + interval '300 seconds', now() + interval '600 seconds', decode('{sess_hash}','hex'));
    """)
    st, rot1 = req(
        "POST",
        f"/realms/{realm1}/protocol/openid-connect/token",
        {
            "grant_type": "refresh_token",
            "client_id": "m2m-service",
            "client_secret": cc_client["client_secret"],
            "refresh_token": rt1,
        },
        form=True,
    )
    assert st == 200 and rot1["expires_in"] == 120 and "refresh_token" in rot1, (st, rot1)

    # Replay rt1 within 15s leeway -> rejected, but family NOT revoked
    st, rep_in_leeway = req(
        "POST",
        f"/realms/{realm1}/protocol/openid-connect/token",
        {
            "grant_type": "refresh_token",
            "client_id": "m2m-service",
            "client_secret": cc_client["client_secret"],
            "refresh_token": rt1,
        },
        form=True,
    )
    assert st == 400, (st, rep_in_leeway)
    rt2 = rot1["refresh_token"]
    rt2_hash = hashlib.sha256(rt2.encode()).hexdigest()
    assert sql(f"SELECT revoked_at IS NULL FROM oauth_tokens WHERE token_hash=decode('{rt2_hash}','hex');") == "t"

    # Backdate consumed_at outside 15s leeway, replay rt1 -> revokes entire family
    sql(f"UPDATE oauth_tokens SET consumed_at = now() - interval '30 seconds' WHERE token_hash=decode('{rt1_hash}','hex');")
    st, rep_outside = req(
        "POST",
        f"/realms/{realm1}/protocol/openid-connect/token",
        {
            "grant_type": "refresh_token",
            "client_id": "m2m-service",
            "client_secret": cc_client["client_secret"],
            "refresh_token": rt1,
        },
        form=True,
    )
    assert st == 400, (st, rep_outside)
    assert sql(f"SELECT revoked_at IS NOT NULL FROM oauth_tokens WHERE token_hash=decode('{rt2_hash}','hex');") == "t"

    # Absolute expiry enforcement
    rt_abs = secrets.token_hex(48)
    rt_abs_hash = hashlib.sha256(rt_abs.encode()).hexdigest()
    sql(f"""
    INSERT INTO oauth_tokens(token_hash, family_id, realm_id, client_pk, tenant_id, user_id, kind, scope, expires_at, absolute_expires_at, session_hash)
    VALUES (decode('{rt_abs_hash}','hex'), '{uuid.uuid4()}', '{realm1}', '{cc_client["id"]}', '{tenant_id}', '{owner_id}', 'refresh', 'openid', now() + interval '300 seconds', now() - interval '1 second', decode('{sess_hash}','hex'));
    """)
    st, abs_exp = req(
        "POST",
        f"/realms/{realm1}/protocol/openid-connect/token",
        {
            "grant_type": "refresh_token",
            "client_id": "m2m-service",
            "client_secret": cc_client["client_secret"],
            "refresh_token": rt_abs,
        },
        form=True,
    )
    assert st == 400, (st, abs_exp)
    print("PASS 1: GAP-RT-LIFETIME + client_credentials")

    check("track 1: client lifetimes, rotation leeway, absolute expiry, client_credentials", True)

    # 2. Realm import / export
    st, _ = req("GET", f"/realms/{realm1}/buyer-api/realm/export", headers={"Origin": ORIGIN})
    check("export requires a session", st == 401, st)
    st, bundle = req("GET", f"/realms/{realm1}/buyer-api/realm/export", headers=owner_hdr)
    check("owner export", st == 200 and bundle["schema_version"] == 1
          and any(c["client_id"] == "m2m-service" for c in bundle["clients"]), (st, str(bundle)[:200]))
    check("export carries no secrets", "secret_hash" not in json.dumps(bundle)
          and all("client_secret" not in c for c in bundle["clients"]))
    st, imp = req("POST", f"/v1/realms/{realm2}/import", bundle)
    check("import requires operator bearer", st == 401, st)
    st, imp = req("POST", f"/v1/realms/{realm2}/import", bundle, admin_hdr)
    check("operator import", st == 200 and imp["clients_imported"] >= 1 and len(imp["generated_client_secrets"]) >= 1,
          (st, imp))
    st, again = req("POST", f"/v1/realms/{realm2}/import", bundle, admin_hdr)
    check("re-import is create-only", st == 200 and again["clients_imported"] == 0 and again["roles_imported"] == 0
          and again["scopes_imported"] == 0, (st, again))
    st, _ = req("POST", f"/v1/realms/{realm2}/import", dict(bundle, schema_version=99), admin_hdr)
    check("unknown schema_version rejected", st == 400, st)
    escalate = dict(bundle, roles=[{"name": "Shadow operator", "workspace_operator": True,
                                    "permissions": ["admin:everything"]}], client_scopes=[], clients=[])
    st, _ = req("POST", f"/realms/{realm1}/buyer-api/realm/import", escalate, owner_hdr)
    check("buyer import cannot create a workspace operator role", st == 403, st)
    widen = dict(escalate, roles=[{"name": "workspace OWNER", "workspace_operator": False,
                                   "permissions": ["admin:everything"]}])
    st, res = req("POST", f"/realms/{realm1}/buyer-api/realm/import", widen, owner_hdr)
    check("buyer import leaves an existing role unchanged", st == 200 and res["roles_imported"] == 0
          and sql(f"SELECT count(*) FROM role_permissions WHERE role_id='{role_id}' AND permission='admin:everything';") == "0",
          (st, res))
    reserved = dict(escalate, roles=[], client_scopes=[{"name": "evil", "mappers": [
        {"name": "sub-override", "mapper_type": "user_property",
         "config": {"claim": "sub", "property": "email", "id_token": True, "userinfo": True}}]}])
    st, _ = req("POST", f"/realms/{realm1}/buyer-api/realm/import", reserved, owner_hdr)
    check("import rejects a mapper that overrides a reserved claim", st == 400
          and sql(f"SELECT count(*) FROM client_scopes WHERE realm_id='{realm1}' AND name='evil';") == "0", st)
    bad_redirect = dict(escalate, roles=[], clients=[dict(bundle["clients"][0], client_id="bad-redirect",
                                                          redirect_uris=["http://insecure.example/cb"])])
    st, _ = req("POST", f"/v1/realms/{realm2}/import", bad_redirect, admin_hdr)
    check("import rejects non-HTTPS redirect URIs", st == 400, st)
    print("PASS 2: Realm Import / Export")

    # 3. SAML 2.0 IdP
    st, md = req("GET", f"/realms/{realm1}/protocol/saml/metadata")
    check("IdP metadata", st == 200 and "IDPSSODescriptor" in md and "X509Certificate" in md, st)
    st, md2 = req("GET", f"/realms/{realm1}/protocol/saml/metadata")
    cert_b64 = re.search(r"<ds:X509Certificate>([^<]+)</ds:X509Certificate>", md).group(1)
    check("signing certificate is stable across requests", cert_b64 in md2)
    st, _ = req("POST", f"/realms/{realm1}/buyer-api/saml-idp/clients",
                {"entity_id": "https://sp.example.com/meta", "acs_url": "http://sp.example.com/acs"}, owner_hdr)
    check("SP registration requires an HTTPS ACS", st == 400, st)
    st, _ = req("POST", f"/realms/{realm1}/buyer-api/saml-idp/clients",
                {"entity_id": "https://sp.example.com/meta", "acs_url": "https://sp.example.com/acs"},
                {"Origin": ORIGIN})
    check("SP registration requires a session", st == 401, st)
    st, sp = req("POST", f"/realms/{realm1}/buyer-api/saml-idp/clients",
                 {"entity_id": "https://sp.example.com/meta", "acs_url": "https://sp.example.com/acs"}, owner_hdr)
    check("SP registration", st == 201, (st, sp))

    def saml_query(xml, relay=None):
        co = zlib.compressobj(wbits=-15)
        params = {"SAMLRequest": base64.b64encode(co.compress(xml.encode()) + co.flush()).decode()}
        if relay is not None:
            params["RelayState"] = relay
        return urllib.parse.urlencode(params)

    def authn(issuer="https://sp.example.com/meta", acs="https://sp.example.com/acs", rid="_req1"):
        return ('<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" '
                f'xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="{rid}" Version="2.0" '
                f'IssueInstant="2026-11-14T00:00:00Z" AssertionConsumerServiceURL="{acs}">'
                f'<saml:Issuer>{issuer}</saml:Issuer></samlp:AuthnRequest>')

    st, _, h = req("GET", f"/realms/{realm1}/protocol/saml/sso?{saml_query(authn(), 'rs1')}", full=True)
    location = h.get("Location", "")
    check("SSO without a session redirects to sign-in and resumes the request",
          st in (302, 303) and location.startswith("/browser/login?return_to=%2Frealms%2F")
          and "%2Fprotocol%2Fsaml%2Fsso%3FSAMLRequest%3D" in location, (st, location))
    st, sso_html = req("GET", f"/realms/{realm1}/protocol/saml/sso?{saml_query(authn(rid='_req-ok'), 'rs1')}",
                       headers=owner_hdr)
    check("SSO issues an auto-post form to the registered ACS", st == 200 and 'name="SAMLResponse"' in sso_html
          and 'action="https://sp.example.com/acs"' in sso_html and 'value="rs1"' in sso_html, st)
    resp_xml = base64.b64decode(re.search(r'name="SAMLResponse" value="([^"]+)"', sso_html).group(1)).decode()
    check("response binds InResponseTo, Destination, Audience and subject",
          'InResponseTo="_req-ok"' in resp_xml and 'Destination="https://sp.example.com/acs"' in resp_xml
          and "<saml:Audience>https://sp.example.com/meta</saml:Audience>" in resp_xml
          and "kcowner@example.com" in resp_xml)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        pem = "-----BEGIN CERTIFICATE-----\n" + "\n".join(
            cert_b64[i:i + 64] for i in range(0, len(cert_b64), 64)) + "\n-----END CERTIFICATE-----\n"
        (tmp / "idp.pem").write_text(pem)

        def xmlsec_verifies(document):
            (tmp / "resp.xml").write_text(document)
            # The embedded certificate must chain to (equal) the metadata certificate.
            r = subprocess.run(["xmlsec1", "--verify", "--id-attr:ID", "urn:oasis:names:tc:SAML:2.0:assertion:Assertion",
                                "--trusted-pem", str(tmp / "idp.pem"), str(tmp / "resp.xml")],
                               capture_output=True, text=True)
            return r.returncode == 0, r.stderr[-400:]

        os.environ.get("SAML_DEBUG_OUT") and Path(os.environ["SAML_DEBUG_OUT"]).write_text(resp_xml)
        ok, err = xmlsec_verifies(resp_xml)
        check("xmlsec1 verifies the assertion signature with the metadata certificate", ok, err)
        ok, _ = xmlsec_verifies(resp_xml.replace("kcowner@example.com", "attacker@example.com"))
        check("xmlsec1 rejects a tampered NameID", not ok)
    st, _ = req("GET", f"/realms/{realm1}/protocol/saml/sso?{saml_query(authn(acs='https://evil.example.com/acs'))}",
                headers=owner_hdr)
    check("ACS mismatch rejected", st == 403, st)
    st, _ = req("GET", f"/realms/{realm1}/protocol/saml/sso?{saml_query(authn(issuer='https://unknown.example/sp'))}",
                headers=owner_hdr)
    check("unregistered SP rejected", st == 403, st)
    st, _ = req("GET", f"/realms/{realm1}/protocol/saml/sso?{saml_query(authn(), 'x' * 1025)}", headers=owner_hdr)
    check("oversized RelayState rejected", st == 400, st)
    sql(f"INSERT INTO saml_idp_clients(tenant_id, realm_id, entity_id, acs_url) VALUES "
        f"('{tenant_id}','{realm2}','https://sp.example.com/meta','https://sp.example.com/acs');")
    st, _ = req("GET", f"/realms/{realm2}/protocol/saml/sso?{saml_query(authn())}", headers=owner_hdr)
    check("a session from another realm gets no assertion", st == 401, st)
    print("PASS 3: SAML 2.0 IdP")

    # 4. Pending-email verification + passkey conditional UI
    st, _ = req("PUT", f"/realms/{realm1}/account-api/profile",
                {"email": "kcowner-new@example.com", "first_name": "KC", "last_name": "Owner"}, owner_hdr)
    check("profile email change accepted", st in (200, 204), st)
    check("email change waits for verification",
          sql(f"SELECT email, pending_email, email_verified FROM users WHERE id='{owner_id}';")
          == "kcowner@example.com|kcowner-new@example.com|t")

    def pending_token(address):
        key = secrets.token_hex(32)
        sql(f"INSERT INTO action_tokens(token_hash,kind,tenant_id,user_id,realm_id,email,expires_at) VALUES "
            f"(decode('{hashlib.sha256(key.encode()).hexdigest()}','hex'),'verify_pending','{tenant_id}','{owner_id}',"
            f"'{realm1}','{address}',now()+interval '10 minutes');")
        return key

    stale = pending_token("kcowner-old@example.com")
    st, _ = req("POST", "/browser/verify-email", {"key": stale}, {"Origin": ORIGIN}, form=True)
    check("a link for a superseded pending address is rejected", st == 400
          and sql(f"SELECT email FROM users WHERE id='{owner_id}';") == "kcowner@example.com", st)
    key = pending_token("kcowner-new@example.com")
    st, _ = req("POST", "/browser/verify-email", {"key": key}, {"Origin": "https://evil.example"}, form=True)
    check("verification from a foreign origin is rejected", st == 403, st)
    st, _ = req("POST", "/browser/verify-email", {"key": key}, {"Origin": ORIGIN}, form=True)
    check("verification swaps the address", st in (200, 303)
          and sql(f"SELECT email, pending_email IS NULL, email_verified FROM users WHERE id='{owner_id}';")
          == "kcowner-new@example.com|t|t", st)
    st, _ = req("POST", "/browser/verify-email", {"key": key}, {"Origin": ORIGIN}, form=True)
    check("verification link is single-use", st == 400, st)
    st, pk_js = req("GET", "/browser/passkey.js")
    check("passkey script offers conditional mediation", st == 200 and "isConditionalMediationAvailable" in pk_js, st)
    print("PASS 4: Pending-email verification + Passkeys Conditional UI")

    # 5. Authorization services
    st, res = req("POST", f"/realms/{realm1}/buyer-api/authz/resources", {"name": "invoice-api", "uri": "/invoices"}, owner_hdr)
    check("create resource", st == 201, (st, res))
    st, _ = req("POST", f"/realms/{realm1}/buyer-api/authz/resources", {"name": "x"}, {"Origin": ORIGIN})
    check("authz administration requires a session", st == 401, st)
    st, sc = req("POST", f"/realms/{realm1}/buyer-api/authz/scopes", {"name": "read"}, owner_hdr)
    check("create scope", st == 201, (st, sc))
    st, pol = req("POST", f"/realms/{realm1}/buyer-api/authz/policies", {
        "name": "sec-dept-policy", "policy_type": "attribute", "logic": "positive",
        "config": {"rules": [{"source": "user_metadata", "key": "department", "op": "eq", "value": "security"}]}},
        owner_hdr)
    check("create attribute policy", st == 201, (st, pol))
    st, perm = req("POST", f"/realms/{realm1}/buyer-api/authz/permissions", {
        "name": "invoice-read-perm", "resource_id": res["id"], "scope_id": sc["id"], "policy_id": pol["id"]}, owner_hdr)
    check("create permission", st == 201, (st, perm))
    foreign_policy = str(uuid.uuid4())
    sql(f"INSERT INTO authz_policies(id, tenant_id, realm_id, name, policy_type, config) VALUES "
        f"('{foreign_policy}','{tenant_id}','{realm2}','foreign','role','{{\"roles\":[\"x\"]}}');")
    st, _ = req("POST", f"/realms/{realm1}/buyer-api/authz/permissions", {
        "name": "cross-realm", "resource_id": res["id"], "policy_id": foreign_policy}, owner_hdr)
    check("permission cannot reference another realm's policy", st in (400, 404), st)

    def evaluate(user, resource="invoice-api", scope="read"):
        return req("POST", f"/realms/{realm1}/buyer-api/authz/evaluate",
                   {"user_id": user, "resource": resource, "scope": scope}, owner_hdr)

    st, ev = evaluate(owner_id)
    check("matching attribute permits", st == 200 and ev["decision"] == "permit"
          and ev["matched_permissions"] == ["invoice-read-perm"], (st, ev))
    other_user = str(uuid.uuid4())
    sql(f"INSERT INTO users(id, tenant_id, realm_id, username, enabled, user_metadata) VALUES "
        f"('{other_user}','{tenant_id}','{realm1}','kc-sales',true,'{{\"department\":\"sales\"}}'::jsonb);")
    st, ev = evaluate(other_user)
    check("non-matching attribute denies", st == 200 and ev["decision"] == "deny", (st, ev))
    st, ev = evaluate(owner_id, resource="unknown-resource")
    check("unknown resource denies", st == 200 and ev["decision"] == "deny", (st, ev))
    st, ev = evaluate(owner_id, scope="delete")
    check("unknown scope denies", st == 200 and ev["decision"] == "deny", (st, ev))
    st, _ = evaluate(str(uuid.uuid4()))
    check("unknown user is not evaluated", st == 404, st)
    print("PASS 5: Authorization Services (RBAC/ABAC)")

    # 6. Administrator impersonation
    support, alice, boss, pending_user = (str(uuid.uuid4()) for _ in range(4))
    support_role, boss_role = str(uuid.uuid4()), str(uuid.uuid4())

    def new_session(user, acr="urn:identity:loa:2"):
        token = secrets.token_hex(48)
        digest = hashlib.sha256(token.encode()).hexdigest()
        sql(f"INSERT INTO user_sessions(tenant_id, realm_id, user_id, token_hash, cookie_hash, expires_at, acr, amr) "
            f"VALUES ('{tenant_id}','{realm1}','{user}',decode('{digest}','hex'),decode('{digest}','hex'),"
            f"now()+interval '1 hour','{acr}','[\"pwd\",\"otp\"]'::jsonb);")
        return {"Cookie": f"identity_session={token}", "Origin": ORIGIN}

    sql(f"""
    INSERT INTO users(id, tenant_id, realm_id, username, email, email_verified, enabled) VALUES
      ('{support}','{tenant_id}','{realm1}','support','support@example.com',true,true),
      ('{alice}','{tenant_id}','{realm1}','alice','alice@example.com',true,true),
      ('{boss}','{tenant_id}','{realm1}','boss','boss@example.com',true,true),
      ('{pending_user}','{tenant_id}','{realm1}','pending','pending@example.com',true,true);
    INSERT INTO memberships(tenant_id, realm_id, organization_id, user_id) VALUES
      ('{tenant_id}','{realm1}','{org_id}','{support}'),('{tenant_id}','{realm1}','{org_id}','{alice}'),
      ('{tenant_id}','{realm1}','{org_id}','{boss}'),('{tenant_id}','{realm1}','{org_id}','{pending_user}');
    INSERT INTO roles(id, tenant_id, realm_id, name) VALUES
      ('{support_role}','{tenant_id}','{realm1}','Support'),('{boss_role}','{tenant_id}','{realm1}','Billing');
    INSERT INTO role_permissions(tenant_id, realm_id, role_id, permission) VALUES
      ('{tenant_id}','{realm1}','{support_role}','admin:users:read'),
      ('{tenant_id}','{realm1}','{support_role}','admin:users:manage'),
      ('{tenant_id}','{realm1}','{support_role}','admin:users:impersonate'),
      ('{tenant_id}','{realm1}','{boss_role}','admin:billing:manage');
    INSERT INTO role_assignments(tenant_id, realm_id, role_id, user_id, organization_id, scope) VALUES
      ('{tenant_id}','{realm1}','{support_role}','{support}','{org_id}','subtree'),
      ('{tenant_id}','{realm1}','{boss_role}','{boss}','{org_id}','local');
    INSERT INTO user_required_actions(tenant_id, user_id, action) VALUES ('{tenant_id}','{pending_user}','UPDATE_PASSWORD');
    """)
    imp = lambda target: f"/realms/{realm1}/admin-api/orgs/{org_id}/users/{target}/impersonate"
    st, _ = req("POST", imp(alice), {}, owner_hdr)
    check("impersonation needs admin:users:impersonate", st == 403, st)
    st, _ = req("POST", imp(alice), {}, new_session(support, "urn:identity:loa:1"))
    check("impersonation needs a strongly authenticated session", st == 403, st)
    support_hdr = new_session(support)
    st, _ = req("POST", imp(alice), {}, {"Cookie": support_hdr["Cookie"]})
    check("impersonation needs an allowed origin", st == 403, st)
    st, _ = req("POST", imp(support), {}, support_hdr)
    check("an administrator cannot impersonate themselves", st == 403, st)
    st, _ = req("POST", imp(boss), {}, support_hdr)
    check("an administrator cannot impersonate a user holding permissions they lack", st == 403, st)
    st, _ = req("POST", imp(pending_user), {}, support_hdr)
    check("a user with pending required actions cannot be impersonated", st == 409, st)
    st, _ = req("POST", imp(str(uuid.uuid4())), {}, support_hdr)
    check("an unknown user cannot be impersonated", st == 404, st)
    st, started, h = req("POST", imp(alice), {}, support_hdr, full=True)
    cookie = re.search(r"identity_session=([0-9a-f]{96})", h.get("Set-Cookie", ""))
    check("impersonation starts a session as the user", st == 200 and cookie and started["expires_in"] == 1800
          and started["redirect"] == f"/realms/{realm1}/console/account", (st, started))
    st, _ = req("GET", f"/realms/{realm1}/account-api", headers=support_hdr)
    check("the administrator's own session ends", st == 401, st)
    as_alice = {"Cookie": f"identity_session={cookie.group(1)}", "Origin": ORIGIN}
    st, me = req("GET", f"/realms/{realm1}/account-api", headers=as_alice)
    check("the impersonated session reads the user's account", st == 200 and me["username"] == "alice", (st, me))
    check("the session records the impersonator and is capped at 30 minutes", sql(
        f"SELECT impersonator_id='{support}' AND amr='[\"impersonation\"]'::jsonb AND acr='urn:identity:loa:1' "
        f"AND refresh_expires_at<=now()+interval '30 minutes' FROM user_sessions WHERE user_id='{alice}';") == "t")
    st, body = req("PUT", f"/realms/{realm1}/account-api/profile", {"email": "attacker@example.com"}, as_alice)
    check("an impersonated session cannot change the email", st == 403 and "impersonating" in str(body), (st, body))
    st, body = req("POST", f"/realms/{realm1}/account-api/password",
                   {"current_password": "x" * 12, "new_password": "y" * 16}, as_alice)
    check("an impersonated session cannot change the password", st == 403 and "impersonating" in str(body), (st, body))
    st, body = req("POST", imp(alice), {}, as_alice)
    check("impersonation cannot be chained", st == 403 and "impersonating" in str(body), (st, body))
    bearer = {"Authorization": f"Bearer {cookie.group(1)}"}
    st, body = req("POST", "/v1/mfa/totp/setup", {}, bearer)
    check("an impersonated session cannot enroll an authenticator", st == 403 and "impersonating" in str(body), (st, body))
    st, body = req("POST", "/v1/passkeys/register/start", {}, bearer)
    check("an impersonated session cannot register a passkey", st == 403 and "impersonating" in str(body), (st, body))
    st, body = req("POST", "/v1/sessions/revoke-all", {}, bearer)
    check("an impersonated session cannot revoke the user's sessions", st == 403 and "impersonating" in str(body), (st, body))
    check("impersonation is audited with the administrator as actor", sql(
        f"SELECT count(*) FROM audit_events WHERE action='user.impersonated' AND actor_id='{support}' "
        f"AND resource_id='{alice}';") == "1")
    print("PASS 6: Administrator impersonation")

    # 7. Realm client policies
    import time
    import jwt as pyjwt
    from cryptography.hazmat.primitives.asymmetric import ec

    st, r3 = req("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "policy"}, admin_hdr)
    realm3 = r3["id"]
    policy_path = f"/v1/realms/{realm3}/client-policies"
    st, pub = req("POST", "/v1/clients", {"realm_id": realm3, "client_id": "pub-app",
                                          "redirect_uris": ["https://app.example.com/cb"]}, admin_hdr)
    check("public client registered before any policy", st == 201, (st, pub))
    st, sec = req("POST", "/v1/clients", {"realm_id": realm3, "client_id": "svc", "redirect_uris": [],
                                          "confidential": True, "client_credentials_enabled": True}, admin_hdr)
    check("secret client registered before any policy", st == 201, (st, sec))
    st, _ = req("GET", policy_path)
    check("client policy needs the operator bearer", st == 401, st)
    st, pol = req("GET", policy_path, headers=admin_hdr)
    check("default policy allows every method", st == 200 and pol["require_par"] is False
          and sorted(pol["client_auth_methods"]) == ["client_secret", "client_secret_jwt", "federated_jwt", "kubernetes_jwt", "none", "private_key_jwt", "spiffe_jwt"], (st, pol))
    base_policy = {"require_confidential": False, "client_auth_methods": ["none", "client_secret", "private_key_jwt"],
                   "require_par": False, "require_dpop": False}
    for bad, label in ((dict(base_policy, client_auth_methods=["mtls"]), "unknown method"),
                       (dict(base_policy, client_auth_methods=[]), "empty methods"),
                       (dict(base_policy, require_confidential=True, client_auth_methods=["none"]), "contradiction")):
        st, _ = req("PUT", policy_path, bad, admin_hdr)
        check(f"invalid policy rejected: {label}", st == 400, st)
    st, _ = req("PUT", policy_path, dict(base_policy, extra=True), admin_hdr)
    check("unknown policy fields rejected", st == 422, st)
    token_url = f"/realms/{realm3}/protocol/openid-connect/token"
    cc = {"grant_type": "client_credentials", "client_id": "svc", "client_secret": sec["client_secret"], "scope": "api:read"}

    st, pol = req("PUT", policy_path, dict(base_policy, require_confidential=True,
                                           client_auth_methods=["client_secret", "private_key_jwt"]), admin_hdr)
    check("confidential-only policy reports the existing public client", st == 200
          and pol["noncompliant_clients"] == ["account-console", "pub-app"], (st, pol))
    st, _ = req("POST", "/v1/clients", {"realm_id": realm3, "client_id": "pub-2",
                                        "redirect_uris": ["https://app.example.com/cb"]}, admin_hdr)
    check("policy blocks registering a public client", st == 400, st)
    st, body = req("POST", token_url, {"grant_type": "authorization_code", "client_id": "pub-app", "code": "x" * 43,
                                       "redirect_uri": "https://app.example.com/cb", "code_verifier": "v" * 43}, form=True)
    check("policy stops an existing public client at the token endpoint", st == 401, (st, body))
    st, _ = req("POST", token_url, cc, form=True)
    check("secret client still authenticates", st == 200, st)

    st, pol = req("PUT", policy_path, dict(base_policy, require_confidential=True,
                                           client_auth_methods=["private_key_jwt"]), admin_hdr)
    check("key-only policy reports secret clients", st == 200 and "svc" in pol["noncompliant_clients"], (st, pol))
    st, _ = req("POST", token_url, cc, form=True)
    check("key-only policy rejects client_secret authentication", st == 401, st)
    st, _ = req("POST", "/v1/clients", {"realm_id": realm3, "client_id": "svc-2", "redirect_uris": [],
                                        "confidential": True, "client_credentials_enabled": True}, admin_hdr)
    check("key-only policy blocks registering a secret client", st == 400, st)

    st, _ = req("PUT", policy_path, dict(base_policy, require_par=True), admin_hdr)
    auth_q = urllib.parse.urlencode({"client_id": "pub-app", "redirect_uri": "https://app.example.com/cb",
                                     "response_type": "code", "scope": "openid", "state": "s" * 16,
                                     "code_challenge": "c" * 43, "code_challenge_method": "S256"})
    st, body = req("GET", f"/realms/{realm3}/protocol/openid-connect/auth?{auth_q}")
    check("PAR policy rejects a plain authorization request", st == 400 and "invalid_request" in str(body), (st, body))
    st, sec2 = req("POST", "/v1/clients", {"realm_id": realm3, "client_id": "web", "confidential": True,
                                           "redirect_uris": ["https://app.example.com/cb"]}, admin_hdr)
    st, pushed = req("POST", f"/realms/{realm3}/protocol/openid-connect/ext/par/request",
                     dict(urllib.parse.parse_qsl(auth_q), client_id="web", client_secret=sec2["client_secret"]),
                     form=True)
    check("PAR policy accepts a pushed request", st == 201 and pushed["request_uri"].startswith("urn:"), (st, pushed))
    st, _ = req("GET", f"/realms/{realm3}/protocol/openid-connect/auth?" +
                urllib.parse.urlencode({"client_id": "web", "request_uri": pushed["request_uri"]}))
    check("pushed request continues to sign-in", st in (302, 303), st)

    st, _ = req("PUT", policy_path, dict(base_policy, require_dpop=True), admin_hdr)
    st, body = req("POST", token_url, cc, form=True)
    check("DPoP policy rejects a token request without a proof", st == 400 and "dpop" in str(body).lower(), (st, body))
    key = ec.generate_private_key(ec.SECP256R1())
    jwk = json.loads(pyjwt.algorithms.ECAlgorithm.to_jwk(key.public_key()))
    issuer = os.environ["OIDC_ISSUER_BASE"] + "/realms/" + realm3
    proof = pyjwt.encode({"htm": "POST", "htu": issuer + "/protocol/openid-connect/token", "iat": int(time.time()),
                          "jti": secrets.token_urlsafe(24)}, key, algorithm="ES256",
                         headers={"typ": "dpop+jwt", "jwk": jwk})
    st, tok = req("POST", token_url, cc, {"DPoP": proof}, form=True)
    check("DPoP policy issues a bound token with a proof", st == 200 and tok["token_type"].lower() == "dpop", (st, tok))
    st, _ = req("PUT", policy_path, base_policy, admin_hdr)
    st, _ = req("POST", token_url, cc, form=True)
    check("relaxing the policy restores ordinary bearer tokens", st == 200, st)
    check("policy changes are audited", int(sql(
        f"SELECT count(*) FROM audit_events WHERE action='realm.client_policy_updated' AND resource_id='{realm3}';")) >= 5)
    print("PASS 7: Realm client policies")

    # 8. Installable login themes
    import binascii
    import struct

    def png(width=4, height=4):
        def chunk(kind, data):
            payload = kind + data
            return struct.pack(">I", len(data)) + payload + struct.pack(">I", binascii.crc32(payload) & 0xffffffff)
        header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
        pixels = zlib.compress((b"\x00" + b"\x20\x80\xc0\xff" * width) * height)
        return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", pixels) + chunk(b"IEND", b"")

    image = base64.b64encode(png()).decode()
    sql(f"INSERT INTO role_permissions(tenant_id, realm_id, role_id, permission) VALUES "
        f"('{tenant_id}','{realm1}','{role_id}','admin:branding:manage');")
    theme_pkg = {
        "name": "acme", "version": "1.0.0", "type": "login",
        "properties": {"primary_color": "#123456", "background_color": "#fafafa"},
        "css": ".acme-theme-marker { border-radius: 4px }",
        "messages": {"en": {"Sign in": "Log in to Acme"}, "fr": {"Sign in": "Connexion Acme"}},
        "logo": image, "favicon": image,
    }
    themes_path = f"/realms/{realm1}/buyer-api/themes"
    st, _ = req("POST", themes_path, theme_pkg, {"Origin": ORIGIN})
    check("theme install requires a session", st == 401, st)
    for label, bad, want in (
        ("templates are rejected", dict(theme_pkg, template="<#import 'x'>"), 422),
        ("script URLs in CSS are rejected", dict(theme_pkg, css="a{background:url(javascript:alert(1))}"), 400),
        ("@import is rejected", dict(theme_pkg, css="@import url(https://evil.example/x.css);"), 400),
        ("closing the style element is rejected", dict(theme_pkg, css="</style><script>alert(1)</script>"), 400),
        ("only login themes are accepted", dict(theme_pkg, type="account"), 400),
        ("a logo must be a valid PNG", dict(theme_pkg, logo=base64.b64encode(b"<svg onload=alert(1)>" * 4).decode()), 400),
        ("message values must be plain text", dict(theme_pkg, messages={"en": {"Sign in": "a\u0000b"}}), 400),
        ("versions must be MAJOR.MINOR.PATCH", dict(theme_pkg, version="latest"), 400),
    ):
        st, _ = req("POST", themes_path, bad, owner_hdr)
        check(f"theme package: {label}", st == want, (st, _))
    st, installed = req("POST", themes_path, theme_pkg, owner_hdr)
    check("install a theme", st == 201 and installed["has_logo"] and installed["has_favicon"]
          and installed["locales"] == ["en", "fr"] and installed["selected_by"] == [], (st, installed))
    theme_id = installed["id"]
    st, _ = req("POST", themes_path, theme_pkg, owner_hdr)
    check("the same version cannot be installed twice", st == 409, st)
    st, exported = req("GET", f"{themes_path}/{theme_id}/package", headers=owner_hdr)
    check("export returns the installed package", st == 200 and exported == theme_pkg, (st, str(exported)[:200]))
    st, _ = req("GET", f"/browser/theme-assets/{theme_id}/logo")
    check("assets of an unselected theme are not served", st == 404, st)

    return_to = urllib.parse.quote(f"/realms/{realm1}/console/account", safe="")
    st, before = req("GET", f"/browser/login-config?return_to={return_to}")
    check("login config without a theme has no overrides", st == 200 and before["messages"] == {}
          and ".acme-theme-marker" not in (before["branding"].get("custom_css") or ""), (st, before))
    foreign_theme = str(uuid.uuid4())
    st, foreign_tenant = req("POST", "/v1/tenants", {"slug": "theme-other-" + uuid.uuid4().hex[:8]}, admin_hdr)
    sql(f"INSERT INTO login_themes(id, tenant_id, name, version) VALUES "
        f"('{foreign_theme}', '{foreign_tenant['id']}', 'foreign', '1.0.0');")
    st, _ = req("PUT", f"/realms/{realm1}/buyer-api/login-theme", {"theme_id": foreign_theme}, owner_hdr)
    check("a realm cannot select another tenant's theme", st == 404, st)
    st, _ = req("PUT", f"/realms/{realm1}/buyer-api/login-theme", {"theme_id": theme_id}, owner_hdr)
    check("select the theme for the realm", st == 204, st)
    st, after = req("GET", f"/browser/login-config?return_to={return_to}")
    b = after["branding"]
    check("login config applies theme colors, assets, CSS and messages", st == 200
          and b["primary_color"] == "#123456"
          and b["logo_url"] == f"/browser/theme-assets/{theme_id}/logo"
          and b["favicon_url"] == f"/browser/theme-assets/{theme_id}/favicon"
          and ".acme-theme-marker" in b["custom_css"]
          and after["messages"]["en"]["Sign in"] == "Log in to Acme", (st, after))
    st, logo, h = req("GET", f"/browser/theme-assets/{theme_id}/logo", full=True)
    check("theme logo is served sandboxed as PNG", st == 200 and h.get("Content-Type") == "image/png"
          and "sandbox" in h.get("Content-Security-Policy", "") and h.get("X-Content-Type-Options") == "nosniff", (st, dict(h)))
    st, _ = req("GET", f"/browser/theme-assets/{theme_id}/css")
    check("unknown asset kinds are not served", st == 404, st)
    st, _ = req("DELETE", f"{themes_path}/{theme_id}", headers=owner_hdr)
    check("a selected theme cannot be uninstalled", st == 409, st)
    st, _ = req("PUT", f"/realms/{realm1}/buyer-api/login-theme", {"theme_id": None}, owner_hdr)
    st, cleared = req("GET", f"/browser/login-config?return_to={return_to}")
    check("clearing the selection restores the default look", cleared["messages"] == {}
          and cleared["branding"]["primary_color"] != "#123456", cleared)
    st, _ = req("DELETE", f"{themes_path}/{theme_id}", headers=owner_hdr)
    check("an unselected theme can be uninstalled", st == 204, st)
    check("theme actions are audited", sql(
        f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant_id}' AND action IN "
        "('theme.installed','theme.removed','realm.login_theme_selected');") == "4")
    print("PASS 8: Installable login themes")

    # 9. Hostname v2: frontend issuer, dynamic backchannel URLs from a trusted proxy, admin origin.
    # The harness starts the API with HOSTNAME_BACKCHANNEL_DYNAMIC=true, PROXY_HEADERS=xforwarded,
    # PROXY_TRUSTED_ADDRESSES=127.0.0.1 and HOSTNAME_ADMIN set to ADMIN_ORIGIN.
    front = os.environ["OIDC_ISSUER_BASE"] + "/realms/" + realm3
    back_origin = "http://identity-internal:8080"
    back = back_origin + "/realms/" + realm3
    proxied = {"X-Forwarded-Proto": "http", "X-Forwarded-Host": "identity-internal:8080"}
    disc_path = f"/realms/{realm3}/.well-known/openid-configuration"
    backchannel_keys = ["token_endpoint", "pushed_authorization_request_endpoint", "device_authorization_endpoint",
                        "revocation_endpoint", "introspection_endpoint", "jwks_uri", "userinfo_endpoint",
                        "backchannel_authentication_endpoint"]
    frontend_keys = ["authorization_endpoint", "end_session_endpoint"]

    def all_front(d):
        return d["issuer"] == front and all(d[k].startswith(front + "/") for k in backchannel_keys + frontend_keys)

    st, plain = req("GET", disc_path)
    check("without proxy headers every endpoint uses the frontend URL", st == 200 and all_front(plain), plain)
    st, dyn = req("GET", disc_path, headers=proxied)
    check("trusted proxy headers move only backchannel endpoints", st == 200 and dyn["issuer"] == front
          and all(dyn[k].startswith(back + "/") for k in backchannel_keys)
          and all(dyn[k].startswith(front + "/") for k in frontend_keys), dyn)
    for label, hdrs in (
        ("a client-sent internal backchannel header is ignored", {"X-Identity-Backchannel-Origin": back_origin}),
        ("Forwarded is ignored when xforwarded is configured", {"Forwarded": "proto=http;host=identity-internal:8080"}),
        ("a forwarded host with a path is ignored", {"X-Forwarded-Proto": "https", "X-Forwarded-Host": "evil.example/x"}),
        ("a forwarded host needs a protocol", {"X-Forwarded-Host": "identity-internal:8080"}),
        ("a non-HTTP forwarded protocol is ignored", {"X-Forwarded-Proto": "javascript", "X-Forwarded-Host": "evil.example"}),
    ):
        st, d = req("GET", disc_path, headers=hdrs)
        check(label, st == 200 and all_front(d), d)

    def dpop_proof(htu):
        return pyjwt.encode({"htm": "POST", "htu": htu, "iat": int(time.time()), "jti": secrets.token_urlsafe(24)},
                            key, algorithm="ES256", headers={"typ": "dpop+jwt", "jwk": jwk})
    st, tok = req("POST", token_url, cc, dict(proxied, DPoP=dpop_proof(back + "/protocol/openid-connect/token")), form=True)
    check("DPoP proof for the backchannel token URL is accepted via the trusted proxy",
          st == 200 and tok["token_type"].lower() == "dpop", (st, tok))
    st, tok = req("POST", token_url, cc, dict(proxied, DPoP=dpop_proof(front + "/protocol/openid-connect/token")), form=True)
    check("DPoP proof for the frontend token URL is still accepted", st == 200, (st, tok))
    st, body = req("POST", token_url, cc, {"DPoP": dpop_proof(back + "/protocol/openid-connect/token")}, form=True)
    check("backchannel DPoP proof is rejected without proxy headers", st == 400, (st, body))
    st, body = req("POST", token_url, cc, {"X-Identity-Backchannel-Origin": back_origin,
                                           "DPoP": dpop_proof(back + "/protocol/openid-connect/token")}, form=True)
    check("backchannel DPoP proof is rejected with a spoofed internal header", st == 400, (st, body))

    admin_origin = os.environ["ADMIN_ORIGIN"]
    admin_hdrs = dict(owner_hdr, Origin=admin_origin)
    st, _ = req("PUT", f"/realms/{realm1}/buyer-api/login-theme", {"theme_id": None}, admin_hdrs)
    check("console API accepts the admin hostname origin", st == 204, st)
    st, _ = req("PUT", f"/realms/{realm1}/buyer-api/login-theme", {"theme_id": None},
                dict(owner_hdr, Origin=admin_origin + ".evil.example"))
    check("console API rejects a look-alike admin origin", st == 403, st)
    st, _ = req("POST", "/browser/signup", {"return_to": "/", "username": "x", "password": "y",
                                            "password_confirm": "y"}, {"Origin": admin_origin}, form=True)
    check("end-user browser flows do not accept the admin origin", st == 403, st)
    print("PASS 9: Hostname v2 options")

    # 10. Keycloak-compatible Account REST API, checked against recorded Keycloak 26.4.2 shapes.
    fixture = json.loads((ROOT / "scripts/fixtures/keycloak-26.4.2-account.json").read_text())
    recorded = {c["label"]: c for c in fixture["calls"]}

    def merge(a, b):
        if a is None or a == "null":
            return b
        if isinstance(a, dict) and isinstance(b, dict):
            return {k: merge(a.get(k), b.get(k)) for k in set(a) | set(b)}
        if isinstance(a, list) and isinstance(b, list):
            return [merge(a[0] if a else None, b[0] if b else None)] if (a or b) else []
        return a

    def shape(v):
        if isinstance(v, dict):
            return {k: shape(x) for k, x in v.items()}
        if isinstance(v, list):
            m = None
            for item in v:
                m = merge(m, shape(item))
            return [m] if v else []
        if isinstance(v, bool):
            return "boolean"
        if isinstance(v, (int, float)):
            return "number"
        return "null" if v is None else "string"

    def missing(expected, actual, path="$"):
        """Keycloak keys absent from ours, or of another type. Ours may add keys."""
        if isinstance(expected, dict):
            if not isinstance(actual, dict):
                return [path]
            if path.endswith(".validators"):
                return []
            return [m for k, v in expected.items() for m in
                    ([f"{path}.{k}"] if k not in actual else missing(v, actual[k], f"{path}.{k}"))]
        if isinstance(expected, list):
            if not isinstance(actual, list):
                return [path]
            return missing(expected[0], actual[0], path + "[]") if expected and actual else []
        return [] if expected == actual else [f"{path}:{actual}!={expected}"]

    def contract(label, status, body):
        kc = recorded[label]
        gaps = missing(kc["shape"], shape(body)) if kc["shape"] is not None else []
        check(f"account API matches Keycloak: {label}", status == kc["status"] and not gaps,
              (status, kc["status"], gaps, body))

    acct_slug = "kc-acct-" + uuid.uuid4().hex[:8]
    st, at = req("POST", "/v1/tenants", {"name": acct_slug, "slug": acct_slug}, admin_hdr)
    acct_tenant = at["id"]
    st, ar = req("POST", "/v1/realms", {"tenant_id": acct_tenant, "name": "accounts"}, admin_hdr)
    realm4 = ar["id"]
    st, alice = req("POST", "/v1/users", {"tenant_id": acct_tenant, "username": "alice"}, admin_hdr)
    st, bob = req("POST", "/v1/users", {"tenant_id": acct_tenant, "username": "bob"}, admin_hdr)
    pw = secrets.token_urlsafe(24)
    for uid in (alice["id"], bob["id"]):
        st, _ = req("POST", "/v1/credentials/password", {"tenant_id": acct_tenant, "user_id": uid, "password": pw}, admin_hdr)
        assert st == 204, st
    st, _ = req("PUT", f"/v1/tenants/{acct_tenant}/users/{alice['id']}/profile",
                {"email": "alice@example.test", "first_name": "Alice", "last_name": "Example"}, admin_hdr)
    acct_redirect = "https://app.example.test/cb"
    scope_ids = {}
    # `openid` and `account` are built into every realm, as the account console needs them.
    st, listed = req("GET", f"/v1/realms/{realm4}/client-scopes", headers=admin_hdr)
    scope_ids.update({x["name"]: x["id"] for x in listed})
    check("a new realm ships the openid and account scopes", {"openid", "account"} <= set(scope_ids), listed)
    st, sc = req("POST", f"/v1/realms/{realm4}/client-scopes", {"name": "profile"}, admin_hdr)
    scope_ids["profile"] = sc["id"]
    clients = {}
    for cid, scopes in (("acct", {"openid": "default", "account": "optional"}),
                        ("app2", {"openid": "default", "profile": "optional"}),
                        ("plain", {"openid": "default"})):
        st, cl = req("POST", "/v1/clients", {"realm_id": realm4, "client_id": cid, "redirect_uris": [acct_redirect]}, admin_hdr)
        clients[cid] = cl
        for name, kind in scopes.items():
            st, _ = req("POST", f"/v1/realms/{realm4}/clients/{cl['id']}/scopes", {"scope_id": scope_ids[name], "kind": kind}, admin_hdr)
            assert st == 201, st

    chrome_ua = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"

    def browser_login(username):
        st, login = req("POST", "/v1/login", {"tenant_id": acct_tenant, "username": username, "password": pw},
                        {"User-Agent": chrome_ua})
        assert st == 200, (st, login)
        return {"Cookie": "identity_session=" + login["access_token"], "Origin": ORIGIN, "User-Agent": chrome_ua}

    oidc_prefix = f"/realms/{realm4}/protocol/openid-connect/"

    def authorize(browser, client_id, scope, approve=True):
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        q = urllib.parse.urlencode({"client_id": client_id, "redirect_uri": acct_redirect, "response_type": "code",
                                    "code_challenge": challenge, "code_challenge_method": "S256", "scope": scope,
                                    "state": secrets.token_urlsafe(24), "nonce": secrets.token_urlsafe(18)})
        st, body, h = req("GET", oidc_prefix + "auth?" + q, headers=browser, full=True)
        location = h.get("Location", "")
        consent_shown = location.startswith("/browser/consent?")
        if consent_shown:
            if not approve:
                return None, True
            st, page = req("GET", location, headers=browser)
            csrf = re.search("name='csrf' value='([^']+)'", page).group(1)
            st, _ = req("POST", "/browser/consent", {"csrf": csrf, "decision": "approve"}, browser, form=True)
            st, body, h = req("GET", oidc_prefix + "auth?" + q, headers=browser, full=True)
            location = h.get("Location", "")
        code = urllib.parse.parse_qs(urllib.parse.urlsplit(location).query)["code"][0]
        st, tok = req("POST", oidc_prefix + "token", {"grant_type": "authorization_code", "client_id": client_id,
                                                     "code": code, "redirect_uri": acct_redirect,
                                                     "code_verifier": verifier}, form=True)
        assert st == 200, (st, tok)
        return tok, consent_shown

    alice_browser = browser_login("alice")
    tok, _ = authorize(alice_browser, "acct", "openid account")
    bearer = {"Authorization": "Bearer " + tok["access_token"]}
    plain_tok, _ = authorize(alice_browser, "plain", "openid")
    acct = f"/realms/{realm4}/account"

    st, me = req("GET", acct, headers=bearer)
    contract("profile", st, me)
    check("profile carries the user's names", me.get("firstName") == "Alice" and me["username"] == "alice", me)
    st, body = req("POST", acct, {"username": "alice", "email": "alice@example.test", "firstName": "Alicia",
                                  "lastName": "Example"}, bearer)
    contract("profile update", st, body)
    st, me = req("GET", acct + "/", headers=bearer)
    check("profile update is stored", me.get("firstName") == "Alicia", me)
    st, body = req("POST", acct, {"username": "alice", "email": "not-an-email", "firstName": "A", "lastName": "B"}, bearer)
    contract("profile update invalid email", st, body)
    check("invalid email names the email field", body.get("field") == "email", body)
    st, body = req("POST", acct, {"username": "mallory", "email": "alice@example.test"}, bearer)
    check("username is read-only", st == 400 and body.get("field") == "username", (st, body))

    # A second session, signed in through the browser form, which records the User-Agent.
    st, _ = req("POST", "/browser/login", {"username": "alice", "password": pw,
                                           "return_to": f"/realms/{realm4}/console/account"},
                {"Origin": ORIGIN, "User-Agent": chrome_ua}, form=True)
    assert st == 303, st
    st, sessions_list = req("GET", acct + "/sessions", headers=bearer)
    contract("sessions", st, sessions_list)
    check("sessions list the token's client and the recorded browser",
          len(sessions_list) >= 2 and any(c["clientId"] == "acct" for s in sessions_list for c in s["clients"])
          and any(s["browser"] == "Chrome/120" for s in sessions_list), sessions_list)
    st, devices_list = req("GET", acct + "/sessions/devices", headers=bearer)
    contract("devices", st, devices_list)
    st, body = req("DELETE", acct + "/sessions/" + str(uuid.uuid4()), headers=bearer)
    contract("delete unknown session", st, body)

    st, creds = req("GET", acct + "/credentials", headers=bearer)
    contract("credentials", st, creds)
    password_cred = next(c for c in creds if c["type"] == "password")["userCredentialMetadatas"][0]["credential"]["id"]
    st, body = req("DELETE", acct + "/credentials/" + str(uuid.uuid4()), headers=bearer)
    contract("delete unknown credential", st, body)
    st, body = req("DELETE", acct + "/credentials/" + password_cred, headers=bearer)
    check("the password credential cannot be removed", st == 400, (st, body))

    provider = str(uuid.uuid4())
    sql(f"INSERT INTO external_identity_providers(id,realm_id,alias,protocol,display_name,enabled) VALUES "
        f"('{provider}','{realm4}','partner','oidc','Partner',true);")
    st, links = req("GET", acct + "/linked-accounts", headers=bearer)
    contract("linked accounts", st, links)
    check("unlinked provider is listed as not connected", links == [{"connected": False, "social": False,
          "providerAlias": "partner", "providerName": "oidc", "displayName": "Partner"}], links)
    st, body = req("DELETE", acct + "/linked-accounts/nope", headers=bearer)
    contract("unlink unknown provider", st, body)
    sql(f"INSERT INTO external_identity_links(realm_id,provider_id,issuer,external_sub,tenant_id,user_id) VALUES "
        f"('{realm4}','{provider}','https://partner.example.test','partner-alice','{acct_tenant}','{alice['id']}');")
    st, links = req("GET", acct + "/linked-accounts", headers=bearer)
    check("linked provider shows the external name", links[0]["connected"] and links[0]["linkedUsername"] == "partner-alice", links)
    st, _ = req("DELETE", acct + "/linked-accounts/partner", headers=bearer)
    check("a linked account can be removed while a password remains", st == 204, st)

    st, body = req("GET", acct + "/applications/app2/consent", headers=bearer)
    contract("consent before grant", st, body)
    st, body = req("POST", acct + "/applications/app2/consent", {"grantedScopes": [{"id": scope_ids["profile"], "name": "profile"}]}, bearer)
    contract("grant consent", st, body)
    st, body = req("GET", acct + "/applications/app2/consent", headers=bearer)
    contract("consent", st, body)
    st, apps = req("GET", acct + "/applications", headers=bearer)
    contract("applications", st, apps)
    check("applications list the consented and in-use clients",
          {a["clientId"] for a in apps} >= {"acct", "app2"}
          and next(a for a in apps if a["clientId"] == "app2")["consent"]["grantedScopes"][0]["name"] == "profile", apps)
    st, body = req("GET", acct + "/applications/nope/consent", headers=bearer)
    contract("consent unknown client", st, body)
    st, body = req("POST", acct + "/applications/app2/consent", {"grantedScopes": [{"name": "account"}]}, bearer)
    check("consent to a scope the client does not have is refused", st == 400, (st, body))
    app2_tok, shown = authorize(alice_browser, "app2", "openid profile")
    check("consent granted through the API skips the consent page", not shown, shown)
    st, body = req("DELETE", acct + "/applications/app2/consent", headers=bearer)
    contract("revoke consent", st, body)
    st, _ = req("GET", oidc_prefix + "userinfo", headers={"Authorization": "Bearer " + app2_tok["access_token"]})
    check("revoking consent revokes the client's tokens", st == 401, st)
    _, shown = authorize(alice_browser, "app2", "openid profile", approve=False)
    check("after revocation the consent page returns", shown, shown)

    bob_browser = browser_login("bob")
    bob_tok, _ = authorize(bob_browser, "acct", "openid account")
    bob_bearer = {"Authorization": "Bearer " + bob_tok["access_token"]}
    alice_sessions = sql(f"SELECT count(*) FROM user_sessions WHERE user_id='{alice['id']}';")
    st, _ = req("DELETE", acct + "/sessions/" + sessions_list[0]["id"], headers=bob_bearer)
    check("another user's session id is not ended", st == 204 and
          sql(f"SELECT count(*) FROM user_sessions WHERE user_id='{alice['id']}';") == alice_sessions, st)
    st, bob_me = req("GET", acct, headers=bob_bearer)
    check("each token sees only its own account", st == 200 and bob_me["username"] == "bob", bob_me)

    st, body = req("DELETE", acct + "/sessions?current=false", headers=bearer)
    contract("logout other sessions", st, body)
    st, _ = req("GET", acct, headers=bearer)
    check("ending other sessions keeps the caller's", st == 200 and
          sql(f"SELECT count(*) FROM user_sessions WHERE user_id='{alice['id']}';") == "1", st)

    st, body, h = req("GET", acct, full=True)
    contract("no token", st, body)
    check("401 names the Bearer scheme", h.get("WWW-Authenticate") == "Bearer", dict(h))
    st, body = req("GET", acct, headers={"Authorization": "Bearer " + plain_tok["access_token"]})
    contract("token without account audience", st, body)
    st, _ = req("GET", acct, headers={"Cookie": alice_browser["Cookie"]})
    check("a browser session cookie is not accepted", st == 401, st)
    st, _ = req("GET", acct, headers={"Authorization": "DPoP " + tok["access_token"]})
    check("the DPoP scheme is not accepted", st == 401, st)
    st, _ = req("GET", f"/realms/{realm1}/account", headers=bearer)
    check("a token is not accepted in another realm", st == 401, st)
    st, _ = req("GET", f"/realms/{realm4}/account", headers={"Authorization": "Bearer " + "x" * 96})
    check("an unknown token is refused", st == 401, st)
    st, _ = req("DELETE", acct + "/sessions?current=true", headers=bearer)
    st, _ = req("GET", acct, headers=bearer)
    check("ending all sessions ends the token's session too", st == 401, st)
    check("account API changes are audited", int(sql(
        f"SELECT count(*) FROM audit_events WHERE tenant_id='{acct_tenant}' AND action IN "
        "('account.profile_updated','account.identity_unlinked','account.consent_granted',"
        "'account.consent_revoked','account.sessions_ended');")) >= 5)
    print("PASS 10: Account REST API")

    # 11. Login theme v2 context and themed protocol screens (KC-LOGIN-V2)
    v2_pkg = dict(
        theme_pkg,
        version="2.0.0",
        properties={"primary_color": "#0066cc", "background_color": "#f5f7fa", "layout": "keycloak.v2"},
        css=".kc-login-card { border-radius: 12px } [data-kc-page='terms'] .kc-login-title { letter-spacing: 0.01em }",
        messages={"en": {
            "Sign in": "Sign in to Acme v2",
            "Forgot your password?": "Reset Acme password",
            "Enter your verification code": "Acme two-step code",
            "Add a passkey": "Register Acme passkey",
            "Terms and conditions": "Acme service terms",
            "Update profile": "Review Acme profile",
        }},
    )
    st, _ = req("POST", themes_path, dict(v2_pkg, properties={"layout": "legacy"}), owner_hdr)
    check("invalid theme layout is rejected", st == 400, st)
    st, v2_installed = req("POST", themes_path, v2_pkg, owner_hdr)
    check("install login v2 theme with layout", st == 201, (st, v2_installed))
    v2_theme_id = v2_installed["id"]
    st, v2_exported = req("GET", f"{themes_path}/{v2_theme_id}/package", headers=owner_hdr)
    check("export preserves layout property", st == 200 and v2_exported == v2_pkg, (st, v2_exported))
    st, _ = req("PUT", f"/realms/{realm1}/buyer-api/login-theme", {"theme_id": v2_theme_id}, owner_hdr)
    check("select login v2 theme for realm1", st == 204, st)

    st, ctx_rt = req("GET", f"/browser/theme-context?return_to={return_to}")
    check("theme-context resolves return_to", st == 200 and ctx_rt["resolved"] is True
          and ctx_rt["realm_id"] == realm1 and ctx_rt["theme_layout"] == "keycloak.v2"
          and ctx_rt["branding"]["primary_color"] == "#0066cc"
          and ctx_rt["messages"]["en"]["Terms and conditions"] == "Acme service terms", (st, ctx_rt))
    st, ctx_realm = req("GET", f"/browser/theme-context?realm_id={realm1}")
    check("theme-context resolves realm_id", st == 200 and ctx_realm["resolved"] is True
          and ctx_realm["branding"]["background_color"] == "#f5f7fa", (st, ctx_realm))

    action_raw = "a1" * 32
    action_hash = hashlib.sha256(action_raw.encode()).hexdigest()
    sql(f"INSERT INTO action_tokens(token_hash,kind,tenant_id,user_id,realm_id,email,return_to,expires_at) "
        f"VALUES (decode('{action_hash}','hex'),'reset_password','{tenant_id}','{owner_id}','{realm1}',"
        f"'owner@acme.test','/realms/{realm1}/console/account',now()+interval '10 minutes');")
    st, ctx_key = req("GET", f"/browser/theme-context?key={action_raw}")
    check("theme-context resolves unexpired action token without consuming it", st == 200
          and ctx_key["resolved"] is True and ctx_key["realm_id"] == realm1
          and sql(f"SELECT count(*) FROM action_tokens WHERE token_hash=decode('{action_hash}','hex');") == "1",
          (st, ctx_key))
    st, ctx_bad_key = req("GET", f"/browser/theme-context?key={'b2' * 32}")
    check("theme-context returns unresolved default for unknown key", st == 200
          and ctx_bad_key["resolved"] is False and ctx_bad_key["branding"] is None, (st, ctx_bad_key))
    st, ctx_foreign = req("GET", f"/browser/theme-context?return_to={urllib.parse.quote('//evil.example/x', safe='')}")
    check("theme-context ignores unsafe return_to", st == 200 and ctx_foreign["resolved"] is False, (st, ctx_foreign))

    st, ctx_sess = req("GET", "/browser/theme-context", headers={"Cookie": owner_hdr["Cookie"]})
    check("theme-context resolves browser session cookie", st == 200 and ctx_sess["resolved"] is True
          and ctx_sess["realm_id"] == realm1, (st, ctx_sess))

    mfa_raw = "c3" * 48
    mfa_hash = hashlib.sha256(mfa_raw.encode()).hexdigest()
    owner_ver = sql(f"SELECT auth_version FROM users WHERE id='{owner_id}';")
    sql(f"INSERT INTO mfa_pending(token_hash,tenant_id,user_id,return_to,first_factor,auth_version) "
        f"VALUES (decode('{mfa_hash}','hex'),'{tenant_id}','{owner_id}','/realms/{realm1}/console/account','pwd',{owner_ver});")
    st, ctx_mfa = req("GET", "/browser/theme-context", headers={"Cookie": f"identity_mfa={mfa_raw}"})
    check("theme-context resolves pending MFA cookie", st == 200 and ctx_mfa["resolved"] is True
          and ctx_mfa["realm_id"] == realm1, (st, ctx_mfa))

    sql(f"INSERT INTO user_required_actions(tenant_id,user_id,action) VALUES "
        f"('{tenant_id}','{owner_id}','TERMS_AND_CONDITIONS') ON CONFLICT DO NOTHING;")
    st, terms_screen = req("GET", f"/browser/required-actions?return_to={return_to}",
                           headers={"Cookie": owner_hdr["Cookie"], "Accept": "application/json"})
    check("required-actions terms screen includes page_type and active theme", st == 200
          and terms_screen.get("page_type") == "terms"
          and terms_screen.get("theme", {}).get("layout") == "keycloak.v2"
          and terms_screen.get("theme", {}).get("branding", {}).get("primary_color") == "#0066cc"
          and terms_screen.get("theme", {}).get("messages", {}).get("en", {}).get("Terms and conditions") == "Acme service terms",
          (st, terms_screen))
    sql(f"DELETE FROM user_required_actions WHERE tenant_id='{tenant_id}' AND user_id='{owner_id}' AND action='TERMS_AND_CONDITIONS';")
    sql(f"INSERT INTO user_required_actions(tenant_id,user_id,action) VALUES "
        f"('{tenant_id}','{owner_id}','UPDATE_PROFILE') ON CONFLICT DO NOTHING;")
    st, prof_screen = req("GET", f"/browser/required-actions?return_to={return_to}",
                          headers={"Cookie": owner_hdr["Cookie"], "Accept": "application/json"})
    check("required-actions update-profile screen includes page_type and active theme", st == 200
          and prof_screen.get("page_type") == "update-profile"
          and prof_screen.get("theme", {}).get("branding", {}).get("primary_color") == "#0066cc",
          (st, prof_screen))
    sql(f"DELETE FROM user_required_actions WHERE tenant_id='{tenant_id}' AND user_id='{owner_id}' AND action='UPDATE_PROFILE';")
    st, _ = req("PUT", f"/realms/{realm1}/buyer-api/login-theme", {"theme_id": None}, owner_hdr)
    st, _ = req("DELETE", f"{themes_path}/{v2_theme_id}", headers=owner_hdr)
    check("uninstall login v2 theme after clearing realm selection", st == 204, st)
    print("PASS 11: Login theme v2 context and screens")
finally:
    sql(f"DELETE FROM user_sessions WHERE realm_id IN ('{realm1}','{realm2}');")
    EVIDENCE.parent.mkdir(parents=True, exist_ok=True)
    EVIDENCE.write_text(json.dumps({"command": "scripts/runtime_regression.py --keycloak-gaps",
                                    "verifier": "xmlsec1 for SAML signatures",
                                    "passed": all(c["pass"] for c in CHECKS) and len(CHECKS) > 0,
                                    "checks": CHECKS}, indent=2) + "\n")
