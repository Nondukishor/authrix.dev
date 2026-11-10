#!/usr/bin/env python3
"""Email one-time codes as a second factor, against a disposable API, database and Mailpit.

Run through `runtime_regression.py --email-mfa`. Fixture identities and addresses are generated
per run; passwords, codes, cookies and tokens are never printed.
"""
import json
import os
import re
import secrets
import sys
import time
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mfa_regression import ORIGIN, call, expect, set_cookies, sql  # noqa: E402

ROOT_DIR = Path(__file__).resolve().parents[1]
ADMIN = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}
MAIL_API = 'http://127.0.0.1:8025'
RUN = uuid.uuid4().hex[:10]


def create(path, data):
    return expect(call('POST', path, data, ADMIN), 201, 'create fixture')[1]


def codes_for(address):
    """Codes mailed to an address, oldest first."""
    with urllib.request.urlopen(MAIL_API + '/api/v1/messages?limit=500', timeout=5) as r:
        messages = json.load(r)['messages'] or []
    ids = [m['ID'] for m in messages if any(t['Address'].lower() == address.lower() for t in m['To'])]
    codes = []
    for message_id in reversed(ids):
        with urllib.request.urlopen(f'{MAIL_API}/api/v1/message/{message_id}', timeout=5) as r:
            message = json.load(r)
        assert message['Subject'] == 'Your sign-in code'
        assert 'http' not in message['Text'], 'code mail has no links'
        codes.append(re.search(r'\b(\d{6})\b', message['Text']).group(1))
    return codes


def wait_codes(address, count):
    for _ in range(50):
        found = codes_for(address)
        if len(found) >= count:
            return found
        time.sleep(0.2)
    raise AssertionError(f'expected {count} code mail(s)')


