#!/usr/bin/env python3
"""EXT-01 local protocol checks. No passwords, references or tokens are logged."""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import os
import re
import secrets
import urllib.parse
import uuid

from mfa_regression import call, expect as _expect, sql
from pathlib import Path
import json
# runtime_regression.py exports the origin it configured for the disposable API.
BROWSER_ORIGIN = os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')

CHECKS = []

def expect(response, status, label):
    CHECKS.append({"check": label, "expected_status": status, "actual_status": response[0], "passed": response[0] == status})
    return _expect(response, status, label)


def main():
    admin = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}

    def create(path, body):
        return expect(call('POST', path, body, admin), 201, 'create fixture')[1]

    tenant = create('/v1/tenants', {'slug': 'ext-' + uuid.uuid4().hex[:12]})['id']
    realm = create('/v1/realms', {'tenant_id': tenant, 'name': 'advanced'})['id']
    other = create('/v1/realms', {'tenant_id': tenant, 'name': 'other'})['id']
    user = create('/v1/users', {'tenant_id': tenant, 'username': 'synthetic-user'})['id']
    password = secrets.token_urlsafe(32)
    expect(call('POST', '/v1/credentials/password', {
        'tenant_id': tenant, 'user_id': user, 'password': password,
    }, admin), 204, 'password fixture')
    redirect = 'https://client.example/callback'
    public, confidential, attacker = [create('/v1/clients', {
        'realm_id': realm, 'client_id': name, 'redirect_uris': [redirect], 'confidential': secure,
    }) for name, secure in [('public-ext', False), ('confidential-ext', True), ('other-ext', False)]]
    prefix = f'/realms/{realm}/protocol/openid-connect/'
    discovery = expect(call('GET', f'/realms/{realm}/.well-known/openid-configuration'), 200, 'discovery')[1]
    assert discovery['pushed_authorization_request_endpoint'].endswith('/ext/par/request')
    assert discovery['require_pushed_authorization_requests'] is False

    def login():
        token = expect(call('POST', '/v1/login', {
            'tenant_id': tenant, 'username': 'synthetic-user', 'password': password,
        }), 200, 'login')[1]['access_token']
        return {'Cookie': 'identity_session=' + token, 'Origin': BROWSER_ORIGIN}

    browser = login()
    second = login()

    def auth_headers(client):
        secret = client.get('client_secret')
        if not secret:
            return {}
        pair = client['client_id'] + ':' + secret
        return {'Authorization': 'Basic ' + base64.b64encode(pair.encode()).decode()}

    def params(client):
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        return {
            'client_id': client['client_id'], 'redirect_uri': redirect, 'response_type': 'code',
            'code_challenge': challenge, 'code_challenge_method': 'S256', 'scope': 'openid',
            'state': secrets.token_urlsafe(24), 'nonce': secrets.token_urlsafe(18),
        }, verifier

    def push(p, client, changes=None, headers=None):
        return call('POST', prefix + 'ext/par/request', {**p, **(changes or {})},
                    auth_headers(client) if headers is None else headers, True)

    def url(client, uri):
        return prefix + 'auth?' + urllib.parse.urlencode({'client_id': client['client_id'], 'request_uri': uri})

    def approve(response, headers=browser, decision='approve'):
        page = expect(call('GET', response[2]['Location'], headers=headers), 200, 'consent page')[1]
        csrf = re.search("name='csrf' value='([^']+)'", page).group(1)
        return expect(call('POST', '/browser/consent', {'csrf': csrf, 'decision': decision}, headers, True), 303, decision)

    for client in (public, confidential):
        p, verifier = params(client)
        for changes, label in [({'redirect_uri': redirect + '/evil'}, 'redirect'),
                               ({'code_challenge_method': 'plain'}, 'PKCE'),
                               ({'scope': 'admin'}, 'scope'),
                               ({'request_uri': 'https://attacker.invalid/request'}, 'nested URI'),
                               ({'request': 'unsigned'}, 'JAR unsupported')]:
            expect(push(p, client, changes), 400, label)
        # Duplicate parameters are refused instead of collapsed by a map extractor.
        pairs = list(p.items()) + [('client_id', client['client_id'])]
        expect(call('POST', prefix + 'ext/par/request', pairs, auth_headers(client), True), 400, 'duplicate client')
        if client.get('client_secret'):
            expect(push(p, client, headers={}), 401, 'client authentication required')
            expect(push(p, client, {'client_secret': 'x' * 64}, headers={}), 401, 'wrong client secret')
            expect(push(p, client, {'client_secret': client['client_secret']}), 400, 'two auth methods')
            post = expect(push(p, client, {'client_secret': client['client_secret']}, headers={}), 201, 'post auth')
            assert post[2]['Cache-Control'] == 'no-store'
        else:
            expect(push(p, client, {'client_secret': 'x' * 64}), 401, 'public with secret')
        response = expect(push(p, client), 201, 'PAR')
        assert response[2]['Cache-Control'] == 'no-store'
        assert response[1]['expires_in'] == 300
        uri = response[1]['request_uri']
        target = url(client, uri)
        no_login = expect(call('GET', target), 303, 'login continuation')
        assert '/browser/login?' in no_login[2]['Location']
        assert p['nonce'] not in no_login[2]['Location'] and p['code_challenge'] not in no_login[2]['Location']
        expect(call('GET', url(attacker, uri), headers=browser), 400, 'client binding')
        expect(call('GET', target.replace(realm, other), headers=browser), 400, 'realm binding')
        expect(call('GET', target + '&redirect_uri=https://attacker.invalid', headers=browser), 400, 'no parameter overrides')
        expect(call('GET', target + '&request_uri=' + urllib.parse.quote(uri), headers=browser), 400, 'duplicate reference')
        first = expect(call('GET', target, headers=browser), 303, 'PAR consent')
        assert first[2]['Location'].startswith('/browser/consent?')
        expect(call('GET', target, headers=second), 400, 'PAR session binding')
        approve(first)
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: call('GET', target, headers=browser), range(2)))
        assert sorted(r[0] for r in responses) == [303, 400], 'atomic single authorization'
        granted = next(r for r in responses if r[0] == 303)
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(granted[2]['Location']).query)
        assert query['state'] == [p['state']], 'state preserved'
        code = query['code'][0]
        expect(call('GET', target, headers=browser), 400, 'PAR replay')
        token = expect(call('POST', prefix + 'token', {
            'grant_type': 'authorization_code', 'client_id': client['client_id'], 'code': code,
            'code_verifier': verifier, 'redirect_uri': redirect,
        }, auth_headers(client), True), 200, 'PAR token')[1]
        expect(call('GET', prefix + 'userinfo', headers={
            'Authorization': 'Bearer ' + token['access_token'],
        }), 200, 'PAR userinfo')
        # Expiry and configuration changes after push must fail at authorization.
        exp = expect(push(p, client), 201, 'expiring PAR')[1]['request_uri']
        h = hashlib.sha256(exp.encode()).hexdigest()
        sql(f"UPDATE oauth_pushed_requests SET expires_at=now()-interval '1 second' WHERE request_hash=decode('{h}','hex')")
        expect(call('GET', url(client, exp), headers=browser), 400, 'expired PAR')
        disabled = expect(push(p, client), 201, 'disabled PAR')[1]['request_uri']
        sql(f"UPDATE oauth_clients SET enabled=false WHERE id='{client['id']}'")
        expect(call('GET', url(client, disabled), headers=browser), 400, 'disabled client')
        sql(f"UPDATE oauth_clients SET enabled=true WHERE id='{client['id']}'")
        changed = expect(push(p, client), 201, 'changed redirect PAR')[1]['request_uri']
        sql(f"UPDATE oauth_clients SET redirect_uris='[]'::jsonb WHERE id='{client['id']}'")
        expect(call('GET', url(client, changed), headers=browser), 400, 'redirect removed after push')
        sql(f"UPDATE oauth_clients SET redirect_uris='[\"{redirect}\"]'::jsonb WHERE id='{client['id']}'")
    # Denying consent invalidates the reference as well.
    p, _ = params(attacker)
    uri = expect(push(p, attacker), 201, 'denied PAR')[1]['request_uri']
    denied = expect(call('GET', url(attacker, uri), headers=browser), 303, 'denied consent')
    approve(denied, decision='deny')
    expect(call('GET', url(attacker, uri), headers=browser), 400, 'denied reference replay')
    expect(call('GET', url(public, 'https://attacker.invalid/request'), headers=browser), 400, 'remote request URI refused')
    # Additional scopes must be displayed and persisted from the protected request.
    sid = create(f'/v1/realms/{realm}/client-scopes', {'name': 'profile'})['id']
    oid = next(x['id'] for x in expect(call('GET', f'/v1/realms/{realm}/client-scopes', None, admin), 200, 'list scopes')[1] if x['name'] == 'openid')
    for scope in (sid, oid):
        create(f'/v1/realms/{realm}/clients/{public["id"]}/scopes', {'scope_id': scope, 'kind': 'optional'})
    p, verifier = params(public)
    p['scope'] = 'openid profile'
    uri = expect(push(p, public), 201, 'multi-scope PAR')[1]['request_uri']
    consent = expect(call('GET', url(public, uri), headers=browser), 303, 'multi-scope consent')
    approve(consent)
    code = expect(call('GET', url(public, uri), headers=browser), 303, 'multi-scope grant')[2]['Location']
    code = urllib.parse.parse_qs(urllib.parse.urlsplit(code).query)['code'][0]
    token = expect(call('POST', prefix + 'token', {
        'grant_type': 'authorization_code', 'client_id': public['client_id'], 'code': code,
        'code_verifier': verifier, 'redirect_uri': redirect,
    }, form=True), 200, 'multi-scope token')[1]
    assert token['scope'] == 'openid profile', 'protected consent scopes persisted'
    device_tests(create, realm, other, tenant, user, password, public, confidential, browser, second)
    print('PASS: PAR public/confidential Basic+POST auth, protected consent scopes, login, state, PKCE, token, expiry, replay, concurrency, denial, cross-client/realm/session and policy-change negatives')


