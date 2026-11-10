#!/usr/bin/env python3
"""FED-OIDC external OIDC broker: Rust reference IdP plus malicious-provider negatives.
Driven by `runtime_regression.py --fed`, which calls `prepare()` before starting the API.

Two upstream providers, both disposable and local:
- a scriptable TLS mock provider (this file) that can misbehave on demand: discovery issuer
  mismatch, SSRF endpoint targets, oversized/redirected discovery, nonce/issuer/audience/azp/
  algorithm/key/signature attacks;
- the Rust reference IdP (`reference_idp`), which follows the Keycloak 26.4.2 behavior this
  suite needs: authorization code, PKCE S256, and RP-initiated logout that ends the SSO session.
  Keycloak is a written reference only. This suite does not pull or run a Keycloak image.
Test certificates are generated per run under target/fed-test. Never prints secrets or tokens.
"""
import base64
import datetime
import hashlib
import hmac
import html
import http.cookiejar
import http.server
import ipaddress
import json
import os
import re
import secrets
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
TEST_DIR = ROOT_DIR / 'target' / 'fed-test'
MOCK_PORT = 9443
MOCK_ISSUER = f'https://localhost:{MOCK_PORT}'
MOCK_CLIENT = 'mock-client'
# Issuer path matches the written Keycloak 26.4.2 comparison notes. The process is reference_idp.
KC_PORT = 8443
KC_ISSUER = f'https://localhost:{KC_PORT}/realms/upstream'
KC_CLIENT = 'identity-broker'
IDP_BIN = ROOT_DIR / 'backend' / 'target' / 'debug' / 'reference_idp'
ORIGIN = os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')


