#!/usr/bin/env python3
"""KC-TOKEN-EXCHANGE-EXTERNAL-INTERNAL-V2: exchange a JWT signed by a configured external OIDC
provider for a local access token. Run through `runtime_regression.py --external-exchange`, which
prepares the disposable TLS material for the scriptable mock provider from fed_oidc_regression.

Positive: a permitted confidential client exchanges a provider-signed JWT for an explicitly linked
user; the token introspects as that user, works at UserInfo and ends when the permission is removed.
Negative: no permission, public client, unknown provider, disabled provider, missing or wrong
subject_issuer, foreign audience, unsupported token types and parameters, replayed token, forged
tokens (wrong issuer, wrong audience, expired, future iat, tampered signature, alg none, HS256
confusion, unknown kid, foreign key), an unlinked subject whose email matches a local user, a
disabled linked user, a wrong client secret, and admin calls without the operator token.
Tokens and secrets are not printed. Identities are synthetic.
"""
import os
import sys
import time
import uuid

sys.path.insert(0, os.path.dirname(__file__))
from mfa_regression import call, expect, sql  # noqa: E402
import fed_oidc_regression as fed  # noqa: E402
import jwt  # noqa: E402
from cryptography.hazmat.primitives import serialization  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402

fed.call, fed.expect, fed.sql, fed.jwt, fed.rsa, fed.serialization = call, expect, sql, jwt, rsa, serialization
ADMIN = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}
EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'
JWT_TYPE = 'urn:ietf:params:oauth:token-type:jwt'
ID_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:id_token'


def signed(sub, key=None, kid=None, **claims):
    now = int(time.time())
    body = {'iss': fed.MOCK_ISSUER, 'sub': sub, 'aud': fed.MOCK_CLIENT, 'iat': now, 'exp': now + 300,
            'jti': uuid.uuid4().hex, **claims}
    body = {k: v for k, v in body.items() if v is not None}
    return jwt.encode(body, key or fed.mock_key(), algorithm='RS256', headers={'kid': kid or fed.MOCK['kid']})


def main():
    server = fed.start_mock()
    try:
        run()
    finally:
        server.shutdown()