def device_tests(create, realm, other, tenant, user, password, public, confidential, browser, second):
    import jwt
    from playwright.sync_api import sync_playwright
    prefix = f'/realms/{realm}/protocol/openid-connect/'
    page_path = f'/realms/{realm}/device'
    grant_type = 'urn:ietf:params:oauth:grant-type:device_code'
    devices = [create('/v1/clients', {
        'realm_id': realm, 'client_id': name, 'redirect_uris': ['https://client.example/callback'],
        'confidential': secure, 'device_authorization_enabled': True,
    }) for name, secure in [('television', False), ('confidential-device', True)]]

    def headers(c):
        secret = c.get('client_secret')
        return {'Authorization': 'Basic ' + base64.b64encode((c['client_id'] + ':' + secret).encode()).decode()} if secret else {}

    def start(c, changes=None, auth=None):
        return call('POST', prefix + 'auth/device', {'client_id': c['client_id'], **(changes or {})}, headers(c) if auth is None else auth, True)

    def poll(c, d, auth=None):
        return call('POST', prefix + 'token', {'grant_type': grant_type, 'client_id': c['client_id'], 'device_code': d['device_code']}, headers(c) if auth is None else auth, True)

    def fast_forward(d):
        h = hashlib.sha256(d['device_code'].encode()).hexdigest()
        sql(f"UPDATE oauth_device_requests SET last_polled_at=now()-interval '20 minutes' WHERE device_hash=decode('{h}','hex')")

    def view(d, identity=browser):
        return call('GET', page_path + '?' + urllib.parse.urlencode({'user_code': d['user_code']}), headers=identity)

    def decision(page, identity=browser, choice='approve', csrf=None):
        csrf = csrf or re.search("name='csrf' value='([^']+)'", page[1]).group(1)
        return call('POST', page_path, {'csrf': csrf, 'decision': choice}, identity, True)

    expect(start(public), 400, 'device grant disabled by default')
    expect(start(confidential), 400, 'device grant disabled confidential')
    for c in devices:
        if c.get('client_secret'):
            expect(start(c, auth={}), 401, 'device secret required')
            expect(start(c, {'client_secret': 'x' * 64}, {}), 401, 'device wrong secret')
            expect(start(c, {'client_secret': c['client_secret']}), 400, 'device two auth methods')
        expect(start(c, {'scope': 'admin'}), 400, 'device scope restriction')
        response = expect(start(c), 200, 'device authorization')
        assert response[2]['Cache-Control'] == 'no-store'
        d = response[1]
        assert d['expires_in'] == 600 and d['interval'] == 5
        expect(view(d, {}), 303, 'device browser login')
        assert expect(poll(c, d), 400, 'device pending')[1] == {'error': 'authorization_pending'}
        assert expect(poll(c, d), 400, 'device polling backoff')[1] == {'error': 'slow_down'}
        h = hashlib.sha256(d['device_code'].encode()).hexdigest()
        assert sql(f"SELECT interval_seconds FROM oauth_device_requests WHERE device_hash=decode('{h}','hex')").strip() == '10'
        expect(poll(devices[1] if c == devices[0] else devices[0], d), 400, 'device client binding')
        expect(call('POST', prefix.replace(realm, other) + 'token', {
            'grant_type': grant_type, 'client_id': c['client_id'], 'device_code': d['device_code'],
        }, headers(c), True), 400, 'device realm binding')
        page = expect(view(d), 200, 'device confirmation')
        assert c['client_id'] in page[1] and 'Requested scope: openid' in page[1]
        assert page[2]['Cache-Control'] == 'no-store'
        assert page[2]['X-Frame-Options'] == 'DENY'
        assert "frame-ancestors 'none'" in page[2]['Content-Security-Policy']
        expect(decision(page, {**browser, 'Origin': 'https://evil.example'}), 403, 'device origin')
        expect(decision(page, csrf='x' * 96), 403, 'device CSRF')
        expect(decision(page, second), 403, 'device CSRF session binding')
        assert expect(decision(page), 303, 'device approval')[2]['Location'] == '/browser/complete?result=device_approved'
        expect(decision(page), 403, 'device CSRF replay')
        fast_forward(d)
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: poll(c, d), range(2)))
        assert sorted(r[0] for r in responses) == [200, 400], 'atomic device redemption'
        token = next(r[1] for r in responses if r[0] == 200)
        assert expect(poll(c, d), 400, 'device replay')[1] == {'error': 'invalid_grant'}
        jwks = expect(call('GET', prefix + 'certs'), 200, 'device JWKS')[1]
        key = jwt.PyJWK.from_dict(next(k for k in jwks['keys'] if k['kid'] == jwt.get_unverified_header(token['id_token'])['kid'])).key
        claims = jwt.decode(token['id_token'], key, algorithms=['RS256'], issuer=os.environ['OIDC_ISSUER_BASE'] + '/realms/' + realm, audience=c['client_id'])
        assert claims['sub'] == user and claims['amr'] == ['pwd']
        expect(call('GET', prefix + 'userinfo', headers={'Authorization': 'Bearer ' + token['access_token']}), 200, 'device access')
        refreshed = expect(call('POST', prefix + 'token', {
            'grant_type': 'refresh_token', 'client_id': c['client_id'], 'refresh_token': token['refresh_token'],
        }, headers(c), True), 200, 'device refresh')[1]
        expect(call('GET', prefix + 'userinfo', headers={'Authorization': 'Bearer ' + token['access_token']}), 401, 'device old access revoked')
        expect(call('POST', prefix + 'revoke', {'client_id': c['client_id'], 'token': refreshed['refresh_token']}, headers(c), True), 200, 'device revocation')
        expect(call('GET', prefix + 'userinfo', headers={'Authorization': 'Bearer ' + refreshed['access_token']}), 401, 'device revoked access')
        denied = expect(start(c), 200, 'device deny request')[1]
        deny_page = expect(view(denied), 200, 'device deny page')
        assert expect(decision(deny_page, choice='deny'), 303, 'device denied')[2]['Location'] == '/browser/complete?result=device_denied'
        assert expect(poll(c, denied), 400, 'device denied polling')[1] == {'error': 'access_denied'}
        expired = expect(start(c), 200, 'device expiring')[1]
        h = hashlib.sha256(expired['device_code'].encode()).hexdigest()
        sql(f"UPDATE oauth_device_requests SET expires_at=now()-interval '1 second' WHERE device_hash=decode('{h}','hex')")
        assert expect(poll(c, expired), 400, 'device expiry')[1] == {'error': 'expired_token'}
        expect(view(expired), 400, 'expired user code')
    c = devices[0]
    # Revoking the approving session before redemption prevents token issuance.
    d = expect(start(c), 200, 'device session revoked')[1]
    expect(decision(expect(view(d, second), 200, 'second session page'), second), 303, 'second session approval')
    session = second['Cookie'].split('=', 1)[1]
    expect(call('POST', '/v1/logout', headers={'Authorization': 'Bearer ' + session}), 204, 'revoke approving session')
    assert expect(poll(c, d), 400, 'device revoked session')[1] == {'error': 'invalid_grant'}
    # Required actions assigned after approval still stop redemption.
    d = expect(start(c), 200, 'device late action')[1]
    expect(decision(expect(view(d), 200, 'device late action page')), 303, 'device late action approve')
    admin = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}
    expect(call('POST', '/v1/required-actions', {'tenant_id': tenant, 'user_id': user, 'action': 'UPDATE_PASSWORD'}, admin), 204, 'device required action')
    assert expect(poll(c, d), 400, 'device late required action')[1] == {'error': 'invalid_grant'}
    sql(f"DELETE FROM user_required_actions WHERE tenant_id='{tenant}' AND user_id='{user}'")
    # A scope configuration change must not expand a grant after confirmation.
    d = expect(start(c), 200, 'device scope change request')[1]
    confirm = expect(view(d), 200, 'device scope change confirmation')
    profile = sql(f"SELECT id FROM client_scopes WHERE realm_id='{realm}' AND name='profile'")
    openid = sql(f"SELECT id FROM client_scopes WHERE realm_id='{realm}' AND name='openid'")
    for sid, kind in ((openid, 'optional'), (profile, 'default')):
        create(f'/v1/realms/{realm}/clients/{c["id"]}/scopes', {'scope_id': sid, 'kind': kind})
    expect(decision(confirm), 400, 'device scope changed after display')
    sql(f"DELETE FROM client_scope_assignments WHERE client_pk='{c['id']}'")
    expect(decision(confirm), 303, 'device scope restored approval')
    for sid, kind in ((openid, 'optional'), (profile, 'default')):
        create(f'/v1/realms/{realm}/clients/{c["id"]}/scopes', {'scope_id': sid, 'kind': kind})
    assert expect(poll(c, d), 400, 'device scope changed after approval')[1] == {'error': 'invalid_grant'}
    sql(f"DELETE FROM client_scope_assignments WHERE client_pk='{c['id']}'")
    sql(f"UPDATE oauth_clients SET device_authorization_enabled=false WHERE id='{c['id']}'")
    assert expect(poll(c, d), 400, 'device opt-in revoked')[1] == {'error': 'unauthorized_client'}
    sql(f"UPDATE oauth_clients SET device_authorization_enabled=true WHERE id='{c['id']}'")
    expect(poll(c, d), 200, 'device policy restored')
    # The complete URI never authorizes on GET, and realm policy still runs first.
    d = expect(start(c), 200, 'device required action page request')[1]
    expect(call('POST', '/v1/required-actions', {'tenant_id': tenant, 'user_id': user, 'action': 'UPDATE_PASSWORD'}, admin), 204, 'device page required action')
    gated = expect(view(d), 303, 'device required action diverts browser')
    assert gated[2]['Location'].startswith('/browser/required-actions?')
    assert expect(poll(c, d), 400, 'GET cannot approve device')[1] == {'error': 'authorization_pending'}
    sql(f"DELETE FROM user_required_actions WHERE tenant_id='{tenant}' AND user_id='{user}'")
    # Unsupported extension grants never fall back to a password or normal refresh.
    for grant in ('urn:ietf:params:oauth:grant-type:token-exchange', 'urn:openid:params:grant-type:ciba'):
        response = expect(call('POST', prefix + 'token', {'grant_type': grant, 'client_id': c['client_id']}, form=True), 400, 'extension grant fails closed')
        assert response[1]['error'] in ('unauthorized_client', 'invalid_request')
    # Run the code-entry, login and explicit approval flow in real Chrome.
    with sync_playwright() as pw:
        channel = 'chrome' if os.path.exists('/Applications/Google Chrome.app') else None
        chrome = pw.chromium.launch(**({'channel': channel} if channel else {}), headless=True)
        context = chrome.new_context()
        page = context.new_page()
        d = expect(start(c), 200, 'Chrome device request')[1]
        page.goto(BROWSER_ORIGIN + page_path)
        page.locator('form input[name=username]').fill('synthetic-user')
        page.get_by_label('Password', exact=True).fill(password)
        page.get_by_role('button', name='Sign in', exact=True).click()
        page.get_by_label('Device code', exact=True).fill(d['user_code'])
        page.get_by_role('button', name='Continue', exact=True).click()
        page.get_by_role('heading', name='Authorize television', exact=True).wait_for()
        # The API redirects to the static Next.js result page (UI-01). This harness runs the API
        # without Next.js, so the check is the approval response the browser received.
        with page.expect_response(lambda r: r.request.method == 'POST' and r.url.endswith(page_path)) as approval:
            page.get_by_role('button', name='Approve device', exact=True).click()
        assert approval.value.status == 303
        assert approval.value.headers['location'] == '/browser/complete?result=device_approved'
        expect(poll(c, d), 200, 'Chrome device token')
        context.close()
        chrome.close()
    # Lookup throttling is shared in PostgreSQL, not merely local to one worker.
    for _ in range(11):
        response = call('GET', page_path + '?user_code=0000-0000-0000', headers=browser)
    expect(response, 429, 'device code lookup throttle')
    print('PASS: device default deny, public/confidential auth, pending/backoff, consent/CSRF, Chrome login+code entry+approval, signed ID token, refresh/revoke, expiry/replay/concurrency, session revocation, required action and lookup throttle')


if __name__ == '__main__':
    try:
        main()
    finally:
        output = Path(__file__).resolve().parents[1] / 'evidence/EXT-01/protocol-checks.json'
        output.write_text(json.dumps(CHECKS, indent=2) + '\n')
