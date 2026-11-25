#!/usr/bin/env python3
"""SAML-01 signed ACS and SAML-02 Single Logout: malicious fixtures plus the Rust reference IdP.
Driven by `runtime_regression.py --saml`, which calls `prepare()` before starting the API.

- Fixtures are real XML signatures made with xmlsec1 by a disposable "mock" IdP key that the API
  trusts, then mutated: wrapping, tampering, comment truncation, untrusted/embedded keys, audience,
  destination, recipient, InResponseTo, time window, issuer, replay, login CSRF, DTD and encrypted
  structure attacks.
- `reference_idp` is the positive SAML IdP. It follows the Keycloak 26.4.2 behavior this suite
  needs: verify our signed AuthnRequest against the last imported signing certificate, return a
  signed assertion, encrypt with AES-256-GCM and RSA-OAEP, sign the Response when asked, and
  finish front-channel logout for one SessionIndex. Keycloak is a written reference only.
All keys are generated per run under target/saml-test. Never prints keys or assertions.
"""
import base64
import datetime
import html
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import uuid
import zlib
from pathlib import Path

sys.path.insert(0, os.path.dirname(__file__))
import fed_oidc_regression as fed  # noqa: E402

ROOT_DIR = Path(__file__).resolve().parent.parent
TEST_DIR = ROOT_DIR / 'target' / 'saml-test'
ORIGIN = os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')
MOCK_IDP = 'https://idp.mock.example'
KC_ENTITY = fed.KC_ISSUER  # reference IdP entity ID, same realm URL as the written comparison notes
KC_SSO = fed.KC_ISSUER + '/protocol/saml'
SAMLP = 'urn:oasis:names:tc:SAML:2.0:protocol'
SAML = 'urn:oasis:names:tc:SAML:2.0:assertion'
DSIG = 'http://www.w3.org/2000/09/xmldsig#'
EXC = 'http://www.w3.org/2001/10/xml-exc-c14n#'


def keypair(name):
    key, cert = TEST_DIR / f'{name}.key', TEST_DIR / f'{name}.pem'
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', str(key), '-out', str(cert),
                    '-subj', f'/CN=synthetic-{name}', '-days', '1'], check=True, capture_output=True)
    key.chmod(0o600)
    return key, cert


def cert_b64(cert):
    return ''.join(l for l in Path(cert).read_text().splitlines() if l and not l.startswith('-----'))


def prepare():
    TEST_DIR.mkdir(parents=True, exist_ok=True)
    env = fed.prepare()  # TLS test CA used by the reference IdP
    sp_key, sp_cert = keypair('sp-signing')
    dec_key, dec_cert = keypair('sp-decryption')
    keypair('sp-signing-2')  # rollover targets (SAML-03)
    keypair('sp-decryption-2')
    _, mock_cert = keypair('mock-idp')
    keypair('attacker')
    idp_cert = TEST_DIR / 'reference-idp.pem'  # written when the reference IdP starts
    env.update({
        'SAML_SP_SIGNING_KEY_PEM': str(sp_key),
        'SAML_SP_SIGNING_CERT_PEM': str(sp_cert),
        'SAML_SP_DECRYPTION_KEY_PEM': str(dec_key),
        'SAML_SP_DECRYPTION_CERT_PEM': str(dec_cert),
        'SAML_IDP_CERTS_MOCK': str(mock_cert),
        'SAML_IDP_CERTS_KEYCLOAK': str(idp_cert),
        'SAML_IDP_CERTS_KEYCLOAK_ENC': str(idp_cert),
        'SAML_IDP_CERTS_KC_A': str(idp_cert),
        'SAML_IDP_CERTS_KC_B': str(idp_cert),
        'SAML_IDP_CERTS_KC_R': str(idp_cert),
    })
    return env


if __name__ == '__main__':
    from mfa_regression import call, expect, sql  # noqa: E402

ADMIN = {'Authorization': 'Bearer ' + os.environ.get('ADMIN_API_TOKEN', '')}
XMLSEC1 = shutil.which('xmlsec1') or '/opt/homebrew/bin/xmlsec1'


def iso(seconds):
    return (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=seconds)).strftime('%Y-%m-%dT%H:%M:%SZ')


class Fixture:
    def __init__(self):
        self.tenant = expect(call('POST', '/v1/tenants', {'slug': 'saml-' + uuid.uuid4().hex[:12]}, ADMIN), 201, 'tenant')[1]['id']
        self.realm = expect(call('POST', '/v1/realms', {'tenant_id': self.tenant, 'name': 'samlrealm'}, ADMIN), 201, 'realm')[1]['id']
        self.return_to = f'/realms/{self.realm}/protocol/openid-connect/auth?client_id=app&response_type=code'

    def sp(self, alias):
        base = f'{ORIGIN}/realms/{self.realm}/broker/{alias}/saml'
        return base + '/metadata', base + '/acs'

    def user(self, name):
        return expect(call('POST', '/v1/users', {'tenant_id': self.tenant, 'username': name}, ADMIN), 201, 'user')[1]['id']

    def slo(self, alias):
        return f'{ORIGIN}/realms/{self.realm}/broker/{alias}/saml/slo'

    def provider(self, alias, entity, sso, slo=None):
        configuration = {'idp_entity_id': entity, 'sso_redirect_url': sso, **({'slo_redirect_url': slo} if slo else {})}
        expect(call('POST', '/v1/identity-providers', {'realm_id': self.realm, 'alias': alias, 'protocol': 'saml', 'display_name': alias,
               'configuration': configuration}, ADMIN), 201, f'provider {alias}')
        expect(call('PATCH', f'/v1/realms/{self.realm}/identity-providers/{alias}', {'enabled': True}, ADMIN), 204, 'enable')

    def link(self, alias, entity, user, nameid):
        expect(call('POST', '/v1/identity-links', {'realm_id': self.realm, 'alias': alias, 'tenant_id': self.tenant,
               'user_id': user, 'issuer': entity, 'external_sub': nameid}, ADMIN), 201, 'SAML link')

    def start(self, alias, sso):
        path = f'/realms/{self.realm}/broker/{alias}/saml/login?' + urllib.parse.urlencode({'return_to': self.return_to})
        _, _, headers = expect(call('GET', path), 303, 'SAML start')
        location = headers['Location']
        assert location.startswith(sso + '?'), 'redirects to IdP SSO URL'
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(location).query))
        assert set(q) == {'SAMLRequest', 'RelayState', 'SigAlg', 'Signature'}, 'signed Redirect-binding AuthnRequest'
        request = zlib.decompress(base64.b64decode(q['SAMLRequest']), -15).decode()
        request_id = re.search(r' ID="([^"]+)"', request).group(1)
        cookies = headers.get_all('Set-Cookie')
        binding = next(c.split(';')[0] for c in cookies if c.startswith('identity_saml_binding='))
        attrs = next(c for c in cookies if c.startswith('identity_saml_binding='))
        assert 'HttpOnly' in attrs and 'Secure' in attrs and 'SameSite=None' in attrs, 'binding cookie survives cross-site POST only'
        assert f'Path=/realms/{self.realm}/broker/{alias}/saml/' in attrs, 'binding cookie path-scoped'
        return {'location': location, 'relay': q['RelayState'], 'request_id': request_id, 'cookie': binding}

    def acs(self, alias, response_xml, tx, status, label, cookie=None, raw=None):
        body = raw if raw is not None else base64.b64encode(response_xml.encode()).decode()
        headers = {} if cookie == '' else {'Cookie': cookie or tx['cookie']}
        return expect(call('POST', f'/realms/{self.realm}/broker/{alias}/saml/acs',
                           {'SAMLResponse': body, 'RelayState': tx['relay']}, headers, True), status, label)


