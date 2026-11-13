#!/usr/bin/env python3
"""SEC-01 cross-cutting isolation and privilege-boundary tests. Requires running disposable API.
Driven by `runtime_regression.py --security`. Focuses on protocol-layer tenant/realm isolation and
privilege separation that the per-feature suites do not already cover.
Never prints passwords, client secrets, authorization codes or tokens.
"""
import base64
import hashlib
import os
import re
import secrets
import urllib.error
import urllib.parse
import urllib.request
import uuid

ROOT = os.environ.get('API_URL', 'http://127.0.0.1:8080')
ORIGIN = os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')
ADMIN = os.environ['ADMIN_API_TOKEN']


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


def call(method, path, data=None, headers=None, form=False):
    headers = dict(headers or {})
    if data is not None:
        headers['Content-Type'] = 'application/x-www-form-urlencoded' if form else 'application/json'
        data = (urllib.parse.urlencode(data) if form else __import__('json').dumps(data)).encode()
    req = urllib.request.Request(ROOT + path, data=data, headers=headers, method=method)
    try:
        r = HTTP.open(req, timeout=15)
    except urllib.error.HTTPError as e:
        r = e
    raw = r.read().decode()
    try:
        body = __import__('json').loads(raw)
    except ValueError:
        body = raw
    return r.code, body, r.headers


def expect(response, status, label):
    assert response[0] == status, f'{label}: expected {status}, got {response[0]}'
    return response


def admin_headers():
    return {'Authorization': 'Bearer ' + ADMIN}


def b64u(data):
    return base64.urlsafe_b64encode(data).decode().rstrip('=')


class Realmlet:
    """One tenant + realm + confidential client + password user, with a browser session."""

    def __init__(self, label):
        a = admin_headers()
        self.redirect = 'https://client.example/callback'
        self.tenant = expect(call('POST', '/v1/tenants', {'slug': f'{label}-' + uuid.uuid4().hex[:12]}, a), 201, 'tenant')[1]['id']
        self.realm = expect(call('POST', '/v1/realms', {'tenant_id': self.tenant, 'name': f'{label}realm'}, a), 201, 'realm')[1]['id']
        self.client = expect(call('POST', '/v1/clients', {'realm_id': self.realm, 'client_id': f'{label}-client', 'redirect_uris': [self.redirect], 'confidential': True}, a), 201, 'client')[1]
        self.user = expect(call('POST', '/v1/users', {'tenant_id': self.tenant, 'username': 'synthetic-user'}, a), 201, 'user')[1]['id']
        self.password = secrets.token_urlsafe(32)
        expect(call('POST', '/v1/credentials/password', {'tenant_id': self.tenant, 'user_id': self.user, 'password': self.password}, a), 204, 'password')
        self.prefix = f'/realms/{self.realm}/protocol/openid-connect/'
        login = expect(call('POST', '/v1/login', {'tenant_id': self.tenant, 'username': 'synthetic-user', 'password': self.password}), 200, 'login')[1]
        self.session = login['access_token']
        self.browser = {'Cookie': 'identity_session=' + self.session, 'Origin': ORIGIN}
        self.basic = {'Authorization': 'Basic ' + base64.b64encode(f"{self.client['client_id']}:{self.client['client_secret']}".encode()).decode()}

    def tokens(self):
        verifier = secrets.token_urlsafe(48)
        params = dict(client_id=self.client['client_id'], redirect_uri=self.redirect, response_type='code',
                      code_challenge=b64u(hashlib.sha256(verifier.encode()).digest()), code_challenge_method='S256',
                      scope='openid', state=secrets.token_urlsafe(24), nonce=secrets.token_urlsafe(24))
        path = self.prefix + 'auth?' + urllib.parse.urlencode(params)
        location = expect(call('GET', path, headers=self.browser), 303, 'authorize')[2]['Location']
        if location.startswith('/browser/consent?'):
            page = expect(call('GET', location, headers=self.browser), 200, 'consent')[1]
            csrf = re.search("name='csrf' value='([^']+)'", page).group(1)
            expect(call('POST', '/browser/consent', {'csrf': csrf, 'decision': 'approve'}, self.browser, True), 303, 'approve')
            location = expect(call('GET', path, headers=self.browser), 303, 'authorize')[2]['Location']
        code = urllib.parse.parse_qs(urllib.parse.urlsplit(location).query)['code'][0]
        data = dict(grant_type='authorization_code', client_id=self.client['client_id'], code=code, redirect_uri=self.redirect, code_verifier=verifier)
        return expect(call('POST', self.prefix + 'token', data, self.basic, True), 200, 'token')[1], code, verifier


