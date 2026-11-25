#!/usr/bin/env python3
"""Real-browser (Google Chrome via Playwright) password+TOTP, passkey, step-up, CSRF and
revocation tests using Chrome's CDP virtual WebAuthn authenticator.
Driven by `runtime_regression.py --mfa` after the API-level suite. Requires running disposable API.
Never prints passwords, TOTP secrets, codes or tokens.
"""
import base64
import hashlib
import os
import secrets
import urllib.parse
import uuid

import jwt
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

from mfa_regression import ORIGIN, Totp, call, expect, sha_hex, sql

CALLBACK = 'https://client.example/callback'
EVIL = 'https://evil.example/'


def main():
    admin = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}

    def create(path, data):
        return expect(call('POST', path, data, admin), 201, 'create fixture')[1]

    tenant = create('/v1/tenants', {'slug': 'browser-' + uuid.uuid4().hex[:16]})['id']
    realm = create('/v1/realms', {'tenant_id': tenant, 'name': 'browser-test'})['id']
    create('/v1/clients', {'realm_id': realm, 'client_id': 'browser-client', 'redirect_uris': [CALLBACK], 'confidential': False})
    user = create('/v1/users', {'tenant_id': tenant, 'username': 'dave'})['id']
    password = secrets.token_urlsafe(32)
    expect(call('POST', '/v1/credentials/password', {'tenant_id': tenant, 'user_id': user, 'password': password}, admin), 204, 'password fixture')
    enroll = expect(call('POST', '/v1/login', {'tenant_id': tenant, 'username': 'dave', 'password': password}), 200, 'login')[1]['access_token']
    secret = expect(call('POST', '/v1/mfa/totp/setup', {}, {'Authorization': 'Bearer ' + enroll}), 200, 'TOTP setup')[1]['secret_base32']
    totp = Totp(secret)
    expect(call('POST', '/v1/mfa/totp/confirm', {'code': totp.next_code()}, {'Authorization': 'Bearer ' + enroll}), 204, 'TOTP confirm')

    prefix = f'/realms/{realm}/protocol/openid-connect/'
    issuer = os.environ['OIDC_ISSUER_BASE'] + '/realms/' + realm
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')

    def auth_url(host=ORIGIN, **extra):
        params = dict(client_id='browser-client', redirect_uri=CALLBACK, response_type='code', code_challenge=challenge,
                      code_challenge_method='S256', scope='openid', state=secrets.token_urlsafe(24), nonce=secrets.token_urlsafe(24))
        params.update(extra)
        return host + prefix + 'auth?' + urllib.parse.urlencode(params)

    def claims_for(callback_url):
        code = urllib.parse.parse_qs(urllib.parse.urlsplit(callback_url).query)['code'][0]
        token = expect(call('POST', prefix + 'token', dict(grant_type='authorization_code', client_id='browser-client', code=code, redirect_uri=CALLBACK, code_verifier=verifier), form=True), 200, 'token exchange')[1]
        jwks = expect(call('GET', prefix + 'certs'), 200, 'JWKS')[1]
        kid = jwt.get_unverified_header(token['id_token'])['kid']
        key = jwt.PyJWK.from_dict(next(k for k in jwks['keys'] if k['kid'] == kid)).key
        return jwt.decode(token['id_token'], key, algorithms=['RS256'], issuer=issuer, audience='browser-client')

    with sync_playwright() as p:
        channel = 'chrome' if os.path.exists('/Applications/Google Chrome.app') else None
        browser = p.chromium.launch(**({'channel': channel} if channel else {}), headless=True)
        context = browser.new_context()
        # Redirect-followed requests bypass Playwright routing, so read the code from the server's 303 Location.
        callbacks = []
        context.on('response', lambda r: callbacks.append(r.headers['location'])
                   if r.status in (302, 303) and r.headers.get('location', '').startswith(CALLBACK) else None)
        page = context.new_page()
        cdp = context.new_cdp_session(page)
        cdp.send('WebAuthn.enable')
        authenticator = cdp.send('WebAuthn.addVirtualAuthenticator', {'options': {
            'protocol': 'ctap2', 'transport': 'internal', 'hasResidentKey': True,
            'hasUserVerification': True, 'isUserVerified': True, 'automaticPresenceSimulation': True}})['authenticatorId']

        def session_cookie():
            return next((c['value'] for c in context.cookies(ORIGIN) if c['name'] == 'identity_session' and c['value']), None)

        def to_callback(action):
            """Run a browser action and return the client redirect, approving consent if it is shown."""
            callbacks.clear()
            consented = False
            try:
                action()
            except PlaywrightError:
                pass  # navigation to the unresolvable client host is expected
            for _ in range(150):
                if callbacks:
                    return callbacks[-1]
                if not consented and '/browser/consent' in page.url and page.is_visible("button[value='approve']"):
                    consented = True
                    try:
                        page.click("button[value='approve']")
                    except PlaywrightError:
                        pass
                page.wait_for_timeout(100)
            message = page.text_content('#pk-message') if page.query_selector('#pk-message') else None
            raise AssertionError(f'authorization did not redirect to the client (at {urllib.parse.urlsplit(page.url).path}, message {message!r})')

        # 1. Password + TOTP through real HTML forms, including a rejected wrong code.
        page.goto(auth_url())
        assert '/browser/login' in page.url, 'unauthenticated authorize must show login'
        page.fill("input[name='username']", 'dave')
        page.fill("input[name='password']", password)
        with page.expect_navigation() as password_step:
            page.click("button[type='submit']")
        assert page.url == ORIGIN + '/browser/mfa', f'password step must lead to second factor (status {password_step.value.status}, {urllib.parse.urlsplit(page.url).path})'
        assert session_cookie() is None, 'no session before second factor'
        page.fill("input[name='code']", totp.wrong_code())
        with page.expect_navigation() as wrong:
            page.click('button')
        assert wrong.value.status == 401 and session_cookie() is None, 'wrong TOTP must not create a session'
        page.goto(ORIGIN + '/browser/mfa')
        page.fill("input[name='code']", totp.next_code())
        callback = to_callback(lambda: page.click('button'))
        assert session_cookie(), 'TOTP success must set the session cookie'
        claims = claims_for(callback)
        assert claims['acr'] == 'urn:identity:loa:2' and claims['amr'] == ['pwd', 'otp']
        cookie = next(c for c in context.cookies(ORIGIN) if c['name'] == 'identity_session')
        assert cookie['httpOnly'] and cookie['sameSite'] == 'Lax', 'session cookie must be HttpOnly and SameSite=Lax'

        # 2. Cross-site auto-submitting logout form must not end the session (SameSite + Origin check).
        context.route(EVIL + '**', lambda route: route.fulfill(status=200, content_type='text/html', body=(
            "<form id='f' method='post' action='" + ORIGIN + "/browser/logout'></form>"
            "<script>document.getElementById('f').submit()</script>")))
        before = session_cookie()
        with page.expect_navigation(url=lambda u: u.startswith(ORIGIN)) as forged:
            page.goto(EVIL)
        assert forged.value.status in (401, 403), 'cross-site logout must be rejected'
        assert session_cookie() == before
        assert page.goto(ORIGIN + '/browser/passkeys').status == 200, 'session must survive cross-site logout attempt'

        # 3. Passkey enrollment through the real WebAuthn API.
        page.click('#pk-enroll')
        page.wait_for_function("document.getElementById('pk-message').textContent.length > 0")
        assert page.text_content('#pk-message') == 'Passkey registered successfully.', page.text_content('#pk-message')
        stored = cdp.send('WebAuthn.getCredentials', {'authenticatorId': authenticator})['credentials']
        assert len(stored) == 1 and stored[0]['rpId'] == 'localhost', 'credential must be scoped to the configured RP ID'

        # 4. Same-origin logout clears the cookie and server session.
        status = page.evaluate("fetch('/browser/logout',{method:'POST',credentials:'same-origin',redirect:'manual'}).then(r=>r.type==='opaqueredirect'?303:r.status)")
        assert status == 303 and session_cookie() is None, 'logout must clear the session cookie'
        assert page.goto(ORIGIN + '/browser/passkeys').status == 401, 'logged-out browser must be unauthenticated'

        # 5. Passkey sign-in completes OAuth at loa:2 with hardware-key AMR.
        page.goto(auth_url())
        assert '/browser/login' in page.url
        page.fill('#pk-user', 'dave')
        claims = claims_for(to_callback(lambda: page.click('#pk-signin')))
        assert claims['acr'] == 'urn:identity:loa:2' and claims['amr'] == ['hwk', 'user'], 'passkey login must assert loa:2'
        assert cdp.send('WebAuthn.getCredentials', {'authenticatorId': authenticator})['credentials'][0]['signCount'] >= 1

        # 6. A mismatched origin cannot use the passkey (browser RP ID binding and server origin check).
        context.clear_cookies()
        page.goto(auth_url(host=ORIGIN.replace('localhost', '127.0.0.1')))  # same server, different origin
        assert '/browser/login' in page.url
        page.fill('#pk-user', 'dave')
        page.click('#pk-signin')
        page.wait_for_function("document.getElementById('pk-message').textContent.length > 0")
        assert not any(c['name'] == 'identity_session' and c['value'] for c in context.cookies()), 'mismatched origin must not sign in'

        # 7. Step-up in the browser: a loa:1 session is upgraded by TOTP before loa:2 is granted.
        page.goto(auth_url())
        page.fill("input[name='username']", 'dave')
        page.fill("input[name='password']", password)
        with page.expect_navigation():
            page.click("button[type='submit']")
        page.fill("input[name='code']", totp.next_code())
        to_callback(lambda: page.click('button'))
        weak = session_cookie()
        sql(f"UPDATE user_sessions SET amr='[\"pwd\"]'::jsonb, acr='urn:identity:loa:1' WHERE token_hash=decode('{sha_hex(weak)}','hex');")
        page.goto(auth_url(acr_values='urn:identity:loa:2'))
        assert page.url == ORIGIN + '/browser/mfa', 'loa:2 request must trigger step-up'
        page.fill("input[name='code']", totp.next_code())
        claims = claims_for(to_callback(lambda: page.click('button')))
        assert claims['acr'] == 'urn:identity:loa:2' and claims['amr'] == ['pwd', 'otp'], 'step-up must raise assurance'

        # 8. Server-side revoke-all invalidates the browser session immediately.
        strong = session_cookie()
        expect(call('POST', '/v1/sessions/revoke-all', headers={'Authorization': 'Bearer ' + strong}), 204, 'revoke-all')
        assert page.goto(ORIGIN + '/browser/passkeys').status == 401, 'revoked browser session must be rejected'
        page.goto(auth_url())
        assert '/browser/login' in page.url, 'revoked browser must re-authenticate'
        browser.close()
    print('PASS: real Chrome password+TOTP forms (wrong-code negative), cross-site logout CSRF rejection, '
          'passkey enrollment and sign-in via WebAuthn virtual authenticator, RP ID/origin mismatch rejection, '
          'browser step-up to loa:2, logout and revoke-all invalidation')


if __name__ == '__main__':
    main()
