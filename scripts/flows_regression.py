#!/usr/bin/env python3
"""FLOWS-01: required actions before grants, conditional OTP, email recovery/verification and
first-broker-login. Driven by `runtime_regression.py --flows`, which calls `prepare()` first.

Disposable local services only: the API under test, a Mailpit SMTP sink (real SMTP; read back
through its HTTP API) and the scriptable TLS OIDC mock provider from fed_oidc_regression.
Never prints passwords, codes, links or tokens.
"""
import base64
import hashlib
import html
import json
import os
import re
import secrets
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, os.path.dirname(__file__))
import fed_oidc_regression as fed  # noqa: E402

ROOT_DIR = Path(__file__).resolve().parent.parent
MAILPIT_IMAGE = 'axllent/mailpit:v1.27.10'
MAILPIT = 'identity-flows-mailpit'
MAIL_API = 'http://127.0.0.1:8025'
ORIGIN = os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')
CALLBACK = 'https://app.example/cb'


def prepare():
    cleanup()
    subprocess.run(['docker', 'run', '-d', '--rm', '--name', MAILPIT, '-p', '127.0.0.1:1025:1025',
                    '-p', '127.0.0.1:8025:8025', MAILPIT_IMAGE], check=True, capture_output=True)
    for _ in range(100):
        try:
            with urllib.request.urlopen(MAIL_API + '/readyz', timeout=1) as r:
                if r.status == 200:
                    break
        except OSError:
            pass
        time.sleep(0.2)
    else:
        raise AssertionError('Mailpit did not become ready')
    env = fed.prepare()
    return {**env, 'SMTP_URL': 'smtp://127.0.0.1:1025', 'SMTP_FROM': 'Identity <no-reply@identity.test>',
            'SMTP_CA_CERT_PATH': '',
            'FEDERATION_OIDC_SECRET_MOCKC': env['FEDERATION_OIDC_SECRET_MOCK']}


def cleanup():
    subprocess.run(['docker', 'rm', '-f', MAILPIT], capture_output=True)


if __name__ == '__main__':
    from mfa_regression import Totp, call, expect, set_cookies, sql  # noqa: E402
    import jwt  # noqa: E402
    from cryptography.hazmat.primitives import serialization  # noqa: E402
    from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402
    fed.call, fed.expect, fed.sql, fed.jwt, fed.rsa, fed.serialization = call, expect, sql, jwt, rsa, serialization

ADMIN = {'Authorization': 'Bearer ' + os.environ.get('ADMIN_API_TOKEN', '')}


# ---------------------------------------------------------------- mail
def mails_to(address):
    with urllib.request.urlopen(MAIL_API + '/api/v1/messages?limit=500', timeout=5) as r:
        messages = json.load(r)['messages'] or []
    return [m for m in messages if any(t['Address'].lower() == address.lower() for t in m['To'])]


def wait_mail(address, count, label):
    for _ in range(50):
        found = mails_to(address)
        if len(found) >= count:
            with urllib.request.urlopen(f"{MAIL_API}/api/v1/message/{found[0]['ID']}", timeout=5) as r:
                return json.load(r)
        time.sleep(0.2)
    raise AssertionError(f'{label}: expected {count} message(s)')


def link_in(message, route):
    match = re.search(re.escape(ORIGIN) + re.escape(route) + r'\?key=([0-9a-f]{64})', message['Text'])
    assert match, f'mail contains a {route} link'
    link = match.group(0)
    escaped_link = html.escape(link, quote=True)
    anchor = re.search(
        r'<a\b[^>]*href=["\']' + re.escape(escaped_link) + r'["\'][^>]*>(.*?)</a>',
        message.get('HTML', ''),
        re.IGNORECASE | re.DOTALL,
    )
    assert anchor, f'mail contains a clickable HTML link for {route}'
    return match.group(1)


# ---------------------------------------------------------------- browser
class Browser:
    def __init__(self):
        self.jar = {}

    def req(self, method, path, data=None, status=None, label='', origin=True):
        headers = {}
        if self.jar:
            headers['Cookie'] = '; '.join(f'{k}={v}' for k, v in self.jar.items())
        if method == 'POST' and origin:
            headers['Origin'] = ORIGIN
        r = call(method, path, data, headers, form=data is not None)
        for k, v in set_cookies(r[2]).items():
            if v:
                self.jar[k] = v
            else:
                self.jar.pop(k, None)
        if status is not None:
            expect(r, status, label)
        return r

    @property
    def session(self):
        return self.jar.get('identity_session')

    def run(self, path, approve=True):
        """Follow server redirects until a page is reached or a code is issued to the client."""
        for _ in range(12):
            r = self.req('GET', path)
            if r[0] in (302, 303, 307):
                location = r[2]['Location']
                if location.startswith(CALLBACK):
                    return 'code', dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(location).query))['code']
                path = location
                continue
            if approve and path.startswith('/browser/consent'):
                csrf = re.search(r"name='csrf' value='([0-9a-f]+)'", r[1]).group(1)
                path = self.req('POST', '/browser/consent', {'csrf': csrf, 'decision': 'approve'}, 303, 'consent')[2]['Location']
                continue
            return path, r
        raise AssertionError('redirect loop')

    def login(self, auth, username, password):
        where, _ = self.run(auth)
        assert where.startswith('/browser/login?'), 'login required first'
        return_to = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(where).query))['return_to']
        self.req('POST', '/browser/login', {'username': username, 'password': password, 'return_to': return_to}, 303, 'login')
        return return_to


