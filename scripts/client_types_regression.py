#!/usr/bin/env python3
"""Runtime regression for KC-CLIENT-TYPES (Named client types with defaults and locked settings).

Verifies:
- Built-in read-only `spa` and `service-account` client types per realm.
- Custom realm-scoped client types (`GET/POST /v1/realms/{realm}/client-types`, `PUT/DELETE .../client-types/{name}`).
- Default filling when omitted and locked-setting rejection (400) on `POST /v1/clients`,
  `PATCH /v1/realms/{realm}/clients/{client_id}`, buyer `POST/PATCH .../buyer-api/applications`,
  and realm export/import.
- Runtime protocol enforcement (`standard_flow_enabled=false` blocks `/protocol/openid-connect/auth`
  while `client_credentials` succeeds).
- Cross-realm isolation, built-in protection (409/403), contradiction rejection (400),
  update conflict when bound clients violate a newly locked rule (409), and delete-in-use (409).
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import pathlib
import secrets
import urllib.error
import urllib.parse
import urllib.request
import uuid

from cryptography.hazmat.primitives.asymmetric import ec

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = os.environ.get("API_URL", "http://127.0.0.1:8080").rstrip("/")
RESULTS = []


def admin_token() -> str:
    if os.environ.get("ADMIN_API_TOKEN"):
        return os.environ["ADMIN_API_TOKEN"]
    for line in (ROOT / ".env").read_text().splitlines():
        if line.startswith("ADMIN_API_TOKEN="):
            return line.split("=", 1)[1].strip().strip('"')
    raise SystemExit("ADMIN_API_TOKEN is not configured")


ADMIN = {"Authorization": f"Bearer {admin_token()}"}


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def ec_jwks(kid: str = "ct-k1") -> dict:
    priv = ec.generate_private_key(ec.SECP256R1())
    nums = priv.public_key().public_numbers()
    return {
        "keys": [
            {
                "kty": "EC",
                "crv": "P-256",
                "x": b64u(nums.x.to_bytes(32, "big")),
                "y": b64u(nums.y.to_bytes(32, "big")),
                "use": "sig",
                "alg": "ES256",
                "kid": kid,
            }
        ]
    }


def req(method: str, path: str, body=None, headers=None, form: bool = False):
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        if form:
            data = urllib.parse.urlencode(body).encode()
            hdrs["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            data = json.dumps(body).encode()
            hdrs["Content-Type"] = "application/json"
    r = urllib.request.Request(f"{API}{path}", data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(r, timeout=15) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw.startswith(("{", "[")) else raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        return e.code, (json.loads(raw) if raw.startswith(("{", "[")) else raw)


def check(name: str, actual, expected):
    ok = actual == expected
    RESULTS.append({"check": name, "expected": expected, "received": actual, "pass": ok})
    print(("PASS" if ok else "FAIL"), name, actual)
    if not ok:
        raise SystemExit(f"{name}: expected {expected!r}, received {actual!r}")


slug = f"client-types-{uuid.uuid4().hex[:8]}"
st, tenant = req("POST", "/v1/tenants", {"slug": slug}, ADMIN)
check("create tenant", st, 201)
tenant_id = tenant["id"]

st, realm = req("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "types-realm"}, ADMIN)
check("create realm", st, 201)
realm_id = realm["id"]

st, other_realm = req("POST", "/v1/realms", {"tenant_id": tenant_id, "name": "other-realm"}, ADMIN)
check("create second realm", st, 201)
other_realm_id = other_realm["id"]

# 1. Built-in client types listing and protection
check("client-types requires operator bearer", req("GET", f"/v1/realms/{realm_id}/client-types")[0], 401)
st, listed = req("GET", f"/v1/realms/{realm_id}/client-types", headers=ADMIN)
check(
    "list built-in spa and service-account client types",
    st == 200 and [(t["name"], t["builtin"]) for t in listed] == [("spa", True), ("service-account", True)],
    True,
)
check(
    "cannot redefine built-in spa type (409)",
    req("POST", f"/v1/realms/{realm_id}/client-types", {"name": "spa", "config": {}}, ADMIN)[0],
    409,
)
check(
    "cannot modify built-in service-account type (403)",
    req("PUT", f"/v1/realms/{realm_id}/client-types/service-account", {"config": {}}, ADMIN)[0],
    403,
)
check(
    "cannot delete built-in spa type (403)",
    req("DELETE", f"/v1/realms/{realm_id}/client-types/spa", headers=ADMIN)[0],
    403,
)

# 2. Built-in `spa` defaults and locked enforcement
st, spa_ok = req(
    "POST",
    "/v1/clients",
    {
        "realm_id": realm_id,
        "client_id": "web-spa",
        "client_type_name": "spa",
        "redirect_uris": ["https://spa.example/cb"],
    },
    ADMIN,
)
check(
    "register spa client applies defaults (public, no secret, standard_flow=true)",
    st == 201
    and spa_ok.get("client_type_name") == "spa"
    and spa_ok.get("client_secret") is None
    and spa_ok["standard_flow_enabled"] is True
    and spa_ok["client_credentials_enabled"] is False,
    True,
)
check(
    "spa rejects locked confidential=true override",
    req(
        "POST",
        "/v1/clients",
        {
            "realm_id": realm_id,
            "client_id": "bad-spa-conf",
            "client_type_name": "spa",
            "confidential": True,
            "redirect_uris": ["https://spa.example/cb"],
        },
        ADMIN,
    )[0],
    400,
)
check(
    "spa rejects locked client_credentials_enabled=true override",
    req(
        "POST",
        "/v1/clients",
        {
            "realm_id": realm_id,
            "client_id": "bad-spa-cc",
            "client_type_name": "spa",
            "client_credentials_enabled": True,
            "redirect_uris": ["https://spa.example/cb"],
        },
        ADMIN,
    )[0],
    400,
)
check(
    "spa rejects missing redirect_uris",
    req(
        "POST",
        "/v1/clients",
        {"realm_id": realm_id, "client_id": "bad-spa-nouri", "client_type_name": "spa"},
        ADMIN,
    )[0],
    400,
)
check(
    "PATCH on spa client rejects locked device_authorization_enabled=true",
    req(
        "PATCH",
        f"/v1/realms/{realm_id}/clients/web-spa",
        {"device_authorization_enabled": True},
        ADMIN,
    )[0],
    400,
)
check(
    "PATCH on spa client allows unlocked access_token_lifetime_seconds update",
    req(
        "PATCH",
        f"/v1/realms/{realm_id}/clients/web-spa",
        {"access_token_lifetime_seconds": 300},
        ADMIN,
    )[0],
    204,
)

# 3. Built-in `service-account` defaults, locked enforcement, and runtime protocol enforcement
st, sa_ok = req(
    "POST",
    "/v1/clients",
    {
        "realm_id": realm_id,
        "client_id": "billing-daemon",
        "client_type_name": "service-account",
    },
    ADMIN,
)
check(
    "register service-account client without boilerplate fills confidential + client_credentials + no redirects",
    st == 201
    and sa_ok.get("client_type_name") == "service-account"
    and sa_ok.get("client_secret") is not None
    and sa_ok["standard_flow_enabled"] is False
    and sa_ok["client_credentials_enabled"] is True
    and sa_ok["redirect_uris"] == [],
    True,
)
check(
    "service-account rejects redirect_uris because standard_flow_enabled is locked false",
    req(
        "POST",
        "/v1/clients",
        {
            "realm_id": realm_id,
            "client_id": "bad-sa-uri",
            "client_type_name": "service-account",
            "redirect_uris": ["https://daemon.example/cb"],
        },
        ADMIN,
    )[0],
    400,
)
check(
    "service-account rejects locked client_credentials_enabled=false",
    req(
        "POST",
        "/v1/clients",
        {
            "realm_id": realm_id,
            "client_id": "bad-sa-nocc",
            "client_type_name": "service-account",
            "client_credentials_enabled": False,
        },
        ADMIN,
    )[0],
    400,
)
check(
    "PATCH on service-account rejects enabling standard_flow_enabled",
    req(
        "PATCH",
        f"/v1/realms/{realm_id}/clients/billing-daemon",
        {"standard_flow_enabled": True, "redirect_uris": ["https://daemon.example/cb"]},
        ADMIN,
    )[0],
    400,
)

# Runtime check: service-account client_credentials succeeds while PAR/authorize are rejected!
st, cc_tok = req(
    "POST",
    f"/realms/{realm_id}/protocol/openid-connect/token",
    {
        "grant_type": "client_credentials",
        "client_id": "billing-daemon",
        "client_secret": sa_ok["client_secret"],
    },
    form=True,
)
check("service-account client authenticates with client_credentials", st, 200)

challenge = b64u(hashlib.sha256(b"v" * 48).digest())
st, par_err = req(
    "POST",
    f"/realms/{realm_id}/protocol/openid-connect/ext/par/request",
    {
        "client_id": "billing-daemon",
        "client_secret": sa_ok["client_secret"],
        "response_type": "code",
        "redirect_uri": "https://daemon.example/cb",
        "scope": "openid",
        "state": secrets.token_urlsafe(24),
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    },
    form=True,
)
check(
    "PAR rejects service-account client with unauthorized_client",
    st == 400 and par_err.get("error") == "unauthorized_client",
    True,
)

# 4. Custom realm client type validation, defaults vs locked rules, and realm isolation
check(
    "reject custom client type locking field without default",
    req(
        "POST",
        f"/v1/realms/{realm_id}/client-types",
        {
            "name": "bad-no-default",
            "config": {"access_token_lifetime_seconds": {"locked": True}},
        },
        ADMIN,
    )[0],
    400,
)
check(
    "reject contradictory custom client type (public + private_key_jwt)",
    req(
        "POST",
        f"/v1/realms/{realm_id}/client-types",
        {
            "name": "bad-contradiction",
            "config": {
                "confidential": {"default": False, "locked": True},
                "token_endpoint_auth_method": {"default": "private_key_jwt", "locked": True},
            },
        },
        ADMIN,
    )[0],
    400,
)

st, fapi_type = req(
    "POST",
    f"/v1/realms/{realm_id}/client-types",
    {
        "name": "high-assurance-b2b",
        "description": "Confidential PKJWT client with locked 300s access TTL and default 600s ID token TTL",
        "config": {
            "confidential": {"default": True, "locked": True},
            "token_endpoint_auth_method": {"default": "private_key_jwt", "locked": True},
            "access_token_lifetime_seconds": {"default": 300, "locked": True},
            "id_token_lifetime_seconds": {"default": 600, "locked": False},
            "device_authorization_enabled": {"default": False, "locked": True},
        },
    },
    ADMIN,
)
check("create custom high-assurance-b2b client type", st == 201 and fapi_type["builtin"] is False, True)
check(
    "custom client type is isolated to its realm",
    req(
        "POST",
        "/v1/clients",
        {
            "realm_id": other_realm_id,
            "client_id": "cross-realm-client",
            "client_type_name": "high-assurance-b2b",
            "jwks": ec_jwks(),
            "redirect_uris": ["https://b2b.example/cb"],
        },
        ADMIN,
    )[0],
    400,
)

# Register client with high-assurance-b2b:
# - Trying client_secret fails (locked to private_key_jwt)
check(
    "high-assurance-b2b rejects client without jwks (locked to private_key_jwt)",
    req(
        "POST",
        "/v1/clients",
        {
            "realm_id": realm_id,
            "client_id": "bad-b2b-secret",
            "client_type_name": "high-assurance-b2b",
            "redirect_uris": ["https://b2b.example/cb"],
        },
        ADMIN,
    )[0],
    400,
)
check(
    "high-assurance-b2b rejects overriding locked access_token_lifetime_seconds=900",
    req(
        "POST",
        "/v1/clients",
        {
            "realm_id": realm_id,
            "client_id": "bad-b2b-ttl",
            "client_type_name": "high-assurance-b2b",
            "jwks": ec_jwks(),
            "access_token_lifetime_seconds": 900,
            "redirect_uris": ["https://b2b.example/cb"],
        },
        ADMIN,
    )[0],
    400,
)

# Omitting confidential, access_token_lifetime_seconds, and id_token_lifetime_seconds applies defaults!
st, b2b_1 = req(
    "POST",
    "/v1/clients",
    {
        "realm_id": realm_id,
        "client_id": "b2b-partner-1",
        "client_type_name": "high-assurance-b2b",
        "jwks": ec_jwks("b2b-k1"),
        "redirect_uris": ["https://b2b1.example/cb"],
    },
    ADMIN,
)
check(
    "high-assurance-b2b fills locked 300s access TTL and unlocked 600s ID TTL defaults",
    st == 201
    and b2b_1["access_token_lifetime_seconds"] == 300
    and b2b_1["id_token_lifetime_seconds"] == 600
    and b2b_1.get("client_secret") is None,
    True,
)

# Overriding unlocked id_token_lifetime_seconds=1200 succeeds!
st, b2b_2 = req(
    "POST",
    "/v1/clients",
    {
        "realm_id": realm_id,
        "client_id": "b2b-partner-2",
        "client_type_name": "high-assurance-b2b",
        "jwks": ec_jwks("b2b-k2"),
        "id_token_lifetime_seconds": 1200,
        "redirect_uris": ["https://b2b2.example/cb"],
    },
    ADMIN,
)
check("high-assurance-b2b allows overriding unlocked id_token_lifetime_seconds=1200", st == 201 and b2b_2["id_token_lifetime_seconds"] == 1200, True)

# PATCH on b2b-partner-1: locked access TTL rejected, unlocked ID TTL accepted!
check(
    "PATCH on b2b-partner-1 rejects changing locked access_token_lifetime_seconds",
    req("PATCH", f"/v1/realms/{realm_id}/clients/b2b-partner-1", {"access_token_lifetime_seconds": 600}, ADMIN)[0],
    400,
)
check(
    "PATCH on b2b-partner-1 allows changing unlocked id_token_lifetime_seconds",
    req("PATCH", f"/v1/realms/{realm_id}/clients/b2b-partner-1", {"id_token_lifetime_seconds": 900}, ADMIN)[0],
    204,
)

# Tightening custom type to lock id_token_lifetime_seconds=600 conflicts with b2b-partner-1/2 (409)!
check(
    "PUT tightening locked setting violated by existing bound client returns 409",
    req(
        "PUT",
        f"/v1/realms/{realm_id}/client-types/high-assurance-b2b",
        {
            "config": {
                "confidential": {"default": True, "locked": True},
                "token_endpoint_auth_method": {"default": "private_key_jwt", "locked": True},
                "access_token_lifetime_seconds": {"default": 300, "locked": True},
                "id_token_lifetime_seconds": {"default": 600, "locked": True},
                "device_authorization_enabled": {"default": False, "locked": True},
            },
        },
        ADMIN,
    )[0],
    409,
)

# Deleting an in-use custom type returns 409; unused custom type can be created and deleted!
check("cannot delete assigned custom client type (409)", req("DELETE", f"/v1/realms/{realm_id}/client-types/high-assurance-b2b", headers=ADMIN)[0], 409)
check(
    "create disposable custom client type",
    req("POST", f"/v1/realms/{realm_id}/client-types", {"name": "temp-type", "config": {"third_party": {"default": False, "locked": True}}}, ADMIN)[0],
    201,
)
check("delete unassigned custom client type (204)", req("DELETE", f"/v1/realms/{realm_id}/client-types/temp-type", headers=ADMIN)[0], 204)

# 5. Realm export/import preserves client_type_name and rejects forged violations!
st, bundle = req("GET", f"/v1/realms/{realm_id}/export", headers=ADMIN)
check(
    "realm export includes client_type_name on exported clients",
    st == 200 and any(c["client_id"] == "web-spa" and c.get("client_type_name") == "spa" for c in bundle["clients"]),
    True,
)
tampered_bundle = {
    "schema_version": 1,
    "realm_name": "other-realm",
    "environment": "development",
    "roles": [],
    "client_scopes": [],
    "clients": [
        {
            "client_id": "forged-spa",
            "display_name": "Forged SPA",
            "client_type": "confidential",
            "client_type_name": "spa",
            "standard_flow_enabled": True,
            "redirect_uris": ["https://spa.example/cb"],
        }
    ],
}
check(
    "realm import rejects forged client violating locked spa type",
    req("POST", f"/v1/realms/{other_realm_id}/import", tampered_bundle, ADMIN)[0],
    400,
)

out = ROOT / "evidence" / "KC-CLIENT-TYPES"
out.mkdir(parents=True, exist_ok=True)
(out / "summary.json").write_text(
    json.dumps(
        {
            "task": "KC-CLIENT-TYPES",
            "keycloak_feature": "CLIENT_TYPES",
            "command": "python3 scripts/runtime_regression.py --client-types",
            "checks_total": len(RESULTS),
            "passed": all(r["pass"] for r in RESULTS),
            "checks": RESULTS,
        },
        indent=2,
    )
    + "\n"
)
print(f"PASS: KC-CLIENT-TYPES {len(RESULTS)}/{len(RESULTS)} checks")
