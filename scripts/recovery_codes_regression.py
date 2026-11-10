#!/usr/bin/env python3
"""MFA recovery codes against a disposable API and database.

Run through `runtime_regression.py --recovery-codes`. Uses generated fixture identities only and
never prints passwords, codes, cookies or tokens.
"""
import json
import os
import re
import secrets
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mfa_regression import ORIGIN, Totp, call, expect, set_cookies, sha_hex, sql  # noqa: E402

ROOT_DIR = Path(__file__).resolve().parents[1]
ADMIN = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}
CODE = re.compile(r'^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$')


def create(path, data):
    return expect(call('POST', path, data, ADMIN), 201, 'create fixture')[1]


def main():
    results = []
    tenant = create('/v1/tenants', {'slug': 'recovery-' + uuid.uuid4().hex[:14]})['id']
    realm = create('/v1/realms', {'tenant_id': tenant, 'name': 'recovery-test'})['id']
    console = f'/realms/{realm}/console/account'
    account = f'/realms/{realm}/account-api'
    generate_path = account + '/recovery-codes'
    passwords = {}

    def make_user(name):
        user = create('/v1/users', {'tenant_id': tenant, 'username': name})['id']
        passwords[name] = secrets.token_urlsafe(32)
        expect(call('POST', '/v1/credentials/password', {'tenant_id': tenant, 'user_id': user, 'password': passwords[name]}, ADMIN), 204, 'password fixture')
        return user

    def api_login(name):
        return expect(call('POST', '/v1/login', {'tenant_id': tenant, 'username': name, 'password': passwords[name]}), 200, 'API login')[1]

    def enroll_totp(name):
        session = api_login(name)['access_token']
        bearer = {'Authorization': 'Bearer ' + session}
        setup = expect(call('POST', '/v1/mfa/totp/setup', {}, bearer), 200, 'TOTP setup')[1]
        totp = Totp(setup['secret_base32'])
        expect(call('POST', '/v1/mfa/totp/confirm', {'code': totp.next_code()}, bearer), 204, 'TOTP confirm')
        return totp

    def browser_mfa_login(name, code):
        step = expect(call('POST', '/browser/login', {'username': name, 'password': passwords[name], 'return_to': console}, {'Origin': ORIGIN}, True), 303, 'password step')
        assert step[2]['Location'] == '/browser/mfa'
        mfa = {'Cookie': 'identity_mfa=' + set_cookies(step[2])['identity_mfa'], 'Origin': ORIGIN}
        return call('POST', '/browser/mfa', {'code': code}, mfa, True)

    def api_challenge(name, code):
        challenge = api_login(name)
        assert challenge['token_type'] == 'MFAChallenge'
        return call('POST', '/v1/mfa/totp/verify-login', {'challenge': challenge['access_token'], 'code': code})

    # A user without an authenticator cannot create recovery codes.
    make_user('plain')
    plain = set_cookies(expect(call('POST', '/browser/login', {'username': 'plain', 'password': passwords['plain'], 'return_to': console}, {'Origin': ORIGIN}, True), 303, 'plain login')[2])['identity_session']
    expect(call('POST', generate_path, {}, {'Cookie': 'identity_session=' + plain, 'Origin': ORIGIN}), 409, 'no authenticator')
    results.append('recovery codes require an authenticator app')

    # Generate from an MFA-verified browser session.
    erin = make_user('erin')
    totp = enroll_totp('erin')
    done = browser_mfa_login('erin', totp.next_code())
    expect(done, 303, 'browser MFA login')
    cookie = {'Cookie': 'identity_session=' + set_cookies(done[2])['identity_session']}
    assert expect(call('GET', account, headers=cookie), 200, 'account')[1]['recovery_codes_remaining'] == 0
    expect(call('POST', generate_path, {}, cookie), 403, 'generate without Origin')
    expect(call('POST', generate_path, {}, {**cookie, 'Origin': 'https://evil.example'}), 403, 'generate from another origin')
    response = expect(call('POST', generate_path, {}, {**cookie, 'Origin': ORIGIN}), 200, 'generate codes')
    codes = response[1]['codes']
    assert len(codes) == 10 and len(set(codes)) == 10, 'ten distinct codes'
    assert all(CODE.match(code) for code in codes), 'codes are four groups of four base32 characters'
    assert response[2]['Cache-Control'] == 'no-store'
    assert expect(call('GET', account, headers=cookie), 200, 'account')[1]['recovery_codes_remaining'] == 10
    results.append('an MFA-verified session creates 10 distinct codes, same-origin only, not cached')

    # Only hashes are stored.
    stored = sql(f"SELECT encode(code_hash,'hex') FROM user_recovery_codes WHERE tenant_id='{tenant}' AND user_id='{erin}'").split()
    assert len(stored) == 10
    plain_hashes = {sha_hex(code) for code in codes} | {sha_hex(code.replace('-', '')) for code in codes}
    assert not plain_hashes & set(stored), 'stored values are domain-separated hashes, not plain SHA-256'
    results.append('only domain-separated SHA-256 hashes are stored')

    # A session that did not complete MFA cannot create codes.
    sql(f"UPDATE user_sessions SET acr='urn:identity:loa:1' WHERE tenant_id='{tenant}' AND user_id='{erin}'")
    expect(call('POST', generate_path, {}, {**cookie, 'Origin': ORIGIN}), 403, 'generate from a password-only session')
    sql(f"UPDATE user_sessions SET acr='urn:identity:loa:2' WHERE tenant_id='{tenant}' AND user_id='{erin}'")
    results.append('a session without MFA gets 403 step_up_required')

    # Each code signs in once, in any casing or spacing, at the API and browser challenges.
    expect(api_challenge('erin', codes[0].lower()), 200, 'API recovery code')
    expect(api_challenge('erin', codes[0]), 401, 'recovery code reuse')
    browser = browser_mfa_login('erin', codes[1].replace('-', ' '))
    expect(browser, 303, 'browser recovery code')
    assert 'identity_session' in set_cookies(browser[2])
    assert expect(call('GET', account, headers=cookie), 200, 'account')[1]['recovery_codes_remaining'] == 8
    used = sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant}' AND actor_id='{erin}' AND action='mfa.recovery_code_used'")
    assert used == '2', 'each use is audited'
    results.append('codes work once at API and browser MFA challenges, ignore case and separators, and are audited')

    # Wrong recovery-shaped codes count toward the challenge lockout.
    challenge = api_login('erin')['access_token']
    for attempt in range(5):
        expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': challenge, 'code': 'AAAA-AAAA-AAAA-AAAA'}), 401, f'wrong recovery code {attempt + 1}')
    expect(call('POST', '/v1/mfa/totp/verify-login', {'challenge': challenge, 'code': codes[2]}), 429, 'locked challenge')
    assert expect(call('GET', account, headers=cookie), 200, 'account')[1]['recovery_codes_remaining'] == 8, 'locked attempt spends nothing'
    results.append('wrong codes count toward the 5-attempt lockout and a locked challenge spends nothing')

    # Another user's code does not work.
    make_user('finn')
    enroll_totp('finn')
    expect(api_challenge('finn', codes[2]), 401, "another user's code")
    results.append("one user's codes do not work for another")

    # Replacing the set invalidates every earlier code.
    replaced = expect(call('POST', generate_path, {}, {**cookie, 'Origin': ORIGIN}), 200, 'replace codes')[1]['codes']
    assert not set(replaced) & set(codes)
    expect(api_challenge('erin', codes[3]), 401, 'old code after replacement')
    expect(api_challenge('erin', replaced[0]), 200, 'new code after replacement')
    generated = sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{tenant}' AND actor_id='{erin}' AND action='mfa.recovery_codes_generated'")
    assert generated == '2'
    results.append('replacing the set invalidates old codes; generation is audited')

    out = ROOT_DIR / 'evidence' / 'MFA-01'
    out.mkdir(parents=True, exist_ok=True)
    (out / 'recovery-codes.json').write_text(json.dumps({'checks': results}, indent=2) + '\n')
    print('PASS: MFA recovery codes')


if __name__ == '__main__':
    main()
