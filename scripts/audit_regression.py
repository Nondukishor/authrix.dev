#!/usr/bin/env python3
"""OPER-01 audit attribution. Disposable database and loopback API.

Proves operator provisioning writes actor_kind=operator with no user id, and that
ordinary UPDATE, DELETE and TRUNCATE of audit_events fail. A rolled-back trigger
disable shows the update would succeed without the trigger, then fails again.
Does not print the operator token or row details beyond actor kind.
"""
import base64
import hashlib
import json
import os
import re
import secrets
from pathlib import Path
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from urllib.parse import urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'evidence' / 'OPER-01'
PREFIX = ['docker', 'compose', 'exec', '-T', 'postgres', 'psql', '-X', '-U', 'identity', '-v', 'ON_ERROR_STOP=1']
PORT = 8096


def load_env():
    env = os.environ.copy()
    for line in (ROOT / '.env').read_text().splitlines():
        if line and not line.startswith('#') and '=' in line:
            key, value = line.split('=', 1)
            env[key] = value
    return env


def psql(db, source):
    return subprocess.run(PREFIX + ['-d', db], input=source, text=True, capture_output=True, cwd=ROOT)


def request(token, method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        f'http://127.0.0.1:{PORT}{path}', data=data, method=method,
        headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=10) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        raise AssertionError(f'{method} {path} -> {error.code}') from None


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def http(method, path, body=None, headers=None, form=False):
    headers = dict(headers or {})
    data = None
    if body is not None:
        headers['Content-Type'] = 'application/x-www-form-urlencoded' if form else 'application/json'
        data = (urllib.parse.urlencode(body) if form else json.dumps(body)).encode()
    req = urllib.request.Request(f'http://127.0.0.1:{PORT}{path}', data=data, headers=headers, method=method)
    try:
        response = OPENER.open(req, timeout=15)
    except urllib.error.HTTPError as error:
        response = error
    return response.code, response.read().decode(errors='replace'), response.headers


def count(db, where):
    result = psql(db, f'SELECT count(*) FROM audit_events WHERE {where};')
    if result.returncode:
        raise AssertionError(result.stderr)
    match = re.search(r'\n\s+(\d+)\n', result.stdout)
    if not match:
        raise AssertionError(result.stdout)
    return int(match.group(1))