def form(page):
    fields = dict(re.findall(r"type='hidden' name='(\w+)' value='([^']*)'", page))
    return {k: html.unescape(v) for k, v in fields.items()}


class Fixture:
    def __init__(self, name):
        self.tenant = expect(call('POST', '/v1/tenants', {'slug': f'{name}-' + uuid.uuid4().hex[:10]}, ADMIN), 201, 'tenant')[1]['id']
        self.realm = expect(call('POST', '/v1/realms', {'tenant_id': self.tenant, 'name': name}, ADMIN), 201, 'realm')[1]['id']
        self.client = 'app-' + uuid.uuid4().hex[:8]
        expect(call('POST', '/v1/clients', {'realm_id': self.realm, 'client_id': self.client, 'redirect_uris': [CALLBACK]}, ADMIN), 201, 'client')
        self.passwords = {}

    def user(self, name, email=None, password=True):
        uid = expect(call('POST', '/v1/users', {'tenant_id': self.tenant, 'username': name}, ADMIN), 201, 'user')[1]['id']
        if password:
            self.passwords[name] = secrets.token_urlsafe(18)
            expect(call('POST', '/v1/credentials/password', {'tenant_id': self.tenant, 'user_id': uid, 'password': self.passwords[name]}, ADMIN), 204, 'password')
        if email:
            self.profile(uid, email)
        return uid

    def profile(self, uid, email, status=204):
        expect(call('PUT', f'/v1/tenants/{self.tenant}/users/{uid}/profile', {'email': email}, ADMIN), status, 'profile')

    def policy(self, status=204, **p):
        return expect(call('PUT', f'/v1/realms/{self.realm}/authentication-policy', p, ADMIN), status, f'policy {p}')

    def require(self, uid, action):
        expect(call('POST', '/v1/required-actions', {'tenant_id': self.tenant, 'user_id': uid, 'action': action}, ADMIN), 204, 'assign action')

    def actions(self, uid):
        rows = expect(call('GET', f'/v1/tenants/{self.tenant}/users/{uid}/required-actions', headers=ADMIN), 200, 'actions')[1]
        return {r['action']: r['completed'] for r in rows}

    def auth(self, acr=None):
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        q = {'client_id': self.client, 'redirect_uri': CALLBACK, 'response_type': 'code', 'scope': 'openid',
             'code_challenge': challenge, 'code_challenge_method': 'S256', 'state': secrets.token_hex(16)}
        if acr:
            q['acr_values'] = acr
        return f'/realms/{self.realm}/protocol/openid-connect/auth?' + urllib.parse.urlencode(q), verifier

    def token(self, data, status, label):
        return expect(call('POST', f'/realms/{self.realm}/protocol/openid-connect/token', {'client_id': self.client, **data}, form=True), status, label)

    def exchange(self, code, verifier, status=200, label='code exchange'):
        return self.token({'grant_type': 'authorization_code', 'code': code, 'redirect_uri': CALLBACK, 'code_verifier': verifier}, status, label)

    def api_session(self, name):
        return expect(call('POST', '/v1/login', {'tenant_id': self.tenant, 'username': name, 'password': self.passwords[name]}), 200, 'api login')[1]['access_token']


def bearer(token):
    return {'Authorization': 'Bearer ' + token}


