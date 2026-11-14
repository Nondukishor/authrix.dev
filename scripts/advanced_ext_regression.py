#!/usr/bin/env python3
"""Independent HTTP/JWT tests for EXT-01. Disposable identities, no secret logging."""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import time
import urllib.parse
import uuid

import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from mfa_regression import call, expect as _expect, sql, Totp
# runtime_regression.py exports the origin it configured for the disposable API.
BROWSER_ORIGIN = os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')

CHECKS = []
ADMIN = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}


def expect(response, status, label):
    CHECKS.append(dict(check=label, expected_status=status, actual_status=response[0], passed=response[0] == status))
    return _expect(response, status, label)


class Fixture:
    def __init__(self):
        self.tenant = self.create('/v1/tenants', {'slug': 'advanced-' + uuid.uuid4().hex[:10]})['id']
        self.realm = self.create('/v1/realms', {'tenant_id': self.tenant, 'name': 'advanced'})['id']
        self.user = self.create('/v1/users', {'tenant_id': self.tenant, 'username': 'alice'})['id']
        self.password = secrets.token_urlsafe(24)
        expect(call('POST', '/v1/credentials/password', {'tenant_id': self.tenant, 'user_id': self.user, 'password': self.password}, ADMIN), 204, 'password')
        self.session = self.login()
        self.browser = {'Cookie': 'identity_session=' + self.session, 'Origin': BROWSER_ORIGIN}
        self.prefix = f'/realms/{self.realm}/protocol/openid-connect/'
        self.issuer = os.environ['OIDC_ISSUER_BASE'] + '/realms/' + self.realm
        self.redirect = 'https://client.example/callback'
        self.logout_redirect = 'https://client.example/signed-out?existing=1'

    def create(self, path, body):
        return expect(call('POST', path, body, ADMIN), 201, 'create fixture')[1]

    def client(self, name, confidential=False, **options):
        return self.create('/v1/clients', {'realm_id': self.realm, 'client_id': name, 'confidential': confidential, 'redirect_uris': [self.redirect], 'post_logout_redirect_uris': [self.logout_redirect], **options})

    def login(self):
        return expect(call('POST', '/v1/login', {'tenant_id': self.tenant, 'username': 'alice', 'password': self.password}), 200, 'login')[1]['access_token']

    def auth(self, client):
        if 'client_secret' not in client:
            return {}
        return {'Authorization': 'Basic ' + base64.b64encode((client['client_id'] + ':' + client['client_secret']).encode()).decode()}

    def code(self, client, jkt=None, identity=None):
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        p = {'client_id': client['client_id'], 'redirect_uri': self.redirect, 'response_type': 'code', 'scope': 'openid', 'state': secrets.token_urlsafe(24), 'nonce': secrets.token_urlsafe(20), 'code_challenge_method': 'S256', 'code_challenge': challenge}
        if jkt:
            p['dpop_jkt'] = jkt
        identity = identity or self.browser
        path = self.prefix + 'auth?' + urllib.parse.urlencode(p)
        r = expect(call('GET', path, headers=identity), 303, 'authorize')
        if r[2]['Location'].startswith('/browser/consent?'):
            page = expect(call('GET', r[2]['Location'], headers=identity), 200, 'consent')
            csrf = re.search("name='csrf' value='([^']+)'", page[1]).group(1)
            expect(call('POST', '/browser/consent', {'csrf': csrf, 'decision': 'approve'}, identity, True), 303, 'consent approve')
            r = expect(call('GET', path, headers=identity), 303, 'authorized')
        assert 'code=' in r[2]['Location'], 'authorization did not issue code'
        return {'grant_type': 'authorization_code', 'client_id': client['client_id'], 'code': urllib.parse.parse_qs(urllib.parse.urlsplit(r[2]['Location']).query)['code'][0], 'code_verifier': verifier, 'redirect_uri': self.redirect}

    def tokens(self, client, data=None, proof=None):
        return call('POST', self.prefix + 'token', data or self.code(client), {**self.auth(client), **({'DPoP': proof} if proof else {})}, True)