# ---------------------------------------------------------------- signed fixtures
def response(tx, acs, sp_entity, **o):
    aid = o.get('assertion_id', '_a' + uuid.uuid4().hex)
    irt = o.get('in_response_to', tx['request_id'])
    irt_attr = f' InResponseTo="{irt}"' if irt else ''
    issuer = o.get('issuer', MOCK_IDP)
    status = o.get('saml_status', 'urn:oasis:names:tc:SAML:2.0:status:Success')
    return f'''<samlp:Response xmlns:samlp="{SAMLP}" xmlns:saml="{SAML}" ID="_r{uuid.uuid4().hex}" Version="2.0" IssueInstant="{iso(0)}" Destination="{o.get('destination', acs)}"{irt_attr}>{o.get('prolog', '')}<saml:Issuer>{issuer}</saml:Issuer><samlp:Status><samlp:StatusCode Value="{status}"/></samlp:Status><saml:Assertion ID="{aid}" Version="2.0" IssueInstant="{iso(0)}"><saml:Issuer>{issuer}</saml:Issuer><ds:Signature xmlns:ds="{DSIG}"><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="{EXC}"/><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/><ds:Reference URI="#{aid}"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><ds:Transform Algorithm="{EXC}"/></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue/></ds:Reference></ds:SignedInfo><ds:SignatureValue/><ds:KeyInfo>{o.get('keyinfo', '<ds:KeyName>mock</ds:KeyName>')}</ds:KeyInfo></ds:Signature><saml:Subject><saml:NameID{f' Format="{o["nameid_format"]}"' if o.get('nameid_format') else ''}>{o.get('nameid', 'mock-user-1')}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData{irt_attr} Recipient="{o.get('recipient', acs)}" NotOnOrAfter="{iso(o.get('confirm_after', 300))}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="{iso(o.get('not_before', -30))}" NotOnOrAfter="{iso(o.get('not_after', 300))}"><saml:AudienceRestriction><saml:Audience>{o.get('audience', sp_entity)}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="{iso(0)}"{f' SessionIndex="{o["session_index"]}"' if o.get('session_index') else ''}><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement></saml:Assertion></samlp:Response>'''


def sign(xml, signer='mock-idp', with_cert=False, node=f'{SAML}:Assertion'):
    template = TEST_DIR / f'tpl-{uuid.uuid4().hex}.xml'
    signed = template.with_suffix('.signed.xml')
    if with_cert:
        xml = xml.replace('<ds:KeyName>mock</ds:KeyName>', '<ds:KeyName>mock</ds:KeyName><ds:X509Data/>')
    template.write_text(xml)
    try:
        r = subprocess.run([XMLSEC1, '--sign', '--id-attr:ID', node,
                            f'--privkey-pem:mock', f'{TEST_DIR / (signer + ".key")},{TEST_DIR / (signer + ".pem")}',
                            '--output', str(signed), str(template)], capture_output=True)
        assert r.returncode == 0, 'fixture signing failed'
        return signed.read_text()
    finally:
        template.unlink(missing_ok=True)
        signed.unlink(missing_ok=True)


def assertion_of(xml):
    return re.search(r'<saml:Assertion .*</saml:Assertion>', xml, re.S).group(0)