# ---------------------------------------------------------------- required actions
def required_action_suite(results):
    f = Fixture('flows-ra')
    alice = f.user('alice')
    other_session = f.api_session('alice')
    f.require(alice, 'UPDATE_PASSWORD')
    auth, verifier = f.auth()
    b = Browser()
    return_to = b.login(auth, 'alice', f.passwords['alice'])
    r = b.req('GET', return_to, status=303, label='authorize with pending action')
    assert r[2]['Location'].startswith('/browser/required-actions?'), 'authorize diverts to required actions'
    expect(call('GET', return_to, headers=bearer(other_session)), 400, 'API session authorize with pending action')
    page = b.req('GET', r[2]['Location'], status=200, label='update password page')[1]
    fields = form(page)
    assert fields['action'] == 'UPDATE_PASSWORD'
    new_password = secrets.token_urlsafe(18)
    b.req('POST', '/browser/required-actions', {**fields, 'password': new_password, 'password_confirm': new_password},
          403, 'required action without Origin', origin=False)
    b.req('POST', '/browser/required-actions', {**fields, 'csrf': secrets.token_hex(32), 'password': new_password,
          'password_confirm': new_password}, 403, 'required action with forged CSRF token')
    b.req('POST', '/browser/required-actions', {**fields, 'password': new_password, 'password_confirm': new_password + 'x'},
          400, 'mismatched passwords')
    assert f.actions(alice) == {'UPDATE_PASSWORD': False}, 'failed attempt leaves the action pending'
    fields = form(b.req('GET', r[2]['Location'], status=200)[1])
    b.req('POST', '/browser/required-actions', {**fields, 'action': 'TERMS_AND_CONDITIONS', 'decision': 'accept'},
          403, 'CSRF token bound to its action')
    fields = form(b.req('GET', r[2]['Location'], status=200)[1])
    done = b.req('POST', '/browser/required-actions', {**fields, 'password': new_password, 'password_confirm': new_password},
                 303, 'update password')
    b.req('POST', '/browser/required-actions', {**fields, 'password': new_password, 'password_confirm': new_password},
          403, 'CSRF token is single-use')
    assert f.actions(alice) == {'UPDATE_PASSWORD': True}, 'completion recorded by the handler'
    expect(call('GET', '/v1/me', headers=bearer(other_session)), 401, 'other sessions end after password change')
    kind, code = b.run(done[2]['Location'])
    assert kind == 'code', 'grant issued once the action is complete'
    tokens = f.exchange(code, verifier)[1]
    expect(call('POST', '/v1/login', {'tenant_id': f.tenant, 'username': 'alice', 'password': f.passwords['alice']}), 401, 'old password rejected')
    f.passwords['alice'] = new_password
    results.append('required actions: UPDATE_PASSWORD diverts authorize, Origin/CSRF/single-use/mismatch negatives, completion ends other sessions, then grant')

    # Actions assigned after a code or refresh token was issued still block the grant.
    auth, verifier = f.auth()
    kind, code = b.run(auth)
    assert kind == 'code'
    f.require(alice, 'UPDATE_PROFILE')
    f.exchange(code, verifier, 400, 'code exchange with newly pending action')
    f.token({'grant_type': 'refresh_token', 'refresh_token': tokens['refresh_token']}, 400, 'refresh with pending action')
    expect(call('POST', '/v1/required-actions', {'tenant_id': f.tenant, 'user_id': alice, 'action': 'CUSTOM'}, ADMIN), 400, 'unsupported action')
    expect(call('POST', '/v1/required-actions', {'tenant_id': f.tenant, 'user_id': alice, 'action': 'UPDATE_PROFILE'}), 401, 'assign without admin token')
    auth, verifier = f.auth()
    where, page = b.run(auth)
    assert where.startswith('/browser/required-actions') and 'Update profile' in page[1]
    fields = form(page[1])
    # The Next.js renderer receives the same screen as data; checks and CSRF stay server-side.
    as_json = {'Cookie': f'identity_session={b.session}', 'Accept': 'application/json'}
    described = expect(call('GET', where, headers=as_json), 200, 'required action as JSON screen')
    assert described[2]['Cache-Control'] == 'no-store' and described[1]['title'] == 'Update profile'
    screen_form = next(x for x in described[1]['blocks'] if x['kind'] == 'form')
    hidden = dict(screen_form['hidden'])
    assert screen_form['action'] == '/browser/required-actions' and screen_form['method'] == 'post'
    assert hidden['action'] == 'UPDATE_PROFILE' and re.fullmatch(r'[0-9a-f]{64}', hidden['csrf'])
    assert [x['name'] for x in screen_form['fields']] == ['email', 'first_name', 'last_name']
    expect(call('GET', where, headers={'Accept': 'application/json'}), 401, 'JSON screen requires the browser session')
    b.req('POST', '/browser/required-actions', {**fields, 'email': 'not-an-address'}, 400, 'invalid profile email')
    fields = form(b.req('GET', where, status=200)[1])
    b.req('POST', '/browser/required-actions', {**fields, 'email': 'alice@example.test', 'first_name': 'Alice'}, 303, 'update profile')
    navigation = expect(call('GET', where, headers=as_json), 200, 'server navigation as JSON')[1]
    assert set(navigation) == {'redirect'} and navigation['redirect'].startswith('/') and not navigation['redirect'].startswith('//')
    kind, code = b.run(auth)
    assert kind == 'code'
    refreshed = f.exchange(code, verifier)[1]
    f.token({'grant_type': 'refresh_token', 'refresh_token': refreshed['refresh_token']}, 200, 'refresh after completion')
    results.append('required actions: assigned after issuance blocks code exchange and refresh; UPDATE_PROFILE validates input')

    # Terms and conditions from realm policy: decline ends the session; accept is remembered.
    f.policy(terms_required=True)
    auth, _ = f.auth()
    where, page = b.run(auth)
    assert 'Terms and conditions' in page[1]
    fields = form(page[1])
    declined = b.req('POST', '/browser/required-actions', {**fields, 'decision': 'decline'}, 303, 'decline terms')
    assert declined[2]['Location'] == '/browser/denied' and b.session is None, 'declining signs out'
    b = Browser()
    b.login(auth, 'alice', f.passwords['alice'])
    where, page = b.run(auth)
    b.req('POST', '/browser/required-actions', {**form(page[1]), 'decision': 'accept'}, 303, 'accept terms')
    assert b.run(auth)[0] == 'code', 'terms accepted once'
    results.append('realm policy: terms required; decline signs out, accept recorded')