class Key:
    def __init__(self):
        self.private = ec.generate_private_key(ec.SECP256R1())
        self.jwk = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(self.private.public_key()))
        self.jkt = base64.urlsafe_b64encode(hashlib.sha256(json.dumps({k: self.jwk[k] for k in ('crv', 'kty', 'x', 'y')}, separators=(',', ':'), sort_keys=True).encode()).digest()).decode().rstrip('=')

    def proof(self, f, endpoint='token', method='POST', access=None, changes=None, header=None):
        p = {'htm': method, 'htu': f.issuer + '/protocol/openid-connect/' + endpoint, 'iat': int(time.time()), 'jti': secrets.token_urlsafe(24)}
        if access:
            p['ath'] = base64.urlsafe_b64encode(hashlib.sha256(access.encode()).digest()).decode().rstrip('=')
        p.update(changes or {})
        return jwt.encode(p, self.private, algorithm='ES256', headers={'typ': 'dpop+jwt', 'jwk': self.jwk, **(header or {})})


def dpop_tests(f):
    client = f.client('proof-client', True, device_authorization_enabled=True, ciba_enabled=True)
    key, wrong = Key(), Key()
    for grant_type, field in [('urn:ietf:params:oauth:grant-type:device_code', 'device_code'), ('urn:openid:params:grant-type:ciba', 'auth_req_id')]:
        proof = key.proof(f)
        data = {'grant_type': grant_type, 'client_id': client['client_id'], field: '0' * 96}
        bad_auth = {'Authorization': 'Basic ' + base64.b64encode((client['client_id'] + ':wrong').encode()).decode(), 'DPoP': proof}
        expect(call('POST', f.prefix + 'token', data, bad_auth, True), 401, 'poll bad client cannot consume proof')
        result = expect(f.tokens(client, data, proof), 400, 'authenticated poll reaches grant validation')
        assert result[1]['error'] == 'invalid_grant'
        result = expect(f.tokens(client, data, proof), 400, 'authenticated poll proof replay')
        assert result[1]['error'] == 'invalid_dpop_proof'
    data = f.code(client, key.jkt)
    expect(f.tokens(client, data), 400, 'bound code missing DPoP')
    expect(f.tokens(client, data, wrong.proof(f)), 400, 'bound code wrong key')
    for changes in ({'htm': 'GET'}, {'htu': f.issuer + '/wrong'}, {'iat': int(time.time()) - 180}, {'iat': int(time.time()) + 180}, {'jti': 'short'}, {'ath': 'bad'}):
        expect(f.tokens(client, data, key.proof(f, changes=changes)), 400, 'DPoP claim negative')
    for header in ({'typ': 'JWT'}, {'jku': 'https://attacker.invalid/keys'}, {'crit': ['unknown']}, {'jwk': {**key.jwk, 'd': 'untrusted-private-component'}}):
        expect(f.tokens(client, data, key.proof(f, header=header)), 400, 'DPoP protected header negative')
    expect(f.tokens(client, data, 'not-a-jwt'), 400, 'DPoP malformed proof')
    proof = key.proof(f)
    bad_auth = {'Authorization': 'Basic ' + base64.b64encode((client['client_id'] + ':wrong').encode()).decode(), 'DPoP': proof}
    expect(call('POST', f.prefix + 'token', data, bad_auth, True), 401, 'bad client cannot consume proof')
    raw = proof.split('.')
    sig = bytearray(base64.urlsafe_b64decode(raw[2] + '=' * (-len(raw[2]) % 4)))
    sig[0] ^= 1
    expect(f.tokens(client, data, '.'.join(raw[:2]) + '.' + base64.urlsafe_b64encode(sig).decode().rstrip('=')), 400, 'DPoP signature tamper')
    token = expect(f.tokens(client, data, proof), 200, 'DPoP token')[1]
    assert token['token_type'] == 'DPoP'
    expect(f.tokens(client, f.code(client, key.jkt), proof), 400, 'DPoP jti replay')
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'Bearer ' + token['access_token']}), 401, 'DPoP bearer downgrade')
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'DPoP ' + token['access_token']}), 401, 'DPoP resource missing proof')
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'DPoP ' + token['access_token'], 'DPoP': wrong.proof(f, 'userinfo', 'GET', token['access_token'])}), 401, 'DPoP resource wrong key')
    resource_proof = key.proof(f, 'userinfo', 'GET', token['access_token'])
    good = expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'DPoP ' + token['access_token'], 'DPoP': resource_proof}), 200, 'DPoP resource')
    assert good[1]['sub'] == f.user
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'DPoP ' + token['access_token'], 'DPoP': resource_proof}), 401, 'DPoP resource replay')
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'DPoP ' + token['access_token'], 'DPoP': key.proof(f, 'userinfo', 'GET', 'wrong-token')}), 401, 'DPoP ath mismatch')
    body = expect(call('POST', f.prefix + 'token/introspect', {'client_id': client['client_id'], 'token': token['access_token']}, f.auth(client), True), 200, 'DPoP introspection')[1]
    assert body['cnf'] == {'jkt': key.jkt} and body['token_type'] == 'DPoP'
    refresh = {'grant_type': 'refresh_token', 'client_id': client['client_id'], 'refresh_token': token['refresh_token']}
    expect(f.tokens(client, refresh), 400, 'DPoP refresh requires proof')
    expect(f.tokens(client, refresh, wrong.proof(f)), 400, 'DPoP refresh key continuity')
    rotated = expect(f.tokens(client, refresh, key.proof(f)), 200, 'DPoP refresh')[1]
    assert rotated['token_type'] == 'DPoP'
    expect(call('POST', f.prefix + 'userinfo', headers={'Authorization': 'DPoP ' + rotated['access_token'], 'DPoP': key.proof(f, 'userinfo', 'POST', rotated['access_token'])}), 200, 'DPoP POST resource')
    print('PASS: ES256 DPoP signature, jkt, htm/htu/iat/jti/ath, resource and refresh key continuity, replay and Bearer downgrade negatives')
    return client, key


