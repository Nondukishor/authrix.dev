#!/usr/bin/env python3
"""Real HTTP TOTP, passkey, step-up and session-revocation tests. Requires running disposable API.
Driven by `runtime_regression.py --mfa`, which supplies an isolated DATABASE_URL.
Passkeys are exercised with a software ES256 authenticator so origin, RP ID, replay and
counter checks can be tested negatively; scripts/mfa_browser.py covers a real browser.
Never prints passwords, TOTP secrets, codes, credentials or tokens.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import struct
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec

ROOT_DIR = Path(__file__).resolve().parents[1]
ROOT = os.environ.get('IDENTITY_TEST_ORIGIN', os.environ.get('API_URL', 'http://127.0.0.1:8080'))
ORIGIN = os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')
PSQL = ['docker', 'compose', 'exec', '-T', 'postgres', 'psql', '-X', '-U', 'identity', '-v', 'ON_ERROR_STOP=1']


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


def call(method, path, data=None, headers=None, form=False):
    headers = dict(headers or {})
    if data is not None:
        headers['Content-Type'] = 'application/x-www-form-urlencoded' if form else 'application/json'
        data = (urllib.parse.urlencode(data) if form else json.dumps(data)).encode()
    req = urllib.request.Request(ROOT + path, data=data, headers=headers, method=method)
    try:
        r = HTTP.open(req, timeout=15)
    except urllib.error.HTTPError as e:
        r = e
    raw = r.read().decode()
    try:
        body = json.loads(raw)
    except ValueError:
        body = raw
    return r.code, body, r.headers


def expect(response, status, label):
    assert response[0] == status, f'{label}: expected {status}, got {response[0]}'
    return response


def set_cookies(headers):
    jar = {}
    for line in headers.get_all('Set-Cookie') or []:
        name, _, rest = line.partition('=')
        jar[name.strip()] = rest.split(';', 1)[0]
    return jar


def sql(statement):
    db = urllib.parse.urlsplit(os.environ['DATABASE_URL']).path.lstrip('/')
    r = subprocess.run(PSQL + ['-d', db, '-At'], input=statement, capture_output=True, text=True, cwd=ROOT_DIR)
    assert r.returncode == 0, 'SQL fixture update failed'
    return r.stdout.strip()


def sha_hex(value):
    return hashlib.sha256(value.encode()).hexdigest()


# ---------- TOTP (RFC 6238, SHA-1, 30 s, 6 digits) ----------
def hotp(seed, counter):
    digest = hmac.new(seed, struct.pack('>Q', counter), hashlib.sha1).digest()
    offset = digest[19] & 0xF
    return f"{(int.from_bytes(digest[offset:offset + 4], 'big') & 0x7FFFFFFF) % 1_000_000:06d}"


class Totp:
    def __init__(self, secret_base32):
        self.seed = base64.b32decode(secret_base32 + '=' * (-len(secret_base32) % 8))
        self.last = -1

    def next_code(self):
        while True:
            now = int(time.time()) // 30
            counter = max(self.last + 1, now - 1)
            if counter <= now + 1:
                self.last = counter
                return hotp(self.seed, counter)
            time.sleep(30 - time.time() % 30 + 0.2)

    def wrong_code(self):
        now = int(time.time()) // 30
        valid = {hotp(self.seed, c) for c in range(now - 2, now + 3)}
        return next(c for c in (f'{n:06d}' for n in range(1_000_000)) if c not in valid)


# ---------- Minimal CBOR encoder for WebAuthn structures ----------
def _head(major, n):
    if n < 24:
        return bytes([major << 5 | n])
    if n < 0x100:
        return bytes([major << 5 | 24, n])
    if n < 0x10000:
        return bytes([major << 5 | 25]) + struct.pack('>H', n)
    return bytes([major << 5 | 26]) + struct.pack('>I', n)


def cbor(value):
    if isinstance(value, bool):
        raise TypeError('bool unsupported')
    if isinstance(value, int):
        return _head(0, value) if value >= 0 else _head(1, -1 - value)
    if isinstance(value, bytes):
        return _head(2, len(value)) + value
    if isinstance(value, str):
        raw = value.encode()
        return _head(3, len(raw)) + raw
    if isinstance(value, dict):
        return _head(5, len(value)) + b''.join(cbor(k) + cbor(v) for k, v in value.items())
    raise TypeError(type(value))


def b64u(data):
    return base64.urlsafe_b64encode(data).decode().rstrip('=')


def unb64u(text):
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


class SoftwareAuthenticator:
    """ES256 platform-style authenticator asserting user presence and verification."""

    def __init__(self, rp_id='localhost', origin=ORIGIN):
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.credential_id = secrets.token_bytes(32)
        self.rp_id = rp_id
        self.origin = origin
        self.counter = 0

    def _cose(self):
        numbers = self.key.public_key().public_numbers()
        return cbor({1: 2, 3: -7, -1: 1, -2: numbers.x.to_bytes(32, 'big'), -3: numbers.y.to_bytes(32, 'big')})

    def _client_data(self, kind, challenge, origin=None):
        return json.dumps({'type': kind, 'challenge': challenge, 'origin': origin or self.origin, 'crossOrigin': False}).encode()

    def register(self, options, origin=None, rp_id=None):
        public_key = options.get('publicKey', options)
        client_data = self._client_data('webauthn.create', public_key['challenge'], origin)
        attested = bytes(16) + struct.pack('>H', len(self.credential_id)) + self.credential_id + self._cose()
        auth_data = hashlib.sha256((rp_id or self.rp_id).encode()).digest() + bytes([0x45]) + struct.pack('>I', 0) + attested
        attestation = cbor({'fmt': 'none', 'attStmt': {}, 'authData': auth_data})
        return {'id': b64u(self.credential_id), 'rawId': b64u(self.credential_id), 'type': 'public-key',
                'response': {'attestationObject': b64u(attestation), 'clientDataJSON': b64u(client_data)},
                'extensions': {}}

    def assert_(self, options, origin=None, rp_id=None, counter=None, tamper=False):
        public_key = options.get('publicKey', options)
        client_data = self._client_data('webauthn.get', public_key['challenge'], origin)
        if counter is None:
            self.counter += 1
            counter = self.counter
        auth_data = hashlib.sha256((rp_id or self.rp_id).encode()).digest() + bytes([0x05]) + struct.pack('>I', counter)
        signature = self.key.sign(auth_data + hashlib.sha256(client_data).digest(), ec.ECDSA(hashes.SHA256()))
        if tamper:
            signature = signature[:-1] + bytes([signature[-1] ^ 1])
        return {'id': b64u(self.credential_id), 'rawId': b64u(self.credential_id), 'type': 'public-key',
                'response': {'authenticatorData': b64u(auth_data), 'clientDataJSON': b64u(client_data),
                             'signature': b64u(signature), 'userHandle': None},
                'extensions': {}}


def main():
    admin = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}

    def create(path, data):
        return expect(call('POST', path, data, admin), 201, 'create fixture')[1]

    tenant = create('/v1/tenants', {'slug': 'mfa-' + uuid.uuid4().hex[:16]})['id']
    realm = create('/v1/realms', {'tenant_id': tenant, 'name': 'mfa-test'})['id']
    other_tenant = create('/v1/tenants', {'slug': 'mfa-other-' + uuid.uuid4().hex[:12]})['id']
    redirect = 'https://client.example/callback'
    client = create('/v1/clients', {'realm_id': realm, 'client_id': 'mfa-client', 'redirect_uris': [redirect], 'confidential': False})
    prefix = f'/realms/{realm}/protocol/openid-connect/'
    issuer = os.environ['OIDC_ISSUER_BASE'] + '/realms/' + realm
    passwords = {}

    def make_user(name, tenant_id=tenant):
        user_id = create('/v1/users', {'tenant_id': tenant_id, 'username': name})['id']
        passwords[name] = secrets.token_urlsafe(32)
        expect(call('POST', '/v1/credentials/password', {'tenant_id': tenant_id, 'user_id': user_id, 'password': passwords[name]}, admin), 204, 'password fixture')
        return user_id

    def api_login(name, tenant_id=tenant):
        return expect(call('POST', '/v1/login', {'tenant_id': tenant_id, 'username': name, 'password': passwords[name]}), 200, 'API login')[1]

    def bearer(token):
        return {'Authorization': 'Bearer ' + token}

    # ---------- TOTP enrollment ----------
    alice = make_user('alice')
    first = api_login('alice')
    assert first['token_type'] == 'Bearer'
    expect(call('POST', '/v1/mfa/totp/setup', {}), 401, 'TOTP setup without session')
    setup = expect(call('POST', '/v1/mfa/totp/setup', {}, bearer(first['access_token'])), 200, 'TOTP setup')[1]
    totp = Totp(setup['secret_base32'])
    expect(call('POST', '/v1/mfa/totp/confirm', {'code': totp.wrong_code()}, bearer(first['access_token'])), 401, 'TOTP confirm wrong code')
    expect(call('POST', '/v1/mfa/totp/confirm', {'code': '12345'}, bearer(first['access_token'])), 401, 'TOTP confirm malformed code')
    expect(call('POST', '/v1/mfa/totp/confirm', {'code': totp.next_code()}, bearer(first['access_token'])), 204, 'TOTP confirm')
    expect(call('GET', '/v1/me', headers=bearer(first['access_token'])), 401, 'sessions revoked on TOTP enrollment')

    # ---------- TOTP API login: challenge, replay, lockout ----------
    challenge = api_login('alice')
    assert challenge['token_type'] == 'MFAChallenge'
    expect(call('GET', '/v1/me', headers=bearer(challenge['access_token'])), 401, 'MFA challenge is not a session')
    expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': challenge['access_token'], 'code': totp.wrong_code()}), 401, 'TOTP wrong code')
    used = totp.next_code()
    session = expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': challenge['access_token'], 'code': used}), 200, 'TOTP login')[1]
    assert session['token_type'] == 'Bearer'
    expect(call('GET', '/v1/me', headers=bearer(session['access_token'])), 200, 'TOTP session valid')
    expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': challenge['access_token'], 'code': totp.next_code()}), 401, 'MFA challenge replay')
    totp.last -= 1
    replay = api_login('alice')
    expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': replay['access_token'], 'code': used}), 401, 'TOTP code replay')
    expect(call('POST', '/v1/mfa/totp/setup', {}, bearer(session['access_token'])), 409, 'TOTP re-enrollment requires recovery')
    lock = api_login('alice')
    for attempt in range(5):
        expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': lock['access_token'], 'code': totp.wrong_code()}), 401, f'lockout attempt {attempt + 1}')
    expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': lock['access_token'], 'code': totp.next_code()}), 429, 'MFA challenge locked after 5 failures')
    totp.last -= 1  # the locked attempt did not consume its counter
    expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': 'x' * 96, 'code': totp.next_code()}), 401, 'unknown MFA challenge')
    totp.last -= 1

    # ---------- Browser password + TOTP login ----------
    verifier = secrets.token_urlsafe(48)
    challenge_s256 = b64u(hashlib.sha256(verifier.encode()).digest())

    def auth_path(**extra):
        params = dict(client_id='mfa-client', redirect_uri=redirect, response_type='code', code_challenge=challenge_s256,
                      code_challenge_method='S256', scope='openid', state=secrets.token_urlsafe(24), nonce=secrets.token_urlsafe(24))
        params.update(extra)
        return prefix + 'auth?' + urllib.parse.urlencode(params)

    return_to = auth_path()
    expect(call('POST', '/browser/login', {'username': 'alice', 'password': passwords['alice'], 'return_to': return_to}, {'Origin': 'https://evil.example'}, True), 403, 'browser login cross-origin')
    step = expect(call('POST', '/browser/login', {'username': 'alice', 'password': passwords['alice'], 'return_to': return_to}, {'Origin': ORIGIN}, True), 303, 'browser password step')
    assert step[2]['Location'] == '/browser/mfa'
    mfa_cookie = set_cookies(step[2])['identity_mfa']
    assert 'identity_session' not in set_cookies(step[2]), 'no session before second factor'
    mfa_headers = {'Cookie': 'identity_mfa=' + mfa_cookie, 'Origin': ORIGIN}
    expect(call('POST', '/browser/mfa', {'code': totp.next_code()}, {**mfa_headers, 'Origin': 'https://evil.example'}, True), 403, 'browser MFA cross-origin')
    totp.last -= 1
    expect(call('POST', '/browser/mfa', {'code': totp.next_code()}, {'Origin': ORIGIN}, True), 401, 'browser MFA missing challenge cookie')
    totp.last -= 1
    expect(call('POST', '/browser/mfa', {'code': totp.wrong_code()}, mfa_headers, True), 401, 'browser MFA wrong code')
    done = expect(call('POST', '/browser/mfa', {'code': totp.next_code()}, mfa_headers, True), 303, 'browser MFA')
    assert done[2]['Location'] == return_to
    jar = set_cookies(done[2])
    browser_token = jar['identity_session']
    assert jar.get('identity_mfa') == '', 'MFA challenge cookie must be cleared'
    expect(call('POST', '/browser/mfa', {'code': totp.next_code()}, mfa_headers, True), 401, 'browser MFA challenge replay')
    totp.last -= 1
    browser = {'Cookie': 'identity_session=' + browser_token, 'Origin': ORIGIN}

    def obtain_code(path, headers):
        r = expect(call('GET', path, headers=headers), 303, 'authorize')
        location = r[2]['Location']
        if location.startswith('/browser/consent?'):
            page = expect(call('GET', location, headers=headers), 200, 'consent page')
            csrf = re.search("name='csrf' value='([^']+)'", page[1]).group(1)
            expect(call('POST', '/browser/consent', {'csrf': csrf, 'decision': 'approve'}, headers, True), 303, 'approve consent')
            location = expect(call('GET', path, headers=headers), 303, 'authorize after consent')[2]['Location']
        assert location.startswith(redirect), 'expected redirect to client'
        return urllib.parse.parse_qs(urllib.parse.urlsplit(location).query)['code'][0]

    def id_claims(code):
        token = expect(call('POST', prefix + 'token', dict(grant_type='authorization_code', client_id='mfa-client', code=code, redirect_uri=redirect, code_verifier=verifier), form=True), 200, 'token exchange')[1]
        jwks = expect(call('GET', prefix + 'certs'), 200, 'JWKS')[1]
        kid = jwt.get_unverified_header(token['id_token'])['kid']
        key = jwt.PyJWK.from_dict(next(k for k in jwks['keys'] if k['kid'] == kid)).key
        return token, jwt.decode(token['id_token'], key, algorithms=['RS256'], issuer=issuer, audience='mfa-client')

    tokens, claims = id_claims(obtain_code(auth_path(acr_values='urn:identity:loa:2'), browser))
    assert claims['acr'] == 'urn:identity:loa:2' and claims['amr'] == ['pwd', 'otp'], 'TOTP login must assert loa:2'

    # ---------- ACR / max_age enforcement and step-up ----------
    expect(call('GET', auth_path(acr_values='urn:identity:loa:9'), headers=browser), 400, 'unknown ACR')
    time.sleep(1.2)
    expect(call('GET', auth_path(max_age='0'), headers=browser), 400, 'max_age exceeded')
    sql(f"UPDATE user_sessions SET amr='[\"pwd\"]'::jsonb, acr='urn:identity:loa:1' WHERE token_hash=decode('{sha_hex(browser_token)}','hex');")
    _, weak = id_claims(obtain_code(auth_path(), browser))
    assert weak['acr'] == 'urn:identity:loa:1' and weak['amr'] == ['pwd']
    stepped = auth_path(acr_values='urn:identity:loa:2')
    redirect_to_step = expect(call('GET', stepped, headers=browser), 303, 'step-up required')[2]['Location']
    assert redirect_to_step.startswith('/browser/step-up?')
    expect(call('GET', redirect_to_step), 401, 'step-up without session')
    step_up = expect(call('GET', redirect_to_step, headers=browser), 303, 'step-up challenge')
    assert step_up[2]['Location'] == '/browser/mfa'
    step_headers = {'Cookie': 'identity_mfa=' + set_cookies(step_up[2])['identity_mfa'], 'Origin': ORIGIN}
    other_step = expect(call('GET', redirect_to_step, headers=browser), 303, 'second step-up challenge')
    code = totp.next_code()
    expect(call('POST', '/browser/mfa', {'code': code}, step_headers, True), 401, 'step-up without originating session')
    step_headers['Cookie'] += '; identity_session=' + browser_token
    upgraded = expect(call('POST', '/browser/mfa', {'code': code}, step_headers, True), 303, 'step-up second factor')
    retired_headers = {**step_headers, 'Cookie': 'identity_mfa=' + set_cookies(other_step[2])['identity_mfa'] + '; identity_session=' + browser_token}
    expect(call('POST', '/browser/mfa', {'code': totp.next_code()}, retired_headers, True), 401, 'retired session cannot finish another step-up')
    resumed = upgraded[2]['Location']
    query = lambda path: urllib.parse.parse_qs(urllib.parse.urlsplit(path).query)
    assert urllib.parse.urlsplit(resumed).path == urllib.parse.urlsplit(stepped).path and query(resumed) == query(stepped)
    upgraded_browser = {'Cookie': 'identity_session=' + set_cookies(upgraded[2])['identity_session'], 'Origin': ORIGIN}
    _, strong = id_claims(obtain_code(resumed, upgraded_browser))
    assert strong['acr'] == 'urn:identity:loa:2' and strong['amr'] == ['pwd', 'otp'], 'step-up must raise assurance'

    # A password-only user cannot be stepped up without an enrolled factor.
    make_user('bob')
    bob_step = expect(call('POST', '/browser/login', {'username': 'bob', 'password': passwords['bob'], 'return_to': return_to}, {'Origin': ORIGIN}, True), 303, 'bob browser login')
    bob_browser = {'Cookie': 'identity_session=' + set_cookies(bob_step[2])['identity_session'], 'Origin': ORIGIN}
    bob_redirect = expect(call('GET', stepped, headers=bob_browser), 303, 'bob step-up required')[2]['Location']
    expect(call('GET', bob_redirect, headers=bob_browser), 403, 'step-up without enrolled TOTP')
    expect(call('GET', stepped, headers=bearer(api_login('bob')['access_token'])), 400, 'API loa:1 session cannot interactively step up')

    # ---------- Passkeys (software authenticator) ----------
    carol = make_user('carol')
    carol_password_session = api_login('carol')['access_token']
    carol_setup = expect(call('POST', '/v1/mfa/totp/setup', {}, bearer(carol_password_session)),
                         200, 'passkey user TOTP setup')[1]
    carol_totp = Totp(carol_setup['secret_base32'])
    expect(call('POST', '/v1/mfa/totp/confirm', {'code': carol_totp.next_code()},
                bearer(carol_password_session)), 204, 'passkey user TOTP confirm')

    def strong_login(name='carol', totp=carol_totp):
        challenge = api_login(name)
        assert challenge['token_type'] == 'MFAChallenge'
        return expect(call('POST', '/v1/mfa/totp/verify-login',
                           {'challenge': challenge['access_token'], 'code': totp.next_code()}),
                      200, 'strong API login')[1]['access_token']

    carol_session = strong_login()
    authn = SoftwareAuthenticator()
    expect(call('POST', '/v1/passkeys/register/start', {}), 403, 'passkey registration without session or origin')
    expect(call('POST', '/v1/passkeys/register/start', {}, {'Origin': ORIGIN}), 401, 'passkey registration without session')
    bob_session = api_login('bob')['access_token']
    expect(call('POST', '/v1/passkeys/register/start', {}, bearer(bob_session)), 403,
           'passkey enrollment requires recent strong authentication')
    bad_origin = expect(call('POST', '/v1/passkeys/register/start', {}, bearer(carol_session)), 200, 'registration start')[1]
    expect(call('POST', '/v1/passkeys/register/finish', {'ceremony_id': bad_origin['ceremony_id'], 'credential': authn.register(bad_origin['options'], origin='https://evil.example')}, bearer(carol_session)), 401, 'registration wrong origin')
    expect(call('POST', '/v1/passkeys/register/finish', {'ceremony_id': bad_origin['ceremony_id'], 'credential': authn.register(bad_origin['options'])}, bearer(carol_session)), 401, 'registration ceremony replay after failure')
    bad_rp = expect(call('POST', '/v1/passkeys/register/start', {}, bearer(carol_session)), 200, 'registration start')[1]
    expect(call('POST', '/v1/passkeys/register/finish', {'ceremony_id': bad_rp['ceremony_id'], 'credential': authn.register(bad_rp['options'], rp_id='evil.example')}, bearer(carol_session)), 401, 'registration wrong RP ID')
    stolen = expect(call('POST', '/v1/passkeys/register/start', {}, bearer(carol_session)), 200, 'registration start')[1]
    expect(call('POST', '/v1/passkeys/register/finish', {'ceremony_id': stolen['ceremony_id'], 'credential': authn.register(stolen['options'])}, bearer(session['access_token'])), 401, 'registration ceremony used by another user')
    good = expect(call('POST', '/v1/passkeys/register/start', {}, bearer(carol_session)), 200, 'registration start')[1]
    other_carol_session = strong_login()
    expect(call('POST', '/v1/passkeys/register/finish', {'ceremony_id': good['ceremony_id'], 'credential': authn.register(good['options'])}, bearer(other_carol_session)), 401,
           'registration ceremony bound to initiating session')
    expect(call('POST', '/v1/passkeys/register/finish', {'ceremony_id': good['ceremony_id'], 'credential': authn.register(good['options'])}, bearer(carol_session)), 201, 'passkey registration')
    expect(call('POST', '/v1/passkeys/register/finish', {'ceremony_id': good['ceremony_id'], 'credential': authn.register(good['options'])}, bearer(carol_session)), 401, 'registration ceremony replay')

    def login_start(name='carol', tenant_id=tenant):
        return call('POST', '/v1/passkeys/login/start', {'tenant_id': tenant_id, 'username': name})

    expect(login_start('nobody'), 401, 'passkey login unknown user')
    expect(login_start('bob'), 401, 'passkey login user without passkey')
    expect(login_start('carol', other_tenant), 401, 'passkey login wrong tenant')
    stale_authentication = expect(login_start(), 200, 'passkey login start before password rotation')[1]
    passwords['carol'] = secrets.token_urlsafe(32)
    expect(call('POST', '/v1/credentials/password',
                {'tenant_id': tenant, 'user_id': carol, 'password': passwords['carol']}, admin),
           204, 'rotate passkey user password')
    expect(call('POST', '/v1/passkeys/login/finish',
                {'ceremony_id': stale_authentication['ceremony_id'],
                 'credential': authn.assert_(stale_authentication['options'])}),
           401, 'passkey challenge invalidated by password rotation')
    for label, kwargs in [('wrong origin', {'origin': 'https://evil.example'}), ('wrong RP ID', {'rp_id': 'evil.example'}), ('tampered signature', {'tamper': True})]:
        ceremony = expect(login_start(), 200, 'login start')[1]
        expect(call('POST', '/v1/passkeys/login/finish', {'ceremony_id': ceremony['ceremony_id'], 'credential': authn.assert_(ceremony['options'], **kwargs)}), 401, f'passkey login {label}')
    stranger = SoftwareAuthenticator()
    ceremony = expect(login_start(), 200, 'login start')[1]
    expect(call('POST', '/v1/passkeys/login/finish', {'ceremony_id': ceremony['ceremony_id'], 'credential': stranger.assert_(ceremony['options'])}), 401, 'passkey login unregistered credential')
    ceremony = expect(login_start(), 200, 'login start')[1]
    assertion = authn.assert_(ceremony['options'])
    passkey_session = expect(call('POST', '/v1/passkeys/login/finish', {'ceremony_id': ceremony['ceremony_id'], 'credential': assertion}), 200, 'passkey login')[1]
    expect(call('GET', '/v1/me', headers=bearer(passkey_session['access_token'])), 200, 'passkey session valid')
    expect(call('POST', '/v1/passkeys/login/finish', {'ceremony_id': ceremony['ceremony_id'], 'credential': assertion}), 401, 'passkey assertion replay')
    ceremony = expect(login_start(), 200, 'login start')[1]
    expect(call('POST', '/v1/passkeys/login/finish', {'ceremony_id': ceremony['ceremony_id'], 'credential': authn.assert_(ceremony['options'], counter=authn.counter)}), 401, 'passkey signature counter regression')
    ceremony = expect(login_start(), 200, 'login start')[1]
    expect(call('POST', '/browser/passkeys/login/finish', {'ceremony_id': ceremony['ceremony_id'], 'credential': authn.assert_(ceremony['options'])}, {'Origin': 'https://evil.example'}), 403, 'browser passkey finish cross-origin')
    ceremony = expect(login_start(), 200, 'login start')[1]
    finished = expect(call('POST', '/browser/passkeys/login/finish', {'ceremony_id': ceremony['ceremony_id'], 'credential': authn.assert_(ceremony['options'])}, {'Origin': ORIGIN}), 204, 'browser passkey login')
    passkey_cookie = set_cookies(finished[2])['identity_session']
    assert 'HttpOnly' in finished[2]['Set-Cookie'] and 'SameSite=Lax' in finished[2]['Set-Cookie']
    passkey_browser = {'Cookie': 'identity_session=' + passkey_cookie, 'Origin': ORIGIN}
    _, pk_claims = id_claims(obtain_code(auth_path(acr_values='urn:identity:loa:2'), passkey_browser))
    assert pk_claims['acr'] == 'urn:identity:loa:2' and pk_claims['amr'] == ['hwk', 'user'], 'passkey login must assert loa:2'

    # ---------- Session listing and revocation ----------
    a = strong_login()
    b = strong_login()
    listed = expect(call('GET', '/v1/sessions', headers=bearer(a)), 200, 'list sessions')[1]
    assert sum(1 for x in listed if x['current']) == 1
    b_id = next(x['id'] for x in expect(call('GET', '/v1/sessions', headers=bearer(b)), 200, 'list sessions')[1] if x['current'])
    expect(call('DELETE', f'/v1/sessions/{b_id}', headers=bearer(session['access_token'])), 204, 'foreign session revoke request')
    expect(call('GET', '/v1/me', headers=bearer(b)), 200, 'another user cannot revoke a session')
    expect(call('DELETE', f'/v1/sessions/{b_id}', headers=bearer(a)), 204, 'revoke own other session')
    expect(call('GET', '/v1/me', headers=bearer(b)), 401, 'revoked session denied')
    expect(call('GET', '/v1/me', headers=bearer(a)), 200, 'current session unaffected')
    expect(call('POST', '/v1/logout', headers=bearer(a)), 204, 'logout')
    expect(call('GET', '/v1/me', headers=bearer(a)), 401, 'logged-out session denied')
    c = strong_login()
    expect(call('POST', '/v1/sessions/revoke-all', headers=bearer(c)), 204, 'revoke all sessions')
    expect(call('GET', '/v1/me', headers=bearer(c)), 401, 'revoke-all session denied')
    expect(call('GET', '/v1/me', headers=bearer(passkey_session['access_token'])), 401, 'revoke-all covers passkey sessions')

    # Browser logout: origin-checked, clears cookie and kills tokens bound to that session.
    bound, _ = id_claims(obtain_code(auth_path(), upgraded_browser))
    expect(call('GET', prefix + 'userinfo', headers=bearer(bound['access_token'])), 200, 'session-bound access token')
    expect(call('POST', '/browser/logout', headers={**upgraded_browser, 'Origin': 'https://evil.example'}), 403, 'browser logout cross-origin')
    out = expect(call('POST', '/browser/logout', headers=upgraded_browser), 303, 'browser logout')
    assert set_cookies(out[2])['identity_session'] == '' and 'Max-Age=0' in out[2]['Set-Cookie']
    expect(call('GET', prefix + 'userinfo', headers=bearer(bound['access_token'])), 401, 'logout revokes session-bound access token')
    expect(call('POST', prefix + 'token', dict(grant_type='refresh_token', client_id='mfa-client', refresh_token=bound['refresh_token']), form=True), 400, 'logout revokes session-bound refresh token')
    after = expect(call('GET', stepped, headers=upgraded_browser), 303, 'authorize after logout')[2]['Location']
    assert after.startswith('/browser/login?'), 'logged-out browser must re-authenticate'

    # A pending first factor cannot survive a password rotation or complete for a disabled user.
    pending = api_login('alice')['access_token']
    sql(f"UPDATE users SET enabled=false WHERE tenant_id='{tenant}' AND id='{alice}'")
    expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': pending, 'code': totp.next_code()}),
           401, 'disabled user cannot complete MFA')
    sql(f"UPDATE users SET enabled=true WHERE tenant_id='{tenant}' AND id='{alice}'")
    passwords['alice'] = secrets.token_urlsafe(32)
    expect(call('POST', '/v1/credentials/password',
                {'tenant_id': tenant, 'user_id': alice, 'password': passwords['alice']}, admin),
           204, 'rotate password')
    expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': pending, 'code': totp.next_code()}),
           401, 'password rotation invalidates pending MFA')
    fresh = api_login('alice')['access_token']
    expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': fresh, 'code': totp.next_code()}),
           200, 'new password allows fresh MFA challenge')

    # Hold the user row after password verification and rotate the credential while
    # session issuance is blocked. The stale authentication epoch must not create a session.
    racer = make_user('password-rotation-race')
    racer_session = api_login('password-rotation-race')['access_token']
    racer_browser = {'Cookie': 'identity_session=' + racer_session, 'Origin': ORIGIN}
    password_path = f'/realms/{realm}/account-api/password'
    changed_password = secrets.token_urlsafe(32)
    expect(call('POST', password_path, {
        'current_password': passwords['password-rotation-race'],
        'new_password': changed_password,
    }, racer_browser), 204, 'active session can change its password')
    passwords['password-rotation-race'] = changed_password
    db_name = urllib.parse.urlsplit(os.environ['DATABASE_URL']).path.lstrip('/')
    lock = subprocess.Popen(
        PSQL + ['-d', db_name, '-Atq'],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, bufsize=1, cwd=ROOT_DIR)
    assert lock.stdin and lock.stdout
    lock.stdin.write(
        f"BEGIN; UPDATE users SET enabled=enabled WHERE tenant_id='{tenant}' AND id='{racer}'; "
        "SELECT 'LOCKED';\n")
    lock.stdin.flush()
    assert lock.stdout.readline().strip() == 'LOCKED', 'could not acquire credential race fixture lock'
    reset_result = []
    reset_password = secrets.token_urlsafe(32)
    reset_thread = threading.Thread(target=lambda: reset_result.append(call(
        'POST', '/v1/credentials/password',
        {'tenant_id': tenant, 'user_id': racer, 'password': reset_password}, admin)))
    reset_thread.start()
    for _ in range(100):
        if sql("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
               "AND wait_event_type='Lock' AND query LIKE 'INSERT INTO user_credentials%'") != '0':
            break
        time.sleep(0.05)
    else:
        lock.stdin.close()
        lock.wait(timeout=10)
        reset_thread.join(timeout=10)
        raise AssertionError('operator reset did not reach the account lock')
    # The reset must wait on the account without holding its credential lock.
    try:
        sql(f"SELECT 1 FROM user_credentials WHERE tenant_id='{tenant}' "
            f"AND user_id='{racer}' FOR UPDATE NOWAIT")
    except BaseException:
        lock.stdin.close()
        lock.wait(timeout=10)
        reset_thread.join(timeout=10)
        raise
    login_result = []
    login_thread = threading.Thread(
        target=lambda: login_result.append(call(
            'POST', '/v1/login',
            {'tenant_id': tenant, 'username': 'password-rotation-race',
             'password': passwords['password-rotation-race']})))
    login_thread.start()
    change_result = []
    change_thread = threading.Thread(target=lambda: change_result.append(call(
        'POST', password_path, {'current_password': changed_password,
                                'new_password': secrets.token_urlsafe(32)}, racer_browser)))
    change_thread.start()
    for _ in range(100):
        waiting = sql(
            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' "
            "AND query LIKE '%SELECT auth_version FROM users%'")
        if int(waiting) >= 2:
            break
        time.sleep(0.05)
    else:
        lock.stdin.write('ROLLBACK;\n')
        lock.stdin.close()
        login_thread.join(timeout=10)
        raise AssertionError('login did not reach serialized session issuance')
    lock.stdin.write('COMMIT;\n')
    lock.stdin.close()
    assert lock.wait(timeout=10) == 0, 'credential race fixture transaction failed'
    login_thread.join(timeout=10)
    assert not login_thread.is_alive() and len(login_result) == 1, 'login race request did not finish'
    expect(login_result[0], 401, 'password rotation prevents stale login session')
    change_thread.join(timeout=10)
    assert not change_thread.is_alive() and len(change_result) == 1
    expect(change_result[0], 401, 'password rotation prevents stale self-service change')
    reset_thread.join(timeout=10)
    assert not reset_thread.is_alive() and len(reset_result) == 1
    expect(reset_result[0], 204, 'operator reset commits without deadlock')
    passwords['password-rotation-race'] = reset_password
    api_login('password-rotation-race')
    print('PASS: TOTP enrollment/login/replay/lockout, browser password+TOTP with origin/CSRF-style checks, '
          'ACR/max_age and step-up, strong and session-bound passkey enrollment, password-rotation '
          'challenge invalidation and deterministic login race, session revocation')


if __name__ == '__main__':
    main()