def fixture_suite(f, results):
    sso = MOCK_IDP + '/sso'
    f.provider('mock', MOCK_IDP, sso)
    sp_entity, acs = f.sp('mock')
    meta = expect(call('GET', f'/realms/{f.realm}/broker/mock/saml/metadata'), 200, 'SP metadata')[1]
    assert f'entityID="{sp_entity}"' in meta and f'Location="{acs}"' in meta and cert_b64(TEST_DIR / 'sp-signing.pem') in meta, 'metadata'
    user, victim = f.user('saml-user'), f.user('saml-victim')
    f.user('saml-lookalike')
    f.link('mock', MOCK_IDP, user, 'mock-user-1')
    f.link('mock', MOCK_IDP, victim, 'mock-victim')
    expect(call('POST', '/v1/identity-links', {'realm_id': f.realm, 'alias': 'mock', 'tenant_id': f.tenant, 'user_id': user,
           'issuer': 'https://evil.example', 'external_sub': 'x'}, ADMIN), 400, 'SAML link with wrong entity ID')

    def login(label, status=303, mutate=None, signer='mock-idp', **o):
        with_cert = o.pop('with_cert', False)
        tx = f.start('mock', sso)
        xml = sign(response(tx, acs, sp_entity, **o), signer, with_cert)
        if mutate:
            xml = mutate(xml, tx)
        return f.acs('mock', xml, tx, status, label), tx, xml

    # Positive: the exact signed assertion for the linked subject yields a session.
    ok, tx, signed_xml = login('signed assertion')
    assert ok[2]['Location'] == f.return_to, 'returns to the original OAuth request'
    session = next(c.split(';')[0].split('=', 1)[1] for c in ok[2].get_all('Set-Cookie') if c.startswith('identity_session='))
    assert expect(call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + session}), 200, 'me')[1]['user_id'] == user
    assert 'identity_saml_binding=;' in ''.join(ok[2].get_all('Set-Cookie')), 'binding cookie cleared'
    results.append('fixtures: xmlsec1-signed assertion accepted for the linked NameID')

    # Replay.
    f.acs('mock', signed_xml, tx, 401, 'same response replayed')
    tx2 = f.start('mock', sso)
    f.acs('mock', signed_xml, tx2, 400, 'response replayed into a new transaction')
    aid = '_a' + uuid.uuid4().hex
    login('first use of assertion ID', assertion_id=aid)
    login('reused assertion ID with fresh InResponseTo', 401, assertion_id=aid)
    results.append('fixtures: response replay, cross-transaction replay, assertion-ID replay')

    # Login CSRF: an attacker's valid response cannot be completed in another browser.
    tx = f.start('mock', sso)
    xml = sign(response(tx, acs, sp_entity))
    f.acs('mock', xml, tx, 401, 'ACS without binding cookie', cookie='')
    other = f.start('mock', sso)
    f.acs('mock', xml, tx, 401, "ACS with another browser's binding", cookie=other['cookie'])
    f.acs('mock', xml, tx, 303, 'bound browser still completes')
    results.append('fixtures: RelayState bound to initiating browser')

    # Signature integrity and trust anchors.
    login('NameID changed after signing', 401, mutate=lambda x, t: x.replace('mock-user-1', 'mock-victim'))
    login('issuer of response changed after signing', 400, mutate=lambda x, t: x.replace(f'<saml:Issuer>{MOCK_IDP}</saml:Issuer><samlp:Status>', '<saml:Issuer>https://evil.example</saml:Issuer><samlp:Status>'))
    login('untrusted signing key', 401, signer='attacker')
    login('untrusted key with embedded certificate', 401, signer='attacker', with_cert=True)
    login('trusted key with embedded certificate hint', 303, with_cert=True)
    login('comment truncation in signed NameID', 400, nameid='mock-victim<!---->.attacker')
    login('processing instruction in signed NameID', 400, nameid='mock-victim<?x y?>.attacker')
    results.append('fixtures: tamper, untrusted/embedded keys, comment-truncation account takeover')

    # Signature wrapping (XSW): the signed assertion is moved and an unsigned one is substituted.
    evil = lambda x: assertion_of(x).replace('mock-user-1', 'mock-victim').replace(' ID="_a', ' ID="_evil')  # noqa: E731
    login('XSW: signed assertion in Extensions, evil sibling', 400,
          mutate=lambda x, t: x.replace(assertion_of(x), evil(x)).replace('<samlp:Status>', f'<samlp:Extensions>{assertion_of(x)}</samlp:Extensions><samlp:Status>'))
    login('XSW: evil assertion appended after signed', 400, mutate=lambda x, t: x.replace('</samlp:Response>', evil(x) + '</samlp:Response>'))
    login('XSW: evil assertion before signed', 400, mutate=lambda x, t: x.replace(assertion_of(x), evil(x) + assertion_of(x)))
    login('XSW: duplicate assertion ID', 400, mutate=lambda x, t: x.replace('</samlp:Response>', assertion_of(x).replace('mock-user-1', 'mock-victim') + '</samlp:Response>'))
    login('XSW: signed assertion nested inside evil assertion', 400,
          mutate=lambda x, t: x.replace(assertion_of(x), evil(x).replace('</saml:Assertion>', assertion_of(x) + '</saml:Assertion>')))
    results.append('fixtures: XML signature wrapping variants rejected')

    # Optional Response-level signature (IdP "sign documents"): verified, never just tolerated.
    def response_signed(signer):
        def mutate(xml, tx):
            rid = re.search(r'<samlp:Response [^>]*ID="([^"]+)"', xml).group(1)
            xml = re.sub(r'^<\?xml[^>]*\?>\s*', '', xml).replace('</saml:Issuer>', '</saml:Issuer>' + sig_template(rid), 1)
            return sign(xml, signer, node=f'{SAMLP}:Response')
        return mutate
    login('Response and assertion both signed', 303, mutate=response_signed('mock-idp'))
    login('Response signed by untrusted key', 401, mutate=response_signed('attacker'))
    login('Response attribute changed after Response signing', 401,
          mutate=lambda x, t: re.sub(r'(<samlp:Response [^>]*IssueInstant=")[^"]+', r'\g<1>2020-01-01T00:00:00Z', response_signed('mock-idp')(x, t), count=1))
    results.append('fixtures: optional Response-level signature verified against pinned keys (untrusted or tampered rejected)')

    # Protocol bindings: every value is validly signed but wrong for this SP/request.
    for label, o in [
        ('wrong audience', {'audience': 'https://other-sp.example'}),
        ('wrong Destination', {'destination': 'https://other-sp.example/acs'}),
        ('wrong Recipient', {'recipient': 'https://other-sp.example/acs'}),
        ('wrong InResponseTo', {'in_response_to': '_not-our-request'}),
        ('unsolicited response', {'in_response_to': None}),
        ('wrong issuer', {'issuer': 'https://evil.example'}),
        ('expired assertion', {'not_before': -7200, 'not_after': -3600, 'confirm_after': -3600}),
        ('assertion not yet valid', {'not_before': 3600, 'not_after': 3900}),
        ('over-long validity window', {'not_before': -30, 'not_after': 7200}),
        ('non-success status', {'saml_status': 'urn:oasis:names:tc:SAML:2.0:status:Requester'}),
    ]:
        login(label, 400, **o)
    unlinked, _, _ = login('unlinked subject with lookalike name', 303, nameid='saml-lookalike')
    fed.sql = sql
    fed.assert_first_login(unlinked, 'saml-lookalike')
    # Completing first-broker-login by proving a local account links it and keeps SLO state.
    pending = next(c.split(';')[0] for c in unlinked[2].get_all('Set-Cookie') if c.startswith('identity_first_login='))
    linker = expect(call('POST', '/v1/users', {'tenant_id': f.tenant, 'username': 'saml-linker'}, ADMIN), 201, 'linker')[1]['id']
    linker_password = secrets.token_urlsafe(18)
    expect(call('POST', '/v1/credentials/password', {'tenant_id': f.tenant, 'user_id': linker, 'password': linker_password}, ADMIN), 204, 'linker password')
    linked = expect(call('POST', '/browser/first-broker-login', {'op': 'link', 'username': 'saml-linker', 'password': linker_password},
                         {'Cookie': pending, 'Origin': fed.ORIGIN}, form=True), 303, 'SAML first-broker-login link')
    assert linked[2]['Location'] == f.return_to, 'first-broker-login returns to the OAuth request'
    linked_session = next(c.split(';')[0].split('=', 1)[1] for c in linked[2].get_all('Set-Cookie') if c.startswith('identity_session='))
    assert expect(call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + linked_session}), 200, 'linked me')[1]['user_id'] == linker
    assert sql(f"SELECT count(*) FROM federation_saml_sessions WHERE user_id='{linker}' AND name_id='saml-lookalike'") == '1', 'SAML session recorded for SLO'
    expect(login('linked subject logs in directly', 303, nameid='saml-lookalike')[0], 303, 'linked after first login')
    results.append('fixtures: audience/destination/recipient/InResponseTo/issuer/time-window/status, no auto-link')

    # Parser and encrypted-structure hardening.
    tx = f.start('mock', sso)
    f.acs('mock', '<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + response(tx, acs, sp_entity), tx, 400, 'DTD / XXE')
    f.acs('mock', '', tx, 400, 'non-base64 body', raw='%%%')
    f.acs('mock', '', tx, 413, 'oversized response', raw='A' * (1024 * 1024 + 4))
    enc = lambda alg, extra='': (f'<samlp:Response xmlns:samlp="{SAMLP}" xmlns:saml="{SAML}" xmlns:xenc="http://www.w3.org/2001/04/xmlenc#" ID="_r1" Version="2.0">'  # noqa: E731
                                 f'<saml:EncryptedAssertion><xenc:EncryptedData><xenc:EncryptionMethod Algorithm="{alg}"/></xenc:EncryptedData></saml:EncryptedAssertion>{extra}</samlp:Response>')
    f.acs('mock', enc('http://www.w3.org/2001/04/xmlenc#aes128-cbc'), tx, 400, 'CBC-mode encrypted assertion')
    f.acs('mock', enc('http://www.w3.org/2009/xmlenc11#aes256-gcm', '<saml:Assertion ID="_x"/>'), tx, 400, 'encrypted plus clear assertion')
    f.acs('mock', enc('http://www.w3.org/2009/xmlenc11#aes256-gcm'), tx, 400, 'encrypted assertion without EncryptedKey')
    results.append('fixtures: DTD/XXE, encoding, size cap, CBC/mixed/keyless encrypted assertions')


# ---------------------------------------------------------------- SAML-02 Single Logout
RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256'
MOCK_SLO = MOCK_IDP + '/slo'
PERSISTENT = 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent'


def pct(v):
    return urllib.parse.quote(v, safe='')


def deflate(xml):
    c = zlib.compressobj(wbits=-15)
    return base64.b64encode(c.compress(xml.encode()) + c.flush()).decode()


def rsa_sign(data, signer):
    out = subprocess.run(['openssl', 'dgst', '-sha256', '-sign', str(TEST_DIR / f'{signer}.key')],
                         input=data.encode(), capture_output=True, check=True).stdout
    return base64.b64encode(out).decode()


def rsa_verify(data, signature_b64, cert):
    tmp = TEST_DIR / f'v-{uuid.uuid4().hex}'
    pub, sig = tmp.with_suffix('.pub'), tmp.with_suffix('.sig')
    try:
        pub.write_bytes(subprocess.run(['openssl', 'x509', '-in', str(cert), '-pubkey', '-noout'],
                                       capture_output=True, check=True).stdout)
        sig.write_bytes(base64.b64decode(signature_b64))
        return subprocess.run(['openssl', 'dgst', '-sha256', '-verify', str(pub), '-signature', str(sig)],
                              input=data.encode(), capture_output=True).returncode == 0
    finally:
        pub.unlink(missing_ok=True)
        sig.unlink(missing_ok=True)


def redirect_query(param, xml, relay=None, signer='mock-idp'):
    parts = [f'{param}={pct(deflate(xml))}'] + ([f'RelayState={pct(relay)}'] if relay is not None else []) + [f'SigAlg={pct(RSA_SHA256)}']
    signed = '&'.join(parts)
    return signed + '&Signature=' + pct(rsa_sign(signed, signer))


def sp_message(location, param, target):
    """A Redirect-binding message from our SP: right target, valid SP signature; returns (xml, relay)."""
    assert location.startswith(target + '?'), f'SP logout message goes to {target}'
    segs = dict(s.split('=', 1) for s in urllib.parse.urlsplit(location).query.split('&'))
    signed = '&'.join(f'{k}={segs[k]}' for k in (param, 'RelayState', 'SigAlg') if k in segs)
    assert urllib.parse.unquote_plus(segs['SigAlg']) == RSA_SHA256
    assert rsa_verify(signed, urllib.parse.unquote_plus(segs['Signature']), TEST_DIR / 'sp-signing.pem'), 'SP signed the logout message'
    xml = zlib.decompress(base64.b64decode(urllib.parse.unquote_plus(segs[param])), -15).decode()
    return xml, urllib.parse.unquote_plus(segs['RelayState']) if 'RelayState' in segs else None


def sig_template(ref):
    return (f'<ds:Signature xmlns:ds="{DSIG}"><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="{EXC}"/><ds:SignatureMethod Algorithm="{RSA_SHA256}"/>'
            f'<ds:Reference URI="#{ref}"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><ds:Transform Algorithm="{EXC}"/></ds:Transforms>'
            f'<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue/></ds:Reference></ds:SignedInfo><ds:SignatureValue/><ds:KeyInfo><ds:KeyName>mock</ds:KeyName></ds:KeyInfo></ds:Signature>')


def logout_request(f, alias, nameid, indexes=(), xml_sig=False, **o):
    rid = '_l' + uuid.uuid4().hex
    fmt = f' Format="{o["format"]}"' if 'format' in o else ''
    noa = f' NotOnOrAfter="{iso(o["not_on_or_after"])}"' if 'not_on_or_after' in o else ''
    idx = ''.join(f'<samlp:SessionIndex>{i}</samlp:SessionIndex>' for i in indexes)
    return rid, (f'<samlp:LogoutRequest xmlns:samlp="{SAMLP}" xmlns:saml="{SAML}" ID="{rid}" Version="2.0" IssueInstant="{iso(o.get("issued", 0))}" '
                 f'Destination="{o.get("destination", f.slo(alias))}"{noa}><saml:Issuer>{o.get("issuer", MOCK_IDP)}</saml:Issuer>'
                 f'{sig_template(rid) if xml_sig else ""}<saml:NameID{fmt}>{nameid}</saml:NameID>{idx}</samlp:LogoutRequest>')


def logout_response(f, alias, in_response_to, xml_sig=False, status='urn:oasis:names:tc:SAML:2.0:status:Success'):
    rid = '_lr' + uuid.uuid4().hex
    return (f'<samlp:LogoutResponse xmlns:samlp="{SAMLP}" xmlns:saml="{SAML}" ID="{rid}" Version="2.0" IssueInstant="{iso(0)}" '
            f'Destination="{f.slo(alias)}" InResponseTo="{in_response_to}"><saml:Issuer>{MOCK_IDP}</saml:Issuer>'
            f'{sig_template(rid) if xml_sig else ""}<samlp:Status><samlp:StatusCode Value="{status}"/></samlp:Status></samlp:LogoutResponse>')


def session_of(headers):
    return next(c.split(';')[0].split('=', 1)[1] for c in headers.get_all('Set-Cookie') if c.startswith('identity_session='))


def alive(token):
    return call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + token})[0] == 200