def main():
    a = Realmlet('seca')
    b = Realmlet('secb')
    a_tokens, a_code, a_verifier = a.tokens()

    # --- Realm isolation at the OAuth/OIDC protocol layer ---
    # A code minted in realm A cannot be redeemed at realm B's token endpoint.
    expect(call('POST', b.prefix + 'token', dict(grant_type='authorization_code', client_id=a.client['client_id'],
           code=a_code, redirect_uri=a.redirect, code_verifier=a_verifier), a.basic, True), 400, 'cross-realm code redemption')
    # An access token from realm A is not accepted at realm B's userinfo.
    expect(call('GET', b.prefix + 'userinfo', headers={'Authorization': 'Bearer ' + a_tokens['access_token']}), 401, 'cross-realm userinfo')
    expect(call('GET', a.prefix + 'userinfo', headers={'Authorization': 'Bearer ' + a_tokens['access_token']}), 200, 'same-realm userinfo')
    # Realm B's confidential client cannot introspect realm A's token, even presenting its own valid auth.
    isolated = expect(call('POST', b.prefix + 'token/introspect', dict(client_id=b.client['client_id'], token=a_tokens['access_token']), b.basic, True), 200, 'cross-realm introspection')[1]
    assert isolated == {'active': False}, 'introspection must not cross realms'
    # Realm A's client is unknown at realm B, so authentication there cannot succeed.
    expect(call('POST', b.prefix + 'token/introspect', dict(client_id=a.client['client_id'], token=a_tokens['access_token']), a.basic, True), 400, 'foreign client unknown at realm B')
    # Signing-key rotation in realm B leaves realm A's active key unchanged.
    a_kid_before = {k['kid'] for k in expect(call('GET', a.prefix + 'certs'), 200, 'A JWKS')[1]['keys']}
    expect(call('POST', f'/v1/realms/{b.realm}/signing-keys/rotate', None, admin_headers()), 200, 'rotate realm B')
    a_kid_after = {k['kid'] for k in expect(call('GET', a.prefix + 'certs'), 200, 'A JWKS')[1]['keys']}
    assert a_kid_before == a_kid_after, 'rotation must not affect another realm'

    # --- Cross-tenant OAuth: a session from tenant B cannot authorize against tenant A's realm/client ---
    hijack = dict(client_id=a.client['client_id'], redirect_uri=a.redirect, response_type='code',
                  code_challenge=b64u(hashlib.sha256(b'x' * 48).digest()), code_challenge_method='S256',
                  scope='openid', state=secrets.token_urlsafe(24), nonce=secrets.token_urlsafe(24))
    cross = call('GET', a.prefix + 'auth?' + urllib.parse.urlencode(hijack), headers=b.browser)
    assert cross[0] == 400 and cross[1].get('error') == 'invalid_client', 'cross-tenant authorize must not issue a code'

    # --- Privilege separation: admin plane vs. user plane are distinct credentials ---
    # A user session bearer cannot act as the admin token.
    expect(call('POST', '/v1/tenants', {'slug': 'nope-' + uuid.uuid4().hex[:8]}, {'Authorization': 'Bearer ' + a.session}), 401, 'user bearer on admin API')
    expect(call('POST', f'/v1/realms/{a.realm}/signing-keys/rotate', None, {'Authorization': 'Bearer ' + a.session}), 401, 'user bearer cannot rotate keys')
    expect(call('POST', f'/v1/realms/{a.realm}/signing-keys/rotate', None), 401, 'anonymous cannot rotate keys')
    # The admin token is not a user session.
    expect(call('GET', '/v1/me', headers=admin_headers()), 401, 'admin token is not a session')
    expect(call('GET', '/v1/sessions', headers=admin_headers()), 401, 'admin token cannot list user sessions')
    # Admin API is deny-by-default for missing, malformed and forged bearers.
    for label, header in [('missing', {}), ('empty bearer', {'Authorization': 'Bearer '}), ('not bearer', {'Authorization': ADMIN}),
                          ('forged', {'Authorization': 'Bearer ' + secrets.token_urlsafe(48)}), ('oversize', {'Authorization': 'Bearer ' + 'a' * 5000})]:
        expect(call('POST', '/v1/tenants', {'slug': 'x'}, header), 401, f'admin guard: {label}')
    # A user cannot read or revoke another user's session; forged session tokens are rejected.
    expect(call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + b.session}), 200, 'own session')
    expect(call('DELETE', f'/v1/sessions/{uuid.uuid4()}', headers={'Authorization': 'Bearer ' + a.session}), 204, 'revoke unknown session is a no-op')
    expect(call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + b.session}), 200, 'other user session intact')
    for forged in [secrets.token_hex(48), 'z' * 96, 'short']:
        expect(call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + forged}), 401, 'forged session token')

    # --- Admin-plane tenant isolation (data boundary enforced in SQL) ---
    other_user = expect(call('POST', '/v1/users', {'tenant_id': b.tenant, 'username': 'outsider'}, admin_headers()), 201, 'tenant B user')[1]['id']
    org = expect(call('POST', '/v1/organizations', {'tenant_id': a.tenant, 'name': 'root'}, admin_headers()), 201, 'tenant A org')[1]['id']
    expect(call('POST', '/v1/memberships', {'tenant_id': a.tenant, 'user_id': other_user, 'organization_id': org}, admin_headers()), 404, 'cross-tenant membership rejected')
    expect(call('POST', '/v1/organizations', {'tenant_id': b.tenant, 'parent_id': org, 'name': 'graft'}, admin_headers()), 400, 'cross-tenant org parent rejected')

    # --- Protocol responses never cache credentials ---
    for path, headers, form in [(a.prefix + 'userinfo', {'Authorization': 'Bearer ' + a_tokens['access_token']}, False),
                                (a.prefix + 'token/introspect', a.basic, True)]:
        data = dict(client_id=a.client['client_id'], token=a_tokens['access_token']) if form else None
        resp = call('GET' if not form else 'POST', path, data, headers, form)
        assert resp[2].get('Cache-Control') == 'no-store', f'{path} must not be cached'

    print('PASS: cross-realm code/userinfo/introspection/rotation isolation, cross-tenant authorize denial, '
          'admin/user plane separation, deny-by-default admin guard, forged-session rejection, '
          'cross-tenant admin data boundaries and no-store protocol responses')


if __name__ == '__main__':
    main()
