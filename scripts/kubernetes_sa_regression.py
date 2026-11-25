#!/usr/bin/env python3
"""Runtime regression for KC-KUBERNETES-SERVICE-ACCOUNTS.

Creates a disposable kind Kubernetes cluster, inspects its OIDC issuer and /openid/v1/jwks,
provisions real namespaces and ServiceAccounts, mints projected service-account tokens via
`kubectl create token`, and verifies positive and negative Kubernetes client authentication.
"""
from __future__ import annotations

import base64
import hashlib
import http.server
import json
import os
import pathlib
import secrets
import socket
import ssl
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

import jwt as pyjwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = os.environ.get("API_URL", "http://127.0.0.1:8080").rstrip("/")
FED_DIR = ROOT / "target" / "fed-test"
RESULTS = []


def admin_token():
    if os.environ.get("ADMIN_API_TOKEN"):
        return os.environ["ADMIN_API_TOKEN"]
    for line in (ROOT / ".env").read_text().splitlines():
        if line.startswith("ADMIN_API_TOKEN="):
            return line.split("=", 1)[1].strip().strip('"')
    raise SystemExit("ADMIN_API_TOKEN is not configured")


ADMIN = {"Authorization": f"Bearer {admin_token()}"}


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def req(method, path, body=None, headers=None, form=False):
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


def check(name, actual, expected):
    ok = actual == expected
    RESULTS.append({"check": name, "expected": expected, "received": actual, "pass": ok})
    print(("PASS" if ok else "FAIL"), name, actual)
    if not ok:
        raise SystemExit(f"{name}: expected {expected!r}, received {actual!r}")


tmp_dir = pathlib.Path(tempfile.mkdtemp(prefix="kind-k8s-sa-"))
kubeconfig = tmp_dir / "kubeconfig"
cluster_name = f"identity-k8s-{uuid.uuid4().hex[:8]}"
jwks_server = None