def prepare():
    """Create a throwaway CA and localhost certificate; return env for the API and this script."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
    TEST_DIR.mkdir(parents=True, exist_ok=True)
    now = datetime.datetime.now(datetime.timezone.utc)
    ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'identity federation test CA')])
    ca = (x509.CertificateBuilder().subject_name(ca_name).issuer_name(ca_name).public_key(ca_key.public_key())
          .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(minutes=5))
          .not_valid_after(now + datetime.timedelta(days=1))
          .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
          .add_extension(x509.KeyUsage(False, False, False, False, False, True, True, False, False), critical=True)
          .add_extension(x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()), critical=False)
          .sign(ca_key, hashes.SHA256()))
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    leaf = (x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'localhost')]))
            .issuer_name(ca_name).public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - datetime.timedelta(minutes=5)).not_valid_after(now + datetime.timedelta(days=1))
            # 127.0.0.1 is deliberately a valid TLS name: SSRF tests must fail on policy, not on TLS.
            .add_extension(x509.SubjectAlternativeName([x509.DNSName('localhost'),
                           x509.IPAddress(ipaddress.ip_address('127.0.0.1'))]), critical=False)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
            .sign(ca_key, hashes.SHA256()))
    (TEST_DIR / 'ca.pem').write_bytes(ca.public_bytes(serialization.Encoding.PEM))
    (TEST_DIR / 'tls.pem').write_bytes(leaf.public_bytes(serialization.Encoding.PEM))
    key_path = TEST_DIR / 'tls.key'
    key_path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                           serialization.NoEncryption()))
    key_path.chmod(0o644)  # read by the Keycloak container user; disposable test key
    return {
        'FEDERATION_CA_FILE': str(TEST_DIR / 'ca.pem'),
        'FEDERATION_ALLOW_PRIVATE_HOSTS': 'localhost',
        'FEDERATION_OIDC_SECRET_MOCK': secrets.token_urlsafe(32),
        'FEDERATION_OIDC_SECRET_KEYCLOAK': secrets.token_urlsafe(32),
        'FEDERATION_OIDC_SECRET_OTHER': secrets.token_urlsafe(32),
    }


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(__file__))
    from mfa_regression import call, expect, sql  # noqa: E402
    import jwt  # noqa: E402
    from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402
    from cryptography.hazmat.primitives import serialization  # noqa: E402

ADMIN = {'Authorization': 'Bearer ' + os.environ.get('ADMIN_API_TOKEN', '')}


def b64u(data):
    return base64.urlsafe_b64encode(data).decode().rstrip('=')


def tls_context():
    return ssl.create_default_context(cafile=str(TEST_DIR / 'ca.pem'))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


# ---------------------------------------------------------------- malicious mock provider
MOCK = {'mode': {}, 'codes': {}, 'log': [], 'errors': [], 'logout_hits': []}


def mock_key():
    if 'key' not in MOCK:
        MOCK['key'] = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        MOCK['kid'] = 'mock-' + secrets.token_hex(4)
    return MOCK['key']


def mock_jwk():
    numbers = mock_key().public_key().public_numbers()
    to_b64 = lambda n: b64u(n.to_bytes((n.bit_length() + 7) // 8, 'big'))  # noqa: E731
    return {'kty': 'RSA', 'use': 'sig', 'alg': 'RS256', 'kid': MOCK['kid'], 'n': to_b64(numbers.n), 'e': to_b64(numbers.e)}


def mock_discovery():
    doc = {
        'issuer': MOCK_ISSUER,
        'authorization_endpoint': MOCK_ISSUER + '/authorize',
        'token_endpoint': MOCK_ISSUER + '/token',
        'jwks_uri': MOCK_ISSUER + '/jwks',
        'end_session_endpoint': MOCK_ISSUER + '/logout',
        'response_types_supported': ['code'],
        'subject_types_supported': ['public'],
        'id_token_signing_alg_values_supported': ['RS256'],
    }
    for k, v in MOCK['mode'].get('discovery', {}).items():
        if v is None:
            doc.pop(k, None)
        else:
            doc[k] = v
    return doc


def mock_id_token(entry):
    now = int(time.time())
    claims = {'iss': MOCK_ISSUER, 'sub': entry['sub'], 'aud': MOCK_CLIENT, 'iat': now, 'exp': now + 300,
              'nonce': entry['nonce'], 'sid': 'mock-sid-' + secrets.token_hex(4)}
    for k, v in MOCK['mode'].get('claims', {}).items():
        if v is None:
            claims.pop(k, None)
        else:
            claims[k] = v
    alg = MOCK['mode'].get('alg', 'RS256')
    kid = MOCK['mode'].get('kid', MOCK['kid'])
    if alg == 'none':
        return b64u(json.dumps({'alg': 'none', 'kid': kid}).encode()) + '.' + b64u(json.dumps(claims).encode()) + '.'
    if alg == 'HS256':
        # Algorithm confusion: HMAC keyed with the provider's public key.
        public_pem = mock_key().public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
        signing_input = b64u(json.dumps({'alg': 'HS256', 'typ': 'JWT', 'kid': kid}).encode()) + '.' + b64u(json.dumps(claims).encode())
        return signing_input + '.' + b64u(hmac.new(public_pem, signing_input.encode(), hashlib.sha256).digest())
    token = jwt.encode(claims, mock_key(), algorithm='RS256', headers={'kid': kid})
    if MOCK['mode'].get('tamper'):
        head, body, sig = token.split('.')
        token = '.'.join([head, body, ('A' if sig[0] != 'A' else 'B') + sig[1:]])
    return token


class MockHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body=b'', ctype='application/json', headers=None):
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        MOCK['log'].append((self.headers.get('Host', ''), self.path))
        path = urllib.parse.urlsplit(self.path).path
        mode = MOCK['mode']
        if path == '/.well-known/openid-configuration':
            if 'discovery_redirect' in mode:
                return self.reply(302, headers={'Location': mode['discovery_redirect']})
            if mode.get('discovery_oversized'):
                return self.reply(200, json.dumps({**mock_discovery(), 'padding': 'x' * 300_000}).encode())
            return self.reply(200, json.dumps(mock_discovery()).encode())
        if path == '/jwks':
            return self.reply(200, json.dumps({'keys': [mock_jwk()]}).encode())
        if path == '/logout':
            MOCK['logout_hits'].append(urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query))
            return self.reply(200, b'logged out', 'text/plain')
        self.reply(404, b'{}')

    def do_POST(self):
        MOCK['log'].append((self.headers.get('Host', ''), self.path))
        if urllib.parse.urlsplit(self.path).path != '/token':
            return self.reply(404, b'{}')
        form = urllib.parse.parse_qs(self.rfile.read(int(self.headers.get('Content-Length', '0'))).decode())
        get = lambda k: form.get(k, [''])[0]  # noqa: E731
        expected_auth = 'Basic ' + base64.b64encode(f"{MOCK_CLIENT}:{os.environ['FEDERATION_OIDC_SECRET_MOCK']}".encode()).decode()
        entry = MOCK['codes'].pop(get('code'), None)
        problems = []
        if self.headers.get('Authorization') != expected_auth:
            problems.append('client authentication')
        if entry is None:
            problems.append('unknown or reused code')
        elif get('redirect_uri') != entry['redirect_uri']:
            problems.append('redirect_uri')
        elif b64u(hashlib.sha256(get('code_verifier').encode()).digest()) != entry['challenge']:
            problems.append('PKCE verifier')
        if get('grant_type') != 'authorization_code':
            problems.append('grant_type')
        if problems:
            MOCK['errors'].append(problems)
            return self.reply(400, json.dumps({'error': 'invalid_grant'}).encode())
        if MOCK['mode'].get('token_status'):
            return self.reply(MOCK['mode']['token_status'], json.dumps({'error': 'server_error'}).encode())
        body = {'access_token': secrets.token_urlsafe(24), 'token_type': 'Bearer', 'expires_in': 300,
                'id_token': mock_id_token(entry)}
        self.reply(200, json.dumps(body).encode())


def start_mock():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', MOCK_PORT), MockHandler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(TEST_DIR / 'tls.pem', TEST_DIR / 'tls.key')
    server.socket = ctx.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


# ---------------------------------------------------------------- local fixture
class Fixture:
    def __init__(self):
        self.tenant = expect(call('POST', '/v1/tenants', {'slug': 'fed-' + uuid.uuid4().hex[:12]}, ADMIN), 201, 'tenant')[1]['id']
        self.realm = expect(call('POST', '/v1/realms', {'tenant_id': self.tenant, 'name': 'fedrealm'}, ADMIN), 201, 'realm')[1]['id']
        self.return_to = f'/realms/{self.realm}/protocol/openid-connect/auth?client_id=app&response_type=code'

    def user(self, name):
        return expect(call('POST', '/v1/users', {'tenant_id': self.tenant, 'username': name}, ADMIN), 201, 'user')[1]['id']

    def provider(self, alias, issuer, client_id, enable=True, status=201):
        expect(call('POST', '/v1/identity-providers', {'realm_id': self.realm, 'alias': alias, 'protocol': 'oidc',
               'display_name': alias, 'configuration': {'issuer': issuer, 'client_id': client_id}}, ADMIN), status, f'provider {alias}')
        if status == 201 and enable:
            self.enable(alias, True)

    def enable(self, alias, on):
        expect(call('PATCH', f'/v1/realms/{self.realm}/identity-providers/{alias}', {'enabled': on}, ADMIN), 204, 'provider toggle')

    def link(self, alias, issuer, user, sub):
        expect(call('POST', '/v1/identity-links', {'realm_id': self.realm, 'alias': alias, 'tenant_id': self.tenant,
               'user_id': user, 'issuer': issuer, 'external_sub': sub}, ADMIN), 201, 'link')

    def start(self, alias, status=303, label='broker start'):
        path = f'/realms/{self.realm}/broker/{alias}/login?' + urllib.parse.urlencode({'return_to': self.return_to})
        code, _, headers = expect(call('GET', path), status, label)
        if status != 303:
            return None
        cookie = next(c.split(';')[0] for c in headers.get_all('Set-Cookie') if c.startswith('identity_broker_binding='))
        assert f'Path=/realms/{self.realm}/broker/{alias}/' in ''.join(headers.get_all('Set-Cookie')), 'binding cookie path-scoped'
        assert 'HttpOnly' in ''.join(headers.get_all('Set-Cookie')), 'binding cookie HttpOnly'
        return headers['Location'], cookie

    def callback(self, location, cookie, status, label):
        parts = urllib.parse.urlsplit(location)
        assert f'{parts.scheme}://{parts.netloc}' == ORIGIN, 'callback must target the browser origin'
        headers = {'Cookie': cookie} if cookie else {}
        return expect(call('GET', parts.path + '?' + parts.query, headers=headers), status, label)


def session_from(response):
    cookie = next(c for c in response[2].get_all('Set-Cookie') if c.startswith('identity_session='))
    return cookie.split(';')[0].split('=', 1)[1]


def assert_first_login(response, sub=None):
    """An unlinked identity is parked for first-broker-login: no session, no link."""
    cookies = response[2].get_all('Set-Cookie') or []
    assert response[2]['Location'] == '/browser/first-broker-login', 'unlinked identity goes to first-broker-login'
    assert not any(c.startswith('identity_session=') for c in cookies), 'no session for an unlinked identity'
    assert any(c.startswith('identity_first_login=') and 'HttpOnly' in c for c in cookies), 'first-login cookie set'
    if sub:
        assert sql(f"SELECT count(*) FROM external_identity_links WHERE external_sub='{sub}'") == '0', 'no link created'


def me(session):
    return call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + session})


# ---------------------------------------------------------------- mock provider tests
def mock_authorize(location, sub):
    """Play the upstream authorization step: issue a code bound to the request's nonce and PKCE challenge."""
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(location).query))
    assert location.startswith(MOCK_ISSUER + '/authorize?'), 'redirects to discovered authorization endpoint'
    assert q['response_type'] == 'code' and q['client_id'] == MOCK_CLIENT, 'code flow for configured client'
    assert q['code_challenge_method'] == 'S256' and len(q['code_challenge']) == 43, 'PKCE S256 sent upstream'
    assert 'openid' in q['scope'].split() and len(q['state']) >= 43 and len(q['nonce']) >= 43, 'openid scope, state and nonce'
    code = secrets.token_urlsafe(24)
    MOCK['codes'][code] = {'sub': sub, 'nonce': q['nonce'], 'challenge': q['code_challenge'], 'redirect_uri': q['redirect_uri']}
    return q['redirect_uri'] + '?' + urllib.parse.urlencode({'code': code, 'state': q['state']}), q