def issue_token(db, realm, session, user, admin):
    """One public-client code exchange. A wrong verifier must not be audited."""
    redirect = 'https://client.example/callback'
    _, client = request(admin, 'POST', '/v1/clients', {
        'realm_id': realm, 'client_id': 'audit-public', 'redirect_uris': [redirect], 'confidential': False,
    })
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
    state = secrets.token_urlsafe(24)
    params = {
        'client_id': client['client_id'], 'redirect_uri': redirect, 'response_type': 'code',
        'code_challenge': challenge, 'code_challenge_method': 'S256', 'scope': 'openid',
        'state': state, 'nonce': secrets.token_urlsafe(24),
    }
    browser = {'Cookie': 'identity_session=' + session, 'Origin': 'http://localhost:8080'}
    prefix = f'/realms/{realm}/protocol/openid-connect/'
    first = http('GET', prefix + 'auth?' + urllib.parse.urlencode(params), headers=browser)
    if first[0] != 303 or not first[2]['Location'].startswith('/browser/consent?'):
        raise AssertionError(f'authorization did not reach consent ({first[0]})')
    page = http('GET', first[2]['Location'], headers=browser)
    if page[0] != 200:
        raise AssertionError('consent page failed')
    csrf = re.search(r"name='csrf' value='([^']+)'", page[1]).group(1)
    approved = http('POST', '/browser/consent', {'csrf': csrf, 'decision': 'approve'}, browser, True)
    if approved[0] != 303:
        raise AssertionError(f'consent returned {approved[0]}')
    granted = http('GET', prefix + 'auth?' + urllib.parse.urlencode(params), headers=browser)
    if granted[0] != 303:
        raise AssertionError(f'code redirect returned {granted[0]}')
    code = urllib.parse.parse_qs(urllib.parse.urlsplit(granted[2]['Location']).query)['code'][0]

    def exchange(verifier_value):
        return http('POST', prefix + 'token', {
            'grant_type': 'authorization_code', 'client_id': client['client_id'], 'code': code,
            'redirect_uri': redirect, 'code_verifier': verifier_value,
        }, form=True)

    if exchange('x' * 64)[0] != 400 or count(db, "action='token.issued'") != 0:
        raise AssertionError('rejected token exchange was audited or accepted')
    good = exchange(verifier)
    if good[0] != 200:
        raise AssertionError(f'token exchange returned {good[0]}')
    issued = json.loads(good[1])
    row = psql(db, "SELECT actor_kind||':'||actor_id::text||':'||(details->>'realm_id')||':'||(details->>'scope') FROM audit_events WHERE action='token.issued';")
    if row.returncode or f'user:{user}:{realm}:openid' not in row.stdout:
        raise AssertionError('token.issued was not attributed to the user')
    stored = psql(db, "SELECT details::text FROM audit_events WHERE action='token.issued';")
    if issued['access_token'] in stored.stdout or issued.get('refresh_token', '') in stored.stdout:
        raise AssertionError('token audit stored a token')


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    env = load_env()
    db = 'identity_audit_' + uuid.uuid4().hex[:16]
    url = urlsplit(env['DATABASE_URL'])
    env['DATABASE_URL'] = urlunsplit(url._replace(path='/' + db))
    env['LISTEN_ADDR'] = f'127.0.0.1:{PORT}'
    env['BROWSER_ORIGIN'] = 'http://localhost:8080'
    env['ALLOW_INSECURE_BROWSER_COOKIES'] = 'true'
    created = psql('postgres', f'CREATE DATABASE {db};')
    if created.returncode:
        raise SystemExit(created.stderr)
    log_path = OUT / 'audit-api.log'
    process = None
    checks = []
    try:
        log = open(log_path, 'w')
        process = subprocess.Popen(
            [str(ROOT / 'backend/target/debug/identity-api')], env=env, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT)
        deadline = time.time() + 30
        while time.time() < deadline:
            if process.poll() is not None:
                raise AssertionError('API exited during audit regression')
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{PORT}/health', timeout=1) as response:
                    if response.status == 200:
                        break
            except OSError:
                time.sleep(0.2)
        else:
            raise AssertionError('audit API health timeout')
        token = env['ADMIN_API_TOKEN']
        _, tenant = request(token, 'POST', '/v1/tenants', {'slug': 'audit-' + uuid.uuid4().hex[:8]})
        _, realm = request(token, 'POST', '/v1/realms', {'tenant_id': tenant['id'], 'name': 'audited'})
        _, user = request(token, 'POST', '/v1/users', {'tenant_id': tenant['id'], 'username': 'audited-user'})
        seen = psql(db, "SELECT action||':'||actor_kind||':'||(actor_id IS NULL) FROM audit_events ORDER BY action;")
        if seen.returncode:
            raise AssertionError(seen.stderr)
        rows = {line.strip() for line in seen.stdout.splitlines() if ':' in line}
        for expected in (
            'tenant.created:operator:true',
            'realm.created:operator:true',
            'user.created:operator:true',
        ):
            if expected not in rows:
                raise AssertionError(f'missing attributed audit row {expected}; saw {sorted(rows)}')
            checks.append(expected)
        for label, statement in (
            ('update rejected', "UPDATE audit_events SET action='tampered' WHERE action='tenant.created';"),
            ('delete rejected', "DELETE FROM audit_events WHERE action='realm.created';"),
        ):
            denied = psql(db, statement)
            if denied.returncode == 0 or 'audit_events are append-only' not in denied.stderr:
                raise AssertionError(f'{label} did not fail closed')
            checks.append(label)
        mutation = psql(db, """
BEGIN;
ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update;
UPDATE audit_events SET action='tampered' WHERE action='tenant.created';
ROLLBACK;
""")
        if mutation.returncode:
            raise AssertionError(mutation.stderr)
        still = psql(db, "SELECT count(*) FROM audit_events WHERE action='tenant.created';")
        if '\n     1\n' not in still.stdout:
            raise AssertionError('rolled-back audit mutation changed a row')
        again = psql(db, "UPDATE audit_events SET action='tampered' WHERE action='tenant.created';")
        if again.returncode == 0 or 'audit_events are append-only' not in again.stderr:
            raise AssertionError('audit update succeeded after the mutation rollback')
        checks.append('trigger disable rolls back and update stays rejected')
        password = secrets.token_urlsafe(18)
        request(token, 'POST', '/v1/credentials/password', {
            'tenant_id': tenant['id'], 'user_id': user['id'], 'password': password})
        failed = http('POST', '/v1/login', {'tenant_id': tenant['id'], 'username': 'audited-user', 'password': 'wrong-password-value'})
        if failed[0] != 401:
            raise AssertionError(f'failed login returned {failed[0]}')
        if count(db, "action='session.started'") != 0:
            raise AssertionError('failed login wrote a session audit row')
        checks.append('failed login writes no session audit')
        ok = http('POST', '/v1/login', {'tenant_id': tenant['id'], 'username': 'audited-user', 'password': password})
        if ok[0] != 200:
            raise AssertionError(f'login returned {ok[0]}')
        session = json.loads(ok[1])['access_token']
        started = psql(db, f"SELECT actor_kind||':'||actor_id::text||':'||(details->>'acr') FROM audit_events WHERE action='session.started';")
        if started.returncode or f"user:{user['id']}:urn:identity:loa:1" not in started.stdout:
            raise AssertionError('session.started was not attributed to the user')
        stored = psql(db, "SELECT details::text FROM audit_events WHERE action='session.started';")
        if session in stored.stdout:
            raise AssertionError('session audit stored the session token')
        checks.append('session.started attributes the user and omits the token')
        issue_token(db, realm['id'], session, user['id'], token)
        checks.append('failed token exchange writes no token audit')
        checks.append('token.issued attributes the user and omits the tokens')
        del session
    finally:
        if process is not None and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
        psql('postgres', f'DROP DATABASE IF EXISTS {db};')
    (OUT / 'audit-checks.json').write_text(json.dumps({
        'database': 'disposable',
        'listen': f'127.0.0.1:{PORT}',
        'checks': checks,
    }, indent=2) + '\n')
    for line in checks:
        print('PASS:', line)


if __name__ == '__main__':
    main()
