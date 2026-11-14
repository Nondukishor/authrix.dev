#!/usr/bin/env python3
"""Client scopes, mappers, role mappings and consent, checked on a signed ID token.
Tokens are not printed. The address used here is synthetic.
"""
import base64
import hashlib
import os
import re
import secrets
import sys
import urllib.parse
import uuid

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'scripts'))
from mfa_regression import call, expect, sql  # noqa: E402
import jwt  # noqa: E402
# runtime_regression.py exports the origin it configured for the disposable API.
BROWSER_ORIGIN = os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')

ADMIN = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}


def post(path, body, status, label, headers=None):
    return expect(call('POST', path, body, headers or ADMIN), status, label)[1]


def signed_claims(token, jwks, issuer, audience):
    header = jwt.get_unverified_header(token)
    matches = [key for key in jwks['keys'] if key.get('kid') == header.get('kid')]
    assert len(matches) == 1 and header.get('alg') == 'RS256', 'signed claims rejected'
    key = jwt.PyJWK.from_dict(matches[0]).key
    try:
        return jwt.decode(token, key, algorithms=['RS256'], issuer=issuer, audience=audience)
    except jwt.PyJWTError:
        raise AssertionError('signed claims rejected') from None


def main():
    tenant = post('/v1/tenants', {'slug': 'clients-' + uuid.uuid4().hex[:12]}, 201, 'tenant')['id']
    realm = post('/v1/realms', {'tenant_id': tenant, 'name': 'apps'}, 201, 'realm')['id']
    other = post('/v1/realms', {'tenant_id': tenant, 'name': 'other'}, 201, 'other realm')['id']
    foreign = post('/v1/tenants', {'slug': 'clients-x-' + uuid.uuid4().hex[:8]}, 201, 'foreign')['id']
    post('/v1/realms', {'tenant_id': foreign, 'name': 'apps'}, 201, 'foreign realm')
    user = post('/v1/users', {'tenant_id': tenant, 'username': 'ada'}, 201, 'user')['id']
    password = secrets.token_urlsafe(24)
    expect(call('POST', '/v1/credentials/password', {
        'tenant_id': tenant, 'user_id': user, 'password': password,
    }, ADMIN), 204, 'password')
    expect(call('PUT', f'/v1/tenants/{tenant}/users/{user}/profile', {
        'email': 'ada@example.test', 'first_name': 'Ada', 'last_name': 'Lovelace',
    }, ADMIN), 204, 'profile')
    sql(f"UPDATE users SET email_verified=true WHERE tenant_id='{tenant}' AND id='{user}'")
    org = post('/v1/organizations', {'tenant_id': tenant, 'name': 'root'}, 201, 'org')['id']
    expect(call('POST', '/v1/memberships', {
        'tenant_id': tenant, 'user_id': user, 'organization_id': org,
    }, ADMIN), 201, 'membership')

    def role(name):
        return post('/v1/roles', {'tenant_id': tenant, 'name': name, 'permissions': ['docs:read']}, 201, name)['id']

    viewer, editor, parent, mail, admin_role = (role(n) for n in (
        'viewer', 'editor', 'parent-role', 'mail-reader', 'admin-role'))
    expect(call('POST', '/v1/role-composites', {
        'tenant_id': tenant, 'role_id': parent, 'child_role_id': editor,
    }, ADMIN), 201, 'composite')
    for rid in (viewer, parent, admin_role):
        expect(call('POST', '/v1/role-assignments', {
            'tenant_id': tenant, 'user_id': user, 'role_id': rid,
            'organization_id': org, 'scope': 'local',
        }, ADMIN), 201, 'assign')
    foreign_role = post('/v1/roles', {
        'tenant_id': foreign, 'name': 'viewer', 'permissions': ['docs:read'],
    }, 201, 'foreign role')['id']

    redirect = 'https://app.example/callback'
    client = post('/v1/clients', {
        'realm_id': realm, 'client_id': 'app', 'redirect_uris': [redirect],
    }, 201, 'client')
    plain = post('/v1/clients', {
        'realm_id': realm, 'client_id': 'legacy', 'redirect_uris': [redirect],
    }, 201, 'legacy client')
    expect(call('POST', f'/v1/realms/{realm}/client-scopes', {'name': 'Email'}, ADMIN), 400, 'scope name')
    expect(call('POST', f'/v1/realms/{realm}/client-scopes', {'name': 'email'}, {}), 401, 'no admin')

    # Every realm ships the built-in `openid` and `account` scopes (KC-ACCOUNT-V3).
    builtin = expect(call('GET', f'/v1/realms/{realm}/client-scopes', None, ADMIN), 200, 'list scopes')[1]
    assert {'openid', 'account'} <= {x['name'] for x in builtin}, builtin
    expect(call('GET', f'/v1/realms/{realm}/client-scopes', None, {}), 401, 'list scopes needs admin')
    expect(call('POST', f'/v1/realms/{realm}/client-scopes', {'name': 'openid'}, ADMIN), 409, 'duplicate scope')

    def scope(name, realm_id=realm):
        listed = expect(call('GET', f'/v1/realms/{realm_id}/client-scopes', None, ADMIN), 200, 'list scopes')[1]
        found = [x['id'] for x in listed if x['name'] == name]
        return found[0] if found else post(f'/v1/realms/{realm_id}/client-scopes', {'name': name}, 201, name)['id']

    openid, profile, email, roles = (scope(n) for n in ('openid', 'profile', 'email', 'roles'))
    other_email = scope('email', other)
    expect(call('POST', f'/v1/realms/{realm}/client-scopes/{email}/mappers', {
        'name': 'email', 'mapper_type': 'user_property',
        'config': {'claim': 'sub', 'property': 'email', 'id_token': True, 'userinfo': True},
    }, ADMIN), 400, 'reserved claim')
    expect(call('POST', f'/v1/realms/{realm}/client-scopes/{email}/mappers', {
        'name': 'email', 'mapper_type': 'user_property',
        'config': {'claim': 'email', 'property': 'email', 'id_token': True, 'userinfo': True, 'script': '1'},
    }, ADMIN), 400, 'extra mapper field')
    post(f'/v1/realms/{realm}/client-scopes/{email}/mappers', {
        'name': 'email', 'mapper_type': 'user_property',
        'config': {'claim': 'email', 'property': 'email', 'id_token': True, 'userinfo': True},
    }, 201, 'email mapper')
    post(f'/v1/realms/{realm}/client-scopes/{email}/mappers', {
        'name': 'verified', 'mapper_type': 'user_property',
        'config': {'claim': 'email_verified', 'property': 'email_verified', 'id_token': True, 'userinfo': True},
    }, 201, 'verified mapper')
    post(f'/v1/realms/{realm}/client-scopes/{profile}/mappers', {
        'name': 'given', 'mapper_type': 'user_property',
        'config': {'claim': 'given_name', 'property': 'given_name', 'id_token': True, 'userinfo': True},
    }, 201, 'given mapper')
    post(f'/v1/realms/{realm}/client-scopes/{roles}/mappers', {
        'name': 'roles', 'mapper_type': 'realm_roles',
        'config': {'claim': 'roles', 'id_token': True, 'userinfo': False},
    }, 201, 'roles mapper')
    expect(call('POST', f'/v1/realms/{realm}/client-scopes/{openid}/policies', {
        'role_id': mail,
    }, ADMIN), 400, 'openid policy')
    post(f'/v1/realms/{realm}/client-scopes/{email}/policies', {'role_id': mail}, 201, 'email policy')
    expect(call('POST', f'/v1/realms/{realm}/client-scopes/{email}/policies', {
        'role_id': foreign_role,
    }, ADMIN), 404, 'foreign policy role')
    for sid, kind in ((openid, 'default'), (profile, 'default'), (email, 'optional'), (roles, 'optional')):
        post(f'/v1/realms/{realm}/clients/{client["id"]}/scopes', {
            'scope_id': sid, 'kind': kind,
        }, 201, 'assign ' + kind)
    expect(call('POST', f'/v1/realms/{realm}/clients/{client["id"]}/scopes', {
        'scope_id': other_email, 'kind': 'optional',
    }, ADMIN), 404, 'other realm scope')
    for rid in (viewer, editor):
        post(f'/v1/realms/{realm}/clients/{client["id"]}/role-mappings', {'role_id': rid}, 201, 'map')
    expect(call('POST', f'/v1/realms/{realm}/clients/{client["id"]}/role-mappings', {
        'role_id': foreign_role,
    }, ADMIN), 404, 'foreign role mapping')

    discovery = expect(call('GET', f'/realms/{realm}/.well-known/openid-configuration'), 200, 'discovery')[1]
    assert discovery['scopes_supported'] == ['account', 'email', 'openid', 'profile', 'roles'], 'discovery scopes'
    assert 'email' in discovery['claims_supported'] and 'given_name' in discovery['claims_supported']
    issuer = os.environ['OIDC_ISSUER_BASE'] + '/realms/' + realm
    jwks = expect(call('GET', f'/realms/{realm}/protocol/openid-connect/certs'), 200, 'jwks')[1]

    login = expect(call('POST', '/v1/login', {
        'tenant_id': tenant, 'username': 'ada', 'password': password,
    }), 200, 'login')[1]
    browser = {'Cookie': 'identity_session=' + login['access_token'], 'Origin': BROWSER_ORIGIN}
    prefix = f'/realms/{realm}/protocol/openid-connect/'

    def authorize(client_id, scope):
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        params = {
            'client_id': client_id, 'redirect_uri': redirect, 'response_type': 'code',
            'code_challenge': challenge, 'code_challenge_method': 'S256', 'scope': scope,
            'state': secrets.token_urlsafe(24), 'nonce': secrets.token_urlsafe(18),
        }
        response = call('GET', prefix + 'auth?' + urllib.parse.urlencode(params), headers=browser)
        return response, verifier

    expect(authorize('legacy', 'email')[0], 400, 'legacy client rejects email')
    expect(authorize('app', 'openid calendar')[0], 400, 'unassigned scope')
    expect(authorize('app', 'openid openid')[0], 400, 'duplicate scope')

    first, verifier = authorize('app', 'openid email roles')
    assert first[0] == 303 and first[2]['Location'].startswith('/browser/consent?'), 'consent required'
    page = expect(call('GET', first[2]['Location'], headers=browser), 200, 'consent page')[1]
    assert 'openid profile roles' in page and 'email' not in page.split('Requested scope: ', 1)[1], 'policy hid email'
    csrf = re.search("name='csrf' value='([^']+)'", page).group(1)
    expect(call('POST', '/browser/consent', {'csrf': csrf, 'decision': 'approve'}, browser, True), 303, 'approve')
    granted, verifier = authorize('app', 'openid email roles')
    assert granted[0] == 303 and 'code=' in granted[2]['Location'], 'code after consent'
    code = urllib.parse.parse_qs(urllib.parse.urlsplit(granted[2]['Location']).query)['code'][0]
    token = expect(call('POST', prefix + 'token', {
        'grant_type': 'authorization_code', 'client_id': 'app', 'code': code,
        'redirect_uri': redirect, 'code_verifier': verifier,
    }, form=True), 200, 'token')[1]
    claims = signed_claims(token['id_token'], jwks, issuer, 'app')
    assert claims['given_name'] == 'Ada', 'profile claim'
    assert claims.get('roles') == ['editor', 'viewer'], 'mapped roles only'
    assert 'email' not in claims and 'admin-role' not in claims.get('roles', []), 'policy and unmapped role'
    info = expect(call('GET', prefix + 'userinfo', headers={
        'Authorization': 'Bearer ' + token['access_token'],
    }), 200, 'userinfo')[1]
    assert info['given_name'] == 'Ada' and 'email' not in info and 'roles' not in info, 'userinfo follows the grant'

    expect(call('POST', '/v1/role-assignments', {
        'tenant_id': tenant, 'user_id': user, 'role_id': mail,
        'organization_id': org, 'scope': 'local',
    }, ADMIN), 201, 'grant mail')
    wider, verifier = authorize('app', 'openid email roles')
    assert wider[0] == 303 and wider[2]['Location'].startswith('/browser/consent?'), 'email still needs consent'
    page = expect(call('GET', wider[2]['Location'], headers=browser), 200, 'email consent')[1]
    assert 'email' in page.split('Requested scope: ', 1)[1]
    csrf = re.search("name='csrf' value='([^']+)'", page).group(1)
    expect(call('POST', '/browser/consent', {'csrf': csrf, 'decision': 'approve'}, browser, True), 303, 'approve email')
    wider, verifier = authorize('app', 'openid email roles')
    code = urllib.parse.parse_qs(urllib.parse.urlsplit(wider[2]['Location']).query)['code'][0]
    wide = expect(call('POST', prefix + 'token', {
        'grant_type': 'authorization_code', 'client_id': 'app', 'code': code,
        'redirect_uri': redirect, 'code_verifier': verifier,
    }, form=True), 200, 'wide token')[1]
    wide_claims = signed_claims(wide['id_token'], jwks, issuer, 'app')
    assert wide_claims['email'] == 'ada@example.test' and wide_claims['email_verified'] is True
    assert wide_claims['roles'] == ['editor', 'viewer'], 'mail-reader is not mapped into the token'
    wide_info = expect(call('GET', prefix + 'userinfo', headers={
        'Authorization': 'Bearer ' + wide['access_token'],
    }), 200, 'wide userinfo')[1]
    assert wide_info['email'] == 'ada@example.test' and wide_info['email_verified'] is True

    narrow, verifier = authorize('app', 'openid')
    assert narrow[0] == 303 and 'code=' in narrow[2]['Location'], 'defaults already consented'
    code = urllib.parse.parse_qs(urllib.parse.urlsplit(narrow[2]['Location']).query)['code'][0]
    narrow_token = expect(call('POST', prefix + 'token', {
        'grant_type': 'authorization_code', 'client_id': 'app', 'code': code,
        'redirect_uri': redirect, 'code_verifier': verifier,
    }, form=True), 200, 'narrow token')[1]
    narrow_claims = signed_claims(narrow_token['id_token'], jwks, issuer, 'app')
    assert narrow_claims['given_name'] == 'Ada'
    assert 'email' not in narrow_claims and 'roles' not in narrow_claims, 'optional scope stayed out'
    assert narrow_token['scope'] == 'openid profile', 'granted scope is the consented set'
    narrow_info = expect(call('GET', prefix + 'userinfo', headers={
        'Authorization': 'Bearer ' + narrow_token['access_token'],
    }), 200, 'narrow userinfo')[1]
    assert 'email' not in narrow_info, 'userinfo omitted the ungranted scope'

    sql("DELETE FROM role_assignments WHERE tenant_id='{0}' AND user_id='{1}' AND role_id='{2}'".format(
        tenant, user, mail))
    revoked = expect(call('GET', prefix + 'userinfo', headers={
        'Authorization': 'Bearer ' + wide['access_token'],
    }), 200, 'userinfo after role removal')[1]
    assert 'email' not in revoked, 'policy is enforced again on userinfo'
    print('PASS: client scopes, mappers, role mappings and consent in signed claims')


if __name__ == '__main__':
    main()
