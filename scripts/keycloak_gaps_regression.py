#!/usr/bin/env python3
"""End-to-end positive + negative verification for all 5 Keycloak-parity tracks."""
import base64
import hashlib
import json
import os
import secrets
import subprocess
import urllib.error
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zlib

API = os.environ.get("API_BASE", "http://127.0.0.1:8080")
ADMIN_TOKEN = os.environ.get(
    "ADMIN_API_TOKEN",
    "13cd4f3fe14452a7ec54482e173eeea12277f00cb4132e2753db390dbf877912",
)


def sql(q):
    return subprocess.check_output(
        [
            "docker", "compose", "exec", "-T", "postgres",
            "psql", "-U", "identity", "-d", "identity_app", "-At", "-c", q,
        ],
        text=True,
    ).strip()


def req(method, path, body=None, headers=None, form=False):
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
        with urllib.request.urlopen(r) as resp:
            raw = resp.read().decode()
            ct = resp.headers.get("Content-Type", "")
            return resp.status, (json.loads(raw) if "json" in ct and raw else raw)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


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
owner_hdr = {"Cookie": f"identity_session={sess_tok}", "Origin": "http://localhost:3000"}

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

    # 2. Realm Import / Export
    st, bundle = req("GET", f"/realms/{realm1}/buyer-api/realm/export", headers=owner_hdr)
    assert st == 200 and bundle["schema_version"] == 1 and any(c["client_id"] == "m2m-service" for c in bundle["clients"]), (st, bundle)
    st, imp = req("POST", f"/v1/realms/{realm2}/import", bundle, admin_hdr)
    assert st == 200 and imp["clients_imported"] >= 1 and len(imp["generated_client_secrets"]) >= 1, (st, imp)
    bad_bundle = dict(bundle, schema_version=99)
    st, _ = req("POST", f"/v1/realms/{realm2}/import", bad_bundle, admin_hdr)
    assert st == 400, st
    print("PASS 2: Realm Import / Export")

    # 3. SAML 2.0 IdP
    st, md = req("GET", f"/realms/{realm1}/protocol/saml/metadata")
    assert st == 200 and "IDPSSODescriptor" in md and "X509Certificate" in md, (st, md[:200])
    st, sp = req(
        "POST",
        f"/realms/{realm1}/buyer-api/saml-idp/clients",
        {"entity_id": "https://sp.example.com/meta", "acs_url": "https://sp.example.com/acs"},
        owner_hdr,
    )
    assert st == 201, (st, sp)
    authn_req = (
        '<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" '
        'xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_req1" Version="2.0" '
        'IssueInstant="2026-11-14T00:00:00Z" AssertionConsumerServiceURL="https://sp.example.com/acs">'
        '<saml:Issuer>https://sp.example.com/meta</saml:Issuer></samlp:AuthnRequest>'
    )
    co = zlib.compressobj(wbits=-15)
    deflated = co.compress(authn_req.encode()) + co.flush()
    saml_q = urllib.parse.urlencode({"SAMLRequest": base64.b64encode(deflated).decode(), "RelayState": "rs1"})
    st, sso_html = req("GET", f"/realms/{realm1}/protocol/saml/sso?{saml_q}", headers=owner_hdr)
    assert st == 200 and 'name="SAMLResponse"' in sso_html and "https://sp.example.com/acs" in sso_html, (st, sso_html[:300])
    # Extract and verify Assertion + Signature present
    m_start = sso_html.index('name="SAMLResponse" value="') + len('name="SAMLResponse" value="')
    m_end = sso_html.index('"', m_start)
    resp_xml = base64.b64decode(sso_html[m_start:m_end]).decode()
    assert "<ds:Signature" in resp_xml and "kcowner@example.com" in resp_xml, resp_xml[:300]
    # Negative: ACS mismatch rejected
    bad_req = authn_req.replace("https://sp.example.com/acs", "https://evil.example.com/acs")
    co2 = zlib.compressobj(wbits=-15)
    bad_q = urllib.parse.urlencode({"SAMLRequest": base64.b64encode(co2.compress(bad_req.encode()) + co2.flush()).decode()})
    st, _ = req("GET", f"/realms/{realm1}/protocol/saml/sso?{bad_q}", headers=owner_hdr)
    assert st == 403, st
    print("PASS 3: SAML 2.0 IdP")

    # 4. Pending-email verification + Passkeys Conditional UI
    st, body4 = req(
        "PUT",
        f"/realms/{realm1}/account-api/profile",
        {"email": "kcowner-new@example.com", "first_name": "KC", "last_name": "Owner"},
        owner_hdr,
    )
    assert st in (200, 204), (st, body4)
    row = sql(f"SELECT email, pending_email FROM users WHERE id='{owner_id}';")
    assert row == "kcowner@example.com|kcowner-new@example.com", row
    st, pk_js = req("GET", "/browser/passkey.js")
    assert st == 200 and "isConditionalMediationAvailable" in pk_js, st
    print("PASS 4: Pending-email verification + Passkeys Conditional UI")

    # 5. Authorization Services
    st, res = req("POST", f"/realms/{realm1}/buyer-api/authz/resources", {"name": "invoice-api", "uri": "/invoices"}, owner_hdr)
    assert st == 201, (st, res)
    st, sc = req("POST", f"/realms/{realm1}/buyer-api/authz/scopes", {"name": "read"}, owner_hdr)
    assert st == 201, (st, sc)
    st, pol = req(
        "POST",
        f"/realms/{realm1}/buyer-api/authz/policies",
        {
            "name": "sec-dept-policy",
            "policy_type": "attribute",
            "logic": "positive",
            "config": {"rules": [{"source": "user_metadata", "key": "department", "op": "eq", "value": "security"}]},
        },
        owner_hdr,
    )
    assert st == 201, (st, pol)
    st, perm = req(
        "POST",
        f"/realms/{realm1}/buyer-api/authz/permissions",
        {"name": "invoice-read-perm", "resource_id": res["id"], "scope_id": sc["id"], "policy_id": pol["id"]},
        owner_hdr,
    )
    assert st == 201, (st, perm)
    st, ev1 = req(
        "POST",
        f"/realms/{realm1}/buyer-api/authz/evaluate",
        {"user_id": owner_id, "resource": "invoice-api", "scope": "read"},
        owner_hdr,
    )
    assert st == 200 and ev1["decision"] == "permit" and "invoice-read-perm" in ev1["matched_permissions"], (st, ev1)
    st, ev2 = req(
        "POST",
        f"/realms/{realm1}/buyer-api/authz/evaluate",
        {"user_id": owner_id, "resource": "unknown-resource", "scope": "read"},
        owner_hdr,
    )
    assert st == 200 and ev2["decision"] == "deny", (st, ev2)
    print("PASS 5: Authorization Services (RBAC/ABAC)")
finally:
    sql(f"DELETE FROM user_sessions WHERE realm_id IN ('{realm1}','{realm2}');")