def main():
    results = []
    tenant = create('/v1/tenants', {'slug': 'emailmfa-' + RUN})['id']
    realm = create('/v1/realms', {'tenant_id': tenant, 'name': 'email-mfa-test'})['id']
    console = f'/realms/{realm}/console/account'
    account = f'/realms/{realm}/account-api'
    factor = account + '/email-mfa'
    passwords, addresses = {}, {}

    def make_user(name, verified=True):
        user = create('/v1/users', {'tenant_id': tenant, 'username': name})['id']
        passwords[name] = secrets.token_urlsafe(32)
        addresses[name] = f'{name}-{RUN}@example.test'
        expect(call('POST', '/v1/credentials/password', {'tenant_id': tenant, 'user_id': user, 'password': passwords[name]}, ADMIN), 204, 'password fixture')
        sql(f"UPDATE users SET email='{addresses[name]}', email_verified={'true' if verified else 'false'} WHERE tenant_id='{tenant}' AND id='{user}'")
        return user

    def browser_login(name):
        r = expect(call('POST', '/browser/login', {'username': name, 'password': passwords[name], 'return_to': console}, {'Origin': ORIGIN}, True), 303, 'browser login')
        return r[2]

    def session_cookie(headers):
        return {'Cookie': 'identity_session=' + set_cookies(headers)['identity_session']}

    def challenge(name):
        r = expect(call('POST', '/v1/login', {'tenant_id': tenant, 'username': name, 'password': passwords[name]}), 200, 'API login')[1]
        assert r['token_type'] == 'MFAChallenge', 'email factor requires MFA'
        return r['access_token']

    def send(token):
        return call('POST', '/v1/mfa/email/send', {'challenge': token})

    def finish(token, code):
        return call('POST', '/v1/mfa/totp/verify-login', {'challenge': token, 'code': code})

    # Turning the factor on needs a verified address and is same-origin only.
    make_user('hank', verified=False)
    hank = session_cookie(browser_login('hank'))
    expect(call('POST', factor, {}, {**hank, 'Origin': ORIGIN}), 409, 'unverified address')
    gail = make_user('gail')
    loa1 = session_cookie(browser_login('gail'))
    expect(call('POST', factor, {}, loa1), 403, 'turn on without Origin')
    expect(call('POST', factor, {}, {**loa1, 'Origin': ORIGIN}), 204, 'turn on email codes')
    expect(call('POST', factor, {}, {**loa1, 'Origin': ORIGIN}), 409, 'already on')
    assert expect(call('GET', account, headers=loa1), 200, 'account')[1]['email_mfa'] is True
    results.append('email codes need a verified address, same-origin requests, and cannot be turned on twice')

    # A user who already has an authenticator must step up before adding email codes.
    kim = make_user('kim')
    kim_session = session_cookie(browser_login('kim'))
    sql(f"INSERT INTO user_totp(tenant_id,user_id,seed_encrypted,enabled,last_counter) VALUES('{tenant}','{kim}','\\x00',true,-1)")
    expect(call('POST', factor, {}, {**kim_session, 'Origin': ORIGIN}), 403, 'add email codes without MFA')
    results.append('adding email codes to an account with an authenticator requires an MFA-completed session')

    # API sign-in: a code is mailed, works once, and only for its challenge.
    token = challenge('gail')
    expect(send(token), 204, 'send code')
    code = wait_codes(addresses['gail'], 1)[-1]
    expect(finish(token, '000000' if code != '000000' else '111111'), 401, 'wrong code')
    session = expect(finish(token, code), 200, 'email code sign-in')[1]
    assert session['token_type'] == 'Bearer'
    other = challenge('gail')
    expect(finish(other, code), 401, 'code reuse on a new challenge')
    results.append('API sign-in: code mailed (text only, no links), wrong code rejected, code works once and only for its challenge')

    # Resend limits: 30 s apart, at most 3 per challenge; only the newest code works.
    expect(send(other), 204, 'first send')
    expect(send(other), 429, 'resend too soon')
    other_hash = f"decode('{__import__('hashlib').sha256(other.encode()).hexdigest()}','hex')"
    sql(f"UPDATE mfa_email_codes SET last_sent_at=now()-interval '31 seconds' WHERE challenge_hash={other_hash}")
    expect(send(other), 204, 'second send')
    sql(f"UPDATE mfa_email_codes SET last_sent_at=now()-interval '31 seconds' WHERE challenge_hash={other_hash}")
    expect(send(other), 204, 'third send')
    sql(f"UPDATE mfa_email_codes SET last_sent_at=now()-interval '31 seconds' WHERE challenge_hash={other_hash}")
    expect(send(other), 429, 'fourth send')
    mailed = wait_codes(addresses['gail'], 4)
    newest, older = mailed[-1], mailed[-2]
    if older != newest:
        expect(finish(other, older), 401, 'replaced code')
    expect(finish(other, newest), 200, 'newest code')
    results.append('resends are 30 s apart, capped at 3 per challenge, and only the newest code works')

    # Expiry.
    expired = challenge('gail')
    expect(send(expired), 204, 'send for expiry')
    code = wait_codes(addresses['gail'], 5)[-1]
    expired_hash = f"decode('{__import__('hashlib').sha256(expired.encode()).hexdigest()}','hex')"
    sql(f"UPDATE mfa_email_codes SET expires_at=now()-interval '1 second' WHERE challenge_hash={expired_hash}")
    expect(finish(expired, code), 401, 'expired code')
    results.append('expired codes are rejected')

    # Brute force: 5 wrong codes lock the challenge, even for the right code.
    locked = challenge('gail')
    expect(send(locked), 204, 'send for lockout')
    code = wait_codes(addresses['gail'], 6)[-1]
    wrong = next(f'{n:06d}' for n in range(1_000_000) if f'{n:06d}' != code)
    for attempt in range(5):
        expect(finish(locked, wrong), 401, f'wrong code {attempt + 1}')
    expect(finish(locked, code), 429, 'locked challenge')
    expect(send(locked), 401, 'no sends on a locked challenge')
    results.append('5 wrong codes lock the challenge; a locked challenge accepts no code and sends no mail')

    # Cross-user: another user's code does not work.
    make_user('ivy')
    ivy_session = session_cookie(browser_login('ivy'))
    expect(call('POST', factor, {}, {**ivy_session, 'Origin': ORIGIN}), 204, 'ivy turns on email codes')
    gail_challenge = challenge('gail')
    expect(send(gail_challenge), 204, 'gail code')
    gail_code = wait_codes(addresses['gail'], 7)[-1]
    ivy_challenge = challenge('ivy')
    expect(finish(ivy_challenge, gail_code), 401, "another user's code")
    results.append("one user's code does not work for another user's challenge")

    # Codes keep going to the address saved when the factor was turned on.
    sql(f"UPDATE users SET email='moved-{RUN}@example.test' WHERE tenant_id='{tenant}' AND id='{gail}'")
    moved = challenge('gail')
    expect(send(moved), 204, 'send after profile change')
    wait_codes(addresses['gail'], 8)
    assert not codes_for(f'moved-{RUN}@example.test'), 'no code to the changed address'
    results.append('codes go to the address saved when the factor was turned on, not a later profile address')

    # Browser sign-in.
    step = expect(call('POST', '/browser/login', {'username': 'ivy', 'password': passwords['ivy'], 'return_to': console}, {'Origin': ORIGIN}, True), 303, 'password step')
    assert step[2]['Location'] == '/browser/mfa'
    mfa = {'Cookie': 'identity_mfa=' + set_cookies(step[2])['identity_mfa']}
    expect(call('POST', '/browser/mfa/email', {}, mfa), 403, 'browser send without Origin')
    expect(call('POST', '/browser/mfa/email', {}, {**mfa, 'Origin': ORIGIN}), 204, 'browser send')
    code = wait_codes(addresses['ivy'], 1)[-1]
    done = expect(call('POST', '/browser/mfa', {'code': code}, {**mfa, 'Origin': ORIGIN}, True), 303, 'browser email code')
    loa2 = session_cookie(done[2])
    acr = sql(f"SELECT acr FROM user_sessions WHERE tenant_id='{tenant}' AND acr='urn:identity:loa:2' LIMIT 1")
    assert acr == 'urn:identity:loa:2', 'email code completes MFA'
    results.append('browser MFA page: same-origin send, emailed code completes sign-in at loa:2')

    # Turning the factor off needs an MFA-completed session.
    expect(call('DELETE', factor, None, {**ivy_session, 'Origin': ORIGIN}), 403, 'turn off without MFA')
    expect(call('DELETE', factor, None, {**loa2, 'Origin': ORIGIN}), 204, 'turn off with MFA')
    plain = expect(call('POST', '/v1/login', {'tenant_id': tenant, 'username': 'ivy', 'password': passwords['ivy']}), 200, 'login after turning off')[1]
    assert plain['token_type'] == 'Bearer', 'no MFA once the only factor is off'
    results.append('turning email codes off requires MFA; afterwards sign-in no longer asks for a code')

    audited = sql(f"SELECT string_agg(DISTINCT action, ',' ORDER BY action) FROM audit_events WHERE tenant_id='{tenant}' AND action LIKE 'mfa.email%'")
    assert audited == 'mfa.email_code_sent,mfa.email_disabled,mfa.email_enabled', audited
    results.append('turning on, sending and turning off are audited')

    out = ROOT_DIR / 'evidence' / 'MFA-01'
    out.mkdir(parents=True, exist_ok=True)
    (out / 'email-otp.json').write_text(json.dumps({'mail': 'Mailpit (SMTP 127.0.0.1:1025)', 'checks': results}, indent=2) + '\n')
    print('PASS: email one-time codes')


if __name__ == '__main__':
    main()