def kubectl(*args: str) -> str:
    return subprocess.run(
        ["kubectl", "--kubeconfig", str(kubeconfig), *args],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


try:
    subprocess.run(
        [
            "kind",
            "create",
            "cluster",
            "--name",
            cluster_name,
            "--kubeconfig",
            str(kubeconfig),
            "--wait",
            "120s",
        ],
        check=True,
    )

    k8s_disc = json.loads(kubectl("get", "--raw", "/.well-known/openid-configuration"))
    k8s_jwks = json.loads(kubectl("get", "--raw", "/openid/v1/jwks"))
    cluster_issuer = k8s_disc["issuer"].rstrip("/")
    check("kind cluster publishes HTTPS OIDC issuer and signing keys", cluster_issuer.startswith("https://") and len(k8s_jwks.get("keys", [])) >= 1, True)

    served_jwks = {"body": k8s_jwks, "status": 200}

    class JwksHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            payload = json.dumps(served_jwks["body"]).encode()
            self.send_response(served_jwks["status"])
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *_args):
            pass

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        jwks_port = s.getsockname()[1]
    jwks_server = http.server.ThreadingHTTPServer(("127.0.0.1", jwks_port), JwksHandler)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(FED_DIR / "tls.pem", FED_DIR / "tls.key")
    jwks_server.socket = tls.wrap_socket(jwks_server.socket, server_side=True)
    threading.Thread(target=jwks_server.serve_forever, daemon=True).start()
    cluster_jwks_uri = f"https://localhost:{jwks_port}/openid/v1/jwks"

    # Create real Kubernetes namespaces and service accounts in kind
    kubectl("create", "namespace", "payments")
    kubectl("create", "namespace", "analytics")
    kubectl("create", "serviceaccount", "billing-worker", "-n", "payments")
    kubectl("create", "serviceaccount", "invoice-sync", "-n", "payments")
    kubectl("create", "serviceaccount", "billing-worker", "-n", "analytics")

    def mint_k8s_token(sa: str, ns: str, aud: str, duration: str = "10m") -> str:
        return kubectl("create", "token", sa, "-n", ns, f"--audience={aud}", f"--duration={duration}")

    slug = f"k8s-sa-{uuid.uuid4().hex[:10]}"
    st, tenant = req("POST", "/v1/tenants", {"slug": slug}, ADMIN)
    check("create tenant", st, 201)
    st, realm = req("POST", "/v1/realms", {"tenant_id": tenant["id"], "name": "k8s-realm"}, ADMIN)
    check("create realm", st, 201)
    realm_id = realm["id"]
    base = f"/realms/{realm_id}/protocol/openid-connect"

    st, disc = req("GET", f"/realms/{realm_id}/.well-known/openid-configuration")
    check("discovery lists kubernetes_jwt", st == 200 and "kubernetes_jwt" in disc["token_endpoint_auth_methods_supported"], True)
    local_issuer = disc["issuer"]
    token_endpoint = disc["token_endpoint"]

    # Cluster registration negatives
    check("cluster endpoint requires operator bearer", req("POST", f"/v1/realms/{realm_id}/kubernetes-clusters", {"alias": "prod-k8s", "issuer": cluster_issuer, "jwks": k8s_jwks})[0], 401)
    check("reject HTTP cluster issuer", req("POST", f"/v1/realms/{realm_id}/kubernetes-clusters", {"alias": "bad-http", "issuer": "http://kubernetes.default.svc", "jwks": k8s_jwks}, ADMIN)[0], 400)
    check("reject trailing-slash cluster issuer", req("POST", f"/v1/realms/{realm_id}/kubernetes-clusters", {"alias": "bad-slash", "issuer": cluster_issuer + "/", "jwks": k8s_jwks}, ADMIN)[0], 400)
    check("reject both inline jwks and jwks_uri", req("POST", f"/v1/realms/{realm_id}/kubernetes-clusters", {"alias": "bad-both", "issuer": cluster_issuer, "jwks": k8s_jwks, "jwks_uri": cluster_jwks_uri}, ADMIN)[0], 400)
    check("reject jwks_uri on private IP literal", req("POST", f"/v1/realms/{realm_id}/kubernetes-clusters", {"alias": "bad-ip", "issuer": cluster_issuer, "jwks_uri": f"https://127.0.0.1:{jwks_port}/openid/v1/jwks"}, ADMIN)[0], 400)
    check("reject jwks with private key material", req("POST", f"/v1/realms/{realm_id}/kubernetes-clusters", {"alias": "bad-priv", "issuer": cluster_issuer, "jwks": {"keys": [{**k8s_jwks["keys"][0], "d": "secret"}]}}, ADMIN)[0], 400)

    # Register kind cluster via HTTPS jwks_uri
    st, cl = req("POST", f"/v1/realms/{realm_id}/kubernetes-clusters", {
        "alias": "kind-cluster",
        "issuer": cluster_issuer,
        "jwks_uri": cluster_jwks_uri,
    }, ADMIN)
    check("register kind cluster", st == 201 and cl["issuer"] == cluster_issuer, True)
    check("duplicate cluster alias or issuer rejected with 409", req("POST", f"/v1/realms/{realm_id}/kubernetes-clusters", {"alias": "kind-cluster-2", "issuer": cluster_issuer, "jwks": k8s_jwks}, ADMIN)[0], 409)

    st, cl_list = req("GET", f"/v1/realms/{realm_id}/kubernetes-clusters", headers=ADMIN)
    check("list kubernetes clusters", st == 200 and len(cl_list) == 1 and cl_list[0]["alias"] == "kind-cluster", True)

    def reg(cid, **extra):
        return req("POST", "/v1/clients", {
            "realm_id": realm_id,
            "client_id": cid,
            "redirect_uris": ["https://k8s-workload.example/cb"],
            "confidential": True,
            "client_credentials_enabled": True,
            **extra,
        }, ADMIN)

    # Client registration negatives
    check("reject kubernetes fields on public client", reg("bad-pub", confidential=False, client_credentials_enabled=False, kubernetes_cluster_alias="kind-cluster", kubernetes_namespace="payments", kubernetes_service_account="billing-worker")[0], 400)
    check("reject incomplete kubernetes triplet", reg("bad-partial", kubernetes_cluster_alias="kind-cluster", kubernetes_namespace="payments")[0], 400)
    check("reject invalid DNS-1123 namespace", reg("bad-ns", kubernetes_cluster_alias="kind-cluster", kubernetes_namespace="Payments_Prod", kubernetes_service_account="billing-worker")[0], 400)
    check("reject invalid DNS-1123 service account", reg("bad-sa", kubernetes_cluster_alias="kind-cluster", kubernetes_namespace="payments", kubernetes_service_account="Billing:Worker")[0], 400)
    check("reject unknown cluster alias", reg("bad-cl", kubernetes_cluster_alias="missing-cluster", kubernetes_namespace="payments", kubernetes_service_account="billing-worker")[0], 400)

    # Positive client registrations
    st, billing = reg("k8s-billing", kubernetes_cluster_alias="kind-cluster", kubernetes_namespace="payments", kubernetes_service_account="billing-worker")
    check("register kubernetes_jwt client", st == 201 and billing.get("client_secret") is None, True)
    check("duplicate (cluster, namespace, service_account) rejected with 409", reg("k8s-billing-dup", kubernetes_cluster_alias="kind-cluster", kubernetes_namespace="payments", kubernetes_service_account="billing-worker")[0], 409)

    st, invoice = reg("k8s-invoice", token_endpoint_auth_method="kubernetes_jwt", kubernetes_cluster_alias="kind-cluster", kubernetes_namespace="payments", kubernetes_service_account="invoice-sync")
    check("register second kubernetes_jwt client", st, 201)
    check("cannot delete referenced cluster (409)", req("DELETE", f"/v1/realms/{realm_id}/kubernetes-clusters/kind-cluster", headers=ADMIN)[0], 409)

    def kform(cid, sa_jwt, **extra):
        return {
            "client_id": cid,
            "client_assertion_type": "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            "client_assertion": sa_jwt,
            **extra,
        }

    # Positive authentication with real kind-minted projected ServiceAccount tokens!
    sa_tok_1 = mint_k8s_token("billing-worker", "payments", local_issuer, "10m")
    st, oauth_tok = req("POST", f"{base}/token", kform("k8s-billing", sa_tok_1, grant_type="client_credentials"), form=True)
    check("real kind projected ServiceAccount token authenticates (issuer aud)", st, 200)

    sa_tok_2 = mint_k8s_token("billing-worker", "payments", token_endpoint, "10m")
    st, _ = req("POST", f"{base}/token", kform("k8s-billing", sa_tok_2, grant_type="client_credentials"), form=True)
    check("real kind projected ServiceAccount token authenticates (token URL aud)", st, 200)

    st, intro = req(
        "POST",
        f"{base}/token/introspect",
        kform("k8s-billing", mint_k8s_token("billing-worker", "payments", local_issuer, "10m"), token=oauth_tok["access_token"]),
        form=True,
    )
    check("kind ServiceAccount token authenticates at introspection", st == 200 and intro.get("active") is True, True)

    # Single-use jti replay negative on real kind token
    check("replay of consumed kind ServiceAccount token rejected", req("POST", f"{base}/token", kform("k8s-billing", sa_tok_1, grant_type="client_credentials"), form=True)[0], 401)

    # Namespace & ServiceAccount isolation negatives using real kind tokens!
    sibling_sa_tok = mint_k8s_token("invoice-sync", "payments", local_issuer, "10m")
    check("sibling ServiceAccount in same namespace rejected on k8s-billing", req("POST", f"{base}/token", kform("k8s-billing", sibling_sa_tok, grant_type="client_credentials"), form=True)[0], 401)
    check("same sibling ServiceAccount token succeeds on k8s-invoice", req("POST", f"{base}/token", kform("k8s-invoice", sibling_sa_tok, grant_type="client_credentials"), form=True)[0], 200)

    cross_ns_tok = mint_k8s_token("billing-worker", "analytics", local_issuer, "10m")
    check("same ServiceAccount name in different namespace rejected", req("POST", f"{base}/token", kform("k8s-billing", cross_ns_tok, grant_type="client_credentials"), form=True)[0], 401)

    wrong_aud_tok = mint_k8s_token("billing-worker", "payments", "https://other.example", "10m")
    check("kind token with wrong audience rejected", req("POST", f"{base}/token", kform("k8s-billing", wrong_aud_tok, grant_type="client_credentials"), form=True)[0], 401)

    long_lived_tok = mint_k8s_token("billing-worker", "payments", local_issuer, "1h")
    check("kind token exceeding 900s max lifetime (--duration=1h) rejected", req("POST", f"{base}/token", kform("k8s-billing", long_lived_tok, grant_type="client_credentials"), form=True)[0], 401)

    # Forged signature & structured kubernetes.io claim mismatch test via rotated cluster JWKS
    rot_priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    rot_nums = rot_priv.public_key().public_numbers()
    n_bytes = rot_nums.n.to_bytes((rot_nums.n.bit_length() + 7) // 8, "big")
    e_bytes = rot_nums.e.to_bytes((rot_nums.e.bit_length() + 7) // 8, "big")
    rot_jwk = {"kty": "RSA", "n": b64u(n_bytes), "e": b64u(e_bytes), "use": "sig", "alg": "RS256", "kid": "k8s-rot-1"}
    rot_pem = rot_priv.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())

    # Before rotation, token signed by rot_priv is rejected
    now = int(time.time())
    forged = pyjwt.encode(
        {
            "iss": cluster_issuer,
            "sub": "system:serviceaccount:payments:billing-worker",
            "aud": [local_issuer],
            "iat": now,
            "exp": now + 600,
            "jti": secrets.token_hex(16),
        },
        rot_pem,
        algorithm="RS256",
        headers={"kid": k8s_jwks["keys"][0]["kid"]},
    )
    check("forged RSA token with cluster kid rejected", req("POST", f"{base}/token", kform("k8s-billing", forged, grant_type="client_credentials"), form=True)[0], 401)

    # Rotate cluster inline jwks to rot_jwk and verify mismatched kubernetes.io claim is rejected!
    check("rotate cluster jwks", req("PATCH", f"/v1/realms/{realm_id}/kubernetes-clusters/kind-cluster", {"jwks": {"keys": [rot_jwk]}}, ADMIN)[0], 200)
    mismatched_k8s_claim = pyjwt.encode(
        {
            "iss": cluster_issuer,
            "sub": "system:serviceaccount:payments:billing-worker",
            "aud": [local_issuer],
            "iat": now,
            "exp": now + 600,
            "jti": secrets.token_hex(16),
            "kubernetes.io": {"namespace": "analytics", "serviceaccount": {"name": "billing-worker"}},
        },
        rot_pem,
        algorithm="RS256",
        headers={"kid": "k8s-rot-1"},
    )
    check("mismatched kubernetes.io.namespace claim rejected even when sub matches", req("POST", f"{base}/token", kform("k8s-billing", mismatched_k8s_claim, grant_type="client_credentials"), form=True)[0], 401)

    # Restore kind JWKS, test cluster disable/re-enable + client policy
    check("restore kind jwks and disable cluster", req("PATCH", f"/v1/realms/{realm_id}/kubernetes-clusters/kind-cluster", {"jwks": k8s_jwks, "enabled": False}, ADMIN)[0], 200)
    check("disabled cluster rejects kind token", req("POST", f"{base}/token", kform("k8s-billing", mint_k8s_token("billing-worker", "payments", local_issuer, "10m"), grant_type="client_credentials"), form=True)[0], 401)
    check("re-enable kind cluster", req("PATCH", f"/v1/realms/{realm_id}/kubernetes-clusters/kind-cluster", {"enabled": True}, ADMIN)[0], 200)
    check("re-enabled cluster accepts kind token", req("POST", f"{base}/token", kform("k8s-billing", mint_k8s_token("billing-worker", "payments", local_issuer, "10m"), grant_type="client_credentials"), form=True)[0], 200)

    st, pol = req("PUT", f"/v1/realms/{realm_id}/client-policies", {
        "require_confidential": False,
        "client_auth_methods": ["none", "client_secret"],
        "require_par": False,
        "require_dpop": False,
    }, ADMIN)
    check("client policy excluding kubernetes_jwt flags k8s clients", st == 200 and pol["noncompliant_clients"] == ["k8s-billing", "k8s-invoice"], True)
    check("client policy excluding kubernetes_jwt blocks k8s auth", req("POST", f"{base}/token", kform("k8s-billing", mint_k8s_token("billing-worker", "payments", local_issuer, "10m"), grant_type="client_credentials"), form=True)[0], 401)

    out = ROOT / "evidence" / "KC-KUBERNETES-SERVICE-ACCOUNTS"
    out.mkdir(parents=True, exist_ok=True)
    (out / "summary.json").write_text(json.dumps({
        "task": "KC-KUBERNETES-SERVICE-ACCOUNTS",
        "keycloak_feature": "KUBERNETES_SERVICE_ACCOUNTS",
        "cluster_issuer": cluster_issuer,
        "command": "python3 scripts/runtime_regression.py --kubernetes",
        "checks_total": len(RESULTS),
        "passed": all(r["pass"] for r in RESULTS),
        "checks": RESULTS,
    }, indent=2) + "\n")
    print(f"PASS: KC-KUBERNETES-SERVICE-ACCOUNTS {len(RESULTS)}/{len(RESULTS)} checks against disposable kind cluster")
finally:
    if jwks_server is not None:
        jwks_server.shutdown()
    subprocess.run(["kind", "delete", "cluster", "--name", cluster_name], capture_output=True)