def run():
    f = fed.Fixture()
    fed.mock_key()
    f.provider('mock', fed.MOCK_ISSUER, fed.MOCK_CLIENT)
    f.provider('off', fed.MOCK_ISSUER, fed.MOCK_CLIENT)
    alice = f.user('alice')
    bob = f.user('bob')
    carol = f.user('carol')
    expect(call('PUT', f'/v1/tenants/{f.tenant}/users/{bob}/profile', {'email': 'bob@example.test'}, ADMIN), 204, 'bob email')
    sql(f"UPDATE users SET email_verified=true WHERE id='{bob}'")
    f.link('mock', fed.MOCK_ISSUER, alice, 'ext-alice')
    f.link('mock', fed.MOCK_ISSUER, carol, 'ext-carol')
    f.link('off', fed.MOCK_ISSUER, alice, 'ext-alice')

    api = expect(call('POST', '/v1/clients', {'realm_id': f.realm, 'client_id': 'api', 'confidential': True,
                                              'redirect_uris': ['https://app.example/cb']}, ADMIN), 201, 'client')[1]
    spa = expect(call('POST', '/v1/clients', {'realm_id': f.realm, 'client_id': 'spa',
                                              'redirect_uris': ['https://app.example/cb']}, ADMIN), 201, 'public')[1]
    prefix = f'/realms/{f.realm}/protocol/openid-connect/'
    perms = f'/v1/realms/{f.realm}/external-exchange-permissions'

    def exchange(token, status, label, secret=None, **extra):
        form = {'grant_type': EXCHANGE, 'client_id': 'api', 'client_secret': secret or api['client_secret'],
                'subject_token': token, 'subject_token_type': JWT_TYPE, 'subject_issuer': 'mock', **extra}
        form = {k: v for k, v in form.items() if v is not None}
        return expect(call('POST', prefix + 'token', form, form=True), status, label)

    def denied(token, code, label, **extra):
        body = exchange(token, 400, label, **extra)[1]
        assert code in str(body), f'{label}: {body}'

    # Deny by default: no permission yet.
    denied(signed('ext-alice'), 'invalid_target', 'no permission')
    expect(call('POST', perms, {'client': api['id'], 'alias': 'mock'}, {}), 401, 'permission needs admin')
    expect(call('POST', perms, {'client': spa['id'], 'alias': 'mock'}, ADMIN), 404, 'public client cannot be permitted')
    expect(call('POST', perms, {'client': api['id'], 'alias': 'nope'}, ADMIN), 404, 'unknown provider')
    expect(call('POST', perms, {'client': api['id'], 'alias': 'mock'}, ADMIN), 201, 'permit')
    expect(call('POST', perms, {'client': api['id'], 'alias': 'mock'}, ADMIN), 204, 'permit again')
    expect(call('POST', perms, {'client': api['id'], 'alias': 'off'}, ADMIN), 201, 'permit off')

    # Positive exchange of a provider-signed JWT for the explicitly linked user.
    subject = signed('ext-alice')
    issued = exchange(subject, 200, 'exchange')[1]
    assert issued['issued_token_type'] == 'urn:ietf:params:oauth:token-type:access_token'
    assert issued['token_type'] == 'Bearer' and issued['scope'] == 'openid' and 'refresh_token' not in issued
    assert 0 < issued['expires_in'] <= 300, issued['expires_in']
    info = expect(call('POST', prefix + 'token/introspect', {'token': issued['access_token'], 'client_id': 'api',
                                                             'client_secret': api['client_secret']}, form=True), 200, 'introspect')[1]
    assert info['active'] and info['sub'] == alice and info['client_id'] == 'api', info
    me = expect(call('GET', prefix + 'userinfo', headers={'Authorization': 'Bearer ' + issued['access_token']}), 200, 'userinfo')[1]
    assert me['sub'] == alice
    assert sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{f.tenant}' AND action='token.issued' AND details->>'subject_issuer'='mock'") == '1'
    # An ID token type is accepted too.
    exchange(signed('ext-alice'), 200, 'id_token type', subject_token_type=ID_TOKEN_TYPE)

    # Single use.
    denied(subject, 'invalid_grant', 'replayed subject token')

    # Request shape.
    denied(signed('ext-alice'), 'invalid_request', 'missing subject_issuer', subject_issuer=None)
    denied(signed('ext-alice'), 'invalid_target', 'unknown subject_issuer', subject_issuer='nope')
    denied(signed('ext-alice'), 'invalid_request', 'foreign audience', audience='other-client')
    denied(signed('ext-alice'), 'invalid_request', 'refresh token requested',
           requested_token_type='urn:ietf:params:oauth:token-type:refresh_token')
    denied(signed('ext-alice'), 'invalid_request', 'requested_subject', requested_subject=bob)
    denied(signed('ext-alice'), 'invalid_request', 'actor token', actor_token=signed('ext-carol'), actor_token_type=JWT_TYPE)
    denied(signed('ext-alice'), 'invalid_scope', 'scope without openid', scope='profile')
    denied('', 'invalid_grant', 'empty subject token')
    denied(signed('ext-alice') + 'x' * 16384, 'invalid_grant', 'oversized subject token')
    assert exchange(signed('ext-alice'), 401, 'wrong client secret', secret='wrong-' + 'x' * 30)[0] == 401
    # The internal (access_token) exchange path does not accept subject_issuer.
    denied(issued['access_token'], 'invalid_request', 'subject_issuer on internal exchange',
           subject_token_type='urn:ietf:params:oauth:token-type:access_token')

    # Forged and foreign tokens.
    foreign = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = int(time.time())
    forged = {
        'wrong issuer': signed('ext-alice', iss='https://evil.example'),
        'wrong audience': signed('ext-alice', aud='someone-else'),
        'multi audience without azp': signed('ext-alice', aud=[fed.MOCK_CLIENT, 'x']),
        'wrong azp': signed('ext-alice', azp='someone-else'),
        'expired': signed('ext-alice', iat=now - 900, exp=now - 600),
        'future iat': signed('ext-alice', iat=now + 900, exp=now + 1200),
        'missing exp': signed('ext-alice', exp=None),
        'unknown kid': signed('ext-alice', kid='other-kid'),
        'foreign key, same kid': signed('ext-alice', key=foreign),
    }
    token = signed('ext-alice')
    head, body, sig = token.split('.')
    forged['tampered signature'] = '.'.join([head, body, ('A' if sig[0] != 'A' else 'B') + sig[1:]])
    forged['alg none'] = fed.b64u(b'{"alg":"none","kid":"' + fed.MOCK['kid'].encode() + b'"}') + '.' + body + '.'
    for label, value in forged.items():
        denied(value, 'invalid_grant', label)
    # HS256 keyed with the provider's public key (algorithm confusion).
    fed.MOCK['mode'] = {'alg': 'HS256', 'claims': {'aud': fed.MOCK_CLIENT}}
    confused = fed.mock_id_token({'sub': 'ext-alice', 'nonce': 'n'})
    fed.MOCK['mode'] = {}
    denied(confused, 'invalid_grant', 'HS256 confusion')

    # No auto-linking: an unlinked subject whose email and username match bob is refused.
    denied(signed('ext-bob', email='bob@example.test', email_verified=True, preferred_username='bob'),
           'invalid_grant', 'unlinked subject with matching email')
    assert sql(f"SELECT count(*) FROM external_identity_links WHERE external_sub='ext-bob'") == '0', 'no link created'

    # A disabled linked user is refused.
    sql(f"UPDATE users SET enabled=false WHERE id='{carol}'")
    denied(signed('ext-carol'), 'invalid_grant', 'disabled user')

    # A disabled provider is refused even with a permission.
    f.enable('off', False)
    denied(signed('ext-alice'), 'invalid_target', 'disabled provider', subject_issuer='off')

    # Removing the permission ends tokens issued through it and denies new exchanges.
    expect(call('DELETE', f"{perms}/{api['id']}/mock", None, {}), 401, 'remove needs admin')
    expect(call('DELETE', f"{perms}/{api['id']}/mock", None, ADMIN), 204, 'remove permission')
    gone = expect(call('POST', prefix + 'token/introspect', {'token': issued['access_token'], 'client_id': 'api',
                                                             'client_secret': api['client_secret']}, form=True), 200, 'introspect after')[1]
    assert gone['active'] is False, 'issued token revoked with the permission'
    denied(signed('ext-alice'), 'invalid_target', 'permission removed')
    assert not fed.MOCK['errors'], fed.MOCK['errors']
    print('PASS: external-to-internal token exchange: permitted provider, linked user only, single use, '
          'forged and foreign tokens refused, revoked with the permission')


if __name__ == '__main__':
    main()