# ---------------------------------------------------------------- conditional OTP
def otp_suite(results):
    f = Fixture('flows-otp')
    dana = f.user('dana')
    org = expect(call('POST', '/v1/organizations', {'tenant_id': f.tenant, 'name': 'root'}, ADMIN), 201, 'org')[1]['id']
    parent = expect(call('POST', '/v1/roles', {'tenant_id': f.tenant, 'name': 'admins', 'permissions': ['org:admin']}, ADMIN), 201, 'role')[1]['id']
    child = expect(call('POST', '/v1/roles', {'tenant_id': f.tenant, 'name': 'privileged', 'permissions': ['org:read']}, ADMIN), 201, 'role')[1]['id']
    expect(call('POST', '/v1/role-composites', {'tenant_id': f.tenant, 'role_id': parent, 'child_role_id': child}, ADMIN), 201, 'composite')
    f.policy(400, otp='role', otp_roles=[])
    f.policy(400, otp='sometimes')
    f.policy(400, otp='role', otp_roles=[str(uuid.uuid4())])
    f.policy(otp='role', otp_roles=[child])
    assert expect(call('GET', f'/v1/realms/{f.realm}/authentication-policy', headers=ADMIN), 200, 'policy')[1]['otp_roles'] == [child]
    auth, _ = f.auth()
    b = Browser()
    b.login(auth, 'dana', f.passwords['dana'])
    assert b.run(auth)[0] == 'code', 'role condition false: no OTP'
    top = expect(call('POST', '/v1/groups', {'tenant_id': f.tenant, 'name': 'staff'}, ADMIN), 201, 'group')[1]['id']
    team = expect(call('POST', '/v1/groups', {'tenant_id': f.tenant, 'name': 'ops', 'parent_id': top}, ADMIN), 201, 'subgroup')[1]['id']
    expect(call('POST', '/v1/group-members', {'tenant_id': f.tenant, 'group_id': team, 'user_id': dana}, ADMIN), 201, 'member')
    expect(call('POST', '/v1/group-role-assignments', {'tenant_id': f.tenant, 'group_id': top, 'role_id': parent,
           'organization_id': org, 'scope': 'local'}, ADMIN), 201, 'group role')
    where, page = b.run(auth)
    assert where.startswith('/browser/required-actions') and 'two-factor' in page[1], 'role via ancestor group + composite requires OTP setup'
    expect(call('GET', auth, headers=bearer(f.api_session('dana'))), 400, 'API session needs interaction')
    fields = form(page[1])
    totp = Totp(re.search(r'Key: <code>([A-Z2-7]+)</code>', page[1]).group(1))
    b.req('POST', '/browser/required-actions', {**fields, 'code': totp.wrong_code()}, 401, 'wrong enrollment code')
    fields = form(b.req('GET', where, status=200)[1])
    b.req('POST', '/browser/required-actions', {**fields, 'code': totp.next_code()}, 303, 'enroll TOTP')
    where, _ = b.run(auth)
    assert where == '/browser/mfa', 'enrolled user must step up with the authenticator'
    b.req('POST', '/browser/mfa', {'code': totp.next_code()}, 303, 'step-up')
    assert b.run(auth)[0] == 'code', 'loa2 session passes the OTP condition'
    results.append('conditional OTP: role via ancestor group and composite triggers CONFIGURE_TOTP, wrong code refused, then step-up to loa2')

    erin = f.user('erin')
    f.policy(otp='required')
    b2 = Browser()
    b2.login(auth, 'erin', f.passwords['erin'])
    assert 'two-factor' in b2.run(auth)[1][1], 'otp=required applies to every user'
    f.policy(otp='conditional')
    assert b2.run(auth)[0] == 'code', 'conditional: users without OTP pass'
    assert erin
    results.append('conditional OTP: required applies to all users; conditional only to enrolled users')


