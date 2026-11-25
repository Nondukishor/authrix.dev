#!/usr/bin/env python3
"""KERB-01: a disposable MIT KDC, validated SPNEGO tickets, and downgrade refusals.
The harness calls prepare()/cleanup(). Keytabs and passwords stay under ignored target/.
Nothing here prints a ticket, keytab, password or session token.
"""
import base64
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
KINIT = '/opt/homebrew/opt/krb5/bin/kinit'
PROBE = ROOT / 'backend' / 'target' / 'debug' / 'kerberos_probe'
REALM = 'TEST.LOCAL'
SERVICE = f'HTTP/host.docker.internal@{REALM}'
CONTAINER = None
TEST_DIR = None


def prepare():
    global CONTAINER, TEST_DIR
    if not PROBE.is_file():
        raise AssertionError('build backend/target/debug/kerberos_probe before the kerberos suite')
    TEST_DIR = ROOT / 'target' / 'kerberos-tests' / uuid.uuid4().hex
    work = TEST_DIR / 'work'
    work.mkdir(parents=True, mode=0o700)
    conf = TEST_DIR / 'krb5.conf'
    conf.write_text(
        '[libdefaults]\n default_realm = TEST.LOCAL\n dns_lookup_kdc = false\n'
        ' dns_lookup_realm = false\n rdns = false\n udp_preference_limit = 1\n'
        ' clockskew = 15\n'
        '[realms]\n TEST.LOCAL = {\n  kdc = 127.0.0.1:48088\n }\n'
    )
    master = secrets.token_urlsafe(24)
    (work / 'master').write_text(master)
    (work / 'master').chmod(0o600)
    subprocess.run(
        ['docker', 'build', '-t', 'identity-kerberos:bookworm', str(ROOT / 'scripts' / 'kerberos')],
        check=True, cwd=ROOT,
    )
    with socket.socket() as probe:
        if probe.connect_ex(('127.0.0.1', 48088)) == 0:
            raise AssertionError('127.0.0.1:48088 is already in use')
    os.environ['KRB5_CONFIG'] = str(conf)
    CONTAINER = 'identity-kerberos-' + uuid.uuid4().hex[:12]
    subprocess.run(
        ['docker', 'run', '-d', '--name', CONTAINER,
         '-p', '127.0.0.1:48088:88/tcp', '-p', '127.0.0.1:48088:88/udp',
         '-v', f'{work}:/work', '-e', 'REALM=TEST.LOCAL', 'identity-kerberos:bookworm'],
        check=True, cwd=ROOT,
    )
    deadline = time.time() + 40
    while time.time() < deadline:
        if (work / 'http.keytab').is_file() and (work / 'alice.keytab').is_file():
            try:
                ticket('alice', work / 'alice.keytab', SERVICE)
                break
            except AssertionError:
                time.sleep(0.5)
        else:
            time.sleep(0.4)
    else:
        raise AssertionError('disposable KDC did not become ready')
    image = subprocess.run(
        ['docker', 'image', 'inspect', 'identity-kerberos:bookworm', '--format', '{{.Id}}'],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    (ROOT / 'evidence' / 'KERB-01').mkdir(parents=True, exist_ok=True)
    (ROOT / 'evidence' / 'KERB-01' / 'environment.json').write_text(json.dumps({
        'kdc': 'MIT Kerberos from debian:bookworm-slim krb5-kdc, disposable container',
        'image': image,
        'client': 'Homebrew krb5 (kinit) and kerberos_probe (libgssapi SPNEGO)',
        'dns_lookups': False,
    }, indent=2) + '\n')
    return {'KRB5_CONFIG': str(conf), 'KRB5_KTNAME': 'FILE:' + str(work / 'http.keytab')}


def cleanup():
    global CONTAINER
    if CONTAINER is not None:
        subprocess.run(['docker', 'rm', '-f', CONTAINER], check=True, capture_output=True)
        CONTAINER = None


def ticket(principal, keytab, service, life=None, no_mutual=False):
    base = TEST_DIR or Path(os.environ['KRB5_CONFIG']).parent
    cc = base / f'cc-{uuid.uuid4().hex}'
    env = os.environ.copy()
    env['KRB5CCNAME'] = 'FILE:' + str(cc)
    cmd = [KINIT]
    if life:
        cmd += ['-l', life]
    cmd += ['-kt', str(keytab), f'{principal}@{REALM}']
    done = subprocess.run(cmd, env=env, capture_output=True, text=True)
    if done.returncode != 0:
        raise AssertionError('kinit failed')
    probe = [str(PROBE)]
    if no_mutual:
        probe.append('--no-mutual')
    probe.append(service)
    done = subprocess.run(probe, env=env, capture_output=True, text=True)
    if done.returncode != 0 or not done.stdout.strip():
        raise AssertionError('probe failed')
    return done.stdout.strip()


def main():
    import sys
    sys.path.insert(0, str(ROOT / 'scripts'))
    from mfa_regression import Totp, call, expect, set_cookies, sql

    admin = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}
    work = Path(os.environ['KRB5_KTNAME'].removeprefix('FILE:')).parent

    def post(path, body, status, label, headers=admin):
        return expect(call('POST', path, body, headers), status, label)[1]

    tenant = post('/v1/tenants', {'slug': 'kerb-' + uuid.uuid4().hex[:12]}, 201, 'tenant')['id']
    realm = post('/v1/realms', {'tenant_id': tenant, 'name': 'main'}, 201, 'realm')['id']
    other = post('/v1/realms', {'tenant_id': tenant, 'name': 'other'}, 201, 'other realm')['id']
    config = {'kerberos_realm': REALM, 'service_principal': SERVICE}
    post('/v1/identity-providers', {
        'realm_id': realm, 'alias': 'corp', 'protocol': 'kerberos',
        'display_name': 'Corporate directory', 'configuration': config,
    }, 201, 'provider')
    post('/v1/identity-providers', {
        'realm_id': other, 'alias': 'corp', 'protocol': 'kerberos',
        'display_name': 'Corporate directory', 'configuration': config,
    }, 201, 'other provider')
    expect(call('PATCH', f'/v1/realms/{realm}/identity-providers/corp', {'enabled': True}, admin), 204, 'enable')
    expect(call('PATCH', f'/v1/realms/{other}/identity-providers/corp', {'enabled': True}, admin), 204, 'enable other')
    alice = post('/v1/users', {'tenant_id': tenant, 'username': 'alice'}, 201, 'alice')['id']
    stranger = post('/v1/tenants', {'slug': 'kerb-x-' + uuid.uuid4().hex[:8]}, 201, 'other tenant')['id']
    expect(call('POST', '/v1/users', {'tenant_id': stranger, 'username': 'alice'}, admin), 400, 'realm-less tenant user rejected')
    post('/v1/realms', {'tenant_id': stranger, 'name': 'main'}, 201, 'foreign realm')
    foreign = post('/v1/users', {'tenant_id': stranger, 'username': 'alice'}, 201, 'foreign user')['id']

    def neg(tok, realm_id=realm, alias='corp', extra=None, authorization=None):
        body = {'realm_id': realm_id, 'alias': alias}
        if extra:
            body.update(extra)
        headers = {}
        if authorization is not None:
            headers['Authorization'] = authorization
        elif tok is not None:
            headers['Authorization'] = 'Negotiate ' + tok
        return call('POST', '/v1/login/negotiate', body, headers)

    # A valid ticket for a principal nobody linked opens nothing.
    unlinked = ticket('alice', work / 'alice.keytab', SERVICE)
    status, body, _ = neg(unlinked)
    assert status == 403 and body == 'kerberos principal is not linked', f'unlinked ticket status {status}'
    assert sql(f"SELECT count(*) FROM user_sessions WHERE user_id='{alice}'") == '0'

    expect(call('POST', '/v1/kerberos-links', {
        'realm_id': realm, 'alias': 'corp', 'user_id': foreign, 'principal': f'alice@{REALM}',
    }, admin), 404, 'no cross-tenant link')
    expect(call('POST', '/v1/kerberos-links', {
        'realm_id': realm, 'alias': 'corp', 'user_id': alice, 'principal': f'svc/host@{REALM}',
    }, admin), 400, 'service principal is not a user')
    post('/v1/kerberos-links', {
        'realm_id': realm, 'alias': 'corp', 'user_id': alice, 'principal': f'alice@{REALM}',
    }, 201, 'link')
    expect(call('POST', '/v1/kerberos-links', {
        'realm_id': realm, 'alias': 'corp', 'user_id': alice, 'principal': f'alice@{REALM}',
    }, admin), 409, 'duplicate link')

    granted = ticket('alice', work / 'alice.keytab', SERVICE)
    status, body, headers = neg(granted)
    assert status == 200 and body.get('token_type') == 'Bearer', 'linked ticket did not sign in'
    mutual = headers.get('WWW-Authenticate') or ''
    assert mutual.startswith('Negotiate ') and len(mutual) > len('Negotiate '), 'missing mutual token'
    me = expect(call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + body['access_token']}), 200, 'session')[1]
    assert me['user_id'] == alice

    # Replay of the same authenticator is refused, and the first session stays the only one.
    status, _, _ = neg(granted)
    assert status == 401, 'replayed ticket was accepted'
    assert sql(f"SELECT count(*) FROM user_sessions WHERE user_id='{alice}' AND expires_at>now()") == '1'

    # Downgrades and mismatches.
    assert neg(ticket('alice', work / 'alice.keytab', f'HTTP/wrong.example@{REALM}'))[0] == 401, 'wrong service'
    assert neg(ticket('alice', work / 'alice.keytab', SERVICE, no_mutual=True))[0] == 401, 'no mutual auth'
    service_user = neg(ticket('svc/host.docker.internal', work / 'svc.keytab', SERVICE))
    assert service_user[0] == 401, f'service account as a user status {service_user[0]}'
    ntlm = base64.b64encode(b'NTLMSSP\x00' + b'\x01' * 24).decode()
    assert neg(ntlm)[0] == 401, 'NTLM was accepted'
    assert neg(None, authorization='Basic YWxpY2U6cGFzc3dvcmQ=')[0] == 401, 'basic auth on the negotiate endpoint'
    assert neg(None, extra={'password': 'correct horse battery'})[0] == 422, 'password field on the negotiate endpoint'
    assert neg(None)[0] == 401, 'missing token must challenge rather than fall back'
    assert (neg(None)[2].get('WWW-Authenticate') or '').startswith('Negotiate')
    # The same ticket shape against another realm does not enter this tenant's session.
    assert neg(ticket('alice', work / 'alice.keytab', SERVICE), realm_id=other)[0] == 403, 'cross-realm link'

    # The negotiate page offers no password form. A ticket there sets the browser session.
    return_to = f'/realms/{realm}/console/account'
    bare = call('GET', f'/realms/{realm}/broker/corp/kerberos?return_to={return_to}')
    assert bare[0] == 401, 'browser challenge'
    assert '<form' not in bare[1] and 'type="password"' not in bare[1] and "type='password'" not in bare[1]
    assert (bare[2].get('WWW-Authenticate') or '') == 'Negotiate'
    browser = call('GET', f'/realms/{realm}/broker/corp/kerberos?return_to={return_to}', headers={
        'Authorization': 'Negotiate ' + ticket('alice', work / 'alice.keytab', SERVICE),
    })
    assert browser[0] == 303, 'browser ticket'
    jar = set_cookies(browser[2])
    account = call('GET', f'/realms/{realm}/account-api', headers={'Cookie': 'identity_session=' + jar['identity_session']})
    assert account[0] == 200 and account[1]['username'] == 'alice', 'browser session'

    # A linked user can still use a local password, on the password endpoint only.
    password = secrets.token_urlsafe(24)
    expect(call('POST', '/v1/credentials/password', {
        'tenant_id': tenant, 'user_id': alice, 'password': password,
    }, admin), 204, 'set password')
    signed = call('POST', '/v1/login', {'tenant_id': tenant, 'username': 'alice', 'password': password}, {})
    assert signed[0] == 200 and signed[1].get('token_type') == 'Bearer', 'password login'

    # Kerberos does not skip an enrolled authenticator, and the completed session keeps the factor.
    setup = expect(call('POST', '/v1/mfa/totp/setup', headers={
        'Authorization': 'Bearer ' + signed[1]['access_token'],
    }), 200, 'totp setup')[1]
    otp = Totp(setup['secret_base32'])
    expect(call('POST', '/v1/mfa/totp/confirm', {'code': otp.next_code()}, {
        'Authorization': 'Bearer ' + signed[1]['access_token'],
    }), 204, 'totp confirm')
    challenged = neg(ticket('alice', work / 'alice.keytab', SERVICE))
    assert challenged[0] == 200 and challenged[1].get('token_type') == 'MFAChallenge', 'totp bypass'
    assert call('POST', '/v1/mfa/totp/verify-login', {
        'challenge': challenged[1]['access_token'], 'code': otp.wrong_code(),
    })[0] == 401, 'wrong code'
    completed = expect(call('POST', '/v1/mfa/totp/verify-login', {
        'challenge': challenged[1]['access_token'], 'code': otp.next_code(),
    }), 200, 'totp ok')[1]
    amr = sql("SELECT amr::text FROM user_sessions ss JOIN users u ON u.id=ss.user_id "
              f"WHERE u.id='{alice}' ORDER BY ss.created_at DESC LIMIT 1")
    assert 'kerberos' in amr and 'otp' in amr and 'pwd' not in amr, 'factor was relabeled'
    assert expect(call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + completed['access_token']}), 200, 'loa2')[0] == 200

    # Disabling the provider ends those sessions and stops accepting tickets.
    expect(call('PATCH', f'/v1/realms/{realm}/identity-providers/corp', {'enabled': False}, admin), 204, 'disable')
    assert call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + completed['access_token']})[0] == 401, 'session survived disable'
    assert neg(ticket('alice', work / 'alice.keytab', SERVICE))[0] == 404, 'disabled provider still answered'

    # The acceptor clock skew is 15s and the ticket life is one minute. Holding the
    # token past both makes the authenticator and the ticket stale.
    stale = ticket('alice', work / 'alice.keytab', SERVICE, life='1m')
    expect(call('PATCH', f'/v1/realms/{realm}/identity-providers/corp', {'enabled': True}, admin), 204, 're-enable')
    time.sleep(80)
    assert neg(stale)[0] == 401, 'expired ticket was accepted'
    assert neg(ticket('alice', work / 'alice.keytab', SERVICE))[0] == 200, 'fresh ticket after expiry check'
    print('PASS: kerberos ticket validation and downgrade protections')


if __name__ == '__main__':
    main()