def mock_flow(f, sub, status, label, mode=None):
    MOCK['mode'] = mode or {}
    location, cookie = f.start('mock')
    callback, _ = mock_authorize(location, sub)
    response = f.callback(callback, cookie, status, label)
    MOCK['mode'] = {}
    return response


def mock_suite(f, results):
    user = f.user('mock-user')
    f.user('lookalike')
    f.provider('mock', MOCK_ISSUER, MOCK_CLIENT)
    f.link('mock', MOCK_ISSUER, user, 'mock-sub-1')

    # Positive: complete code flow with PKCE and nonce produces a local session for the linked user.
    ok = mock_flow(f, 'mock-sub-1', 303, 'mock login')
    assert ok[2]['Location'] == f.return_to, 'returns to the original OAuth request'
    session = session_from(ok)
    assert expect(me(session), 200, 'federated session usable')[1]['user_id'] == user, 'session for linked user'
    assert 'identity_broker_binding=;' in ''.join(ok[2].get_all('Set-Cookie')), 'binding cookie cleared after use'
    assert MOCK['errors'] == [], f'mock token endpoint saw protocol errors: {MOCK["errors"]}'
    assert sql(f"SELECT count(*) FROM federation_oidc_sessions WHERE user_id='{user}'") == '1', 'federated session recorded'
    results.append('mock: code flow + PKCE S256 + nonce + session')

    # Login CSRF: state must return to the browser that started the login.
    location, cookie = f.start('mock')
    callback, _ = mock_authorize(location, 'mock-sub-1')
    f.callback(callback, None, 401, 'callback without binding cookie')
    _, other_cookie = f.start('mock')
    f.callback(callback, other_cookie, 401, "callback with another browser's binding")
    replay = f.callback(callback, cookie, 303, 'bound callback still completes')
    f.callback(callback, cookie, 401, 'state replay')
    location, cookie = f.start('mock')
    callback, _ = mock_authorize(location, 'mock-sub-1')
    sql("UPDATE federation_oidc_transactions SET expires_at=now()-interval '1 second'")
    f.callback(callback, cookie, 401, 'expired login state')
    _, cookie = f.start('mock')
    f.callback(f'{ORIGIN}/realms/{f.realm}/broker/mock/endpoint?error=access_denied&state=' + 'x' * 43,
               cookie, 401, 'upstream error response')
    assert session_from(replay)
    results.append('mock: login CSRF binding, state replay, expiry, upstream error')

    # ID token validation.
    for label, mode, status in [
        ('nonce mismatch', {'claims': {'nonce': 'attacker-nonce'}}, 401),
        ('issuer mismatch in ID token', {'claims': {'iss': 'https://evil.example'}}, 401),
        ('audience mismatch', {'claims': {'aud': 'other-client'}}, 401),
        ('multiple audiences without azp', {'claims': {'aud': [MOCK_CLIENT, 'other-client']}}, 401),
        ('azp for another client', {'claims': {'azp': 'other-client'}}, 401),
        ('expired ID token', {'claims': {'iat': int(time.time()) - 7200, 'exp': int(time.time()) - 3600}}, 401),
        ('missing iat', {'claims': {'iat': None}}, 401),
        ('iat in the future', {'claims': {'iat': int(time.time()) + 3600}}, 401),
        ('missing sub', {'claims': {'sub': None}}, 401),
        ('tampered signature', {'tamper': True}, 401),
        ('HS256 algorithm confusion', {'alg': 'HS256'}, 400),
        ('unsigned alg=none', {'alg': 'none'}, 400),
        ('unknown key id', {'kid': 'not-published'}, 400),
        ('upstream token endpoint failure', {'token_status': 500}, 401),
    ]:
        mock_flow(f, 'mock-sub-1', status, label, mode)
    ok = mock_flow(f, 'mock-sub-1', 303, 'multiple audiences with correct azp',
                   {'claims': {'aud': [MOCK_CLIENT, 'other-client'], 'azp': MOCK_CLIENT}})
    results.append('mock: nonce/iss/aud/azp/exp/iat/sub/signature/alg/kid negatives')

    # Safe linking: no auto-link by email or username; unlinked subjects get first-broker-login only.
    unlinked = mock_flow(f, 'mock-sub-unlinked', 303, 'unlinked subject with matching email claim',
                         {'claims': {'email': 'lookalike@example.test', 'email_verified': True, 'preferred_username': 'lookalike'}})
    assert_first_login(unlinked, 'mock-sub-unlinked')
    expect(call('POST', '/v1/identity-links', {'realm_id': f.realm, 'alias': 'mock', 'tenant_id': f.tenant, 'user_id': user,
           'issuer': 'https://evil.example', 'external_sub': 'x'}, ADMIN), 400, 'link with foreign issuer')
    expect(call('POST', '/v1/identity-links', {'realm_id': f.realm, 'alias': 'mock', 'tenant_id': f.tenant, 'user_id': user,
           'issuer': MOCK_ISSUER, 'external_sub': 'x'}), 401, 'link without admin token')
    results.append('mock: no email/username auto-link, admin-only linking')

    # Discovery and SSRF.
    before = len(MOCK['log'])
    for label, mode, status in [
        ('discovery issuer mismatch', {'discovery': {'issuer': 'https://evil.example'}}, 400),
        ('discovery issuer trailing-slash variant', {'discovery': {'issuer': MOCK_ISSUER + '/'}}, 400),
        ('JWKS on loopback IP', {'discovery': {'jwks_uri': f'https://127.0.0.1:{MOCK_PORT}/jwks'}}, 400),
        ('JWKS on IPv4-mapped IPv6 loopback', {'discovery': {'jwks_uri': f'https://[::ffff:127.0.0.1]:{MOCK_PORT}/jwks'}}, 400),
        ('token endpoint on cloud metadata IP', {'discovery': {'token_endpoint': 'https://169.254.169.254/latest/meta-data'}}, 400),
        ('token endpoint on private network', {'discovery': {'token_endpoint': 'https://10.0.0.5/token'}}, 400),
        ('plain-HTTP authorization endpoint', {'discovery': {'authorization_endpoint': f'http://localhost:{MOCK_PORT}/authorize'}}, 400),
        ('oversized discovery document', {'discovery_oversized': True}, 400),
        ('discovery redirect to internal address', {'discovery_redirect': f'https://127.0.0.1:{MOCK_PORT}/.well-known/openid-configuration'}, 502),
    ]:
        MOCK['mode'] = mode
        f.start('mock', status, label)
    MOCK['mode'] = {}
    assert not any(host.startswith(('127.0.0.1', '[::')) for host, _ in MOCK['log'][before:]), 'no request reached an IP-literal target'
    f.provider('rawip', f'https://127.0.0.1:{MOCK_PORT}', MOCK_CLIENT, status=400)
    f.provider('metadata', 'https://169.254.169.254', MOCK_CLIENT, status=400)
    f.provider('plainhttp', f'http://localhost:{MOCK_PORT}', MOCK_CLIENT, status=400)
    f.provider('other', MOCK_ISSUER, MOCK_CLIENT)
    expect(call('POST', '/v1/identity-providers', {'realm_id': f.realm, 'alias': 'leaky', 'protocol': 'oidc', 'display_name': 'x',
           'configuration': {'issuer': MOCK_ISSUER, 'client_id': 'c', 'client_secret': 'nope'}}, ADMIN), 400, 'secret in provider config')
    f.provider('nosecret', MOCK_ISSUER, MOCK_CLIENT)
    f.start('nosecret', 503, 'provider without provisioned secret')
    f.enable('mock', False)
    f.start('mock', 404, 'disabled provider')
    f.enable('mock', True)
    bad_return = f'/realms/{f.realm}/broker/mock/login?' + urllib.parse.urlencode({'return_to': 'https://evil.example/realms/x/protocol/openid-connect/auth?'})
    expect(call('GET', bad_return), 400, 'open redirect via return_to')
    results.append('mock: discovery issuer, SSRF (loopback/mapped/metadata/private/http/redirect), size cap, config hygiene')

    # Broker logout (OIDC RP-Initiated Logout).
    logout = f'/realms/{f.realm}/broker/mock/logout'
    browser = lambda s: {'Cookie': 'identity_session=' + s, 'Origin': ORIGIN}  # noqa: E731
    session = session_from(mock_flow(f, 'mock-sub-1', 303, 'login before logout'))
    expect(call('POST', logout, headers={'Cookie': 'identity_session=' + session, 'Origin': 'https://evil.example'}), 403, 'cross-origin broker logout')
    expect(call('POST', f'/realms/{f.realm}/broker/other/logout', headers=browser(session)), 403, 'logout via provider that did not authenticate the session')
    expect(me(session), 200, 'session survives rejected logouts')
    secret = secrets.token_urlsafe(32)
    expect(call('POST', '/v1/credentials/password', {'tenant_id': f.tenant, 'user_id': user, 'password': secret}, ADMIN), 204, 'password')
    local = expect(call('POST', '/v1/login', {'tenant_id': f.tenant, 'username': 'mock-user', 'password': secret}), 200, 'password login')[1]['access_token']
    expect(call('POST', logout, headers=browser(local)), 403, 'broker logout of a password session')
    session = session_from(mock_flow(f, 'mock-sub-1', 303, 'login after credential rotation'))
    out = expect(call('POST', logout, headers=browser(session)), 303, 'broker logout')
    target = out[2]['Location']
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(target).query))
    assert target.startswith(MOCK_ISSUER + '/logout?'), 'redirects to upstream end_session_endpoint'
    assert q['client_id'] == MOCK_CLIENT and q['id_token_hint'].count('.') == 2, 'client_id and id_token_hint sent'
    assert q['post_logout_redirect_uri'] == f'{ORIGIN}/realms/{f.realm}/broker/mock/logout/callback', 'post-logout redirect URI'
    assert 'identity_session=;' in ''.join(out[2].get_all('Set-Cookie')), 'session cookie cleared'
    expect(me(session), 401, 'local session revoked before upstream redirect')
    assert sql(f"SELECT count(*) FROM federation_oidc_sessions WHERE session_hash=decode('{hashlib.sha256(session.encode()).hexdigest()}','hex')") == '0'
    cb = f'/realms/{f.realm}/broker/mock/logout/callback?state=' + q['state']
    assert expect(call('GET', cb), 303, 'logout callback')[2]['Location'] == '/browser/login'
    expect(call('GET', cb), 400, 'logout state replay')
    expect(call('GET', f'/realms/{f.realm}/broker/mock/logout/callback?state=' + 'A' * 43), 400, 'forged logout state')
    MOCK['mode'] = {'discovery': {'end_session_endpoint': None}}
    session = session_from(mock_flow(f, 'mock-sub-1', 303, 'login with provider lacking end_session',
                                     {'discovery': {'end_session_endpoint': None}}))
    MOCK['mode'] = {'discovery': {'end_session_endpoint': None}}
    out = expect(call('POST', logout, headers=browser(session)), 303, 'local-only broker logout')
    MOCK['mode'] = {}
    assert out[2]['Location'] == '/browser/login' and me(session)[0] == 401, 'falls back to local logout'
    results.append('mock: RP-initiated broker logout, origin check, provider binding, state replay, fallback')