def slo_suite(f, results):
    alias, sso = 'mock', MOCK_IDP + '/sso'
    f.provider(alias, MOCK_IDP, sso, slo=MOCK_SLO)
    sp_entity, acs = f.sp(alias)
    path = f'/realms/{f.realm}/broker/{alias}/saml/slo'
    meta = expect(call('GET', f'/realms/{f.realm}/broker/{alias}/saml/metadata'), 200, 'SP metadata')[1]
    for binding in ('HTTP-Redirect', 'HTTP-POST'):
        assert f'<md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:{binding}" Location="{f.slo(alias)}"/>' in meta
    expect(call('POST', '/v1/identity-providers', {'realm_id': f.realm, 'alias': 'bad-slo', 'protocol': 'saml', 'display_name': 'x',
           'configuration': {'idp_entity_id': MOCK_IDP, 'sso_redirect_url': sso, 'slo_redirect_url': 'http://idp.mock.example/slo'}}, ADMIN), 400, 'non-HTTPS SLO URL')
    alice, bob = f.user('slo-alice'), f.user('slo-bob')
    f.link(alias, MOCK_IDP, alice, 'alice')
    f.link(alias, MOCK_IDP, bob, 'bob')

    def login(nameid, index, fmt=None):
        tx = f.start(alias, sso)
        xml = sign(response(tx, acs, sp_entity, nameid=nameid, session_index=index, nameid_format=fmt))
        return session_of(f.acs(alias, xml, tx, 303, f'login {nameid}/{index}')[2])

    def idp_get(xml, status, label, relay='idp-relay', signer='mock-idp', mutate=None, cookie=None):
        query = redirect_query('SAMLRequest', xml, relay, signer)
        query = mutate(query) if mutate else query
        return expect(call('GET', f'{path}?{query}', headers={'Cookie': f'identity_session={cookie}'} if cookie else {}), status, label)

    def idp_post(xml, status, label, param='SAMLRequest', relay='post-relay'):
        return expect(call('POST', path, {param: base64.b64encode(xml.encode()).decode(), 'RelayState': relay}, {}, True), status, label)

    a, b, c = login('alice', 'idx-a'), login('alice', 'idx-b'), login('alice', 'idx-c')
    d = login('bob', 'idx-a')

    # IdP-initiated, HTTP-Redirect: ends only alice's idx-a session.
    rid, xml = logout_request(f, alias, 'alice', ['idx-a'])
    r = idp_get(xml, 303, 'IdP-initiated Redirect LogoutRequest', cookie=a)
    resp, relay = sp_message(r[2]['Location'], 'SAMLResponse', MOCK_SLO)
    assert relay == 'idp-relay' and f'InResponseTo="{rid}"' in resp and 'status:Success' in resp and f'Destination="{MOCK_SLO}"' in resp
    assert 'identity_session=;' in ''.join(r[2].get_all('Set-Cookie') or []), 'ended browser session cookie cleared'
    assert not alive(a) and alive(b) and alive(c) and alive(d), 'only the matching subject + SessionIndex ends'
    idp_get(xml, 401, 'replayed LogoutRequest')
    results.append('slo fixtures: IdP-initiated Redirect LogoutRequest ends only the matching NameID + SessionIndex; signed LogoutResponse echoes RelayState; replay refused')

    rid, xml = logout_request(f, alias, 'alice', ['idx-b'])
    idp_get(xml, 400, 'unsigned Redirect LogoutRequest', mutate=lambda q: q.split('&SigAlg=')[0])
    idp_get(xml, 401, 'Redirect LogoutRequest signed by untrusted key', signer='attacker')
    idp_get(xml, 401, 'RelayState changed after signing', mutate=lambda q: q.replace('RelayState=idp-relay', 'RelayState=other'))
    idp_get(xml, 401, 'SAMLRequest swapped after signing',
            mutate=lambda q: q.replace(q.split('&')[0], 'SAMLRequest=' + pct(deflate(xml.replace('idx-b', 'idx-c')))))
    for label, o in [('wrong Destination', {'destination': 'https://other-sp.example/slo'}), ('wrong issuer', {'issuer': 'https://evil.example'}),
                     ('stale IssueInstant', {'issued': -3600}), ('future IssueInstant', {'issued': 3600}), ('expired NotOnOrAfter', {'not_on_or_after': -600})]:
        idp_get(logout_request(f, alias, 'alice', ['idx-b'], **o)[1], 400, label)
    idp_get(logout_request(f, alias, 'al<!---->ice', ['idx-b'])[1], 400, 'comment inside NameID')
    idp_get(logout_request(f, alias, 'alice', ['idx-b'], xml_sig=True)[1], 400, 'XML signature inside Redirect binding')
    assert alive(b) and alive(c) and alive(d), 'rejected LogoutRequests end nothing'
    results.append('slo fixtures: unsigned, untrusted, tampered, wrong destination/issuer, stale/future/expired, comment and mixed-binding LogoutRequests rejected')

    # IdP-initiated, HTTP-POST with enveloped signature and no SessionIndex: all of alice's sessions.
    rid, template = logout_request(f, alias, 'alice', [], xml_sig=True)
    signed = sign(template, node=f'{SAMLP}:LogoutRequest')
    idp_post(template, 401, 'POST LogoutRequest with empty signature')
    idp_post(logout_request(f, alias, 'alice', [])[1], 401, 'POST LogoutRequest without signature')
    idp_post(sign(template, 'attacker', node=f'{SAMLP}:LogoutRequest'), 401, 'POST LogoutRequest signed by untrusted key')
    idp_post(signed.replace('>alice<', '>bob<'), 401, 'POST NameID changed after signing')
    signed_body = re.sub(r"^<\?xml[^>]*\?>\s*", "", signed)
    wrapped = (f'<samlp:LogoutRequest xmlns:samlp="{SAMLP}" xmlns:saml="{SAML}" ID="_evil{uuid.uuid4().hex}" Version="2.0" IssueInstant="{iso(0)}" '
               f'Destination="{f.slo(alias)}"><saml:Issuer>{MOCK_IDP}</saml:Issuer><samlp:Extensions>{signed_body}</samlp:Extensions><saml:NameID>bob</saml:NameID></samlp:LogoutRequest>')
    idp_post(wrapped, 401, 'XSW: signed request wrapped in an unsigned one')
    assert alive(b) and alive(c) and alive(d)
    r = idp_post(signed, 303, 'IdP-initiated POST LogoutRequest')
    resp, relay = sp_message(r[2]['Location'], 'SAMLResponse', MOCK_SLO)
    assert relay == 'post-relay' and f'InResponseTo="{rid}"' in resp
    assert not alive(b) and not alive(c) and alive(d), 'no SessionIndex ends every session of that subject only'
    idp_post(signed, 401, 'replayed POST LogoutRequest')
    e = login('bob', 'idx-e', PERSISTENT)
    idp_get(logout_request(f, alias, 'bob', ['idx-e'], format='urn:oasis:names:tc:SAML:2.0:nameid-format:transient')[1], 303, 'LogoutRequest with another NameID format')
    assert alive(e) and alive(d), 'a different NameID format is a different subject'
    results.append('slo fixtures: POST LogoutRequest with enveloped signature; wrapping/tamper/untrusted rejected; no SessionIndex ends all of that subject; NameID format respected')

    # SP-initiated: LogoutRequest carries NameID, Format and SessionIndex; response over both bindings.
    start = f'/realms/{f.realm}/broker/{alias}/saml/logout'

    def sp_logout(token, label):
        r = expect(call('POST', start, None, {'Cookie': f'identity_session={token}', 'Origin': ORIGIN}), 303, label)
        xml, relay = sp_message(r[2]['Location'], 'SAMLRequest', MOCK_SLO)
        return xml, relay, re.search(r' ID="([^"]+)"', xml).group(1)

    g = login('alice', 'idx-g', PERSISTENT)
    expect(call('POST', start, None, {'Cookie': f'identity_session={g}'}), 403, 'SP logout without same-origin Origin')
    req, relay, req_id = sp_logout(g, 'SP-initiated logout')
    assert '<samlp:SessionIndex>idx-g</samlp:SessionIndex>' in req and f'Format="{PERSISTENT}">alice</saml:NameID>' in req
    assert not alive(g), 'local session ends before the browser leaves'
    expect(call('POST', start, None, {'Cookie': f'identity_session={g}', 'Origin': ORIGIN}), 401, 'logout with an ended session')

    def sp_get(xml, relay, status, label, signer='mock-idp'):
        return expect(call('GET', f'{path}?{redirect_query("SAMLResponse", xml, relay, signer)}'), status, label)

    sp_get(logout_response(f, alias, '_not-our-request'), relay, 401, 'LogoutResponse to an unknown request')
    sp_get(logout_response(f, alias, req_id), relay, 401, 'LogoutResponse signed by untrusted key', signer='attacker')
    sp_get(logout_response(f, alias, req_id, status='urn:oasis:names:tc:SAML:2.0:status:Requester'), relay, 400, 'unsuccessful LogoutResponse')
    ok = logout_response(f, alias, req_id)
    sp_get(ok, 'wrong-relay', 401, 'LogoutResponse with another RelayState')
    assert 'Logout completed' in sp_get(ok, relay, 200, 'Redirect LogoutResponse')[1]
    sp_get(ok, relay, 401, 'replayed LogoutResponse')
    h = login('alice', 'idx-h')
    _, relay, req_id = sp_logout(h, 'second SP-initiated logout')
    template = logout_response(f, alias, req_id, xml_sig=True)
    idp_post(template, 401, 'POST LogoutResponse with empty signature', param='SAMLResponse', relay=relay)
    signed = sign(template, node=f'{SAMLP}:LogoutResponse')
    idp_post(signed, 200, 'POST LogoutResponse', param='SAMLResponse', relay=relay)
    idp_post(signed, 401, 'replayed POST LogoutResponse', param='SAMLResponse', relay=relay)
    results.append('slo fixtures: SP-initiated LogoutRequest with NameID/Format/SessionIndex, session ended first; Redirect and POST LogoutResponses correlated, signed and single-use')


