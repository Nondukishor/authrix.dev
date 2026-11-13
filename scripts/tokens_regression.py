#!/usr/bin/env python3
"""Real HTTP signing-key rollover and introspection tests. Requires running disposable API.
Driven by `runtime_regression.py --tokens`, which supplies an isolated DATABASE_URL.
Never prints passwords, client secrets, authorization codes or tokens.
"""
import base64
import hashlib
import json
import os
import re
import secrets
import subprocess
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

import jwt

ROOT_DIR = Path(__file__).resolve().parents[1]
ROOT = os.environ.get('API_URL', 'http://127.0.0.1:8080')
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


def sql(statement):
    db = urllib.parse.urlsplit(os.environ['DATABASE_URL']).path.lstrip('/')
    r = subprocess.run(PSQL + ['-d', db, '-At'], input=statement, capture_output=True, text=True, cwd=ROOT_DIR)
    assert r.returncode == 0, 'SQL fixture update failed'
    return r.stdout.strip()


def token_hash_hex(token):
    return hashlib.sha256(token.encode()).hexdigest()


def basic(client_id, secret):
    return {'Authorization': 'Basic ' + base64.b64encode(f'{client_id}:{secret}'.encode()).decode()}


def kid_of(id_token):
    return jwt.get_unverified_header(id_token)['kid']


def verify_with_jwks(id_token, jwks, issuer, audience):
    kid = kid_of(id_token)
    matches = [k for k in jwks['keys'] if k.get('kid') == kid]
    assert len(matches) == 1, 'ID token kid must resolve to exactly one published key'
    key = jwt.PyJWK.from_dict(matches[0]).key
    return jwt.decode(id_token, key, algorithms=['RS256'], issuer=issuer, audience=audience)


