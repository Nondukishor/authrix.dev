#!/usr/bin/env python3
"""Record Keycloak 26.4.2 Account REST API response shapes from a disposable container.

The container runs `start-dev` on a loopback port with generated throwaway admin credentials,
and is removed afterwards. Only status codes and JSON shapes (keys and value types) are saved,
never values, to scripts/fixtures/keycloak-26.4.2-account.json. The fixture is the contract
that `scripts/account_api_regression.py` checks this server against.
"""
import json
import secrets
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

IMAGE = "quay.io/keycloak/keycloak:26.4.2"
OUT = Path(__file__).resolve().parent / "fixtures" / "keycloak-26.4.2-account.json"


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


NO_REDIRECT = urllib.request.build_opener(_NoRedirect)


def merge(a, b):
    if a is None or a == "null":
        return b
    if isinstance(a, dict) and isinstance(b, dict):
        return {k: merge(a.get(k), b.get(k)) for k in sorted(set(a) | set(b))}
    if isinstance(a, list) and isinstance(b, list):
        return [merge(a[0] if a else None, b[0] if b else None)] if (a or b) else []
    return a


def shape(value):
    """Keys and value types only. A list keeps one element: the union of its elements' shapes."""
    if isinstance(value, dict):
        return {k: shape(v) for k, v in sorted(value.items())}
    if isinstance(value, list):
        merged = None
        for item in value:
            merged = merge(merged, shape(item))
        return [merged] if value else []
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "number"
    if value is None:
        return "null"
    return "string"


def main():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    admin_password = secrets.token_urlsafe(18)
    user_password = secrets.token_urlsafe(18)
    name = "kc-account-record-" + secrets.token_hex(4)
    subprocess.run(["docker", "run", "-d", "--rm", "--name", name, "-p", f"127.0.0.1:{port}:8080",
                    "-e", "KC_BOOTSTRAP_ADMIN_USERNAME=admin", "-e", f"KC_BOOTSTRAP_ADMIN_PASSWORD={admin_password}",
                    IMAGE, "start-dev"], check=True, capture_output=True)
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(180):
            try:
                with urllib.request.urlopen(base + "/realms/master", timeout=2) as r:
                    if r.status == 200:
                        break
            except (OSError, urllib.error.URLError):
                pass
            time.sleep(1)
        else:
            raise SystemExit("Keycloak did not start")

        def call(method, path, body=None, token=None, form=False):
            # Without this Accept value Keycloak serves the account console page instead.
            headers = {"Accept": "application/json"}
            data = None
            if token:
                headers["Authorization"] = f"Bearer {token}"
            if body is not None:
                if form:
                    data = urllib.parse.urlencode(body).encode()
                    headers["Content-Type"] = "application/x-www-form-urlencoded"
                else:
                    data = json.dumps(body).encode()
                    headers["Content-Type"] = "application/json"
            request = urllib.request.Request(base + path, data=data, headers=headers, method=method)
            try:
                response = NO_REDIRECT.open(request, timeout=20)
            except urllib.error.HTTPError as error:
                response = error
            raw = response.read().decode()
            try:
                parsed = json.loads(raw) if raw else None
            except ValueError:
                parsed = raw
            return response.status if hasattr(response, "status") else response.code, parsed

        def token(realm, client, username, password, scope="openid"):
            st, body = call("POST", f"/realms/{realm}/protocol/openid-connect/token",
                            {"grant_type": "password", "client_id": client, "username": username,
                             "password": password, "scope": scope}, form=True)
            assert st == 200, (st, body)
            return body["access_token"]

        admin = token("master", "admin-cli", "admin", admin_password)
        realm = "record"
        assert call("POST", "/admin/realms", {"realm": realm, "enabled": True}, admin)[0] == 201
        assert call("POST", f"/admin/realms/{realm}/clients", {
            "clientId": "probe", "publicClient": True, "directAccessGrantsEnabled": True,
            "consentRequired": True, "redirectUris": ["https://app.example.test/cb"]}, admin)[0] == 201
        assert call("POST", f"/admin/realms/{realm}/clients", {
            "clientId": "login", "publicClient": True, "directAccessGrantsEnabled": True}, admin)[0] == 201
        # A client whose tokens never carry the account audience: no full scope, no role mappings.
        assert call("POST", f"/admin/realms/{realm}/clients", {
            "clientId": "narrow", "publicClient": True, "directAccessGrantsEnabled": True,
            "fullScopeAllowed": False}, admin)[0] == 201
        assert call("POST", f"/admin/realms/{realm}/identity-provider/instances", {
            "alias": "partner", "providerId": "oidc", "enabled": True, "displayName": "Partner",
            "config": {"authorizationUrl": "https://idp.example.test/auth", "tokenUrl": "https://idp.example.test/token",
                       "clientId": "record", "clientSecret": secrets.token_urlsafe(12)}}, admin)[0] == 201
        assert call("POST", f"/admin/realms/{realm}/users", {
            "username": "alice", "enabled": True, "email": "alice@example.test", "emailVerified": True,
            "firstName": "Alice", "lastName": "Example",
            "credentials": [{"type": "password", "value": user_password, "temporary": False}]}, admin)[0] == 201

        user = token(realm, "login", "alice", user_password)
        narrow = token(realm, "narrow", "alice", user_password)
        acct = f"/realms/{realm}/account"
        calls = []

        def record(label, method, path, body=None, tok=user):
            st, resp = call(method, acct + path, body, tok)
            calls.append({"label": label, "method": method, "path": path, "status": st,
                          "shape": shape(resp) if isinstance(resp, (dict, list)) else None})
            return st, resp

        record("profile", "GET", "/")
        record("profile update", "POST", "/", {"username": "alice", "email": "alice@example.test",
                                               "firstName": "Alicia", "lastName": "Example"})
        record("profile update invalid email", "POST", "/", {"username": "alice", "email": "not-an-email",
                                                             "firstName": "Alicia", "lastName": "Example"})
        record("sessions", "GET", "/sessions")
        record("devices", "GET", "/sessions/devices")
        record("delete unknown session", "DELETE", "/sessions/00000000-0000-4000-8000-000000000000")
        record("credentials", "GET", "/credentials")
        record("delete unknown credential", "DELETE", "/credentials/00000000-0000-4000-8000-000000000000")
        record("linked accounts", "GET", "/linked-accounts")
        record("unlink unknown provider", "DELETE", "/linked-accounts/nope")
        record("consent before grant", "GET", "/applications/probe/consent")
        st, scopes = call("GET", f"/admin/realms/{realm}/client-scopes", token=admin)
        profile_scope = next(s for s in scopes if s["name"] == "profile")
        record("grant consent", "POST", "/applications/probe/consent",
               {"grantedScopes": [{"id": profile_scope["id"], "name": "profile"}]})
        record("consent", "GET", "/applications/probe/consent")
        record("applications", "GET", "/applications")
        record("consent unknown client", "GET", "/applications/nope/consent")
        record("revoke consent", "DELETE", "/applications/probe/consent")
        record("logout other sessions", "DELETE", "/sessions?current=false")
        record("no token", "GET", "/", tok=None)
        record("token without account audience", "GET", "/", tok=narrow)
        OUT.parent.mkdir(parents=True, exist_ok=True)
        OUT.write_text(json.dumps({"keycloak": "26.4.2", "image": IMAGE,
                                   "note": "Statuses and JSON shapes only; values are not recorded.",
                                   "calls": calls}, indent=2) + "\n")
        for c in calls:
            print(c["status"], c["method"], c["path"], c["label"])
    finally:
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)


if __name__ == "__main__":
    sys.exit(main())