# ---------------------------------------------------------------- Rust reference SAML IdP
def post_form(page):
    action = html.unescape(re.search(r'<form[^>]*action="([^"]+)"', page, re.I).group(1))
    fields = {m.group(1): html.unescape(m.group(2))
              for m in re.finditer(r'name="(SAMLRequest|SAMLResponse|RelayState)"\s+value="([^"]*)"', page, re.I)}
    return action, fields


def reference_suite(f, results, env_out):
    proc, admin, log = fed.start_reference_idp(TEST_DIR / 'reference-idp.pem')
    try:
        env_out['reference_idp'] = 'backend/target/debug/reference_idp'
        password = secrets.token_urlsafe(24)
        for username in ('fed-user', 'fed-unlinked'):
            fed.idp_admin(admin, 'POST', '/admin/users', {'username': username, 'password': password})
        local = f.user('kc-user')
        for alias, encrypt in (('keycloak', False), ('keycloak-enc', True)):
            sp_entity, acs = f.sp(alias)
            body = {
                'entity_id': sp_entity, 'acs': acs, 'slo': f.slo(alias),
                'signing_certificate': cert_b64(TEST_DIR / 'sp-signing.pem'),
                'sign_response': False, 'encrypt': encrypt, 'force_post': False,
            }
            if encrypt:
                body['encryption_certificate'] = cert_b64(TEST_DIR / 'sp-decryption.pem')
            fed.idp_admin(admin, 'POST', '/admin/saml-clients', body)
            f.provider(alias, KC_ENTITY, KC_SSO)
            f.link(alias, KC_ENTITY, local, 'fed-user')

        def idp_login(alias, username, status, label, browser=None):
            browser = browser or fed.Browser()
            tx = f.start(alias, KC_SSO)
            code, page, _ = browser.open(tx['location'])
            assert code == 200 and ('idp-form-login' in page or 'SAMLResponse' in page), f'reference IdP accepted our signed AuthnRequest ({code})'
            if 'idp-form-login' in page:  # an existing SSO session answers directly
                action = html.unescape(re.search(r'<form[^>]*id="idp-form-login"[^>]*action="([^"]+)"', page, re.S).group(1))
                code, page, _ = browser.open(action, {'username': username, 'password': password})
            assert code == 200, f'reference IdP POST-binding page: {code} {page[:200]}'
            target, fields = post_form(page)
            assert target == f.sp(alias)[1] and fields.get('RelayState') == tx['relay'], 'POST binding to our ACS with our RelayState'
            xml = base64.b64decode(fields['SAMLResponse']).decode()
            (TEST_DIR / f'ref-{alias}-response.xml').write_text(xml)
            env_out.setdefault('reference_responses', {})[alias] = {
                'encrypted_assertion': 'EncryptedAssertion' in xml,
                'signatures': len(re.findall(r'<\w+:Signature[\s>]', xml)),
            }
            return f.acs(alias, '', tx, status, label, raw=fields['SAMLResponse'])

        ok = idp_login('keycloak', 'fed-user', 303, 'reference signed assertion')
        session = next(c.split(';')[0].split('=', 1)[1] for c in ok[2].get_all('Set-Cookie') if c.startswith('identity_session='))
        assert expect(call('GET', '/v1/me', headers={'Authorization': 'Bearer ' + session}), 200, 'me')[1]['user_id'] == local
        results.append('reference: signed AuthnRequest accepted; signed assertion via HTTP-POST yields session')
        fed.assert_first_login(idp_login('keycloak', 'fed-unlinked', 303, 'unlinked reference user'))
        results.append('reference: unlinked SAML subject gets first-broker-login, no session or auto-link')
        idp_login('keycloak-enc', 'fed-user', 303, 'reference encrypted assertion')
        assert env_out['reference_responses']['keycloak-enc']['encrypted_assertion'], 'reference IdP encrypted the assertion'
        results.append('reference: AES-256-GCM/RSA-OAEP encrypted, signed assertion decrypted and verified')

        # SAML-02: two document-signing clients with front-channel logout. kc-a gets Redirect-binding
        # logout messages, kc-b is forced to the POST binding.
        for alias, force_post in (('kc-a', False), ('kc-b', True)):
            sp_entity, acs = f.sp(alias)
            fed.idp_admin(admin, 'POST', '/admin/saml-clients', {
                'entity_id': sp_entity, 'acs': acs, 'slo': f.slo(alias),
                'signing_certificate': cert_b64(TEST_DIR / 'sp-signing.pem'),
                'sign_response': True, 'encrypt': False, 'force_post': force_post,
            })
            f.provider(alias, KC_ENTITY, KC_SSO, slo=KC_SSO)
            f.link(alias, KC_ENTITY, local, 'fed-user')
        browser = fed.Browser()
        sa = session_of(idp_login('kc-a', 'fed-user', 303, 'reference login (document + assertion signed)', browser)[2])
        sb = session_of(idp_login('kc-b', 'fed-user', 303, 'reference SSO login to second SP', browser)[2])
        sb2 = session_of(idp_login('kc-b', 'fed-user', 303, 'reference login from another browser')[2])
        assert alive(sa) and alive(sb) and alive(sb2)
        assert env_out['reference_responses']['kc-a']['signatures'] == 2, 'reference IdP signed both the Response and the assertion'
        results.append('reference: Response-level and assertion signatures both verified')

        r = expect(call('POST', f'/realms/{f.realm}/broker/kc-a/saml/logout', None,
                        {'Cookie': f'identity_session={sa}', 'Origin': ORIGIN}), 303, 'SP-initiated logout to the reference IdP')
        assert not alive(sa)
        hops, url, data, finished = [], r[2]['Location'], None, False
        for _ in range(12):
            if url.startswith(ORIGIN):
                local_path = url[len(ORIGIN):]
                kind = next(k for k in ('SAMLRequest', 'SAMLResponse') if k in (data or {}) or k + '=' in url)
                hops.append({'to': 'sp', 'binding': 'POST' if data else 'Redirect', 'message': kind})
                code, body, headers = call('POST', local_path, data, {}, True) if data else call('GET', local_path)
                assert code in (200, 303), f'SP refused reference IdP {kind} over {hops[-1]["binding"]}: {code} {body}'
                if code == 200:
                    finished = 'Logout completed' in body
                    break
                url, data = headers['Location'], None
                continue
            code, page, headers = browser.open(url, data)
            if code in (302, 303):
                url, data = headers['Location'], None
            elif code == 200 and 'SAML' in page and '<form' in page.lower():
                url, data = post_form(page)
            else:
                raise AssertionError(f'unexpected reference IdP logout step: {code} {page[:300]}')
        assert finished, 'reference IdP returned a LogoutResponse that completed the SP-initiated logout'
        assert {'to': 'sp', 'binding': 'POST', 'message': 'SAMLRequest'} in hops, 'reference IdP sent kc-b a POST LogoutRequest'
        assert hops[-1] == {'to': 'sp', 'binding': 'Redirect', 'message': 'SAMLResponse'}, 'Redirect LogoutResponse to kc-a'
        assert not alive(sb), 'IdP-initiated LogoutRequest ended the session in the same SSO session'
        assert alive(sb2), 'a session from another browser (other SessionIndex) survives'
        env_out['reference_logout_hops'] = hops
        results.append('reference: SP-initiated SLO with SessionIndex; front-channel POST LogoutRequest ends only the matching session; signed Redirect LogoutResponse completes')
        rollover_suite(f, results, env_out, admin, idp_login, local)
    finally:
        fed.stop_reference_idp(proc, log)