def exchange_tests(f):
    source, target = f.client('source', True), f.client('target', True)
    public = f.client('public')
    grant = expect(f.tokens(source), 200, 'exchange source token')[1]
    sql("UPDATE oauth_tokens SET expires_at=now()+interval '120 seconds' WHERE token_hash=decode('" + hashlib.sha256(grant['access_token'].encode()).hexdigest() + "','hex')")
    data = {'grant_type': 'urn:ietf:params:oauth:grant-type:token-exchange', 'client_id': source['client_id'], 'audience': target['client_id'], 'subject_token': grant['access_token'], 'subject_token_type': 'urn:ietf:params:oauth:token-type:access_token'}
    expect(f.tokens(source, data), 400, 'exchange default deny')
    permission = {'source_client': source['id'], 'target_client': target['id']}
    expect(call('POST', f'/v1/realms/{f.realm}/exchange-permissions', permission), 401, 'exchange permission operator only')
    f.create(f'/v1/realms/{f.realm}/exchange-permissions', permission)
    expect(call('POST', f'/v1/realms/{f.realm}/exchange-permissions', {'source_client': source['id'], 'target_client': public['id']}, ADMIN), 400, 'exchange confidential targets only')
    for changes in ({'scope': 'openid admin'}, {'actor_token': grant['access_token']}, {'requested_subject': f.user}, {'subject_token_type': 'urn:ietf:params:oauth:token-type:id_token'}, {'audience': 'missing'}):
        expect(f.tokens(source, {**data, **changes}), 400, 'exchange restricted policy negative')
    expect(call('POST', f.prefix + 'token', data, {}, True), 401, 'exchange client authentication')
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: f.tokens(source, data), range(2)))
    assert sorted(r[0] for r in responses) == [200, 400], 'exchange atomic replay'
    child = next(r[1] for r in responses if r[0] == 200)
    assert child['issued_token_type'] == 'urn:ietf:params:oauth:token-type:access_token' and 'refresh_token' not in child and 'id_token' not in child and child['scope'] == 'openid'
    assert child['expires_in'] <= 120
    info = expect(call('POST', f.prefix + 'token/introspect', {'client_id': target['client_id'], 'token': child['access_token']}, f.auth(target), True), 200, 'exchange target audience')[1]
    assert info['active'] and info['sub'] == f.user
    body = expect(call('POST', f.prefix + 'token/introspect', {'client_id': source['client_id'], 'token': child['access_token']}, f.auth(source), True), 200, 'exchange source isolation')[1]
    assert not body['active']
    expect(f.tokens(source, data), 400, 'exchange replay')
    f.create(f'/v1/realms/{f.realm}/exchange-permissions', {'source_client': target['id'], 'target_client': source['id']})
    expect(f.tokens(target, {**data, 'client_id': target['client_id'], 'audience': source['client_id'], 'subject_token': child['access_token']}), 400, 'exchange no delegation chains')
    expect(call('POST', f.prefix + 'revoke', {'client_id': source['client_id'], 'token': grant['access_token']}, f.auth(source), True), 200, 'exchange revoke parent')
    assert not expect(call('POST', f.prefix + 'token/introspect', {'client_id': target['client_id'], 'token': child['access_token']}, f.auth(target), True), 200, 'exchange child revoked')[1]['active']
    grant = expect(f.tokens(source), 200, 'exchange second source')[1]
    child = expect(f.tokens(source, {**data, 'subject_token': grant['access_token']}), 200, 'exchange second child')[1]
    expect(call('DELETE', f'/v1/realms/{f.realm}/exchange-permissions/{source["id"]}/{target["id"]}', headers=ADMIN), 204, 'exchange permission removal')
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'Bearer ' + child['access_token']}), 401, 'exchange removed permission revokes')
    # DPoP-bound subject tokens cannot be exchanged without the same private key.
    f.create(f'/v1/realms/{f.realm}/exchange-permissions', permission)
    key, wrong_key = Key(), Key()
    parent = expect(f.tokens(source, f.code(source, key.jkt), key.proof(f)), 200, 'exchange DPoP source')[1]
    bound = {**data, 'subject_token': parent['access_token']}
    expect(f.tokens(source, bound), 400, 'exchange DPoP subject needs proof')
    expect(f.tokens(source, bound, wrong_key.proof(f)), 400, 'exchange DPoP subject key continuity')
    proof = key.proof(f)
    bad_auth = {'Authorization': 'Basic ' + base64.b64encode((source['client_id'] + ':wrong').encode()).decode(), 'DPoP': proof}
    expect(call('POST', f.prefix + 'token', bound, bad_auth, True), 401, 'exchange bad client cannot consume proof')
    child = expect(f.tokens(source, bound, proof), 200, 'exchange DPoP child')[1]
    assert child['token_type'] == 'DPoP'
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'Bearer ' + child['access_token']}), 401, 'exchange child no Bearer downgrade')
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'DPoP ' + child['access_token'], 'DPoP': key.proof(f, 'userinfo', 'GET', child['access_token'])}), 200, 'exchange proof-bound resource')
    # Default target scopes cannot add capabilities that the source did not grant.
    profile = f.create(f'/v1/realms/{f.realm}/client-scopes', {'name': 'profile'})['id']
    openid = next(x['id'] for x in expect(call('GET', f'/v1/realms/{f.realm}/client-scopes', None, ADMIN), 200, 'list scopes')[1] if x['name'] == 'openid')
    for sid in (profile, openid):
        f.create(f'/v1/realms/{f.realm}/clients/{target["id"]}/scopes', {'scope_id': sid, 'kind': 'default'})
    parent = expect(f.tokens(source), 200, 'exchange scope source')[1]
    child = expect(f.tokens(source, {**data, 'subject_token': parent['access_token']}), 200, 'exchange intersect target defaults')[1]
    assert child['scope'] == 'openid', 'target defaults cannot widen source grant'
    other = f.create('/v1/realms', {'tenant_id': f.tenant, 'name': 'other'})['id']
    other_client = f.create('/v1/clients', {'realm_id': other, 'client_id': 'other-target', 'confidential': True, 'redirect_uris': [f.redirect]})
    expect(call('POST', f'/v1/realms/{f.realm}/exchange-permissions', {'source_client': source['id'], 'target_client': other_client['id']}, ADMIN), 400, 'exchange pair cannot cross realms')
    print('PASS: exchange explicit same-realm confidential pairs, audience/scope/subject limits, one-hop/replay denial, no refresh, expiry cap, parent and permission revocation')


