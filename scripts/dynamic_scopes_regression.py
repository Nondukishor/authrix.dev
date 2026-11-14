#!/usr/bin/env python3
"""KC-DYNAMIC-SCOPES: parameterized client scopes (`group:<id>`), checked end to end on the real API
with a disposable database (run through runtime_regression.py --dynamic-scopes).

Positive: a dynamic scope with a parameter pattern is assigned as optional; `group:<id>` that fully
matches the pattern reaches the consent page, the token response, the introspection result and the
realm export. Consent for one parameter does not cover another.
Negative: bare name, empty, wildcard (`*`, `.*`), non-matching, percent-encoded, quote/markup,
second colon, duplicate, unassigned client, legacy client, default assignment, mappers on a dynamic
scope, patterns that escape the anchor, `:` in a dynamic name, role-policy denial, and a forged import.
Tokens and secrets are not printed. Identities are synthetic.
"""
import base64
import hashlib
import os
import re
import secrets
import sys
import urllib.parse
import uuid

sys.path.insert(0, os.path.dirname(__file__))
from mfa_regression import call, expect  # noqa: E402

BROWSER_ORIGIN = os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')
ADMIN = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}
REDIRECT = 'https://app.example/callback'


def post(path, body, status, label):
    return expect(call('POST', path, body, ADMIN), status, label)[1]