def main():
    admin = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}

    def create(path, data):
        return expect(call('POST', path, data, admin), 201, 'create fixture')[1]

    tenant = create('/v1/tenants', {'slug': 'tokens-' + uuid.uuid4().hex[:16]})['id']
    realm = create('/v1/realms', {'tenant_id': tenant, 'name': 'tokens-test'})['id']
    user = create('/v1/users', {'tenant_id': tenant, 'username': 'synthetic-user'})['id']
    password = secrets.token_urlsafe(32)
    expect(call('POST', '/v1/credentials/password', {'tenant_id': tenant, 'user_id': user, 'password': password}, admin), 204, 'password fixture')
    login = expect(call('POST', '/v1/login', {'tenant_id': tenant, 'username': 'synthetic-user', 'password': password}), 200, 'login')[1]
    browser = {'Cookie': 'identity_session=' + login['access_token'], 'Origin': os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')}
    prefix = f'/realms/{realm}/protocol/openid-connect/'
    issuer = os.environ['OIDC_ISSUER_BASE'] + '/realms/' + realm
    redirect = 'https://client.example/callback'

    def register(name, confidential):
        return create('/v1/clients', {'realm_id': realm, 'client_id': name, 'redirect_uris': [redirect], 'confidential': confidential})

    conf_a = register('confidential-a', True)
    conf_b = register('confidential-b', True)
    public = register('public-client', False)
    consented = set()

    def get_tokens(client):
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        params = dict(client_id=client['client_id'], redirect_uri=redirect, response_type='code', code_challenge=challenge,
                      code_challenge_method='S256', scope='openid', state=secrets.token_urlsafe(24), nonce=secrets.token_urlsafe(24))
        auth = expect(call('GET', prefix + 'auth?' + urllib.parse.urlencode(params), headers=browser), 303, 'authorize')
        location = auth[2]['Location']
        if client['client_id'] not in consented:
            assert location.startswith('/browser/consent?')
            page = expect(call('GET', location, headers=browser), 200, 'consent page')
            csrf = re.search("name='csrf' value='([^']+)'", page[1]).group(1)
            expect(call('POST', '/browser/consent', {'csrf': csrf, 'decision': 'approve'}, browser, True), 303, 'approve consent')
            consented.add(client['client_id'])
            location = expect(call('GET', prefix + 'auth?' + urllib.parse.urlencode(params), headers=browser), 303, 'authorize after consent')[2]['Location']
        code = urllib.parse.parse_qs(urllib.parse.urlsplit(location).query)['code'][0]
        headers = basic(client['client_id'], client['client_secret']) if client.get('client_secret') else {}
        data = dict(grant_type='authorization_code', client_id=client['client_id'], code=code, redirect_uri=redirect, code_verifier=verifier)
        return expect(call('POST', prefix + 'token', data, headers, True), 200, 'token exchange')[1]

    def introspect(client, token, headers=None):
        auth = basic(client['client_id'], client['client_secret']) if headers is None else headers
        return call('POST', prefix + 'token/introspect', dict(client_id=client['client_id'], token=token), auth, True)

    # Authenticated introspection by the owning confidential client.
    first = get_tokens(conf_a)
    kid_initial = kid_of(first['id_token'])
    active = expect(introspect(conf_a, first['access_token']), 200, 'introspect active access token')[1]
    assert active['active'] is True and active['client_id'] == 'confidential-a'
    assert active['sub'] == user and active['token_kind'] == 'access' and active['iss'] == issuer
    assert 'openid' in active['scope'].split()
    refresh_info = expect(introspect(conf_a, first['refresh_token']), 200, 'introspect active refresh token')[1]
    assert refresh_info['active'] is True and refresh_info['token_kind'] == 'refresh'
    response = introspect(conf_a, first['access_token'])
    assert response[2].get('Cache-Control') == 'no-store', 'introspection response must not be cached'

    # Confidential-client access is required; public and unauthenticated callers are rejected.
    expect(introspect(public, first['access_token'], headers={}), 401, 'public client introspection')
    expect(introspect(conf_a, first['access_token'], headers={}), 401, 'missing client authentication')
    expect(introspect(conf_a, first['access_token'], headers=basic('confidential-a', 'x' * 96)), 401, 'wrong client secret')
    expect(introspect(conf_a, first['access_token'], headers=basic('confidential-b', conf_b['client_secret'])), 401, 'mismatched basic client id')

    # Client isolation: another confidential client learns nothing about a token it did not receive.
    isolated = expect(introspect(conf_b, first['access_token']), 200, 'cross-client introspection')[1]
    assert isolated == {'active': False}, 'cross-client introspection must not leak token metadata'
    assert expect(introspect(conf_a, secrets.token_urlsafe(72)), 200, 'unknown token')[1] == {'active': False}
    assert expect(introspect(conf_a, 'a' * 5000), 200, 'oversize token')[1] == {'active': False}

    # Revoked tokens are inactive.
    expect(call('POST', prefix + 'revoke', dict(client_id='confidential-a', token=first['refresh_token']), basic('confidential-a', conf_a['client_secret']), True), 200, 'revoke family')
    assert expect(introspect(conf_a, first['access_token']), 200, 'revoked access token')[1] == {'active': False}
    assert expect(introspect(conf_a, first['refresh_token']), 200, 'revoked refresh token')[1] == {'active': False}

    # Expired tokens are inactive (expiry forced in the isolated database rather than waiting 15 minutes).
    second = get_tokens(conf_a)
    assert expect(introspect(conf_a, second['access_token']), 200, 'pre-expiry access token')[1]['active'] is True
    sql(f"UPDATE oauth_tokens SET expires_at=now()-interval '1 second' WHERE token_hash=decode('{token_hash_hex(second['access_token'])}','hex');")
    assert expect(introspect(conf_a, second['access_token']), 200, 'expired access token')[1] == {'active': False}
    expect(call('GET', prefix + 'userinfo', headers={'Authorization': 'Bearer ' + second['access_token']}), 401, 'expired token userinfo')

    # Signing-key rollover: rotation is admin-only and publishes old and new keys during overlap.
    expect(call('POST', f'/v1/realms/{realm}/signing-keys/rotate'), 401, 'unauthenticated rotation')
    rotated = expect(call('POST', f'/v1/realms/{realm}/signing-keys/rotate', None, admin), 200, 'rotate signing key')[1]
    kid_new = rotated['active_kid']
    assert kid_new != kid_initial and rotated['rollover_seconds'] == 1200
    jwks = expect(call('GET', prefix + 'certs'), 200, 'JWKS after rotation')[1]
    rsa_kids = {k['kid'] for k in jwks['keys'] if k['alg'] == 'RS256'}
    assert {kid_initial, kid_new} <= rsa_kids, 'JWKS must publish retiring and active keys during overlap'
    assert all('d' not in k and 'p' not in k for k in jwks['keys']), 'JWKS must not publish private key material'

    # New tokens use the new kid; tokens signed before rotation remain verifiable during overlap.
    third = get_tokens(conf_a)
    assert kid_of(third['id_token']) == kid_new, 'new ID tokens must be signed by the active key'
    verify_with_jwks(third['id_token'], jwks, issuer, 'confidential-a')
    verify_with_jwks(first['id_token'], jwks, issuer, 'confidential-a')

    # After the overlap window, the retired key is withdrawn and old tokens no longer resolve.
    sql(f"UPDATE realm_signing_keys SET publish_until=now()-interval '1 second' WHERE kid='{kid_initial}';")
    after = expect(call('GET', prefix + 'certs'), 200, 'JWKS after overlap')[1]
    after_kids = {k['kid'] for k in after['keys'] if k['alg'] == 'RS256'}
    assert kid_initial not in after_kids and kid_new in after_kids, 'retired key must be withdrawn after overlap'
    try:
        verify_with_jwks(first['id_token'], after, issuer, 'confidential-a')
    except AssertionError:
        pass
    else:
        raise AssertionError('ID token signed by withdrawn key must not resolve')
    verify_with_jwks(third['id_token'], after, issuer, 'confidential-a')

    # Repeated rotation keeps exactly one active RS256 key and unique published kids.
    expect(call('POST', f'/v1/realms/{realm}/signing-keys/rotate', None, admin), 200, 'second rotation')
    final = expect(call('GET', prefix + 'certs'), 200, 'JWKS after second rotation')[1]
    assert len({k['kid'] for k in final['keys']}) == len(final['keys']), 'JWKS kids must be unique'
    active_count = sql(f"SELECT count(*) FROM realm_signing_keys WHERE realm_id='{realm}' AND state='active' AND algorithm='RS256';")
    assert active_count == '1', 'exactly one active signing key must remain after rotation'
    print('PASS: confidential-only introspection, client isolation, revoked/expired inactive, '
          'signing-key rotation with JWKS overlap, kid rollover and retired-key withdrawal')


if __name__ == '__main__':
    main()
