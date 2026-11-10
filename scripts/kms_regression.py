#!/usr/bin/env python3
"""Disposable OpenBao unwrap and retention exercise. Secrets stay out of evidence."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import ssl
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'evidence' / 'OPER-01'
SQL = ['docker', 'compose', 'exec', '-T', 'postgres', 'psql', '-X', '-U', 'identity', '-v', 'ON_ERROR_STOP=1', '-At']
CHECKS = []


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


def call(port, method, path, body=None, headers=None, form=False):
    h = dict(headers or {})
    if body is not None:
        h['Content-Type'] = 'application/x-www-form-urlencoded' if form else 'application/json'
        body = (urllib.parse.urlencode(body) if form else json.dumps(body)).encode()
    request = urllib.request.Request(f'http://127.0.0.1:{port}' + path, data=body, headers=h, method=method)
    try:
        response = HTTP.open(request, timeout=10)
    except urllib.error.HTTPError as error:
        response = error
    raw = response.read().decode()
    try:
        value = json.loads(raw)
    except ValueError:
        value = raw
    return response.status, value, response.headers


def expect(response, status, label):
    CHECKS.append(dict(check=label, expected_status=status, actual_status=response[0], passed=response[0] == status))
    assert response[0] == status, label
    return response


def sql(db, source):
    result = subprocess.run(SQL + ['-d', db], input=source, text=True, capture_output=True, cwd=ROOT)
    assert result.returncode == 0, 'isolated database command failed'
    return result.stdout.strip()


def write_private(path, text):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as handle:
        handle.write(text)


def bao_request(address, context, token, method, path, body=None, expected_status=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(
        f'{address}/v1/{path}',
        data=data,
        headers={'X-Vault-Token': token, 'Content-Type': 'application/json'},
        method=method,
    )
    try:
        response = urllib.request.build_opener(NoRedirect, urllib.request.HTTPSHandler(context=context)).open(request, timeout=5)
    except urllib.error.HTTPError as error:
        response = error
    raw = response.read().decode()
    parsed = json.loads(raw) if raw else {}
    assert (response.status == expected_status if expected_status is not None else 200 <= response.status < 300), path
    return parsed


def decrypt(key, blob):
    return AESGCM(key).decrypt(blob[:12], blob[12:], None)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--tls', action='store_true', help='Use OpenBao TLS development mode')
    tls = parser.parse_args().tls
    OUT.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    for line in (ROOT / '.env').read_text().splitlines():
        if line and not line.startswith('#') and '=' in line:
            key, value = line.split('=', 1)
            env[key] = value
    env.update(BROWSER_ORIGIN='http://localhost:8080', ALLOW_INSECURE_BROWSER_COOKIES='true')
    for secret_name in ('OIDC_KEY_ENCRYPTION_KEY_HEX', 'MFA_ENCRYPTION_KEY_HEX'):
        env.pop(secret_name, None)
    base = urllib.parse.urlsplit(env['DATABASE_URL'])
    db = 'identity_kms_' + uuid.uuid4().hex[:16]
    work = ROOT / 'target' / 'operations'
    work.mkdir(parents=True, exist_ok=True)
    token_path = work / (uuid.uuid4().hex + '.token')
    container_env = work / (uuid.uuid4().hex + ".env")
    wrapped_path = work / (uuid.uuid4().hex + '.json')
    loose_path = work / (uuid.uuid4().hex + '.loose')
    bad_path = work / (uuid.uuid4().hex + '.bad.json')
    ca_path = work / (uuid.uuid4().hex + '.pem')
    bao_port = 18200
    address = f'{"https" if tls else "http"}://127.0.0.1:{bao_port}'
    context = None

    def bao(token, method, path, body=None, expected_status=None):
        return bao_request(address, context, token, method, path, body, expected_status)

    api_port = 8091
    container = 'identity-openbao-' + uuid.uuid4().hex[:8]
    token = secrets.token_hex(32)
    oidc_key = secrets.token_bytes(32)
    mfa_key = secrets.token_bytes(32)
    processes = []
    logs = []
    log_path = OUT / 'kms-api.log'

    def child(extra, path):
        private = env.copy()
        private.update(
            LISTEN_ADDR=f'127.0.0.1:{api_port}',
            DATABASE_URL=urllib.parse.urlunsplit(base._replace(path='/' + db)),
            IDENTITY_KEY_BACKEND='openbao',
            OPENBAO_ADDR=address,
            ALLOW_INSECURE_OPENBAO_LOOPBACK='false' if tls else 'true',
            OPENBAO_TOKEN_FILE=str(token_path),
            OPENBAO_WRAPPED_KEYS_FILE=str(wrapped_path),
        )
        if tls:
            private["OPENBAO_CA_FILE"] = str(ca_path)
        for name, value in extra.items():
            if value is None:
                private.pop(name, None)
            else:
                private[name] = value
        handle = path.open('a')
        logs.append(handle)
        proc = subprocess.Popen(
            [str(ROOT / 'backend/target/debug/identity-api')],
            env=private,
            cwd=ROOT,
            stdout=handle,
            stderr=subprocess.STDOUT,
        )
        processes.append(proc)
        return proc

    def expect_down(extra, label, output):
        proc = child(extra, output)
        for _ in range(150):
            if proc.poll() is not None:
                break
            time.sleep(0.1)
        else:
            proc.kill()
            raise AssertionError(label + ' stayed up')
        CHECKS.append(dict(check=label, exit_code=proc.returncode, passed=proc.returncode not in (0, None)))
        assert proc.returncode not in (0, None), label

    def expect_up(extra=None):
        proc = child(extra or {}, log_path)
        for _ in range(100):
            assert proc.poll() is None, 'OpenBao-backed API exited'
            try:
                if call(api_port, 'GET', '/health')[0] == 200:
                    return proc
            except (OSError, TimeoutError):
                pass
            time.sleep(0.2)
        raise AssertionError('OpenBao-backed API health timeout')

    created_database = False
    try:
        sql('postgres', f'CREATE DATABASE {db};')
        created_database = True
        write_private(container_env, 'BAO_DEV_ROOT_TOKEN_ID=' + token + '\n')
        subprocess.run(
            [
                'docker', 'run', '-d', '--name', container,
                '-p', f'127.0.0.1:{bao_port}:8200',
                '--env-file', str(container_env),
                '-e', 'BAO_DEV_LISTEN_ADDRESS=0.0.0.0:8200',
                'quay.io/openbao/openbao:2.7.2',
                'server', *(['-dev-tls', '-dev-tls-cert-dir=/tmp'] if tls else ['-dev']),
            ],
            check=True, cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
        )
        if tls:
            for _ in range(100):
                for filename in ('bao-ca.pem', 'vault-ca.pem'):
                    copied = subprocess.run(
                        ['docker', 'cp', f'{container}:/tmp/{filename}', str(ca_path)],
                        cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    )
                    if copied.returncode == 0:
                        break
                if copied.returncode == 0:
                    break
                time.sleep(0.2)
            else:
                raise AssertionError('OpenBao TLS CA was not generated')
            context = ssl.create_default_context(cafile=str(ca_path))
        for _ in range(100):
            try:
                bao(token, 'GET', 'sys/health')
                break
            except (OSError, TimeoutError, AssertionError, urllib.error.URLError):
                time.sleep(0.2)
        else:
            raise AssertionError('OpenBao health timeout')
        bao(token, 'POST', 'sys/mounts/transit', {'type': 'transit'})
        bao(token, 'POST', 'transit/keys/identity-roots', {'type': 'aes256-gcm96'})

        def wrap(raw):
            cipher = bao(token, 'POST', 'transit/encrypt/identity-roots', {
                'plaintext': base64.b64encode(raw).decode(),
            })['data']['ciphertext']
            assert cipher.startswith(('vault:v', 'bao:v'))
            return cipher

        wrapped = {'version': 1, 'oidc_ciphertext': wrap(oidc_key), 'mfa_ciphertext': wrap(mfa_key)}
        write_private(wrapped_path, json.dumps(wrapped))
        bao(token, 'PUT', 'sys/policies/acl/identity-unwrap', {
            'policy': 'path "transit/decrypt/identity-roots" { capabilities = ["update"] }',
        })
        service_token = bao(token, 'POST', 'auth/token/create', {
            'policies': ['identity-unwrap'], 'no_default_policy': True, 'ttl': '15m',
        })['auth']['client_token']
        write_private(token_path, service_token + '\n')
        bao(service_token, 'POST', 'transit/keys/identity-roots/rotate', {}, expected_status=403)
        CHECKS.append(dict(check='API token cannot rotate the Transit key', passed=True))
        write_private(loose_path, token + '\n')
        os.chmod(loose_path, 0o644)
        bad = dict(wrapped)
        bad['oidc_ciphertext'] = wrapped['oidc_ciphertext'][:-4] + 'AAAA'
        write_private(bad_path, json.dumps(bad))
        negative = OUT / 'kms-negative.log'
        expect_down({'OIDC_KEY_ENCRYPTION_KEY_HEX': '11' * 32}, 'env root rejected beside OpenBao', negative)
        expect_down({'OPENBAO_TOKEN_FILE': str(loose_path)}, 'group-readable token file rejected', negative)
        expect_down(
            {'OPENBAO_ADDR': 'http://203.0.113.10:8200'},
            'non-loopback OpenBao URL rejected',
            negative,
        )
        expect_down(
            {'OPENBAO_ADDR': f'http://127.0.0.1:{bao_port}', 'ALLOW_INSECURE_OPENBAO_LOOPBACK': 'false'},
            'plaintext OpenBao URL rejected without the loopback flag',
            negative,
        )
        expect_down({'OPENBAO_WRAPPED_KEYS_FILE': str(bad_path)}, 'tampered ciphertext rejected', negative)
        if tls:
            expect_down({'OPENBAO_CA_FILE': None}, 'untrusted OpenBao certificate rejects startup', negative)
        proc = expect_up()
        if tls:
            CHECKS.append(dict(check='trusted HTTPS OpenBao endpoint starts API', passed=True))
        admin = {'Authorization': 'Bearer ' + env['ADMIN_API_TOKEN']}
        tenant = expect(call(api_port, 'POST', '/v1/tenants', {'slug': 'kms-' + uuid.uuid4().hex[:10]}, admin), 201, 'tenant')[1]['id']
        realm = expect(call(api_port, 'POST', '/v1/realms', {'tenant_id': tenant, 'name': 'kms'}, admin), 201, 'realm')[1]['id']
        user = expect(call(api_port, 'POST', '/v1/users', {'tenant_id': tenant, 'username': 'kms-user'}, admin), 201, 'user')[1]['id']
        password = secrets.token_urlsafe(24)
        expect(call(api_port, 'POST', '/v1/credentials/password', {
            'tenant_id': tenant, 'user_id': user, 'password': password,
        }, admin), 204, 'credential')
        client = expect(call(api_port, 'POST', '/v1/clients', {
            'realm_id': realm, 'client_id': 'kms-client', 'redirect_uris': ['https://client.example/callback'],
        }, admin), 201, 'client')[1]
        seed = bytes.fromhex(sql(db, f"SELECT encode(encrypted_seed,'hex') FROM realm_signing_keys WHERE realm_id='{realm}' AND state='active' AND algorithm='RS256'"))
        decrypt(oidc_key, seed)
        CHECKS.append(dict(check='unwrapped OIDC root decrypts the stored signing seed', passed=True))
        session = expect(call(api_port, 'POST', '/v1/login', {
            'tenant_id': tenant, 'username': 'kms-user', 'password': password,
        }), 200, 'login')[1]['access_token']
        prefix = f'/realms/{realm}/protocol/openid-connect/'
        def issue(browser_session):
            browser = {'Cookie': 'identity_session=' + browser_session, 'Origin': 'http://localhost:8080'}
            verifier = secrets.token_urlsafe(48)
            challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
            query = urllib.parse.urlencode(dict(
                client_id=client['client_id'], redirect_uri='https://client.example/callback', response_type='code',
                scope='openid', state=secrets.token_urlsafe(20), nonce=secrets.token_urlsafe(20),
                code_challenge=challenge, code_challenge_method='S256',
            ))
            started = expect(call(api_port, 'GET', prefix + 'auth?' + query, headers=browser), 303, 'authorize')
            location = started[2]['Location']
            if location.startswith('/browser/consent?'):
                page = expect(call(api_port, 'GET', location, headers=browser), 200, 'consent')
                csrf = re.search("name='csrf' value='([^']+)'", page[1]).group(1)
                expect(call(api_port, 'POST', '/browser/consent', {'csrf': csrf, 'decision': 'approve'}, browser, True), 303, 'approve')
                started = expect(call(api_port, 'GET', prefix + 'auth?' + query, headers=browser), 303, 'code')
                location = started[2]['Location']
            code = urllib.parse.parse_qs(urllib.parse.urlsplit(location).query)['code'][0]
            issued = expect(call(api_port, 'POST', prefix + 'token', {
                'grant_type': 'authorization_code', 'client_id': client['client_id'], 'code': code,
                'code_verifier': verifier, 'redirect_uri': 'https://client.example/callback',
            }, form=True), 200, 'signed token')[1]
            import jwt
            keys = expect(call(api_port, 'GET', prefix + 'certs'), 200, 'jwks')[1]['keys']
            key = jwt.PyJWK.from_dict(next(item for item in keys if item['kid'] == jwt.get_unverified_header(issued['id_token'])['kid'])).key
            claims = jwt.decode(
                issued['id_token'], key, algorithms=['RS256'],
                issuer=env['OIDC_ISSUER_BASE'] + '/realms/' + realm, audience=client['client_id'],
            )
            assert claims['sub'] == user
            return issued

        issued = issue(session)
        sys_path = str(ROOT / 'scripts')
        import sys
        import jwt
        sys.path.insert(0, sys_path)
        from mfa_regression import Totp
        setup = expect(call(api_port, 'POST', '/v1/mfa/totp/setup', {}, {
            'Authorization': 'Bearer ' + session,
        }), 200, 'totp setup')[1]['secret_base32']
        totp = Totp(setup)
        expect(call(api_port, 'POST', '/v1/mfa/totp/confirm', {'code': totp.next_code()}, {
            'Authorization': 'Bearer ' + session,
        }), 204, 'totp confirm')
        sealed = bytes.fromhex(sql(db, f"SELECT encode(seed_encrypted,'hex') FROM user_totp WHERE user_id='{user}'"))
        decrypt(mfa_key, sealed)
        CHECKS.append(dict(check='unwrapped MFA root decrypts the stored TOTP seed', passed=True))
        proc.terminate()
        proc.wait(timeout=10)
        bao(token, 'POST', 'transit/keys/identity-roots/rotate', {})
        rotated = dict(wrapped)
        for field in ('oidc_ciphertext', 'mfa_ciphertext'):
            rotated[field] = bao(token, 'POST', 'transit/rewrap/identity-roots', {
                'ciphertext': wrapped[field],
            })['data']['ciphertext']
            assert rotated[field].split(':')[1] == 'v2'
        bao(token, 'POST', 'transit/keys/identity-roots/config', {'min_decryption_version': 2})
        expect_down({}, 'retired wrapping version fails API startup', negative)
        write_private(wrapped_path, json.dumps(rotated))
        proc = expect_up()
        CHECKS.append(dict(check='API restarts using rewrapped roots after key rotation', passed=True))
        challenged = expect(call(api_port, 'POST', '/v1/login', {
            'tenant_id': tenant, 'username': 'kms-user', 'password': password,
        }), 200, 'login after restart')[1]
        assert challenged['token_type'] == 'MFAChallenge'
        finished = expect(call(api_port, 'POST', '/v1/mfa/totp/verify-login', {
            'challenge': challenged['access_token'], 'code': totp.next_code(),
        }), 200, 'totp after restart')[1]
        assert finished['token_type'] == 'Bearer'
        reissued = issue(finished['access_token'])
        assert jwt.get_unverified_header(reissued['id_token'])['kid'] == jwt.get_unverified_header(issued['id_token'])['kid']
        CHECKS.append(dict(check='same realm signing key works after Transit rotation', passed=True))
        fresh = secrets.token_bytes(32)
        old = secrets.token_bytes(32)
        margin = secrets.token_bytes(32)
        def replay(name, when):
            sql(db, "INSERT INTO oauth_dpop_replays(realm_id,jkt,jti_hash,expires_at) VALUES "
                f"('{realm}','{name}',decode('{name.encode().hex()}','hex'), {when})")
        replay(fresh.hex(), "now() + interval '10 minutes'")
        replay(old.hex(), "now() - interval '5 minutes'")
        replay(margin.hex(), "now() - interval '30 seconds'")
        sql(db, "INSERT INTO oauth_pushed_requests(request_hash,realm_id,client_pk,parameters,expires_at) VALUES "
            f"(decode('{secrets.token_hex(32)}','hex'),'{realm}','{client['id']}','{{}}', now() - interval '5 minutes')")
        expect(call(api_port, 'POST', '/v1/ops/retention'), 401, 'retention requires operator')
        expect(call(api_port, 'POST', '/v1/ops/retention', headers={
            'Authorization': 'Bearer ' + finished['access_token'],
        }), 401, 'user cannot run retention')
        removed = expect(call(api_port, 'POST', '/v1/ops/retention', {}, admin), 200, 'retention')[1]['removed']
        assert removed >= 2
        left = set(sql(db, f"SELECT jkt FROM oauth_dpop_replays WHERE realm_id='{realm}'").split())
        assert fresh.hex() in left and margin.hex() in left and old.hex() not in left
        assert sql(db, f"SELECT count(*) FROM oauth_pushed_requests WHERE realm_id='{realm}'") == '0'
        CHECKS.append(dict(check='retention keeps the safety margin and deletes older protocol rows', passed=True))
        proc.terminate()
        proc.wait(timeout=10)
        text = log_path.read_text()
        forbidden = [password, session, issued['access_token'], issued['id_token'], reissued['access_token'], reissued['id_token'], token, service_token, oidc_key.hex(), mfa_key.hex(), env['ADMIN_API_TOKEN'], setup]
        assert all(item not in text for item in forbidden), 'secret appeared in API log'
        print('PASS: OpenBao unwraps both roots, tamper and exposure attempts fail closed, and retention keeps its margin')
    finally:
        for proc in processes:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=10)
        for handle in logs:
            handle.close()
        subprocess.run(['docker', 'rm', '-f', container], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for path in (token_path, wrapped_path, loose_path, bad_path, container_env, ca_path):
            path.unlink(missing_ok=True)
        if created_database:
            sql('postgres', f'DROP DATABASE {db};')
        (OUT / 'kms-checks.json').write_text(json.dumps(CHECKS, indent=2) + '\n')


if __name__ == '__main__':
    main()
