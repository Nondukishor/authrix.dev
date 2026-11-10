#!/usr/bin/env python3
"""Rotating browser session cookies (POST /browser/session/refresh) against a disposable API.

Run through `runtime_regression.py --session`, which starts a fresh database and API.
Uses only generated fixture identities. Never prints passwords, cookies or tokens.
"""
import json
import os
import secrets
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mfa_regression import ORIGIN, call, expect, set_cookies, sha_hex, sql  # noqa: E402

ROOT_DIR = Path(__file__).resolve().parents[1]
ADMIN = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}
REFRESH_WINDOW = 7 * 24 * 60 * 60


def create(path, data):
    return expect(call('POST', path, data, ADMIN), 201, 'create fixture')[1]


def max_age(headers):
    for cookie in headers.get_all('Set-Cookie') or []:
        if cookie.startswith('identity_session='):
            for part in cookie.split(';'):
                if part.strip().lower().startswith('max-age='):
                    return int(part.split('=', 1)[1])
    return None


def main():
    results = []
    tenant = create('/v1/tenants', {'slug': 'refresh-' + uuid.uuid4().hex[:16]})['id']
    realm = create('/v1/realms', {'tenant_id': tenant, 'name': 'refresh-test'})['id']
    password = secrets.token_urlsafe(32)
    user = create('/v1/users', {'tenant_id': tenant, 'username': 'dana'})['id']
    expect(call('POST', '/v1/credentials/password', {'tenant_id': tenant, 'user_id': user, 'password': password}, ADMIN), 204, 'password fixture')
    console = f'/realms/{realm}/console/account'
    account = f'/realms/{realm}/account-api'

    def login():
        r = expect(call('POST', '/browser/login', {'username': 'dana', 'password': password, 'return_to': console}, {'Origin': ORIGIN}, True), 303, 'browser login')
        cookie = set_cookies(r[2]).get('identity_session')
        assert cookie and len(cookie) == 96, 'login sets a session cookie'
        return cookie, r[2]

    def get_account(cookie):
        return call('GET', account, headers={'Cookie': 'identity_session=' + cookie})[0]

    def refresh(cookie, origin=ORIGIN):
        headers = {'Cookie': 'identity_session=' + cookie}
        if origin:
            headers['Origin'] = origin
        return call('POST', '/browser/session/refresh', {}, headers)

    def where_cookie(cookie):
        return f"cookie_hash=decode('{sha_hex(cookie)}','hex')"

    # Login keeps the cookie for the refresh window; the server enforces the short access window.
    a, headers = login()
    assert max_age(headers) == REFRESH_WINDOW, 'login cookie lives for the refresh window'
    assert get_account(a) == 200
    results.append('login cookie Max-Age equals the 7-day refresh window')

    # Same-origin only.
    expect(refresh(a, origin=None), 403, 'refresh without Origin')
    expect(refresh(a, origin='https://evil.example'), 403, 'refresh from another origin')
    expect(call('POST', '/browser/session/refresh', {}, {'Origin': ORIGIN}), 401, 'refresh without a session cookie')
    results.append('refresh rejects missing or foreign Origin and missing cookie')

    # Rotation: a new cookie, the old one still works during the grace window.
    r = expect(refresh(a), 204, 'refresh rotates the cookie')
    b = set_cookies(r[2]).get('identity_session')
    assert b and b != a and len(b) == 96, 'refresh returns a different cookie'
    assert 0 < max_age(r[2]) <= REFRESH_WINDOW
    assert get_account(b) == 200, 'new cookie works'
    assert get_account(a) == 200, 'old cookie works during the grace window'
    again = expect(refresh(a), 204, 'second tab refresh during grace')
    assert 'identity_session' not in set_cookies(again[2]), 'grace refresh does not fork the session'
    results.append('rotation: new cookie issued, in-flight old cookie accepted for 30 s, concurrent refresh does not fork')

    # Reuse after the grace window revokes the whole session.
    sql(f"UPDATE user_sessions SET previous_valid_until=now()-interval '1 second' WHERE {where_cookie(b)}")
    assert get_account(a) == 401, 'replaced cookie rejected after grace'
    assert get_account(b) == 401, 'reuse of a replaced cookie revoked the session'
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant}' AND action='session.revoked_cookie_reuse'") == '1'
    results.append('reuse of a replaced cookie after grace revokes the session and is audited')

    # An expired access window is reopened by refresh, and only by refresh.
    c, _ = login()
    sql(f"UPDATE user_sessions SET expires_at=now()-interval '1 second' WHERE {where_cookie(c)}")
    assert get_account(c) == 401, 'API rejects an expired access window'
    d = set_cookies(expect(refresh(c), 204, 'refresh reopens access')[2])['identity_session']
    assert get_account(d) == 200, 'access reopened after refresh'
    expires = sql(f"SELECT (expires_at <= refresh_expires_at)::text FROM user_sessions WHERE {where_cookie(d)}")
    assert expires == 'true', 'access window never exceeds the refresh window'
    results.append('an expired access window returns 401 and refresh reopens it within the refresh window')

    # Logout works on an idle (access-expired) session, and ends refresh.
    sql(f"UPDATE user_sessions SET expires_at=now()-interval '1 second' WHERE {where_cookie(d)}")
    expect(call('POST', '/browser/logout', {}, {'Cookie': 'identity_session=' + d, 'Origin': ORIGIN}, True), 303, 'logout of an idle session')
    expect(refresh(d), 401, 'refresh after logout')
    results.append('logout works while idle and ends the session')

    # The refresh window is an absolute cap.
    e, _ = login()
    sql(f"UPDATE user_sessions SET expires_at=now()-interval '2 seconds', refresh_expires_at=now()-interval '1 second' WHERE {where_cookie(e)}")
    expect(refresh(e), 401, 'refresh after the refresh window')
    results.append('refresh is refused after the 7-day cap')

    # Changing the password ends every session, including refreshable ones.
    f, _ = login()
    password = secrets.token_urlsafe(32)
    expect(call('POST', '/v1/credentials/password', {'tenant_id': tenant, 'user_id': user, 'password': password}, ADMIN), 204, 'password change')
    expect(refresh(f), 401, 'refresh after password change')
    results.append('password change ends refreshable sessions')

    # A rotated browser cookie cannot be replayed as an API bearer token either.
    g, _ = login()
    h = set_cookies(expect(refresh(g), 204, 'rotate before bearer replay')[2])['identity_session']
    sql(f"UPDATE user_sessions SET previous_valid_until=now()-interval '1 second' WHERE {where_cookie(h)}")
    expect(call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + g}), 401, 'replaced cookie as bearer')
    assert get_account(h) == 401, 'bearer replay of a replaced cookie revoked the session'
    results.append('a replaced cookie replayed as a bearer token is rejected and revokes the session')

    # Account session list shows idle-but-refreshable sessions so they can be revoked.
    k, _ = login()
    sql(f"UPDATE user_sessions SET expires_at=now()-interval '1 second' WHERE {where_cookie(k)}")
    m = set_cookies(expect(refresh(k), 204, 'refresh for listing')[2])['identity_session']
    listed = expect(call('GET', account + '/sessions', headers={'Cookie': 'identity_session=' + m}), 200, 'list sessions')[1]
    assert any(item['current'] for item in listed), 'current session listed'
    results.append('account session list includes refreshable sessions')

    out = ROOT_DIR / 'evidence' / 'SEC-01'
    out.mkdir(parents=True, exist_ok=True)
    (out / 'session-refresh.json').write_text(json.dumps({'checks': results}, indent=2) + '\n')
    print('PASS: session refresh rotation, grace, reuse revocation, access reopen, logout, cap, password change, bearer replay')


if __name__ == '__main__':
    main()
