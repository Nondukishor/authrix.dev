#!/usr/bin/env python3
"""SCIM user schema, filters, PATCH, bulk PATCH and deprovision.
Tokens and passwords are not printed. The address is synthetic.
"""
import json
import os
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'scripts'))
from mfa_regression import call, expect, sql  # noqa: E402

ADMIN = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}
ROOT = os.environ.get('API_URL', 'http://127.0.0.1:8080')
USER = 'urn:ietf:params:scim:schemas:core:2.0:User'
PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'
BULK = 'urn:ietf:params:scim:api:messages:2.0:BulkRequest'


def filt(expr):
    return '/Users?filter=' + urllib.parse.quote(expr)


def scim_type(method, path, body):
    data = json.dumps(body).encode()
    req = urllib.request.Request(ROOT + path, data=data, method=method, headers={
        'Authorization': ADMIN['Authorization'],
        'Content-Type': 'application/scim+json',
    })
    try:
        response = urllib.request.urlopen(req, timeout=15)
    except urllib.error.HTTPError as error:
        response = error
    raw = response.read().decode()
    parsed = json.loads(raw) if raw else ''
    return response.status, parsed, response.headers


def scim(method, path, body=None, status=200, label='scim', headers=None):
    response = call(method, path, body, headers if headers is not None else ADMIN)
    assert response[0] == status, f'{label}: expected {status}, got {response[0]}'
    return response