# ---------------------------------------------------------------- Keycloak interop
class Browser:
    def __init__(self):
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar),
                                                  urllib.request.HTTPSHandler(context=tls_context()), NoRedirect)

    def open(self, url, data=None):
        req = urllib.request.Request(url, data=urllib.parse.urlencode(data).encode() if data else None)
        try:
            r = self.opener.open(req, timeout=30)
        except urllib.error.HTTPError as e:
            r = e
        return r.code, r.read().decode(errors='replace'), r.headers


def idp_admin(token, method, path, body=None, content_type='application/json'):
    if isinstance(body, str):
        data = body.encode()
    elif body is not None:
        data = json.dumps(body).encode()
    else:
        data = None
    req = urllib.request.Request(f'https://localhost:{KC_PORT}{path}', method=method, data=data,
                                 headers={'Authorization': 'Bearer ' + token, 'Content-Type': content_type})
    with urllib.request.urlopen(req, context=tls_context(), timeout=30) as r:
        raw = r.read()
        kind = r.headers.get('Content-Type', '')
        return r.status, json.loads(raw) if raw and 'json' in kind else None


def start_reference_idp(cert_out=None):
    """Loopback Rust IdP. Returns (process, admin bearer, log file)."""
    if not IDP_BIN.is_file():
        raise AssertionError('backend/target/debug/reference_idp is missing; build it before the suite')
    admin = secrets.token_urlsafe(32)
    env = os.environ.copy()
    env['REFERENCE_IDP_ADMIN'] = admin
    env['REFERENCE_IDP_LISTEN'] = f'127.0.0.1:{KC_PORT}'
    env['REFERENCE_IDP_ISSUER'] = KC_ISSUER
    env['REFERENCE_IDP_TLS_CERT'] = str(TEST_DIR / 'tls.pem')
    env['REFERENCE_IDP_TLS_KEY'] = str(TEST_DIR / 'tls.key')
    if cert_out:
        env['REFERENCE_IDP_CERT_OUT'] = str(cert_out)
    log = open(TEST_DIR / 'reference-idp.log', 'w')
    proc = subprocess.Popen([str(IDP_BIN)], env=env, cwd=ROOT_DIR, stdout=log, stderr=subprocess.STDOUT)
    deadline = time.time() + 20
    while time.time() < deadline:
        if proc.poll() is not None:
            log.close()
            raise AssertionError('reference IdP exited: ' + (TEST_DIR / 'reference-idp.log').read_text()[-500:])
        try:
            with urllib.request.urlopen(KC_ISSUER + '/.well-known/openid-configuration', context=tls_context(), timeout=2) as r:
                if r.status == 200:
                    return proc, admin, log
        except (OSError, urllib.error.URLError):
            time.sleep(0.2)
    proc.kill()
    log.close()
    raise AssertionError('reference IdP did not become ready')