# ---------------------------------------------------------------- SAML-03 SP key rollover
class SecondaryApi:
    """Another API process on the same database and origin, with different SP key files.
    Test calls go to it for the duration of the `with` block."""
    PORT = 8081

    def __init__(self, label, **overrides):
        self.label, self.env = label, os.environ.copy()
        self.env['LISTEN_ADDR'] = f'127.0.0.1:{self.PORT}'
        for key, value in overrides.items():
            self.env.pop(key, None) if value is None else self.env.__setitem__(key, str(value))

    def __enter__(self):
        import mfa_regression
        self.log = open(TEST_DIR / f'api-{self.label}.log', 'w')
        self.process = subprocess.Popen([str(ROOT_DIR / 'backend/target/debug/identity-api')], env=self.env, cwd=ROOT_DIR,
                                        stdout=self.log, stderr=subprocess.STDOUT)
        root = f'http://127.0.0.1:{self.PORT}'
        for _ in range(100):
            assert self.process.poll() is None, f'secondary API {self.label} exited'
            try:
                with urllib.request.urlopen(root + '/health', timeout=1) as r:
                    if r.status == 200:
                        break
            except OSError:
                pass
            time.sleep(0.2)
        else:
            raise AssertionError('secondary API health timeout')
        self.previous, mfa_regression.ROOT = mfa_regression.ROOT, root
        return self

    def __exit__(self, *exc):
        import mfa_regression
        mfa_regression.ROOT = self.previous
        self.process.terminate()
        self.process.wait(timeout=10)
        self.log.close()

    def output(self):
        return (TEST_DIR / f'api-{self.label}.log').read_text()


