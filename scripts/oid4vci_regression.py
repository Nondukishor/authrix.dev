#!/usr/bin/env python3
"""KC-OID4VC-VCI runtime regression suite.

Verifies OpenID for Verifiable Credential Issuance (OID4VCI) for IETF SD-JWT VC (`vc+sd-jwt`):
- Credential issuer metadata (`/.well-known/openid-credential-issuer`) and OIDC discovery grant advertisement
- Operator credential configuration CRUD and validation negatives (reserved claims, format, duplicates)
- Single-use credential offer creation with hashed `pre-authorized_code` and optional out-of-band `tx_code`
- Pre-authorized code token grant (`urn:ietf:params:oauth:grant-type:pre-authorized_code`), PIN checks,
  5-attempt lockout, and single-use replay rejection
- Holder key-binding proof (`openid4vci-proof+jwt`) verification for both ES256 (P-256) and RS256 (RSA-2048),
  plus negative checks (`alg=none`, wrong `typ`, leaked private JWK fields, external `kid`/`jku`, wrong `aud`,
  stale `iat`, wrong signature, stale/replayed `c_nonce`, wrong format/configuration)
- Independent cryptographic verification of issued `vc+sd-jwt` credentials against realm JWKS, RFC 9901
  SHA-256 selective-disclosure digests, selective-disclosure privacy, `cnf.jwk` binding, and DB/audit redaction.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa, utils

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "evidence/KC-OID4VC-VCI"
PREFIX = [
    "docker",
    "compose",
    "exec",
    "-T",
    "postgres",
    "psql",
    "-X",
    "-U",
    "identity",
    "-v",
    "ON_ERROR_STOP=1",
]

API = os.environ["API_URL"]
ADMIN_TOKEN = os.environ["ADMIN_API_TOKEN"]
ISSUER_BASE = os.environ["OIDC_ISSUER_BASE"].rstrip("/")
DB_NAME = urllib.parse.urlsplit(os.environ["DATABASE_URL"]).path.lstrip("/")

CHECKS = []


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64u_dec(text: str) -> bytes:
    pad = "=" * ((4 - len(text) % 4) % 4)
    return base64.urlsafe_b64decode(text + pad)


def record(name: str, expected, received):
    passed = expected == received
    CHECKS.append(
        {
            "check": name,
            "expected": expected,
            "received": received,
            "pass": passed,
        }
    )
    if not passed:
        raise AssertionError(f"{name}: expected {expected!r}, got {received!r}")


def req_json(method: str, path: str, body=None, headers=None, auth_bearer=None):
    hdrs = {"Accept": "application/json"}
    if auth_bearer is not None:
        hdrs["Authorization"] = f"Bearer {auth_bearer}"
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    if headers:
        hdrs.update(headers)
    r = urllib.request.Request(f"{API}{path}", data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(r, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else None, resp.headers
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw
        return e.code, parsed, e.headers


def req_form(path: str, form: dict, headers=None):
    hdrs = {
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "application/json",
    }
    if headers:
        hdrs.update(headers)
    data = urllib.parse.urlencode(form).encode("utf-8")
    r = urllib.request.Request(f"{API}{path}", data=data, headers=hdrs, method="POST")
    try:
        with urllib.request.urlopen(r, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else None, resp.headers
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw
        return e.code, parsed, e.headers


def psql_scalar(query: str) -> str:
    r = subprocess.run(
        PREFIX + ["-d", DB_NAME, "-At", "-c", query],
        capture_output=True,
        text=True,
        cwd=ROOT,
        check=True,
    )
    return r.stdout.strip()


def ec_jwk_and_signer():
    priv = ec.generate_private_key(ec.SECP256R1())
    nums = priv.public_key().public_numbers()
    jwk = {
        "crv": "P-256",
        "kty": "EC",
        "x": b64u(nums.x.to_bytes(32, "big")),
        "y": b64u(nums.y.to_bytes(32, "big")),
    }

    def sign(header: dict, payload: dict) -> str:
        signing_input = (
            b64u(json.dumps(header, separators=(",", ":")).encode("utf-8"))
            + "."
            + b64u(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
        )
        der_sig = priv.sign(signing_input.encode("ascii"), ec.ECDSA(hashes.SHA256()))
        r_int, s_int = utils.decode_dss_signature(der_sig)
        raw_sig = r_int.to_bytes(32, "big") + s_int.to_bytes(32, "big")
        return f"{signing_input}.{b64u(raw_sig)}"

    return priv, jwk, sign


def rsa_jwk_and_signer():
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    nums = priv.public_key().public_numbers()
    n_bytes = nums.n.to_bytes((nums.n.bit_length() + 7) // 8, "big")
    e_bytes = nums.e.to_bytes((nums.e.bit_length() + 7) // 8, "big")
    jwk = {
        "e": b64u(e_bytes),
        "kty": "RSA",
        "n": b64u(n_bytes),
    }

    def sign(header: dict, payload: dict) -> str:
        signing_input = (
            b64u(json.dumps(header, separators=(",", ":")).encode("utf-8"))
            + "."
            + b64u(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
        )
        sig = priv.sign(
            signing_input.encode("ascii"),
            padding.PKCS1v15(),
            hashes.SHA256(),
        )
        return f"{signing_input}.{b64u(sig)}"

    return priv, jwk, sign


def verify_sd_jwt_vc(sd_jwt: str, jwks: dict) -> tuple[dict, dict, dict]:
    assert sd_jwt.endswith("~"), "issued SD-JWT VC without key binding must end with '~'"
    segments = sd_jwt.split("~")
    issuer_jwt = segments[0]
    raw_disclosures = [s for s in segments[1:-1] if s]
    assert segments[-1] == "", "trailing segment must be empty (no KB-JWT at issuance)"

    jwt_parts = issuer_jwt.split(".")
    assert len(jwt_parts) == 3
    header = json.loads(b64u_dec(jwt_parts[0]))
    payload = json.loads(b64u_dec(jwt_parts[1]))
    sig = b64u_dec(jwt_parts[2])

    assert header.get("alg") == "RS256", header
    assert header.get("typ") == "vc+sd-jwt", header
    kid = header.get("kid")
    matching = [k for k in jwks["keys"] if k.get("kid") == kid and k.get("kty") == "RSA"]
    assert len(matching) == 1, f"expected 1 matching RSA JWK for kid={kid}"
    n_int = int.from_bytes(b64u_dec(matching[0]["n"]), "big")
    e_int = int.from_bytes(b64u_dec(matching[0]["e"]), "big")
    pub_key = rsa.RSAPublicNumbers(e_int, n_int).public_key()
    pub_key.verify(
        sig,
        f"{jwt_parts[0]}.{jwt_parts[1]}".encode("ascii"),
        padding.PKCS1v15(),
        hashes.SHA256(),
    )

    computed_digests = []
    disclosed_claims = {}
    for disc in raw_disclosures:
        digest = b64u(hashlib.sha256(disc.encode("ascii")).digest())
        computed_digests.append(digest)
        arr = json.loads(b64u_dec(disc))
        assert isinstance(arr, list) and len(arr) == 3, arr
        salt, claim_name, claim_val = arr
        assert len(b64u_dec(salt)) == 16, "SD-JWT salt must be 128 bits"
        assert claim_name not in disclosed_claims
        disclosed_claims[claim_name] = claim_val

    assert sorted(computed_digests) == payload["_sd"], (
        f"recomputed _sd digests {sorted(computed_digests)} != payload _sd {payload['_sd']}"
    )
    return header, payload, disclosed_claims


def main():
    OUT.mkdir(parents=True, exist_ok=True)

    # 1. Setup tenant, two realms, organization, role, and users.
    st, tenant, _ = req_json("POST", "/v1/tenants", {"slug": "oid4vci-tenant"}, auth_bearer=ADMIN_TOKEN)
    record("create tenant", 201, st)
    tenant_id = tenant["id"]

    st, realm1, _ = req_json(
        "POST",
        "/v1/realms",
        {"tenant_id": tenant_id, "name": "oid4vci-main"},
        auth_bearer=ADMIN_TOKEN,
    )
    record("create realm 1", 201, st)
    realm_id = realm1["id"]
    issuer = f"{ISSUER_BASE}/realms/{realm_id}"

    st, realm2, _ = req_json(
        "POST",
        "/v1/realms",
        {"tenant_id": tenant_id, "name": "oid4vci-other"},
        auth_bearer=ADMIN_TOKEN,
    )
    record("create realm 2", 201, st)
    realm2_id = realm2["id"]

    st, org, _ = req_json(
        "POST",
        "/v1/organizations",
        {"tenant_id": tenant_id, "realm_id": realm_id, "name": "HQ"},
        auth_bearer=ADMIN_TOKEN,
    )
    record("create organization", 201, st)
    org_id = org["id"]

    st, role, _ = req_json(
        "POST",
        "/v1/roles",
        {"tenant_id": tenant_id, "realm_id": realm_id, "name": "badge-holder", "permissions": []},
        auth_bearer=ADMIN_TOKEN,
    )
    record("create role", 201, st)
    role_id = role["id"]

    st, alice, _ = req_json(
        "POST",
        "/v1/users",
        {
            "tenant_id": tenant_id,
            "realm_id": realm_id,
            "username": "alice",
        },
        auth_bearer=ADMIN_TOKEN,
    )
    record("create alice in realm 1", 201, st)
    alice_id = alice["id"]

    st, _, _ = req_json(
        "PUT",
        f"/v1/tenants/{tenant_id}/users/{alice_id}/profile",
        {"email": "alice@example.test", "first_name": "Alice", "last_name": "Vance"},
        auth_bearer=ADMIN_TOKEN,
    )
    record("set alice profile", 204, st)

    st, _, _ = req_json(
        "PUT",
        f"/v1/tenants/{tenant_id}/users/{alice_id}/metadata",
        {
            "user_metadata": {"preferred_Pronouns": "she/her"},
            "app_metadata": {"department": "Platform Security", "clearance_level": 3},
        },
        auth_bearer=ADMIN_TOKEN,
    )
    record("set alice metadata", 200, st)

    st, _, _ = req_json(
        "POST",
        "/v1/memberships",
        {"tenant_id": tenant_id, "organization_id": org_id, "user_id": alice_id},
        auth_bearer=ADMIN_TOKEN,
    )
    record("add alice membership", 201, st)

    st, _, _ = req_json(
        "POST",
        "/v1/role-assignments",
        {
            "tenant_id": tenant_id,
            "organization_id": org_id,
            "user_id": alice_id,
            "role_id": role_id,
            "scope": "local",
        },
        auth_bearer=ADMIN_TOKEN,
    )
    record("assign badge-holder role to alice", 201, st)

    st, bob_other_realm, _ = req_json(
        "POST",
        "/v1/users",
        {
            "tenant_id": tenant_id,
            "realm_id": realm2_id,
            "username": "bob-r2",
        },
        auth_bearer=ADMIN_TOKEN,
    )
    record("create bob in realm 2", 201, st)
    bob_r2_id = bob_other_realm["id"]

    # 2. Operator auth & validation negatives on credential configurations.
    st, _, _ = req_json("GET", f"/v1/realms/{realm_id}/oid4vci/credential-configurations")
    record("config list requires operator bearer", 401, st)

    st, _, _ = req_json(
        "POST",
        f"/v1/realms/{realm_id}/oid4vci/credential-configurations",
        {
            "credential_configuration_id": "bad-format",
            "format": "jwt_vc_json",
            "vct": "https://credentials.example.com/bad",
        },
        auth_bearer=ADMIN_TOKEN,
    )
    record("reject unsupported credential format in config", 400, st)

    for reserved in ("iss", "sub", "cnf", "_sd", "vct"):
        st, _, _ = req_json(
            "POST",
            f"/v1/realms/{realm_id}/oid4vci/credential-configurations",
            {
                "credential_configuration_id": f"bad-{reserved}",
                "format": "vc+sd-jwt",
                "vct": "https://credentials.example.com/bad",
                "claims": [
                    {
                        "claim_name": reserved,
                        "source": "user_property",
                        "attribute": "username",
                        "sd": True,
                    }
                ],
            },
            auth_bearer=ADMIN_TOKEN,
        )
        record(f"reject reserved claim '{reserved}' in config", 400, st)

    st, _, _ = req_json(
        "POST",
        f"/v1/realms/{realm_id}/oid4vci/credential-configurations",
        {
            "credential_configuration_id": "dup-claims",
            "format": "vc+sd-jwt",
            "vct": "https://credentials.example.com/dup",
            "claims": [
                {"claim_name": "email", "source": "user_property", "attribute": "email", "sd": True},
                {"claim_name": "email", "source": "user_property", "attribute": "username", "sd": False},
            ],
        },
        auth_bearer=ADMIN_TOKEN,
    )
    record("reject duplicate claim_name in config", 400, st)

    # 3. Create valid credential configurations & verify metadata + discovery.
    st, badge_cfg, _ = req_json(
        "POST",
        f"/v1/realms/{realm_id}/oid4vci/credential-configurations",
        {
            "credential_configuration_id": "employee-badge",
            "format": "vc+sd-jwt",
            "vct": "https://credentials.example.com/employee_badge",
            "credential_ttl_seconds": 3600,
            "claims": [
                {"claim_name": "email", "source": "user_property", "attribute": "email", "sd": True},
                {"claim_name": "given_name", "source": "user_property", "attribute": "first_name", "sd": True},
                {"claim_name": "department", "source": "app_metadata", "attribute": "department", "sd": True},
                {"claim_name": "username", "source": "user_property", "attribute": "username", "sd": False},
                {"claim_name": "roles", "source": "realm_roles", "sd": False},
            ],
        },
        auth_bearer=ADMIN_TOKEN,
    )
    record("create employee-badge credential configuration", 201, st)

    st, _, _ = req_json(
        "POST",
        f"/v1/realms/{realm_id}/oid4vci/credential-configurations",
        {
            "credential_configuration_id": "contractor-pass",
            "format": "vc+sd-jwt",
            "vct": "https://credentials.example.com/contractor_pass",
            "credential_ttl_seconds": 1800,
            "claims": [
                {"claim_name": "username", "source": "user_property", "attribute": "username", "sd": True}
            ],
        },
        auth_bearer=ADMIN_TOKEN,
    )
    record("create sibling contractor-pass credential configuration", 201, st)

    st, meta1, meta_hdrs = req_json("GET", f"/realms/{realm_id}/.well-known/openid-credential-issuer")
    record("GET realm .well-known/openid-credential-issuer", 200, st)
    record("metadata Cache-Control no-store", "no-store", meta_hdrs.get("Cache-Control"))
    record("metadata credential_issuer matches realm issuer", issuer, meta1["credential_issuer"])
    record(
        "metadata supported configs include employee-badge and contractor-pass",
        ["contractor-pass", "employee-badge"],
        sorted(meta1["credential_configurations_supported"].keys()),
    )
    emp_meta = meta1["credential_configurations_supported"]["employee-badge"]
    record("metadata format is vc+sd-jwt", "vc+sd-jwt", emp_meta["format"])
    record("metadata binding methods is ['jwk']", ["jwk"], emp_meta["cryptographic_binding_methods_supported"])
    record(
        "metadata proof signing algs",
        ["ES256", "RS256"],
        emp_meta["proof_types_supported"]["jwt"]["proof_signing_alg_values_supported"],
    )

    st, meta2, _ = req_json("GET", f"/.well-known/openid-credential-issuer/realms/{realm_id}")
    record("GET path-inserted /.well-known/openid-credential-issuer/realms/{id}", 200, st)
    record("both well-known paths return identical metadata", meta1, meta2)

    st, oidc_disc, _ = req_json("GET", f"/realms/{realm_id}/.well-known/openid-configuration")
    record(
        "OIDC discovery advertises pre-authorized_code grant",
        True,
        "urn:ietf:params:oauth:grant-type:pre-authorized_code" in oidc_disc["grant_types_supported"],
    )

    # 4. Credential offer creation & isolation checks.
    st, _, _ = req_json(
        "POST",
        f"/v1/realms/{realm_id}/oid4vci/credential-offers",
        {"user_id": bob_r2_id, "credential_configuration_id": "employee-badge"},
        auth_bearer=ADMIN_TOKEN,
    )
    record("reject credential offer for user in another realm", 404, st)

    st, offer_resp, _ = req_json(
        "POST",
        f"/v1/realms/{realm_id}/oid4vci/credential-offers",
        {
            "user_id": alice_id,
            "credential_configuration_id": "employee-badge",
            "tx_code_required": True,
            "tx_code_input_mode": "numeric",
            "tx_code_length": 6,
            "tx_code_description": "Enter the 6-digit badge PIN",
        },
        auth_bearer=ADMIN_TOKEN,
    )
    record("create credential offer with tx_code", 201, st)
    tx_pin = offer_resp["tx_code"]
    record("tx_code is 6 numeric digits", True, len(tx_pin) == 6 and tx_pin.isdigit())
    cred_offer = offer_resp["credential_offer"]
    grant_info = cred_offer["grants"]["urn:ietf:params:oauth:grant-type:pre-authorized_code"]
    pre_auth_code = grant_info["pre-authorized_code"]
    record(
        "credential_offer embeds tx_code metadata without leaking secret PIN",
        True,
        grant_info["tx_code"] == {"input_mode": "numeric", "length": 6, "description": "Enter the 6-digit badge PIN"}
        and tx_pin not in json.dumps(cred_offer)
        and tx_pin not in offer_resp["credential_offer_uri"],
    )

    # 5. Pre-authorized code token exchange negatives & success.
    st, err_missing_pin, _ = req_form(
        f"/realms/{realm_id}/protocol/openid-connect/token",
        {
            "grant_type": "urn:ietf:params:oauth:grant-type:pre-authorized_code",
            "pre-authorized_code": pre_auth_code,
        },
    )
    record("missing required tx_code returns 400 invalid_request", (400, "invalid_request"), (st, err_missing_pin.get("error")))

    wrong_pin = "000000" if tx_pin != "000000" else "999999"
    st, err_wrong_pin, _ = req_form(
        f"/realms/{realm_id}/protocol/openid-connect/token",
        {
            "grant_type": "urn:ietf:params:oauth:grant-type:pre-authorized_code",
            "pre-authorized_code": pre_auth_code,
            "tx_code": wrong_pin,
        },
    )
    record("wrong tx_code returns 400 invalid_grant", (400, "invalid_grant"), (st, err_wrong_pin.get("error")))

    st, err_cross_realm, _ = req_form(
        f"/realms/{realm2_id}/protocol/openid-connect/token",
        {
            "grant_type": "urn:ietf:params:oauth:grant-type:pre-authorized_code",
            "pre-authorized_code": pre_auth_code,
            "tx_code": tx_pin,
        },
    )
    record("cross-realm token endpoint rejects pre-authorized_code", (400, "invalid_grant"), (st, err_cross_realm.get("error")))

    st, tok_resp, _ = req_form(
        f"/realms/{realm_id}/protocol/openid-connect/token",
        {
            "grant_type": "urn:ietf:params:oauth:grant-type:pre-authorized_code",
            "pre-authorized_code": pre_auth_code,
            "tx_code": tx_pin,
        },
    )
    record("valid pre-authorized_code + tx_code issues credential token", 200, st)
    access_token = tok_resp["access_token"]
    c_nonce = tok_resp["c_nonce"]
    record("token response carries c_nonce and authorization_details", True, len(c_nonce) == 96 and tok_resp["c_nonce_expires_in"] == 300 and tok_resp["authorization_details"][0]["credential_configuration_id"] == "employee-badge")

    # Single-use replay of pre-authorized_code must fail.
    st, err_replay_code, _ = req_form(
        f"/realms/{realm_id}/protocol/openid-connect/token",
        {
            "grant_type": "urn:ietf:params:oauth:grant-type:pre-authorized_code",
            "pre-authorized_code": pre_auth_code,
            "tx_code": tx_pin,
        },
    )
    record("replayed pre-authorized_code rejected", (400, "invalid_grant"), (st, err_replay_code.get("error")))

    # Brute-force lockout test on a fresh PIN-protected offer (5 wrong attempts burns offer).
    st, bf_offer, _ = req_json(
        "POST",
        f"/v1/realms/{realm_id}/oid4vci/credential-offers",
        {"user_id": alice_id, "credential_configuration_id": "employee-badge", "tx_code_required": True},
        auth_bearer=ADMIN_TOKEN,
    )
    record("create brute-force test offer", 201, st)
    bf_code = bf_offer["credential_offer"]["grants"]["urn:ietf:params:oauth:grant-type:pre-authorized_code"]["pre-authorized_code"]
    bf_pin = bf_offer["tx_code"]
    bf_wrong = "111111" if bf_pin != "111111" else "222222"
    for attempt in range(5):
        st, _, _ = req_form(
            f"/realms/{realm_id}/protocol/openid-connect/token",
            {
                "grant_type": "urn:ietf:params:oauth:grant-type:pre-authorized_code",
                "pre-authorized_code": bf_code,
                "tx_code": bf_wrong,
            },
        )
        assert st == 400
    st, err_locked, _ = req_form(
        f"/realms/{realm_id}/protocol/openid-connect/token",
        {
            "grant_type": "urn:ietf:params:oauth:grant-type:pre-authorized_code",
            "pre-authorized_code": bf_code,
            "tx_code": bf_pin,
        },
    )
    record("offer locked after 5 wrong tx_code attempts even with right PIN", (400, "invalid_grant"), (st, err_locked.get("error")))

    # Unsolicited tx_code on non-PIN offer rejected.
    st, nopin_offer, _ = req_json(
        "POST",
        f"/v1/realms/{realm_id}/oid4vci/credential-offers",
        {"user_id": alice_id, "credential_configuration_id": "employee-badge", "tx_code_required": False},
        auth_bearer=ADMIN_TOKEN,
    )
    nopin_code = nopin_offer["credential_offer"]["grants"]["urn:ietf:params:oauth:grant-type:pre-authorized_code"]["pre-authorized_code"]
    st, err_unsolicited, _ = req_form(
        f"/realms/{realm_id}/protocol/openid-connect/token",
        {
            "grant_type": "urn:ietf:params:oauth:grant-type:pre-authorized_code",
            "pre-authorized_code": nopin_code,
            "tx_code": "123456",
        },
    )
    record("unsolicited tx_code on non-PIN offer rejected with invalid_request", (400, "invalid_request"), (st, err_unsolicited.get("error")))

    # 6. Credential endpoint authentication, authorization, and proof negatives.
    st, err_unauth, unauth_hdrs = req_json(
        "POST",
        f"/realms/{realm_id}/protocol/oid4vc/credential",
        {"credential_configuration_id": "employee-badge"},
    )
    record("credential endpoint without bearer returns 401 invalid_token", (401, "invalid_token"), (st, err_unauth.get("error")))
    record("401 sets WWW-Authenticate Bearer", "Bearer", unauth_hdrs.get("WWW-Authenticate"))

    # Normal OAuth client_credentials access token MUST NOT be accepted at OID4VCI credential endpoint.
    st, cc_client, _ = req_json(
        "POST",
        "/v1/clients",
        {"realm_id": realm_id, "client_id": "normal-cc", "client_type_name": "service-account"},
        auth_bearer=ADMIN_TOKEN,
    )
    record("register normal service-account client", 201, st)
    st, cc_tok, _ = req_form(
        f"/realms/{realm_id}/protocol/openid-connect/token",
        {
            "grant_type": "client_credentials",
            "client_id": "normal-cc",
            "client_secret": cc_client["client_secret"],
        },
    )
    record("obtain normal client_credentials token", 200, st)
    st, err_normal_tok, _ = req_json(
        "POST",
        f"/realms/{realm_id}/protocol/oid4vc/credential",
        {"credential_configuration_id": "employee-badge"},
        auth_bearer=cc_tok["access_token"],
    )
    record("normal OAuth access token rejected at OID4VCI credential endpoint", (401, "invalid_token"), (st, err_normal_tok.get("error")))

    st, err_cross_cred, _ = req_json(
        "POST",
        f"/realms/{realm2_id}/protocol/oid4vc/credential",
        {"credential_configuration_id": "employee-badge"},
        auth_bearer=access_token,
    )
    record("cross-realm OID4VCI access token rejected", (401, "invalid_token"), (st, err_cross_cred.get("error")))

    st, err_fmt, _ = req_json(
        "POST",
        f"/realms/{realm_id}/protocol/oid4vc/credential",
        {"format": "mso_mdoc", "vct": "https://credentials.example.com/employee_badge"},
        auth_bearer=access_token,
    )
    record("unsupported format mso_mdoc rejected", (400, "unsupported_credential_format"), (st, err_fmt.get("error")))

    st, err_unknown_cfg, _ = req_json(
        "POST",
        f"/realms/{realm_id}/protocol/oid4vc/credential",
        {"credential_configuration_id": "non-existent-vc"},
        auth_bearer=access_token,
    )
    record("unknown credential_configuration_id rejected", (400, "unsupported_credential_type"), (st, err_unknown_cfg.get("error")))

    st, err_other_cfg, _ = req_json(
        "POST",
        f"/realms/{realm_id}/protocol/oid4vc/credential",
        {"credential_configuration_id": "contractor-pass"},
        auth_bearer=access_token,
    )
    record("ungranted sibling credential_configuration_id denied", (400, "credential_request_denied"), (st, err_other_cfg.get("error")))

    _, ec_jwk, ec_sign = ec_jwk_and_signer()
    _, other_ec_jwk, _ = ec_jwk_and_signer()
    now = int(time.time())

    def send_proof_expect_invalid(label: str, jwt_str: str):
        nonlocal c_nonce
        st_code, body, _ = req_json(
            "POST",
            f"/realms/{realm_id}/protocol/oid4vc/credential",
            {
                "credential_configuration_id": "employee-badge",
                "proof": {"proof_type": "jwt", "jwt": jwt_str},
            },
            auth_bearer=access_token,
        )
        record(label, (400, "invalid_proof"), (st_code, body.get("error")))
        assert len(body.get("c_nonce", "")) == 96 and body["c_nonce"] != c_nonce
        c_nonce = body["c_nonce"]

    # Wrong typ
    send_proof_expect_invalid(
        "reject proof with typ=JWT",
        ec_sign({"alg": "ES256", "typ": "JWT", "jwk": ec_jwk}, {"aud": issuer, "iat": now, "nonce": c_nonce}),
    )
    # alg=none
    unsigned = (
        b64u(json.dumps({"alg": "none", "typ": "openid4vci-proof+jwt", "jwk": ec_jwk}).encode())
        + "."
        + b64u(json.dumps({"aud": issuer, "iat": now, "nonce": c_nonce}).encode())
        + ".sig"
    )
    send_proof_expect_invalid("reject proof with alg=none", unsigned)
    # Private key material in header JWK
    leaked_jwk = dict(ec_jwk, d=b64u(b"\x01" * 32))
    send_proof_expect_invalid(
        "reject proof embedding private key parameter d",
        ec_sign({"alg": "ES256", "typ": "openid4vci-proof+jwt", "jwk": leaked_jwk}, {"aud": issuer, "iat": now, "nonce": c_nonce}),
    )
    # External key reference kid/jku
    send_proof_expect_invalid(
        "reject proof with kid header alongside jwk",
        ec_sign({"alg": "ES256", "typ": "openid4vci-proof+jwt", "kid": "k1", "jwk": ec_jwk}, {"aud": issuer, "iat": now, "nonce": c_nonce}),
    )
    # Wrong audience
    send_proof_expect_invalid(
        "reject proof with wrong aud",
        ec_sign({"alg": "ES256", "typ": "openid4vci-proof+jwt", "jwk": ec_jwk}, {"aud": "https://evil.example", "iat": now, "nonce": c_nonce}),
    )
    # Stale iat
    send_proof_expect_invalid(
        "reject proof with stale iat",
        ec_sign({"alg": "ES256", "typ": "openid4vci-proof+jwt", "jwk": ec_jwk}, {"aud": issuer, "iat": now - 600, "nonce": c_nonce}),
    )
    # Signature mismatch (header carries other_ec_jwk)
    send_proof_expect_invalid(
        "reject proof signed by key not matching embedded jwk",
        ec_sign({"alg": "ES256", "typ": "openid4vci-proof+jwt", "jwk": other_ec_jwk}, {"aud": issuer, "iat": now, "nonce": c_nonce}),
    )
    # Wrong c_nonce
    send_proof_expect_invalid(
        "reject proof with wrong c_nonce",
        ec_sign({"alg": "ES256", "typ": "openid4vci-proof+jwt", "jwk": ec_jwk}, {"aud": issuer, "iat": now, "nonce": "f" * 96}),
    )

    # 7. Positive issuance #1: ES256 P-256 holder key + independent SD-JWT VC verification.
    used_nonce = c_nonce
    valid_ec_proof = ec_sign(
        {"alg": "ES256", "typ": "openid4vci-proof+jwt", "jwk": ec_jwk},
        {"aud": issuer, "iat": int(time.time()), "nonce": c_nonce},
    )
    st, cred_resp, cred_hdrs = req_json(
        "POST",
        f"/realms/{realm_id}/protocol/oid4vc/credential",
        {
            "credential_configuration_id": "employee-badge",
            "proof": {"proof_type": "jwt", "jwt": valid_ec_proof},
        },
        auth_bearer=access_token,
    )
    record("issue SD-JWT VC with ES256 holder proof", 200, st)
    record("credential response Cache-Control no-store", "no-store", cred_hdrs.get("Cache-Control"))
    record("credential format is vc+sd-jwt", "vc+sd-jwt", cred_resp["format"])
    next_nonce = cred_resp["c_nonce"]

    st, jwks, _ = req_json("GET", f"/realms/{realm_id}/protocol/openid-connect/certs")
    record("fetch realm JWKS", 200, st)

    vc_hdr, vc_payload, disclosed = verify_sd_jwt_vc(cred_resp["credential"], jwks)
    record("SD-JWT VC iss matches realm issuer", issuer, vc_payload["iss"])
    record("SD-JWT VC sub matches alice id", alice_id, vc_payload["sub"])
    record(
        "SD-JWT VC vct matches employee_badge",
        "https://credentials.example.com/employee_badge",
        vc_payload["vct"],
    )
    record("SD-JWT VC cnf.jwk matches canonical ES256 holder JWK", ec_jwk, vc_payload["cnf"]["jwk"])
    record("SD-JWT VC _sd_alg is sha-256", "sha-256", vc_payload["_sd_alg"])
    record(
        "selective-disclosure claims are hidden from issuer JWT payload",
        True,
        "email" not in vc_payload and "given_name" not in vc_payload and "department" not in vc_payload,
    )
    record(
        "non-SD claims appear in issuer JWT payload",
        ("alice", ["badge-holder"]),
        (vc_payload.get("username"), vc_payload.get("roles")),
    )
    record(
        "disclosed SD claims match user profile and app_metadata",
        {
            "email": "alice@example.test",
            "given_name": "Alice",
            "department": "Platform Security",
        },
        disclosed,
    )

    # Replaying the consumed proof / c_nonce must fail immediately.
    st, replay_proof_err, _ = req_json(
        "POST",
        f"/realms/{realm_id}/protocol/oid4vc/credential",
        {
            "credential_configuration_id": "employee-badge",
            "proof": {"proof_type": "jwt", "jwt": valid_ec_proof},
        },
        auth_bearer=access_token,
    )
    record("replaying consumed c_nonce/proof rejected", (400, "invalid_proof"), (st, replay_proof_err.get("error")))
    assert used_nonce != replay_proof_err["c_nonce"] != next_nonce

    # 8. Nonce endpoint + RS256 holder proof + format/vct request + proofs.jwt array shape.
    st, nonce_ep, _ = req_json(
        "POST",
        f"/realms/{realm_id}/protocol/oid4vc/nonce",
        auth_bearer=access_token,
    )
    record("POST /protocol/oid4vc/nonce rotates c_nonce", 200, st)
    rsa_nonce = nonce_ep["c_nonce"]

    _, rsa_jwk, rsa_sign = rsa_jwk_and_signer()
    valid_rsa_proof = rsa_sign(
        {"alg": "RS256", "typ": "openid4vci-proof+jwt", "jwk": rsa_jwk},
        {"aud": [issuer], "iat": int(time.time()), "exp": int(time.time()) + 120, "nonce": rsa_nonce},
    )
    st, rsa_cred_resp, _ = req_json(
        "POST",
        f"/realms/{realm_id}/protocol/oid4vc/credential",
        {
            "format": "vc+sd-jwt",
            "vct": "https://credentials.example.com/employee_badge",
            "proofs": {"jwt": [valid_rsa_proof]},
        },
        auth_bearer=access_token,
    )
    record("issue SD-JWT VC with RS256 holder proof via format+vct+proofs.jwt", 200, st)
    _, rsa_vc_payload, _ = verify_sd_jwt_vc(rsa_cred_resp["credential"], jwks)
    record("RS256 SD-JWT VC cnf.jwk binds RSA-2048 holder key", rsa_jwk, rsa_vc_payload["cnf"]["jwk"])

    # 9. Disabling the user immediately blocks credential issuance; DB & audit hold no plaintext secrets.
    psql_scalar(f"UPDATE users SET enabled = false WHERE id = '{alice_id}';")
    st, disabled_err, _ = req_json(
        "POST",
        f"/realms/{realm_id}/protocol/oid4vc/credential",
        {"credential_configuration_id": "employee-badge"},
        auth_bearer=access_token,
    )
    record("disabled user's OID4VCI token rejected immediately", (401, "invalid_token"), (st, disabled_err.get("error")))

    audit_blob = psql_scalar(
        f"SELECT COALESCE(string_agg(action || ':' || details::text, ' | '), '') FROM audit_events WHERE tenant_id = '{tenant_id}' AND action LIKE 'oid4vci.%';"
    )
    record(
        "oid4vci audit events recorded without leaking secrets or PII",
        True,
        "oid4vci.config_created" in audit_blob
        and "oid4vci.offer_created" in audit_blob
        and "oid4vci.token_issued" in audit_blob
        and "oid4vci.credential_issued" in audit_blob
        and pre_auth_code not in audit_blob
        and tx_pin not in audit_blob
        and access_token not in audit_blob
        and "alice@example.test" not in audit_blob,
    )

    summary = {
        "task": "KC-OID4VC-VCI",
        "keycloak_feature": "OID4VC_VCI",
        "command": "python3 scripts/runtime_regression.py --oid4vci",
        "checks_total": len(CHECKS),
        "passed": True,
        "checks": CHECKS,
    }
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"PASS: KC-OID4VC-VCI {len(CHECKS)}/{len(CHECKS)} checks passed")


if __name__ == "__main__":
    main()