def main():
    tenant = expect(call('POST', '/v1/tenants', {'slug': 'scim-' + uuid.uuid4().hex[:12]}, ADMIN), 201, 'tenant')[1]['id']
    realm = expect(call('POST', '/v1/realms', {'tenant_id': tenant, 'name': 'scim'}, ADMIN), 201, 'realm')[1]['id']
    other = expect(call('POST', '/v1/realms', {'tenant_id': tenant, 'name': 'other'}, ADMIN), 201, 'other')[1]['id']
    foreign = expect(call('POST', '/v1/tenants', {'slug': 'scim-x-' + uuid.uuid4().hex[:8]}, ADMIN), 201, 'foreign')[1]['id']
    foreign_realm = expect(call('POST', '/v1/realms', {'tenant_id': foreign, 'name': 'scim'}, ADMIN), 201, 'foreign realm')[1]['id']
    base = f'/realms/{realm}/scim/v2'
    scim('GET', base + '/Users', status=401, label='no token', headers={})
    config = scim('GET', base + '/ServiceProviderConfig')[1]
    assert config['patch']['supported'] is True and config['bulk']['supported'] is True
    assert config['filter']['supported'] is True and config['changePassword']['supported'] is False
    schemas = scim('GET', base + '/Schemas')[1]
    assert schemas['Resources'][0]['id'] == USER
    types = scim('GET', base + '/ResourceTypes')[1]
    assert types['Resources'][0]['endpoint'] == '/Users'
    scim('GET', base + '/Groups', status=404, label='no groups')

    created = scim_type('POST', base + '/Users', {
        'schemas': [USER], 'userName': 'ada', 'externalId': 'ext-ada', 'active': True,
        'name': {'givenName': 'Ada', 'familyName': 'Lovelace'},
        'emails': [{'value': 'ada@example.test', 'primary': True}],
    })
    assert created[0] == 201, f'create: expected 201, got {created[0]}'
    user = created[1]
    assert user['userName'] == 'ada' and user['active'] is True
    assert 'password' not in json.dumps(user)
    assert created[2]['Location'].endswith('/Users/' + user['id'])
    assert created[2]['Content-Type'].startswith('application/scim+json')
    scim('POST', base + '/Users', {'schemas': [USER], 'userName': 'ada', 'password': 'secret'}, 400, 'password rejected')
    scim('POST', base + '/Users', {'schemas': [USER], 'userName': 'Ada'}, 409, 'duplicate userName')
    scim('POST', base + '/Users', {
        'schemas': [USER], 'userName': 'bob', 'emails': [{'value': 'ada@example.test'}],
    }, 409, 'email does not attach')
    fetched = scim('GET', base + '/Users/' + user['id'])[1]
    assert fetched['userName'] == 'ada' and fetched['emails'][0]['value'] == 'ada@example.test'
    other_base = f'/realms/{other}/scim/v2'
    scim('GET', other_base + '/Users/' + user['id'], status=404, label='cross-environment user read')
    scim('GET', f'/realms/{foreign_realm}/scim/v2/Users/' + user['id'], status=404, label='other tenant')
    assert scim('GET', other_base + filt('userName eq "ada"'))[1]['totalResults'] == 0
    other_user = scim('POST', other_base + '/Users', {
        'schemas': [USER], 'userName': 'ada-stage', 'externalId': 'ext-ada',
        'emails': [{'value': 'ada@example.test'}],
    }, 201, 'same externalId and email allowed in other environment')[1]
    assert other_user['id'] != user['id']
    scim('PATCH', other_base + '/Users/' + user['id'], {
        'schemas': [PATCH], 'Operations': [{'op': 'replace', 'path': 'userName', 'value': 'hijacked'}],
    }, 404, 'cross-environment user patch')
    scim('DELETE', other_base + '/Users/' + user['id'], status=404, label='cross-environment user delete')
    assert scim('GET', base + '/Users/' + user['id'])[1]['userName'] == 'ada'
    scim('DELETE', other_base + '/Users/' + other_user['id'], status=204, label='other environment user cleanup')

    listed = scim('GET', base + filt('userName eq "ada"'))[1]
    assert listed['totalResults'] == 1 and listed['Resources'][0]['id'] == user['id']
    injection = scim('GET', base + filt('userName eq "a\' OR \'1\'=\'1"'))[1]
    assert injection['totalResults'] == 0, 'filter was executed as SQL'
    assert scim('GET', base + filt('userName sw "ad"'))[1]['totalResults'] == 1
    assert scim('GET', base + filt('emails.value eq "ADA@example.test"'))[1]['totalResults'] == 1
    assert scim('GET', f'/realms/{foreign_realm}/scim/v2' + filt('userName eq "ada"'))[1]['totalResults'] == 0
    scim('GET', base + filt('userName eq "a" or userName eq "b"'), status=400, label='or filter')
    scim('GET', base + '/Users?sortBy=userName', status=400, label='sort')

    password = secrets.token_urlsafe(24)
    expect(call('POST', '/v1/credentials/password', {
        'tenant_id': tenant, 'user_id': user['id'], 'password': password,
    }, ADMIN), 204, 'password')
    login = expect(call('POST', '/v1/login', {
        'tenant_id': tenant, 'username': 'ada', 'password': password,
    }), 200, 'login')[1]
    assert login['token_type'] == 'Bearer'
    session = {'Authorization': 'Bearer ' + login['access_token']}
    expect(call('GET', '/v1/me', headers=session), 200, 'session')
    scim('PATCH', base + '/Users/' + user['id'], {
        'schemas': [PATCH],
        'Operations': [
            {'op': 'replace', 'path': 'active', 'value': False},
            {'op': 'replace', 'path': 'name.givenName', 'value': 'Augusta'},
        ],
    })
    expect(call('GET', '/v1/me', headers=session), 401, 'session ended')
    assert sql(f"SELECT count(*) FROM user_sessions WHERE user_id='{user['id']}'") == '0', 'session row remained'
    expect(call('POST', '/v1/login', {
        'tenant_id': tenant, 'username': 'ada', 'password': password,
    }), 401, 'disabled login')
    patched = scim('GET', base + '/Users/' + user['id'])[1]
    assert patched['active'] is False and patched['name']['givenName'] == 'Augusta'
    scim('PATCH', base + '/Users/' + user['id'], {
        'schemas': [PATCH], 'Operations': [{'op': 'replace', 'path': 'active', 'value': True}],
    })
    expect(call('POST', '/v1/login', {
        'tenant_id': tenant, 'username': 'ada', 'password': password,
    }), 200, 'reactivated')
    scim('PATCH', base + '/Users/' + user['id'], {
        'schemas': [PATCH], 'Operations': [{'op': 'replace', 'path': 'password', 'value': 'secret'}],
    }, 400, 'password path')
    scim('DELETE', base + '/Users/' + user['id'], status=204, label='deprovision')
    scim('GET', base + '/Users/' + user['id'], status=404, label='tombstone')
    assert scim('GET', base + filt('userName eq "ada"'))[1]['totalResults'] == 0
    expect(call('POST', '/v1/login', {
        'tenant_id': tenant, 'username': 'ada', 'password': password,
    }), 401, 'deprovisioned login')
    again = scim('POST', base + '/Users', {
        'schemas': [USER], 'userName': 'ada', 'emails': [{'value': 'ada@example.test'}],
    }, 201, 'reuse freed name')
    assert again[1]['id'] != user['id']

    bulk = scim('POST', base + '/Bulk', {
        'schemas': [BULK],
        'failOnErrors': 1,
        'Operations': [
            {'method': 'POST', 'path': '/Users', 'bulkId': 'new', 'data': {'schemas': [USER], 'userName': 'grace'}},
            {'method': 'PATCH', 'path': '/Users/' + again[1]['id'], 'data': {
                'schemas': [PATCH], 'Operations': [{'op': 'replace', 'path': 'active', 'value': False}],
            }},
            {'method': 'DELETE', 'path': '/Users/not-a-user'},
            {'method': 'POST', 'path': '/Users', 'bulkId': 'skipped', 'data': {'schemas': [USER], 'userName': 'should-not-exist'}},
        ],
    })[1]
    assert [op['status'] for op in bulk['Operations']] == ['201', '200', '404']
    assert len(bulk['Operations']) == 3, 'failOnErrors stopped the request'
    grace = bulk['Operations'][0]['response']['id']
    assert scim('GET', base + '/Users/' + again[1]['id'])[1]['active'] is False
    assert scim('GET', base + filt('userName eq "should-not-exist"'))[1]['totalResults'] == 0
    scim('POST', base + '/Bulk', {
        'schemas': [BULK],
        'Operations': [{'method': 'POST', 'path': '/Users', 'data': {'schemas': [USER], 'userName': 'n'}} for _ in range(11)],
    }, 413, 'bulk limit')
    scim('DELETE', base + '/Users/' + grace, status=204, label='bulk user')
    print('PASS: SCIM schema, filters, patch, bulk and deprovision')


if __name__ == '__main__':
    main()