# ---------------------------------------------------------------- email verification and recovery
def email_suite(results):
    f = Fixture('flows-mail')
    f.policy(verify_email=True)
    bob = f.user('bob')
    auth, verifier = f.auth()
    b = Browser()
    b.login(auth, 'bob', f.passwords['bob'])
    where, page = b.run(auth)
    assert 'Update profile' in page[1], 'missing email: profile before verification'
    b.req('POST', '/browser/required-actions', {**form(page[1]), 'email': 'Bob@Example.test'}, 303, 'set email')
    where, page = b.run(auth)
    assert 'Verify your email' in page[1]
    key = link_in(wait_mail('bob@example.test', 1, 'verification mail'), '/browser/verify-email')
    assert b.run(auth)[0] != 'code', 'unverified email still blocks the grant'
    expect(call('GET', '/browser/verify-email?key=' + 'x' * 64), 400, 'malformed verification key')
    expect(call('POST', '/browser/verify-email', {'key': key}, form=True), 403, 'verification without Origin')
    expect(call('POST', '/browser/verify-email', {'key': secrets.token_hex(32)}, {'Origin': ORIGIN}, form=True), 400, 'unknown verification key')
    expect(call('GET', '/browser/verify-email?key=' + key), 200, 'verification confirm page does not consume')
    verified = expect(call('POST', '/browser/verify-email', {'key': key}, {'Origin': ORIGIN}, form=True), 303, 'verify email')
    assert verified[2]['Location'].startswith('/email-verified?mode=browser&return_to='), 'shows verification success before preserving the authorization request'
    expect(call('POST', '/browser/verify-email', {'key': key}, {'Origin': ORIGIN}, form=True), 400, 'verification key reuse')
    kind, code = b.run(auth)
    assert kind == 'code' and sql(f"SELECT email_verified FROM users WHERE id='{bob}'") == 't'
    f.exchange(code, verifier)
    results.append('verify email: realm policy, profile first, mailed single-use link with clickable HTML and plain-text alternatives, Origin/format/unknown/reuse negatives, then grant')

    carol = f.user('carol', 'carol@example.test')
    b = Browser()
    b.login(auth, 'carol', f.passwords['carol'])
    b.run(auth)
    stale = link_in(wait_mail('carol@example.test', 1, 'carol verification'), '/browser/verify-email')
    f.profile(carol, 'carol.new@example.test')
    expect(call('POST', '/browser/verify-email', {'key': stale}, {'Origin': ORIGIN}, form=True), 400, 'link for a replaced address')
    f.profile(f.user('dup'), 'CAROL.NEW@example.test', 409)
    results.append('verify email: link bound to the address it was sent to; addresses unique per tenant (case-insensitive)')

    # Recovery is off unless the realm enables it.
    assert 'Forgot password' not in call('GET', '/browser/login?return_to=' + urllib.parse.quote(auth))[1]
    expect(call('GET', '/browser/reset-password?return_to=' + urllib.parse.quote(auth)), 404, 'recovery disabled')
    f.policy(verify_email=True, reset_password_allowed=True)
    assert 'Forgot password' in call('GET', '/browser/login?return_to=' + urllib.parse.quote(auth))[1]
    expect(call('GET', '/browser/reset-password?return_to=' + urllib.parse.quote(auth)), 200, 'recovery page')
    gina = f.user('gina', 'gina@example.test')
    gina_session = f.api_session('gina')
    request = lambda name, origin=True: call('POST', '/browser/reset-password', {'return_to': auth, 'username': name},  # noqa: E731
                                             {'Origin': ORIGIN} if origin else {}, form=True)
    expect(request('gina', origin=False), 403, 'recovery request without Origin')
    unknown = expect(request('nobody-' + uuid.uuid4().hex[:6]), 200, 'unknown account')
    known = expect(request('gina'), 200, 'known account')
    assert unknown[1] == known[1], 'identical response whether or not the account exists'
    expect(request('gina'), 200, 'throttled repeat')
    key = link_in(wait_mail('gina@example.test', 1, 'reset mail'), '/browser/reset-password/confirm')
    time.sleep(1)
    assert len(mails_to('gina@example.test')) == 1, 'repeat request within a minute sends nothing'
    new_password = secrets.token_urlsafe(18)
    confirm = lambda data, origin=True: call('POST', '/browser/reset-password/confirm', data, {'Origin': ORIGIN} if origin else {}, form=True)  # noqa: E731
    expect(confirm({'key': key, 'password': new_password, 'password_confirm': new_password}, origin=False), 403, 'reset without Origin')
    expect(confirm({'key': key, 'password': new_password, 'password_confirm': new_password + 'x'}), 400, 'mismatched reset passwords')
    expect(confirm({'key': key, 'password': 'short', 'password_confirm': 'short'}), 400, 'weak reset password')
    expect(confirm({'key': key, 'password': new_password, 'password_confirm': new_password}), 200, 'reset password')
    expect(confirm({'key': key, 'password': new_password, 'password_confirm': new_password}), 400, 'reset key reuse')
    expect(call('GET', '/v1/me', headers=bearer(gina_session)), 401, 'sessions end after reset')
    expect(call('POST', '/v1/login', {'tenant_id': f.tenant, 'username': 'gina', 'password': f.passwords['gina']}), 401, 'old password')
    f.passwords['gina'] = new_password
    f.api_session('gina')
    assert sql(f"SELECT email_verified FROM users WHERE id='{gina}'") == 't', 'reset link proves the address'
    results.append('recovery: realm opt-in, clickable HTML and plain-text reset link, uniform response, per-account throttle, Origin/mismatch/weak/reuse negatives, sessions revoked')

    f.user('ivan', 'ivan@example.test')
    expect(request('IVAN@Example.TEST'), 200, 'lookup by email')
    expired = link_in(wait_mail('ivan@example.test', 1, 'ivan reset mail'), '/browser/reset-password/confirm')
    sql(f"UPDATE action_tokens SET created_at=now()-interval '2 hours',expires_at=now()-interval '61 minutes' WHERE token_hash=decode('{hashlib.sha256(expired.encode()).hexdigest()}','hex')")
    expect(confirm({'key': expired, 'password': new_password, 'password_confirm': new_password}), 400, 'expired reset link')
    other = Fixture('flows-other')
    other.policy(reset_password_allowed=True)
    other_auth, _ = other.auth()
    expect(call('POST', '/browser/reset-password', {'return_to': other_auth, 'username': 'gina'}, {'Origin': ORIGIN}, form=True), 200, 'other tenant')
    time.sleep(1)
    assert len(mails_to('gina@example.test')) == 1, 'recovery lookup is tenant-scoped'
    results.append('recovery: case-insensitive email lookup, expired link refused, tenant-scoped lookup')


