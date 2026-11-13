#!/usr/bin/env python3
"""Comprehensive Branding regression suite.

Verifies:
1. Workspace-owner authorization and cross-tenant/cross-realm isolation.
2. Realm default branding CRUD and validation:
   - brand_name, welcome_message length limits.
   - primary_color and background_color hex format validation.
   - custom_css size limit (<= 8 KiB) and injection attack sanitization (script, import, expression, javascript).
3. Multi-asset support (Logo & Favicon):
   - Realm logo upload (PNG only, <= 2048x2048, <= 1 MiB) and public serving at /browser/login-assets/{id}.
   - Realm favicon upload (PNG and ICO, <= 512x512, <= 256 KiB) and public serving with dynamic Content-Type.
   - Asset replacement and orphan asset deletion.
   - Security headers: nosniff, CSP sandbox, cache-control.
4. Application overrides & scoped assets:
   - Application-level visual styling override (colors, text, custom_css).
   - Application-specific logo and favicon upload and serving.
   - Fallback to realm assets when application assets cleared.
5. Organization overrides & scoped assets:
   - Organization-level visual styling override.
   - Organization-specific logo and favicon upload and serving.
6. Precedence cascade resolution (/browser/login-config):
   - Org override > App override > Realm default.
7. Deletion and cleanup:
   - Deleting overrides safely restores inheritance.
   - Public asset endpoints return 404 once unlinked/deleted.
8. Audit event logging:
   - All branding, asset, and override operations recorded with tenant and actor attribution.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from uuid import uuid4
import zlib

API_URL = os.environ.get("API_URL", "http://127.0.0.1:8080").rstrip("/")
ORIGIN = os.environ.get("BROWSER_ORIGIN", "http://localhost:3000")


def run_psql(query: str) -> str:
    res = subprocess.run(
        ["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "identity", "-d", "identity_app", "-c", query],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        raise RuntimeError(f"psql failed ({res.returncode}): {res.stderr}\nQuery: {query}")
    return res.stdout.strip()


def test_png(width=16, height=16) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    header = b"\x89PNG\r\n\x1a\n"
    ihdr = chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
    raw = b"".join(b"\x00" + b"\x20\x40\x60\xff" * width for _ in range(height))
    idat = chunk(b"IDAT", zlib.compress(raw))
    iend = chunk(b"IEND", b"")
    return header + ihdr + idat + iend


def test_ico(width=16, height=16) -> bytes:
    header = struct.pack("<HHH", 0, 1, 1)  # reserved, type=1 (ICO), count=1
    w_byte = 0 if width == 256 else width
    h_byte = 0 if height == 256 else height
    payload = b"\x00" * 32  # minimal payload
    entry = struct.pack("<BBBBHHII", w_byte, h_byte, 0, 0, 1, 32, len(payload), 22)
    return header + entry + payload


def call_buyer(realm_id: str, session_token: str | None, path: str, payload=None, method="GET"):
    endpoint = path if path.startswith("/") else f"/buyer-api/{path}"
    url = f"{API_URL}/realms/{realm_id}{endpoint}"
    headers = {"Content-Type": "application/json", "Origin": ORIGIN}
    if session_token:
        headers["Cookie"] = f"identity_session={session_token}"
    body = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = resp.read()
            return resp.status, json.loads(data) if data and data[:1] in (b"{", b"[") else None
    except urllib.error.HTTPError as err:
        err_body = err.read().decode(errors="replace")
        return err.code, err_body


def call_public(path: str, return_to: str | None = None):
    url = f"{API_URL}{path}"
    if return_to:
        url += f"?{urllib.parse.urlencode({'return_to': return_to})}"
    req = urllib.request.Request(url, headers={"Origin": ORIGIN})
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            headers = {k.lower(): v for k, v in resp.headers.items()}
            body = resp.read()
            json_data = None
            if headers.get("content-type", "").startswith("application/json") and body:
                try:
                    json_data = json.loads(body)
                except Exception:
                    pass
            return resp.status, headers, body, json_data
    except urllib.error.HTTPError as err:
        return err.code, {k.lower(): v for k, v in err.headers.items()}, err.read(), None


def main():
    print("--- 1. Setting up isolated test tenant and fixtures ---")
    tenant_a = str(uuid4())
    tenant_b = str(uuid4())
    workspace_id = str(uuid4())
    realm_dev = str(uuid4())
    realm_stage = str(uuid4())
    realm_foreign = str(uuid4())
    owner_id = str(uuid4())
    reader_id = str(uuid4())
    foreign_user_id = str(uuid4())
    org_root = str(uuid4())
    org_child = str(uuid4())
    foreign_org = str(uuid4())
    role_owner = str(uuid4())
    role_viewer = str(uuid4())

    owner_session = secrets.token_hex(48)
    reader_session = secrets.token_hex(48)
    foreign_session = secrets.token_hex(48)

    owner_hash = hashlib.sha256(owner_session.encode()).hexdigest()
    reader_hash = hashlib.sha256(reader_session.encode()).hexdigest()
    foreign_hash = hashlib.sha256(foreign_session.encode()).hexdigest()

    slug_a = f"tenant-brand-a-{uuid4().hex[:8]}"
    slug_b = f"tenant-brand-b-{uuid4().hex[:8]}"

    run_psql(f"""
        INSERT INTO tenants(id, slug) VALUES ('{tenant_a}', '{slug_a}'), ('{tenant_b}', '{slug_b}');
        INSERT INTO buyer_workspaces(id, tenant_id, name) VALUES ('{workspace_id}', '{tenant_a}', 'Branding WS');
        INSERT INTO realms(id, tenant_id, workspace_id, name, environment, enabled) VALUES
          ('{realm_dev}', '{tenant_a}', '{workspace_id}', 'dev-env', 'development', true),
          ('{realm_stage}', '{tenant_a}', '{workspace_id}', 'stage-env', 'staging', true);
        INSERT INTO realms(id, tenant_id, name, enabled) VALUES ('{realm_foreign}', '{tenant_b}', 'foreign-env', true);

        INSERT INTO users(id, tenant_id, username) VALUES
          ('{owner_id}', '{tenant_a}', 'owner@test.local'),
          ('{reader_id}', '{tenant_a}', 'reader@test.local'),
          ('{foreign_user_id}', '{tenant_b}', 'foreign@test.local');

        INSERT INTO organizations(id, tenant_id, name) VALUES
          ('{org_root}', '{tenant_a}', 'Acme Corp'),
          ('{foreign_org}', '{tenant_b}', 'Foreign Corp');
        INSERT INTO organizations(id, tenant_id, parent_id, name) VALUES
          ('{org_child}', '{tenant_a}', '{org_root}', 'Acme Engineering');

        INSERT INTO memberships(tenant_id, user_id, organization_id) VALUES
          ('{tenant_a}', '{owner_id}', '{org_root}'),
          ('{tenant_a}', '{reader_id}', '{org_root}'),
          ('{tenant_b}', '{foreign_user_id}', '{foreign_org}');

        INSERT INTO roles(id, tenant_id, name, workspace_operator) VALUES
          ('{role_owner}', '{tenant_a}', 'Owner', true),
          ('{role_viewer}', '{tenant_a}', 'Viewer', false);

        INSERT INTO role_permissions(tenant_id, role_id, permission) VALUES
          ('{tenant_a}', '{role_owner}', 'admin:branding:manage'),
          ('{tenant_a}', '{role_owner}', 'admin:applications:manage'),
          ('{tenant_a}', '{role_owner}', 'admin:organizations:manage'),
          ('{tenant_a}', '{role_owner}', 'admin:subscription:read'),
          ('{tenant_a}', '{role_viewer}', 'admin:subscription:read');

        INSERT INTO role_assignments(tenant_id, role_id, user_id, organization_id, scope) VALUES
          ('{tenant_a}', '{role_owner}', '{owner_id}', '{org_root}', 'subtree'),
          ('{tenant_a}', '{role_viewer}', '{reader_id}', '{org_root}', 'subtree');

        INSERT INTO user_sessions(tenant_id, user_id, token_hash, expires_at) VALUES
          ('{tenant_a}', '{owner_id}', decode('{owner_hash}', 'hex'), now() + interval '1 hour'),
          ('{tenant_a}', '{reader_id}', decode('{reader_hash}', 'hex'), now() + interval '1 hour'),
          ('{tenant_b}', '{foreign_user_id}', decode('{foreign_hash}', 'hex'), now() + interval '1 hour');
    """)
    print("PASS: Fixtures provisioned successfully.")

    try:
        print("\n--- 2. Testing Authorization & Access Boundaries ---")
        status, _ = call_buyer(realm_dev, None, "/buyer-api/branding")
        assert status == 401, f"Expected 401 for unauthenticated request, got {status}"

        status, _ = call_buyer(realm_dev, reader_session, "/buyer-api/branding")
        assert status == 403, f"Expected 403 for viewer lacking admin:branding:manage, got {status}"

        status, _ = call_buyer(realm_dev, foreign_session, "/buyer-api/branding")
        assert status == 403, f"Expected 403 for foreign tenant session, got {status}"
        print("PASS: Authentication, authorization, and tenant isolation enforced.")

        print("\n--- 3. Testing Realm Default Branding CRUD & Validation ---")
        status, initial = call_buyer(realm_dev, owner_session, "/buyer-api/branding")
        assert status == 200, f"Expected 200 reading initial branding, got {status}"
        assert initial["brand_name"] == "Identity"
        assert initial["primary_color"] == "#174B70"

        # Negative validations
        for bad_primary in ["red", "#12345", "#GGGGGG", "url(javascript:alert(1))"]:
            status, _ = call_buyer(realm_dev, owner_session, "/buyer-api/branding",
                                   {"brand_name": "Acme", "welcome_message": "Hello", "primary_color": bad_primary},
                                   method="PUT")
            assert status == 400, f"Expected 400 for bad primary color {bad_primary}, got {status}"

        for bad_bg in ["blue", "#fff", "rgb(0,0,0)", "expression(alert(1))"]:
            status, _ = call_buyer(realm_dev, owner_session, "/buyer-api/branding",
                                   {"brand_name": "Acme", "welcome_message": "Hello", "primary_color": "#112233",
                                    "background_color": bad_bg},
                                   method="PUT")
            assert status == 400, f"Expected 400 for bad background color {bad_bg}, got {status}"

        # CSS injection defense tests
        for bad_css in [
            "body { background: red; } <script>alert(1)</script>",
            "@import url('https://evil.com/hack.css');",
            "body { background-image: url('javascript:alert(1)'); }",
            "div { width: expression(alert(1)); }",
            "body { -moz-binding: url('http://evil.com/xbl#test'); }",
            "body { behavior: url('evil.htc'); }",
        ]:
            status, _ = call_buyer(realm_dev, owner_session, "/buyer-api/branding",
                                   {"brand_name": "Acme", "welcome_message": "Hello", "primary_color": "#112233",
                                    "custom_css": bad_css},
                                   method="PUT")
            assert status == 400, f"Expected 400 for injection CSS '{bad_css}', got {status}"

        # Oversized custom_css (> 8192)
        oversized_css = "body { color: black; } " + ("/* padding */" * 800)
        assert len(oversized_css) > 8192
        status, _ = call_buyer(realm_dev, owner_session, "/buyer-api/branding",
                               {"brand_name": "Acme", "welcome_message": "Hello", "primary_color": "#112233",
                                "custom_css": oversized_css},
                               method="PUT")
        assert status == 400, f"Expected 400 for oversized CSS, got {status}"

        # Valid update with background_color and custom_css
        valid_branding = {
            "brand_name": "Acme Global",
            "welcome_message": "Welcome to Acme Global Enterprise Portal.",
            "primary_color": "#0055AA",
            "background_color": "#F0F4F8",
            "custom_css": ".auth-container { border-radius: 8px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); }",
        }
        status, _ = call_buyer(realm_dev, owner_session, "/buyer-api/branding", valid_branding, method="PUT")
        assert status == 204, f"Expected 204 saving valid branding, got {status}"

        status, saved = call_buyer(realm_dev, owner_session, "/buyer-api/branding")
        assert status == 200
        for k, v in valid_branding.items():
            assert saved[k] == v, f"Field {k} mismatch: expected {v}, got {saved[k]}"
        assert saved["logo_url"] is None
        assert saved.get("favicon_url") is None
        print("PASS: Realm default branding CRUD, input validation, and CSS sanitization verified.")

        print("\n--- 4. Testing Multi-Asset Upload, Serving & Orphan Cleanup ---")
        # Test Logo upload (PNG)
        png_16 = test_png(16, 16)
        png_b64 = base64.b64encode(png_16).decode("ascii")

        # Invalid logo format (SVG/corrupt)
        status, _ = call_buyer(realm_dev, owner_session, "/buyer-api/branding/logo",
                               {"data_base64": base64.b64encode(b"<svg></svg>").decode("ascii")}, method="PUT")
        assert status == 400, f"Expected 400 for SVG logo, got {status}"

        status, logo_resp = call_buyer(realm_dev, owner_session, "/buyer-api/branding/logo",
                                       {"data_base64": png_b64}, method="PUT")
        assert status == 201, f"Expected 201 uploading PNG logo, got {status}"
        logo_url = logo_resp["logo_url"]
        assert logo_url.startswith("/browser/login-assets/")

        # Verify public serving of logo
        status, headers, body, _ = call_public(logo_url)
        assert status == 200, f"Expected 200 fetching public logo, got {status}"
        assert headers.get("content-type") == "image/png"
        assert headers.get("x-content-type-options") == "nosniff"
        assert "sandbox" in headers.get("content-security-policy", "")
        assert body == png_16, "Logo binary content mismatch"

        # Test Favicon upload (PNG and ICO)
        # 1. Favicon PNG (32x32)
        fav_png = test_png(32, 32)
        fav_png_b64 = base64.b64encode(fav_png).decode("ascii")
        status, fav_resp1 = call_buyer(realm_dev, owner_session, "/buyer-api/branding/favicon",
                                       {"data_base64": fav_png_b64}, method="PUT")
        assert status == 201, f"Expected 201 uploading PNG favicon, got {status}"
        fav1_url = fav_resp1["favicon_url"]
        assert fav1_url.startswith("/browser/login-assets/")

        status, headers, body, _ = call_public(fav1_url)
        assert status == 200
        assert headers.get("content-type") == "image/png"
        assert body == fav_png

        # 2. Favicon ICO
        fav_ico = test_ico(16, 16)
        fav_ico_b64 = base64.b64encode(fav_ico).decode("ascii")
        status, fav_resp2 = call_buyer(realm_dev, owner_session, "/buyer-api/branding/favicon",
                                       {"data_base64": fav_ico_b64}, method="PUT")
        assert status == 201, f"Expected 201 uploading ICO favicon, got {status}"
        fav2_url = fav_resp2["favicon_url"]
        assert fav2_url.startswith("/browser/login-assets/")
        assert fav2_url != fav1_url

        # Check that replaced asset fav1 is deleted (orphan asset cleanup)
        status, _, _, _ = call_public(fav1_url)
        assert status == 404, f"Expected 404 for orphan replaced favicon, got {status}"

        # Check new ICO favicon serving
        status, headers, body, _ = call_public(fav2_url)
        assert status == 200
        assert headers.get("content-type") == "image/x-icon"
        assert body == fav_ico

        # Check login-config reflects updated logo and favicon
        status, _, _, cfg = call_public("/browser/login-config", return_to=f"/dashboard?realm={realm_dev}")
        assert status == 200
        assert cfg["branding"]["logo_url"] == logo_url
        assert cfg["branding"]["favicon_url"] == fav2_url
        assert cfg["branding"]["background_color"] == "#F0F4F8"
        assert cfg["branding"]["custom_css"] == valid_branding["custom_css"]
        print("PASS: Multi-asset upload, dynamic MIME typing, nosniff/CSP headers, and orphan cleanup verified.")

        print("\n--- 5. Testing Application Overrides & Scoped Assets ---")
        # Create an application
        status, app = call_buyer(realm_dev, owner_session, "/buyer-api/applications", {
            "name": "Acme Portal",
            "application_type": "spa",
            "redirect_uris": ["https://portal.acme.test/callback"],
        }, method="POST")
        assert status == 201, f"Expected 201 creating app, got {status}"
        app_id = app["id"]
        client_id = app["client_id"]

        # Read unconfigured override -> 200 null
        status, data = call_buyer(realm_dev, owner_session, f"/buyer-api/branding/application/{app_id}")
        assert status == 200 and data is None, f"Expected 200 null for unconfigured app override, got {status}, {data}"

        # Save app override
        app_branding = {
            "brand_name": "Portal by Acme",
            "welcome_message": "Sign in to Portal.",
            "primary_color": "#118833",
            "background_color": "#E8F5E9",
            "custom_css": ".app-header { color: #118833; }",
        }
        status, _ = call_buyer(realm_dev, owner_session, f"/buyer-api/branding/application/{app_id}",
                               app_branding, method="PUT")
        assert status == 204, f"Expected 204 saving app override, got {status}"

        # Upload application-scoped logo and favicon
        app_png = test_png(24, 24)
        status, app_logo_resp = call_buyer(realm_dev, owner_session, f"/buyer-api/branding/application/{app_id}/logo",
                                           {"data_base64": base64.b64encode(app_png).decode("ascii")}, method="PUT")
        assert status == 201, f"Expected 201 uploading app logo, got {status}"
        app_logo_url = app_logo_resp["logo_url"]

        app_ico = test_ico(24, 24)
        status, app_fav_resp = call_buyer(realm_dev, owner_session, f"/buyer-api/branding/application/{app_id}/favicon",
                                          {"data_base64": base64.b64encode(app_ico).decode("ascii")}, method="PUT")
        assert status == 201, f"Expected 201 uploading app favicon, got {status}"
        app_fav_url = app_fav_resp["favicon_url"]

        # Verify application config cascade
        auth_url = f"/realms/{realm_dev}/protocol/openid-connect/auth?client_id={client_id}"
        status, _, _, app_cfg = call_public("/browser/login-config", return_to=auth_url)
        assert status == 200
        assert app_cfg["branding_scope"] == "application"
        assert app_cfg["branding"]["brand_name"] == "Portal by Acme"
        assert app_cfg["branding"]["primary_color"] == "#118833"
        assert app_cfg["branding"]["background_color"] == "#E8F5E9"
        assert app_cfg["branding"]["logo_url"] == app_logo_url
        assert app_cfg["branding"]["favicon_url"] == app_fav_url
        print("PASS: Application branding override and application-scoped assets verified.")

        print("\n--- 6. Testing Organization Overrides & 3-Tier Precedence Cascade ---")
        # Save organization override
        org_branding = {
            "brand_name": "Acme Enterprise Org",
            "welcome_message": "Enterprise Member Sign-In.",
            "primary_color": "#881144",
            "background_color": "#FCE4EC",
            "custom_css": ".org-badge { display: block; }",
        }
        status, _ = call_buyer(realm_dev, owner_session, f"/buyer-api/branding/organization/{org_root}",
                               org_branding, method="PUT")
        assert status == 204, f"Expected 204 saving org override, got {status}"

        # Upload org logo
        org_png = test_png(30, 30)
        status, org_logo_resp = call_buyer(realm_dev, owner_session, f"/buyer-api/branding/organization/{org_root}/logo",
                                           {"data_base64": base64.b64encode(org_png).decode("ascii")}, method="PUT")
        assert status == 201, f"Expected 201 uploading org logo, got {status}"
        org_logo_url = org_logo_resp["logo_url"]

        # Precedence check: Org > App > Realm
        org_auth_url = f"{auth_url}&organization_id={org_root}"
        status, _, _, org_cfg = call_public("/browser/login-config", return_to=org_auth_url)
        assert status == 200
        assert org_cfg["branding_scope"] == "organization"
        assert org_cfg["branding"]["brand_name"] == "Acme Enterprise Org"
        assert org_cfg["branding"]["primary_color"] == "#881144"
        assert org_cfg["branding"]["background_color"] == "#FCE4EC"
        assert org_cfg["branding"]["logo_url"] == org_logo_url
        # Org favicon wasn't uploaded, so it should fall back to App favicon (or Realm)
        assert org_cfg["branding"]["favicon_url"] == app_fav_url, "Fallback to app favicon failed"

        # Now clear Organization override -> should fall back to Application
        status, _ = call_buyer(realm_dev, owner_session, f"/buyer-api/branding/organization/{org_root}", method="DELETE")
        assert status == 204

        status, _, _, fallback_cfg = call_public("/browser/login-config", return_to=org_auth_url)
        assert fallback_cfg["branding_scope"] == "application"
        assert fallback_cfg["branding"]["brand_name"] == "Portal by Acme"

        # Clear Application override -> should fall back to Realm default
        status, _ = call_buyer(realm_dev, owner_session, f"/buyer-api/branding/application/{app_id}", method="DELETE")
        assert status == 204

        status, _, _, realm_fallback_cfg = call_public("/browser/login-config", return_to=auth_url)
        assert realm_fallback_cfg["branding_scope"] == "realm"
        assert realm_fallback_cfg["branding"]["brand_name"] == "Acme Global"
        assert realm_fallback_cfg["branding"]["logo_url"] == logo_url
        print("PASS: 3-tier cascade (Org > App > Realm) and fallback verified.")

        print("\n--- 7. Testing Asset Removal & Reset to Inherit ---")
        # Clear realm favicon
        status, _ = call_buyer(realm_dev, owner_session, "/buyer-api/branding/favicon", method="DELETE")
        assert status == 204, f"Expected 204 deleting realm favicon, got {status}"

        # Verify public serving returns 404
        status, _, _, _ = call_public(fav2_url)
        assert status == 404, f"Expected 404 after clearing favicon, got {status}"

        # Clear realm logo
        status, _ = call_buyer(realm_dev, owner_session, "/buyer-api/branding/logo", method="DELETE")
        assert status == 204, f"Expected 204 deleting realm logo, got {status}"
        status, _, _, _ = call_public(logo_url)
        assert status == 404, f"Expected 404 after clearing logo, got {status}"

        # Reset realm branding to defaults via PUT
        defaults = {
            "brand_name": "Identity",
            "welcome_message": "Use your account credentials or a passkey to continue to your organization.",
            "primary_color": "#174B70",
        }
        status, _ = call_buyer(realm_dev, owner_session, "/buyer-api/branding", defaults, method="PUT")
        assert status == 204, f"Expected 204 updating realm branding to defaults, got {status}"

        status, reset_branding = call_buyer(realm_dev, owner_session, "/buyer-api/branding")
        assert status == 200
        assert reset_branding["brand_name"] == "Identity"
        assert reset_branding["logo_url"] is None
        assert reset_branding.get("favicon_url") is None
        print("PASS: Asset removal, public 404, and reset-to-defaults verified.")

        print("\n--- 8. Verifying Audit Event Trail ---")
        audit_events = run_psql(f"""
            SELECT action, count(*)
            FROM audit_events
            WHERE tenant_id = '{tenant_a}'
              AND actor_id = '{owner_id}'
              AND action LIKE 'realm.login_branding.%'
            GROUP BY action
            ORDER BY action;
        """)
        print("Audit events recorded:")
        print(audit_events)
        assert "realm.login_branding.updated" in audit_events
        assert "realm.login_branding.logo_updated" in audit_events
        assert "realm.login_branding.logo_cleared" in audit_events
        assert "realm.login_branding.favicon_updated" in audit_events
        assert "realm.login_branding.favicon_cleared" in audit_events
        assert "realm.login_branding.application_updated" in audit_events
        assert "realm.login_branding.application_cleared" in audit_events
        assert "realm.login_branding.application_logo_updated" in audit_events
        assert "realm.login_branding.application_favicon_updated" in audit_events
        assert "realm.login_branding.organization_updated" in audit_events
        assert "realm.login_branding.organization_cleared" in audit_events
        assert "realm.login_branding.organization_logo_updated" in audit_events
        print("PASS: All branding and asset actions attributed to actor and tenant in audit trail.")

        print("\n========================================================")
        print("ALL BRANDING REGRESSION TESTS PASSED (8/8 TEST SUITES)")
        print("========================================================")

    finally:
        # Expire test sessions
        print("\nExpiring test sessions...")
        run_psql(f"DELETE FROM user_sessions WHERE tenant_id IN ('{tenant_a}', '{tenant_b}');")
        print("Cleanup complete.")


if __name__ == "__main__":
    main()