def stop_reference_idp(proc, log):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
    log.close()


def idp_login(browser, location, username, password):
    """Drive the reference IdP login form; return our broker callback URL."""
    assert location.startswith(KC_ISSUER + '/protocol/openid-connect/auth?'), 'redirects to the reference IdP authorization endpoint'
    status, page, _ = browser.open(location)
    assert status == 200, f'reference IdP login page: {status}'
    action = html.unescape(re.search(r'<form[^>]*id="idp-form-login"[^>]*action="([^"]+)"', page, re.S).group(1))
    status, _, headers = browser.open(action, {'username': username, 'password': password})
    assert status == 302, f'reference IdP credential submission: {status}'
    return headers['Location']


def reference_suite(f, results, env_out):
    proc, admin, log = start_reference_idp()
    try:
        env_out['reference_idp'] = 'backend/target/debug/reference_idp'
        env_out['reference_issuer'] = KC_ISSUER
        callback = f'{ORIGIN}/realms/{f.realm}/broker/keycloak/endpoint'
        logout_cb = f'{ORIGIN}/realms/{f.realm}/broker/keycloak/logout/callback'
        idp_admin(admin, 'POST', '/admin/oidc-clients', {
            'client_id': KC_CLIENT, 'secret': os.environ['FEDERATION_OIDC_SECRET_KEYCLOAK'],
            'redirect_uris': [callback], 'post_logout_redirect_uris': [logout_cb]})
        passwords = {}
        subjects = {}
        for username in ('fed-user', 'fed-unlinked'):
            passwords[username] = secrets.token_urlsafe(24)
            subjects[username] = idp_admin(admin, 'POST', '/admin/users', {
                'username': username, 'password': passwords[username]})[1]['id']

        local = f.user('kc-user')
        f.user('fed-unlinked')
        f.provider('keycloak', KC_ISSUER, KC_CLIENT)
        f.link('keycloak', KC_ISSUER, local, subjects['fed-user'])

        browser = Browser()
        location, cookie = f.start('keycloak', label='reference broker start')
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(location).query))
        assert q['code_challenge_method'] == 'S256' and q['redirect_uri'] == callback, 'PKCE and exact redirect'
        back = idp_login(browser, location, 'fed-user', passwords['fed-user'])
        ok = f.callback(back, cookie, 303, 'reference IdP callback')
        session = session_from(ok)
        assert expect(me(session), 200, 'reference-federated session')[1]['user_id'] == local, 'linked by upstream subject'
        f.callback(back, cookie, 401, 'reference IdP callback replay')
        results.append('reference: authorization code + PKCE S256 login through the reference IdP login form')

        other = Browser()
        location, cookie = f.start('keycloak')
        assert_first_login(f.callback(idp_login(other, location, 'fed-unlinked', passwords['fed-unlinked']), cookie, 303,
                                      'unlinked reference user'))
        results.append('reference: unlinked upstream user gets first-broker-login, no session or username/email auto-link')

        out = expect(call('POST', f'/realms/{f.realm}/broker/keycloak/logout',
                          headers={'Cookie': 'identity_session=' + session, 'Origin': ORIGIN}), 303, 'reference broker logout')
        end_session = out[2]['Location']
        assert end_session.startswith(KC_ISSUER + '/protocol/openid-connect/logout?'), 'redirects to the reference end_session_endpoint'
        expect(me(session), 401, 'local session revoked')
        status, page, headers = browser.open(end_session)
        assert status == 302, f'reference RP-initiated logout should redirect back, got {status}'
        back = headers['Location']
        assert back.startswith(logout_cb + '?'), 'reference IdP returns to the registered post-logout URI'
        parts = urllib.parse.urlsplit(back)
        assert expect(call('GET', parts.path + '?' + parts.query), 303, 'logout callback from reference IdP')[2]['Location'] == '/browser/login'
        location, _ = f.start('keycloak')
        status, page, _ = browser.open(location)
        assert status == 200 and 'idp-form-login' in page, 'reference SSO session ended: login form shown again'
        results.append('reference: RP-initiated broker logout ends local and upstream SSO sessions')
    finally:
        stop_reference_idp(proc, log)


def main():
    results = []
    env_out = {'mock_issuer': MOCK_ISSUER, 'reference_issuer': KC_ISSUER, 'tls': 'per-run test CA under target/fed-test'}
    server = start_mock()
    mock_key()
    try:
        mock_suite(Fixture(), results)
        reference_suite(Fixture(), results, env_out)
    finally:
        server.shutdown()
    out = ROOT_DIR / 'evidence' / 'FED-OIDC'
    out.mkdir(parents=True, exist_ok=True)
    (out / 'environment.json').write_text(json.dumps({**env_out, 'checks': results}, indent=2) + '\n')
    for line in results:
        print('PASS:', line)


if __name__ == '__main__':
    main()