# ---------------------------------------------------------------- first broker login
def first_login_suite(results):
    f = Fixture('flows-fbl')
    jack = f.user('jack', 'jack@example.test')
    kim = f.user('kim')
    for alias, flow in (('mock', 'link_only'), ('mockc', 'create_or_link')):
        expect(call('POST', '/v1/identity-providers', {'realm_id': f.realm, 'alias': alias, 'protocol': 'oidc', 'display_name': alias,
               'configuration': {'issuer': fed.MOCK_ISSUER, 'client_id': fed.MOCK_CLIENT, 'first_login_flow': flow}}, ADMIN), 201, alias)
        expect(call('PATCH', f'/v1/realms/{f.realm}/identity-providers/{alias}', {'enabled': True}, ADMIN), 204, 'enable')
    expect(call('POST', '/v1/identity-providers', {'realm_id': f.realm, 'alias': 'bad', 'protocol': 'oidc', 'display_name': 'bad',
           'configuration': {'issuer': fed.MOCK_ISSUER, 'client_id': fed.MOCK_CLIENT, 'first_login_flow': 'auto_link'}}, ADMIN), 400, 'unknown first-login flow')
    auth, verifier = f.auth()
    return_to = Browser().run(auth)[0]
    return_to = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(return_to).query))['return_to']

    def upstream(alias, sub, claims=None):
        b = Browser()
        start = b.req('GET', f'/realms/{f.realm}/broker/{alias}/login?' + urllib.parse.urlencode({'return_to': return_to}), status=303, label='broker start')
        fed.MOCK['mode'] = {'claims': claims or {}}
        callback, _ = fed.mock_authorize(start[2]['Location'], sub)
        parts = urllib.parse.urlsplit(callback)
        r = b.req('GET', parts.path + '?' + parts.query, status=303, label='callback')
        fed.MOCK['mode'] = {}
        return b, r

    claims = {'email': 'jack@example.test', 'email_verified': True, 'preferred_username': 'jack'}
    b, r = upstream('mock', 'ext-jack', claims)
    fed.assert_first_login(r, 'ext-jack')
    expect(call('GET', '/browser/first-broker-login'), 401, 'first-login page without its cookie')
    page = b.req('GET', '/browser/first-broker-login', status=200)[1]
    assert "value='jack'" in page and 'Create a new account' not in page, 'link-only provider offers linking only'
    b.req('POST', '/browser/first-broker-login', {'op': 'create', 'username': 'x'}, 403, 'create on link-only provider')
    b.req('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'jack', 'password': f.passwords['jack']}, 403,
          'link without Origin', origin=False)
    b.req('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'jack', 'password': 'wrong-password-123'}, 401, 'link with wrong password')
    b.req('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'kim', 'password': f.passwords['jack']}, 401, 'another account password')
    linked = b.req('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'jack', 'password': f.passwords['jack']}, 303, 'link jack')
    assert linked[2]['Location'] == return_to and b.session
    assert expect(call('GET', '/v1/me', headers=bearer(b.session)), 200, 'me')[1]['user_id'] == jack
    assert sql(f"SELECT count(*) FROM federation_oidc_sessions WHERE user_id='{jack}'") == '1', 'broker session recorded for logout'
    b.req('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'jack', 'password': f.passwords['jack']}, 401, 'first-login context reuse')
    b, r = upstream('mock', 'ext-jack')
    assert r[2]['Location'] == return_to and b.session, 'linked identity signs in directly'
    b, r = upstream('mock', 'ext-jack-2')
    b.req('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'jack', 'password': f.passwords['jack']}, 409,
          'second identity from the same provider')
    results.append('first-broker-login: link-only provider, proof by password, Origin/cookie/wrong-password/reuse/duplicate negatives, broker session kept')

    # TOTP-enrolled accounts also need their authenticator code to be linked.
    session = f.api_session('kim')
    secret = expect(call('POST', '/v1/mfa/totp/setup', headers=bearer(session)), 200, 'totp setup')[1]['secret_base32']
    totp = Totp(secret)
    expect(call('POST', '/v1/mfa/totp/confirm', {'code': totp.next_code()}, bearer(session)), 204, 'totp confirm')
    b, _ = upstream('mock', 'ext-kim')
    b.req('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'kim', 'password': f.passwords['kim']}, 401, 'link without TOTP code')
    b.req('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'kim', 'password': f.passwords['kim'], 'code': totp.next_code()}, 303, 'link with TOTP')
    assert expect(call('GET', '/v1/me', headers=bearer(b.session)), 200, 'me')[1]['user_id'] == kim
    results.append('first-broker-login: TOTP-enrolled account requires its code to link')

    b, _ = upstream('mock', 'ext-guess')
    for _ in range(5):
        b.req('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'nobody', 'password': 'wrong-password-123'}, 401, 'guess')
    b.req('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'jack', 'password': f.passwords['jack']}, 429, 'attempt limit')
    b.req('GET', '/browser/first-broker-login', status=401, label='context dropped after lockout')
    b, _ = upstream('mock', 'ext-cancel')
    cancelled = b.req('POST', '/browser/first-broker-login', {'op': 'cancel'}, 303, 'cancel')
    assert cancelled[2]['Location'].startswith('/browser/login?') and 'identity_first_login' not in b.jar
    results.append('first-broker-login: five failed proofs lock the context; cancel discards it')

    # Account creation, where the provider allows it, never trusts the upstream email.
    f.policy(verify_email=True)
    b, _ = upstream('mockc', 'ext-new', {'email': 'jack@example.test', 'email_verified': True, 'preferred_username': 'jack',
                                         'given_name': 'New', 'family_name': 'User'})
    page = b.req('GET', '/browser/first-broker-login', status=200)[1]
    assert 'Create a new account' in page and "value='New'" in page
    b.req('POST', '/browser/first-broker-login', {'op': 'create', 'username': 'jack', 'email': 'other@example.test'}, 409, 'taken username')
    b.req('POST', '/browser/first-broker-login', {'op': 'create', 'username': 'newbie', 'email': 'JACK@example.test'}, 409, 'taken email')
    b.req('POST', '/browser/first-broker-login', {'op': 'create', 'username': 'new bie', 'email': 'n@example.test'}, 400, 'invalid username')
    created = b.req('POST', '/browser/first-broker-login', {'op': 'create', 'username': 'newbie', 'email': 'newbie@example.test',
                                                             'first_name': 'New', 'last_name': 'User'}, 303, 'create account')
    assert created[2]['Location'] == return_to
    row = sql("SELECT u.email_verified::text||','||count(l.*) FROM users u LEFT JOIN external_identity_links l ON l.user_id=u.id "
              f"WHERE u.tenant_id='{f.tenant}' AND u.username='newbie' GROUP BY u.email_verified")
    assert row == 'false,1', 'created account linked, upstream email not trusted'
    where, page = b.run(return_to)
    assert 'Verify your email' in page[1], 'realm policy applies to brokered accounts'
    assert jack and verifier
    results.append('first-broker-login: create_or_link creates only non-colliding accounts, email stays unverified and realm policy applies')

def public_onboarding_suite(results):
    email = 'workspace-owner@example.test'
    password = 'A-long-onboarding-password'
    body = {
        'plan': 'essentials',
        'workspace_name': 'Verified Example Workspace',
        'owner_name': 'Example Owner',
        'email': email,
        'password': password,
        'password_confirm': password,
    }
    expect(call('POST', '/v1/public/onboarding', body, {'Origin': 'https://attacker.example'}), 403, 'onboarding rejects cross-origin request')
    expect(call('POST', '/v1/public/onboarding', dict(body, plan='unlimited'), {'Origin': ORIGIN}), 400, 'onboarding rejects unknown plan')
    expect(call('POST', '/v1/public/onboarding', dict(body, password_confirm='different-password'), {'Origin': ORIGIN}), 400, 'onboarding rejects mismatched password')

    created = expect(call('POST', '/v1/public/onboarding', body, {'Origin': ORIGIN}), 202, 'create owner workspace')
    realm = created[1]['realm_id']
    assert re.fullmatch(r'[0-9a-f-]{36}', realm)
    tenant = sql(f"SELECT tenant_id FROM realms WHERE id='{realm}'")
    owner = sql(f"SELECT id FROM users WHERE tenant_id='{tenant}' AND lower(email)='{email}'")
    root = sql(f"SELECT id FROM organizations WHERE tenant_id='{tenant}' AND name='Verified Example Workspace'")
    assert sql(f"SELECT email_verified::text FROM users WHERE tenant_id='{tenant}' AND id='{owner}'") == 'false'
    assert sql(f"SELECT verify_email::text FROM realm_authentication_policies WHERE realm_id='{realm}'") == 'true'
    assert sql(f"SELECT plan FROM tenant_plan_requests WHERE tenant_id='{tenant}'") == 'essentials'
    assert sql(f"SELECT count(*) FROM role_assignments ra JOIN roles r ON r.tenant_id=ra.tenant_id AND r.id=ra.role_id WHERE ra.tenant_id='{tenant}' AND ra.user_id='{owner}' AND ra.organization_id='{root}' AND ra.scope='subtree' AND r.name='Workspace owner'") == '1'
    assert sql(f"SELECT count(*) FROM role_permissions rp JOIN roles r ON r.tenant_id=rp.tenant_id AND r.id=rp.role_id WHERE rp.tenant_id='{tenant}' AND r.name='Workspace owner' AND rp.permission IN ('admin:users:read','admin:users:manage','admin:sessions:manage','admin:realms:manage')") == '4'

    for attempt in range(2, 6):
        repeated = expect(call('POST', '/v1/public/onboarding', body, {'Origin': ORIGIN}), 202, f'idempotent pending signup {attempt}')
        assert repeated[1]['realm_id'] == realm
    expect(call('POST', '/v1/public/onboarding', body, {'Origin': ORIGIN}), 429, 'signup email rate limit')

    # Exercise every newly supported plan id against both API validation and the
    # database constraint, using isolated disposable signup identities.
    for plan in ('free', 'professional', 'enterprise'):
        tier_body = dict(body, plan=plan, workspace_name=f'{plan.title()} Tier Workspace',
                         email=f'plan-{plan}-{uuid.uuid4().hex[:12]}@example.test')
        created_tier = expect(call('POST', '/v1/public/onboarding', tier_body, {'Origin': ORIGIN}),
                              202, f'{plan} workspace plan')
        tier_tenant = sql(f"SELECT tenant_id FROM realms WHERE id='{created_tier[1]['realm_id']}'")
        assert sql(f"SELECT plan FROM tenant_plan_requests WHERE tenant_id='{tier_tenant}'") == plan
    assert sql(f"SELECT count(*) FROM pending_owner_signups WHERE email='{email}'") == '1'

    message = wait_mail(email, 1, 'owner email verification')
    key = link_in(message, '/browser/verify-email')
    return_to = f'/dashboard?realm={realm}'
    browser = Browser()
    browser.req('POST', '/browser/login', {
        'username': email, 'password': password, 'return_to': return_to,
    }, 303, 'owner may authenticate before verification')
    cookie = {'Cookie': f'identity_session={browser.session}'}
    expect(call('GET', f'/realms/{realm}/admin-api/scopes', headers=cookie), 403, 'unverified owner cannot use admin APIs')
    verification = browser.req('GET', f'/browser/verify-email?key={key}', status=200, label='verification form')
    hidden_key = re.search(r"name='key' value='([0-9a-f]{64})'", verification[1]).group(1)
    verified_owner = browser.req('POST', '/browser/verify-email', {'key': hidden_key}, 303, 'verify owner email')
    assert verified_owner[2]['Location'] == '/email-verified?mode=buyer', 'owner verification offers buyer sign-in'
    assert sql(f"SELECT email_verified::text FROM users WHERE tenant_id='{tenant}' AND id='{owner}'") == 'true'
    assert sql(f"SELECT count(*) FROM pending_owner_signups WHERE email='{email}'") == '0'

    scopes = expect(call('GET', f'/realms/{realm}/admin-api/scopes', headers=cookie), 200, 'verified owner scopes')[1]
    assert scopes and scopes[0]['organization_id'] == root
    orgs = expect(call('GET', f'/realms/{realm}/admin-api/orgs/{root}/organizations', headers=cookie), 200, 'owner organization API')[1]
    users = expect(call('GET', f'/realms/{realm}/admin-api/orgs/{root}/users', headers=cookie), 200, 'owner user API')[1]
    assert len(orgs) == 1 and orgs[0]['name'] == 'Verified Example Workspace'
    assert len(users) == 1 and users[0]['id'] == owner
    assert 'admin:realms:manage' in [p['permission'] for p in scopes[0]['permissions']]

    # Browser console provisioning is same-origin, scoped to the selected organization, and
    # mail-gated. A normal invited account does not gain the owner's realm capability.
    invite = {'username': 'console-invite', 'email': 'console-invite@example.test', 'password': 'A-long-console-password'}
    expect(call('POST', f'/realms/{realm}/admin-api/orgs/{root}/users', invite, cookie), 403, 'console invite rejects missing origin')
    expect(call('POST', f'/realms/{realm}/admin-api/orgs/{root}/users', dict(invite, email='not-an-email'), {**cookie, 'Origin': ORIGIN}), 400, 'console invite rejects bad email')
    invited = expect(call('POST', f'/realms/{realm}/admin-api/orgs/{root}/users', invite, {**cookie, 'Origin': ORIGIN}), 201, 'owner invites user')[1]['id']
    assert sql(f"SELECT count(*) FROM memberships WHERE tenant_id='{tenant}' AND user_id='{invited}' AND organization_id='{root}' AND active") == '1'
    assert sql(f"SELECT count(*) FROM user_required_actions WHERE tenant_id='{tenant}' AND user_id='{invited}' AND action='VERIFY_EMAIL' AND completed_at IS NULL") == '1'
    invite_key = link_in(wait_mail(invite['email'], 1, 'console invitation verification'), '/browser/verify-email')
    invited_browser = Browser()
    invited_browser.req('POST', '/browser/login', {'username': invite['username'], 'password': invite['password'], 'return_to': return_to}, 303, 'invited user may authenticate before verification')
    invited_cookie = {'Cookie': f'identity_session={invited_browser.session}'}
    expect(call('GET', f'/realms/{realm}/admin-api/scopes', headers=invited_cookie), 403, 'unverified invite cannot use console APIs')
    invite_form = invited_browser.req('GET', f'/browser/verify-email?key={invite_key}', status=200, label='invitation verification form')
    invite_hidden_key = re.search(r"name='key' value='([0-9a-f]{64})'", invite_form[1]).group(1)
    verified_invite = invited_browser.req('POST', '/browser/verify-email', {'key': invite_hidden_key}, 303, 'verify invitation email')
    assert verified_invite[2]['Location'].startswith('/email-verified?mode=browser&return_to='), 'invited account verification preserves its sign-in destination'
    verified_invite_cookie = {'Cookie': f'identity_session={invited_browser.session}'}
    workspace_path = f'/realms/{realm}/buyer-api/workspaces'
    expect(call('POST', workspace_path, {'name': 'forbidden-workspace'}, {**verified_invite_cookie, 'Origin': ORIGIN}), 403, 'unprivileged user cannot create workspace')
    expect(call('POST', workspace_path, {'name': 'bad workspace'}, {**cookie, 'Origin': ORIGIN}), 400, 'workspace rejects invalid name')
    expect(call('POST', workspace_path, {'name': 'missing-origin'}, cookie), 403, 'workspace creation rejects missing origin')
    workspace = expect(call('POST', workspace_path, {'name': 'customer-portal'}, {**cookie, 'Origin': ORIGIN}), 201, 'owner creates project workspace')[1]
    assert workspace['name'] == 'customer-portal'
    assert len(workspace['environments']) == 1 and workspace['environments'][0]['environment'] == 'development'
    added_realm = workspace['environments'][0]['id']
    # Environment changes must come from a realm that belongs to the same workspace.
    assert sql(f"SELECT tenant_id FROM realms WHERE id='{added_realm}'") == tenant
    assert sql(f"SELECT verify_email::text||','||reset_password_allowed::text FROM realm_authentication_policies WHERE realm_id='{added_realm}'") == 'true,true'
    assert sql(f"SELECT count(*) FROM realm_signing_keys WHERE realm_id='{added_realm}' AND state='active'") == '1'
    assert call('POST', f"/realms/{added_realm}/buyer-api/workspaces/{workspace['id']}/environments", {'environment': 'unknown'}, {**cookie, 'Origin': ORIGIN})[0] == 400
    environment = expect(call('POST', f"/realms/{added_realm}/buyer-api/workspaces/{workspace['id']}/environments", {'environment': 'staging'}, {**cookie, 'Origin': ORIGIN}), 201, 'owner adds workspace environment')[1]
    assert environment['environment'] == 'staging'
    assert sql(f"SELECT count(*) FROM realms WHERE tenant_id='{tenant}' AND workspace_id='{workspace['id']}'") == '2'
    # workspace.created, plus one workspace.environment_created each for Development and Staging.
    assert sql(f"SELECT action, count(*) FROM audit_events WHERE tenant_id='{tenant}' AND actor_id='{owner}' AND action IN ('workspace.created','workspace.environment_created') GROUP BY action ORDER BY action").replace('\n', ';') == 'workspace.created|1;workspace.environment_created|2'
    results.append('self-service onboarding: all four plan IDs, email verification, owner provisioning, privilege-boundary negatives, workspace creation and environment grouping')


def main():
    results = []
    server = fed.start_mock()
    fed.mock_key()
    try:
        required_action_suite(results)
        otp_suite(results)
        email_suite(results)
        public_onboarding_suite(results)
        first_login_suite(results)
    finally:
        server.shutdown()
    out = ROOT_DIR / 'evidence' / 'FLOWS-01'
    out.mkdir(parents=True, exist_ok=True)
    (out / 'flows-runtime.json').write_text(json.dumps({'mail': f'Mailpit {MAILPIT_IMAGE} (SMTP 127.0.0.1:1025)',
                                                        'oidc_provider': 'scriptable TLS mock (fed_oidc_regression)',
                                                        'checks': results}, indent=2) + '\n')
    for line in results:
        print('PASS:', line)


if __name__ == '__main__':
    main()