def main():
    tenant = post('/v1/tenants', {'slug': 'dynscope-' + uuid.uuid4().hex[:12]}, 201, 'tenant')['id']
    realm = post('/v1/realms', {'tenant_id': tenant, 'name': 'apps'}, 201, 'realm')['id']
    user = post('/v1/users', {'tenant_id': tenant, 'username': 'grace'}, 201, 'user')['id']
    password = secrets.token_urlsafe(24)
    expect(call('POST', '/v1/credentials/password', {
        'tenant_id': tenant, 'user_id': user, 'password': password,
    }, ADMIN), 204, 'password')
    org = post('/v1/organizations', {'tenant_id': tenant, 'name': 'root'}, 201, 'org')['id']
    expect(call('POST', '/v1/memberships', {
        'tenant_id': tenant, 'user_id': user, 'organization_id': org,
    }, ADMIN), 201, 'membership')
    project_role = post('/v1/roles', {'tenant_id': tenant, 'name': 'project-reader',
                                       'permissions': ['docs:read']}, 201, 'role')['id']

    scopes = f'/v1/realms/{realm}/client-scopes'
    # Pattern validation.
    for pattern, label in (('a)|(.*', 'anchor escape'), ('(', 'unbalanced'), ('', 'empty pattern'),
                           ('a' * 201, 'long pattern'), ('a{1000}{1000}', 'oversized automaton')):
        post(scopes, {'name': 'bad', 'parameter_pattern': pattern}, 400, label)
    post(scopes, {'name': 'org:group', 'parameter_pattern': '[0-9]+'}, 400, 'colon in dynamic name')
    expect(call('POST', scopes, {'name': 'group', 'parameter_pattern': '[0-9]+'}, {}), 401, 'no admin')

    group = post(scopes, {'name': 'group', 'parameter_pattern': '[0-9]{1,6}'}, 201, 'dynamic scope')
    assert group['parameter_pattern'] == '[0-9]{1,6}', group
    project = post(scopes, {'name': 'project', 'parameter_pattern': '[a-z]{2,8}'}, 201, 'policy scope')['id']
    listed = expect(call('GET', scopes, None, ADMIN), 200, 'list scopes')[1]
    by_name = {x['name']: x for x in listed}
    assert by_name['group']['parameter_pattern'] == '[0-9]{1,6}' and by_name['openid']['parameter_pattern'] is None
    openid, profile = by_name['openid']['id'], post(scopes, {'name': 'profile'}, 201, 'profile')['id']

    expect(call('POST', f'{scopes}/{group["id"]}/mappers', {
        'name': 'group', 'mapper_type': 'realm_roles',
        'config': {'claim': 'groups', 'id_token': True, 'userinfo': True},
    }, ADMIN), 400, 'no mappers on a dynamic scope')
    post(f'{scopes}/{project}/policies', {'role_id': project_role}, 201, 'policy on dynamic scope')

    app = post('/v1/clients', {'realm_id': realm, 'client_id': 'app', 'confidential': True,
                               'redirect_uris': [REDIRECT]}, 201, 'client')
    other = post('/v1/clients', {'realm_id': realm, 'client_id': 'other', 'redirect_uris': [REDIRECT]},
                 201, 'client without the dynamic scope')
    post('/v1/clients', {'realm_id': realm, 'client_id': 'legacy', 'redirect_uris': [REDIRECT]}, 201, 'legacy')
    assign = f'/v1/realms/{realm}/clients/{app["id"]}/scopes'
    post(assign, {'scope_id': group['id'], 'kind': 'default'}, 400, 'dynamic scope cannot be default')
    for sid, kind in ((openid, 'default'), (profile, 'default'), (group['id'], 'optional'), (project, 'optional')):
        post(assign, {'scope_id': sid, 'kind': kind}, 201, 'assign ' + kind)
    for sid in (openid, profile):
        post(f'/v1/realms/{realm}/clients/{other["id"]}/scopes', {'scope_id': sid, 'kind': 'default'}, 201, 'other')

    discovery = expect(call('GET', f'/realms/{realm}/.well-known/openid-configuration'), 200, 'discovery')[1]
    assert 'group' not in discovery['scopes_supported'] and 'profile' in discovery['scopes_supported'], 'discovery'

    login = expect(call('POST', '/v1/login', {'tenant_id': tenant, 'username': 'grace', 'password': password}),
                   200, 'login')[1]
    browser = {'Cookie': 'identity_session=' + login['access_token'], 'Origin': BROWSER_ORIGIN}
    prefix = f'/realms/{realm}/protocol/openid-connect/'

    def authorize(client_id, scope):
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        params = {'client_id': client_id, 'redirect_uri': REDIRECT, 'response_type': 'code',
                  'code_challenge': challenge, 'code_challenge_method': 'S256', 'scope': scope,
                  'state': secrets.token_urlsafe(24), 'nonce': secrets.token_urlsafe(18)}
        return call('GET', prefix + 'auth?' + urllib.parse.urlencode(params), headers=browser), verifier

    def consent(response):
        assert response[0] == 303 and response[2]['Location'].startswith('/browser/consent?'), 'consent required'
        page = expect(call('GET', response[2]['Location'], headers=browser), 200, 'consent page')[1]
        csrf = re.search("name='csrf' value='([^']+)'", page).group(1)
        expect(call('POST', '/browser/consent', {'csrf': csrf, 'decision': 'approve'}, browser, True), 303, 'approve')
        return page.split('Requested scope: ', 1)[1].split('<', 1)[0]

    def token(response, verifier):
        assert response[0] == 303 and 'code=' in response[2]['Location'], 'code issued'
        code = urllib.parse.parse_qs(urllib.parse.urlsplit(response[2]['Location']).query)['code'][0]
        return expect(call('POST', prefix + 'token', {
            'grant_type': 'authorization_code', 'client_id': 'app', 'client_secret': app['client_secret'],
            'code': code, 'redirect_uri': REDIRECT, 'code_verifier': verifier,
        }, form=True), 200, 'token')[1]

    rejected = ['openid group', 'openid group:', 'openid group:*', 'openid group:.*', 'openid group:42x',
                'openid group:1234567', 'openid group:4%32', "openid group:42'", 'openid group:<b>',
                'openid group:42:1', 'openid group:42 group:42', 'openid team:42', 'openid profile:42']
    for scope in rejected:
        expect(authorize('app', scope)[0], 400, 'rejected ' + scope)
    expect(authorize('other', 'openid group:42')[0], 400, 'client without the dynamic scope')
    expect(authorize('legacy', 'openid group:42')[0], 400, 'legacy client')

    first, verifier = authorize('app', 'openid group:42')
    shown = consent(first)
    assert shown == 'group:42 openid profile', shown
    granted, verifier = authorize('app', 'openid group:42')
    issued = token(granted, verifier)
    assert issued['scope'] == 'group:42 openid profile', issued['scope']
    introspection = expect(call('POST', prefix + 'token/introspect', {
        'token': issued['access_token'], 'client_id': 'app', 'client_secret': app['client_secret'],
    }, form=True), 200, 'introspect')[1]
    assert introspection['active'] and 'group:42' in introspection['scope'].split(), 'introspection scope'

    # Consent is per parameter: group:43 needs its own approval, and both can be requested together.
    second, _ = authorize('app', 'openid group:43')
    assert consent(second) == 'group:43 openid profile'
    both, verifier = authorize('app', 'openid group:42 group:43')
    assert token(both, verifier)['scope'] == 'group:42 group:43 openid profile'

    # Role policy: without the role the dynamic scope is dropped, not granted.
    dropped, verifier = authorize('app', 'openid project:docs')
    assert token(dropped, verifier)['scope'] == 'openid profile', 'policy dropped project:docs'
    expect(call('POST', '/v1/role-assignments', {'tenant_id': tenant, 'user_id': user, 'role_id': project_role,
                                                 'organization_id': org, 'scope': 'local'}, ADMIN), 201, 'grant role')
    allowed, _ = authorize('app', 'openid project:docs')
    assert consent(allowed) == 'openid profile project:docs'
    expect(authorize('app', 'openid project:Docs')[0], 400, 'pattern is case sensitive')

    # Export carries the pattern; a forged import with mappers or an escaping pattern is refused.
    bundle = expect(call('GET', f'/v1/realms/{realm}/export', None, ADMIN), 200, 'export')[1]
    exported = {x['name']: x for x in bundle['client_scopes']}
    assert exported['group']['parameter_pattern'] == '[0-9]{1,6}' and 'parameter_pattern' not in exported['profile']
    target = post('/v1/realms', {'tenant_id': tenant, 'name': 'copy'}, 201, 'import realm')['id']
    forged = {**bundle, 'roles': [], 'clients': [], 'client_scopes': [
        {'name': 'group', 'parameter_pattern': '[0-9]+', 'mappers': [
            {'name': 'm', 'mapper_type': 'realm_roles', 'config': {'claim': 'groups', 'id_token': True, 'userinfo': True}}]}]}
    post(f'/v1/realms/{target}/import', forged, 400, 'import mappers on dynamic scope')
    forged['client_scopes'] = [{'name': 'group', 'parameter_pattern': 'a)|(.*'}]
    post(f'/v1/realms/{target}/import', forged, 400, 'import escaping pattern')
    forged['client_scopes'] = [{'name': 'group', 'parameter_pattern': '[0-9]{1,6}'}]
    post(f'/v1/realms/{target}/import', forged, 200, 'import dynamic scope')
    copied = {x['name']: x for x in expect(call('GET', f'/v1/realms/{target}/client-scopes', None, ADMIN), 200, 'list')[1]}
    assert copied['group']['parameter_pattern'] == '[0-9]{1,6}', 'imported pattern'
    print('PASS: dynamic scopes validated per client, in consent, tokens, introspection and export')


if __name__ == '__main__':
    main()