def ciba_tests(f):
    client = f.client('backchannel', True, ciba_enabled=True)
    wrong = f.client('backchannel-off', True)
    def start(changes=None, c=client, headers=None):
        return call('POST', f.prefix + 'ext/ciba/auth', {'client_id': c['client_id'], 'login_hint': 'sub:' + f.user, 'scope': 'openid', 'binding_message': 'TV 1234', **(changes or {})}, f.auth(c) if headers is None else headers, True)
    expect(start(c=wrong), 400, 'CIBA opt-in required')
    expect(start(headers={}), 401, 'CIBA client authentication')
    for changes in ({'login_hint': 'sub:' + str(uuid.uuid4())}, {'login_hint_token': 'untrusted'}, {'request': 'unsigned'}, {'binding_message': '<script>'}, {'client_notification_token': 'push-not-supported'}, {'scope': 'admin'}):
        expect(start(changes), 400, 'CIBA parameter negative')
    pending = expect(start(), 200, 'CIBA start')[1]
    def poll(request, c=client):
        return f.tokens(c, {'grant_type': 'urn:openid:params:grant-type:ciba', 'client_id': c['client_id'], 'auth_req_id': request['auth_req_id']})
    assert expect(poll(pending), 400, 'CIBA pending')[1]['error'] == 'authorization_pending'
    assert expect(poll(pending), 400, 'CIBA slow down')[1]['error'] == 'slow_down'
    inbox = expect(call('GET', f'/realms/{f.realm}/ciba', headers=f.browser), 200, 'CIBA inbox')[1]
    link = re.search("href='([^']+ciba_request=[^']+)'", inbox).group(1)
    low = expect(call('GET', link, headers=f.browser), 303, 'CIBA requires TOTP assurance')
    assert low[2]['Location'].startswith('/browser/step-up?')
    secret = expect(call('POST', '/v1/mfa/totp/setup', {}, {'Authorization': 'Bearer ' + f.session}), 200, 'CIBA TOTP setup')[1]['secret_base32']
    otp = Totp(secret)
    expect(call('POST', '/v1/mfa/totp/confirm', {'code': otp.next_code()}, {'Authorization': 'Bearer ' + f.session}), 204, 'CIBA TOTP confirm')
    challenge = expect(call('POST', '/v1/login', {'tenant_id': f.tenant, 'username': 'alice', 'password': f.password}), 200, 'CIBA password login')[1]['access_token']
    login = expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': challenge, 'code': otp.next_code()}), 200, 'CIBA password+TOTP')
    browser = {'Cookie': 'identity_session=' + login[1]['access_token'], 'Origin': BROWSER_ORIGIN}
    # Simulate previously established non-password contexts in the disposable DB.
    # Step-up must retain their actual factor, never manufacture a password proof.
    for methods, acr, status in [(['hwk', 'user'], 'urn:identity:loa:2', 403), (['kerberos'], 'urn:identity:loa:1', 303)]:
        fake_session = secrets.token_hex(48)
        fake_hash = hashlib.sha256(fake_session.encode()).hexdigest()
        sql(f"INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at,amr,acr) VALUES('{f.tenant}','{f.user}',decode('{fake_hash}','hex'),now()+interval '1 hour','{json.dumps(methods)}'::jsonb,'{acr}')")
        identity = {'Cookie': 'identity_session=' + fake_session, 'Origin': BROWSER_ORIGIN}
        expect(call('GET', link, headers=identity), 403, 'CIBA rejects non-password authentication')
        step = expect(call('GET', '/browser/step-up?' + urllib.parse.urlencode({'return_to': link}), headers=identity), status, 'step-up preserves first factor')
        if status == 303:
            cookie = next(v.split(';', 1)[0].split('=', 1)[1] for v in step[2].get_all('Set-Cookie') if v.startswith('identity_mfa='))
            assert sql("SELECT first_factor FROM mfa_pending WHERE token_hash=decode('" + hashlib.sha256(cookie.encode()).hexdigest() + "','hex')") == 'kerberos'
    page = expect(call('GET', link, headers=browser), 200, 'CIBA confirmation')
    assert 'TV 1234' in page[1] and 'backchannel' in page[1]
    csrf = re.search("name='csrf' value='([^']+)'", page[1]).group(1)
    expect(call('POST', f'/realms/{f.realm}/device', {'csrf': csrf, 'decision': 'approve'}, {**browser, 'Origin': 'https://evil.example'}, True), 403, 'CIBA origin negative')
    expect(call('POST', f'/realms/{f.realm}/device', {'csrf': csrf, 'decision': 'approve'}, f.browser, True), 401, 'CIBA revoked password session')
    expect(call('POST', f'/realms/{f.realm}/device', {'csrf': csrf, 'decision': 'approve'}, browser, True), 303, 'CIBA approval')
    h = hashlib.sha256(pending['auth_req_id'].encode()).hexdigest()
    sql(f"UPDATE oauth_device_requests SET last_polled_at=now()-interval '20 minutes' WHERE device_hash=decode('{h}','hex')")
    token = expect(poll(pending), 200, 'CIBA token')[1]
    jwks = expect(call('GET', f.prefix + 'certs'), 200, 'CIBA JWKS')[1]
    key = jwt.PyJWK.from_dict(next(k for k in jwks['keys'] if k['kid'] == jwt.get_unverified_header(token['id_token'])['kid'])).key
    claims = jwt.decode(token['id_token'], key, algorithms=['RS256'], issuer=f.issuer, audience=client['client_id'])
    assert claims['sub'] == f.user and claims['amr'] == ['pwd', 'otp'] and claims['acr'] == 'urn:identity:loa:2'
    expect(poll(pending), 400, 'CIBA replay')
    # A second opted-in client cannot redeem this client's request.
    peer = f.client('backchannel-peer', True, ciba_enabled=True)
    expect(poll(pending, peer), 400, 'CIBA client correlation')
    # Even a high-assurance session of a different subject cannot view/approve it.
    request = expect(start(), 200, 'CIBA second request')[1]
    h = hashlib.sha256(request['auth_req_id'].encode()).hexdigest()
    request_id = sql(f"SELECT request_id FROM oauth_device_requests WHERE device_hash=decode('{h}','hex')")
    other_user = f.create('/v1/users', {'tenant_id': f.tenant, 'username': 'other'})['id']
    fake = secrets.token_hex(48)
    session_hash = hashlib.sha256(fake.encode()).hexdigest()
    sql(f"INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at,amr,acr) VALUES('{f.tenant}','{other_user}',decode('{session_hash}','hex'),now()+interval '1 hour','[\"pwd\",\"otp\"]'::jsonb,'urn:identity:loa:2')")
    wrong_browser = {'Cookie': 'identity_session=' + fake, 'Origin': BROWSER_ORIGIN}
    expect(call('GET', f'/realms/{f.realm}/device?ciba_request={request_id}', headers=wrong_browser), 400, 'CIBA target subject correlation')
    confirm = expect(call('GET', f'/realms/{f.realm}/device?ciba_request={request_id}', headers=browser), 200, 'CIBA denial confirmation')
    csrf = re.search("name='csrf' value='([^']+)'", confirm[1]).group(1)
    expect(call('POST', f'/realms/{f.realm}/device', {'csrf': csrf, 'decision': 'deny'}, browser, True), 303, 'CIBA denied')
    assert expect(poll(request), 400, 'CIBA denial result')[1]['error'] == 'access_denied'
    expired = expect(start(), 200, 'CIBA expires')[1]
    h = hashlib.sha256(expired['auth_req_id'].encode()).hexdigest()
    sql(f"UPDATE oauth_device_requests SET expires_at=now()-interval '1 second' WHERE device_hash=decode('{h}','hex')")
    assert expect(poll(expired), 400, 'CIBA expiry result')[1]['error'] == 'expired_token'
    expect(call('POST', f.prefix + 'token', {'grant_type': 'urn:ietf:params:oauth:grant-type:device_code', 'client_id': client['client_id'], 'device_code': pending['auth_req_id']}, f.auth(client), True), 400, 'CIBA cannot become device grant')
    request = expect(start(), 200, 'CIBA revocation request')[1]
    h = hashlib.sha256(request['auth_req_id'].encode()).hexdigest()
    rid = sql(f"SELECT request_id FROM oauth_device_requests WHERE device_hash=decode('{h}','hex')")
    page = expect(call('GET', f'/realms/{f.realm}/device?ciba_request={rid}', headers=browser), 200, 'CIBA revocation confirmation')
    csrf = re.search("name='csrf' value='([^']+)'", page[1]).group(1)
    expect(call('POST', f'/realms/{f.realm}/device', {'csrf': csrf, 'decision': 'approve'}, browser, True), 303, 'CIBA revocation approval')
    expect(call('POST', '/v1/logout', headers={'Authorization': 'Bearer ' + login[1]['access_token']}), 204, 'CIBA revoke approving session')
    assert expect(poll(request), 400, 'CIBA session revoked before token')[1]['error'] == 'invalid_grant'
    print('PASS: CIBA poll, explicit confidential opt-in, hint and request validation, password+TOTP-bound approval, CSRF, signed claims, pending/backoff and replay')
    return browser