def published(meta):
    """(signing certificates in order, encryption certificates) from SP metadata."""
    def certs(use):
        return [re.sub(r'\s', '', c) for block in re.findall(rf'<md:KeyDescriptor use="{use}">(.*?)</md:KeyDescriptor>', meta, re.S)
                for c in re.findall(r'<ds:X509Certificate>([^<]+)</ds:X509Certificate>', block)]
    return certs('signing'), certs('encryption')


def rollover_suite(f, results, env_out, admin, idp_login, local):
    alias = 'kc-r'
    s1, s2 = (cert_b64(TEST_DIR / n) for n in ('sp-signing.pem', 'sp-signing-2.pem'))
    e1, e2 = (cert_b64(TEST_DIR / n) for n in ('sp-decryption.pem', 'sp-decryption-2.pem'))
    f.provider(alias, KC_ENTITY, KC_SSO)
    f.link(alias, KC_ENTITY, local, 'fed-user')
    phases = []

    def import_metadata(label, expect_signing, expect_encryption):
        """Import SP metadata. The reference IdP keeps the last signing certificate, as Keycloak 26.4.2 did."""
        meta = expect(call('GET', f'/realms/{f.realm}/broker/{alias}/saml/metadata'), 200, f'{label}: metadata')[1]
        assert re.search(r'validUntil="\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ"', meta), 'metadata carries validUntil'
        rep = fed.idp_admin(admin, 'POST', '/admin/saml-clients/import?sign_response=false&encrypt=true&force_post=false',
                            meta, 'text/plain')[1]
        attrs = rep.get('attributes', {})
        took = {s1: 'S1', s2: 'S2'}.get(attrs.get('saml.signing.certificate'), 'other')
        assert attrs.get('saml.signing.certificate') == expect_signing, f'{label}: importer took the active signing certificate (took {took})'
        assert attrs.get('saml.encryption.certificate') == expect_encryption, f'{label}: importer took the active encryption certificate'
        return published(meta)

    def login(label):
        ok = idp_login(alias, 'fed-user', 303, label)
        assert env_out['reference_responses'][alias]['encrypted_assertion'], f'{label}: reference IdP encrypted the assertion'
        assert alive(session_of(ok[2]))
        return base64.b64encode((TEST_DIR / f'ref-{alias}-response.xml').read_bytes()).decode()

    def stale_replay(captured, status, label):
        tx = f.start(alias, KC_SSO)
        return f.acs(alias, '', tx, status, label, raw=captured)

    # Phase 0 (harness API): signing S1, decryption E1.
    assert import_metadata('phase 0', s1, e1) == ([s1], [e1]), 'phase 0 publishes S1 and E1 only'
    to_e1 = login('phase 0: encrypted to E1')
    phases.append({'phase': 0, 'signing': 'S1 active', 'decryption': 'E1 active', 'published_signing': ['S1'], 'published_encryption': ['E1']})

    # Phase 1: E2 promoted with E1 retiring (decrypt-only); S2 pre-published as next.
    with SecondaryApi('phase1', SAML_SP_NEXT_SIGNING_CERT_PEM=TEST_DIR / 'sp-signing-2.pem',
                      SAML_SP_DECRYPTION_KEY_PEM=TEST_DIR / 'sp-decryption-2.key', SAML_SP_DECRYPTION_CERT_PEM=TEST_DIR / 'sp-decryption-2.pem',
                      SAML_SP_RETIRING_DECRYPTION_KEYS_PEM=TEST_DIR / 'sp-decryption.key'):
        meta = expect(call('GET', f'/realms/{f.realm}/broker/{alias}/saml/metadata'), 200, 'phase 1 metadata')[1]
        assert published(meta) == ([s2, s1], [e2]), 'phase 1 publishes next S2 then active S1 last, and only E2 for encryption'
        login('phase 1: IdP still encrypting to retiring E1')
        stale_replay(to_e1, 400, 'phase 1: old E1 response decrypts, then fails correlation')
        import_metadata('phase 1', s1, e2)
        login('phase 1: encrypted to E2 after metadata refresh')
    phases.append({'phase': 1, 'signing': 'S1 active, S2 next', 'decryption': 'E2 active, E1 retiring', 'published_signing': ['S2', 'S1'], 'published_encryption': ['E2']})
    results.append('rollover: assertions to the retiring decryption key still decrypt; metadata publishes the next signing and only the active encryption certificate')

    # Phase 2: S2 promoted with S1 retiring; E1 removed.
    with SecondaryApi('phase2', SAML_SP_SIGNING_KEY_PEM=TEST_DIR / 'sp-signing-2.key', SAML_SP_SIGNING_CERT_PEM=TEST_DIR / 'sp-signing-2.pem',
                      SAML_SP_RETIRING_CERTS_PEM=TEST_DIR / 'sp-signing.pem',
                      SAML_SP_DECRYPTION_KEY_PEM=TEST_DIR / 'sp-decryption-2.key', SAML_SP_DECRYPTION_CERT_PEM=TEST_DIR / 'sp-decryption-2.pem'):
        meta = expect(call('GET', f'/realms/{f.realm}/broker/{alias}/saml/metadata'), 200, 'phase 2 metadata')[1]
        assert published(meta) == ([s1, s2], [e2]), 'phase 2 publishes retiring S1 then active S2 last'
        tx = f.start(alias, KC_SSO)
        code, page, _ = fed.Browser().open(tx['location'])
        assert 'idp-form-login' not in page, f'reference IdP refuses an AuthnRequest signed by S2 before it imports metadata ({code})'
        r = stale_replay(to_e1, 401, 'phase 2: response encrypted to removed E1 rejected')
        assert 'decryption' in json.dumps(r[1]), 'rejected at decryption'
        import_metadata('phase 2', s2, e2)
        login('phase 2: S2-signed request accepted and E2 decrypts after refresh')
    phases.append({'phase': 2, 'signing': 'S2 active, S1 retiring', 'decryption': 'E2 active', 'published_signing': ['S1', 'S2'], 'published_encryption': ['E2']})
    results.append('rollover: promoted signing key works once the IdP imports metadata; removed decryption key is no longer accepted')

    # Phase 3: a decryption certificate that does not match its key fails closed.
    with SecondaryApi('phase3', SAML_SP_DECRYPTION_KEY_PEM=TEST_DIR / 'sp-decryption-2.key',
                      SAML_SP_DECRYPTION_CERT_PEM=TEST_DIR / 'sp-decryption.pem') as api:
        expect(call('GET', f'/realms/{f.realm}/broker/{alias}/saml/metadata'), 503, 'mismatched decryption key/certificate')
        expect(call('GET', f'/realms/{f.realm}/broker/{alias}/saml/login?' + urllib.parse.urlencode({'return_to': f.return_to})),
               503, 'no AuthnRequest while key configuration is invalid')
        assert 'SAML SP key configuration rejected' in api.output(), 'startup warns about the rejected key set'
    results.append('rollover: mismatched key/certificate configuration fails closed and is reported at startup')
    env_out['rollover_phases'] = phases


def main():
    results, env_out = [], {'xmlsec1': subprocess.run([XMLSEC1, '--version'], capture_output=True, text=True).stdout.strip()}
    fixture_suite(Fixture(), results)
    slo_suite(Fixture(), results)
    reference_suite(Fixture(), results, env_out)
    extras = {'SAML-02': {'reference_logout_hops': env_out.pop('reference_logout_hops')},
              'SAML-03': {'rollover_phases': env_out.pop('rollover_phases')}}
    for task, prefixes in (('SAML-01', ('fixtures:', 'reference:')), ('SAML-02', ('slo ', 'reference:')), ('SAML-03', ('rollover:',))):
        out = ROOT_DIR / 'evidence' / task
        out.mkdir(parents=True, exist_ok=True)
        checks = [r for r in results if r.startswith(prefixes)]
        extra = extras.get(task, {})
        (out / 'saml-runtime.json').write_text(json.dumps({**env_out, **extra, 'checks': checks}, indent=2) + '\n')
    for line in results:
        print('PASS:', line)


if __name__ == '__main__':
    main()