def logout_tests(f):
    client = f.client('logout-client')
    token = expect(f.tokens(client), 200, 'logout token')[1]
    data = {'client_id': client['client_id'], 'id_token_hint': token['id_token'], 'post_logout_redirect_uri': f.logout_redirect, 'state': 'synthetic state'}
    def page(changes=None, browser=None):
        return call('GET', f.prefix + 'logout?' + urllib.parse.urlencode({**data, **(changes or {})}), headers=browser or f.browser)
    expect(page({'post_logout_redirect_uri': f.logout_redirect + '/evil'}), 400, 'logout exact redirect')
    expect(page({'id_token_hint': token['id_token'][:-8] + 'invalid'}), 400, 'logout signature negative')
    another = {'Cookie': 'identity_session=' + f.login(), 'Origin': BROWSER_ORIGIN}
    expect(page(browser=another), 400, 'logout exact session binding')
    get = expect(page(), 200, 'logout confirmation')
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'Bearer ' + token['access_token']}), 200, 'logout GET keeps session')
    csrf = re.search("name='csrf' value='([^']+)'", get[1]).group(1)
    expect(call('POST', f.prefix + 'logout', {'csrf': csrf, 'decision': 'approve'}, {**f.browser, 'Origin': 'https://evil.example'}, True), 403, 'logout CSRF origin')
    expect(call('POST', f.prefix + 'logout', {'csrf': 'x' * 96, 'decision': 'approve'}, f.browser, True), 403, 'logout CSRF token')
    assert expect(call('POST', f.prefix + 'logout', {'csrf': csrf, 'decision': 'deny'}, f.browser, True), 303, 'logout declined')[2]['Location'] == '/browser/complete?result=still_signed_in'
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'Bearer ' + token['access_token']}), 200, 'logout decline keeps session')
    expect(call('POST', f.prefix + 'logout', {'csrf': csrf, 'decision': 'approve'}, f.browser, True), 403, 'logout form single use')
    get = expect(page(), 200, 'logout second confirmation')
    csrf = re.search("name='csrf' value='([^']+)'", get[1]).group(1)
    result = expect(call('POST', f.prefix + 'logout', {'csrf': csrf, 'decision': 'approve'}, f.browser, True), 303, 'logout approved')
    query = urllib.parse.parse_qs(urllib.parse.urlsplit(result[2]['Location']).query)
    assert query['state'] == ['synthetic state'] and query['existing'] == ['1']
    assert 'Max-Age=0' in result[2]['Set-Cookie']
    expect(call('GET', f.prefix + 'userinfo', headers={'Authorization': 'Bearer ' + token['access_token']}), 401, 'logout invalidates access')
    expect(f.tokens(client, {'grant_type': 'refresh_token', 'client_id': client['client_id'], 'refresh_token': token['refresh_token']}), 400, 'logout invalidates refresh')
    print('PASS: RP logout signed exact-session hint, registered redirects/state, explicit consent, CSRF/replay/tamper negatives and token revocation')


def main():
    f = Fixture()
    dpop_tests(f)
    exchange_tests(f)
    logout_tests(f)
    # Logout ended this session. CIBA uses a separate fixture and enrolls real TOTP.
    ciba_tests(Fixture())


if __name__ == '__main__':
    try:
        main()
    finally:
        (Path(__file__).resolve().parents[1] / 'evidence/EXT-01/advanced-protocol-checks.json').write_text(json.dumps(CHECKS, indent=2) + '\n')
