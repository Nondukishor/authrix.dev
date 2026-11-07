#!/usr/bin/env python3
"""Verify the actual xmlsec1 runtime with an ephemeral RSA-signed assertion.
No credentials, keys, signatures or assertion payloads are logged. Not SAML conformance.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SAML = 'urn:oasis:names:tc:SAML:2.0:assertion'
DSIG = 'http://www.w3.org/2000/09/xmldsig#'


def main():
    executable = shutil.which('xmlsec1')
    if not executable:
        raise SystemExit('xmlsec1 is required in the same PATH/runtime as identity-api')
    report = {'executable': executable, 'checks': []}
    version = subprocess.run([executable, '--version'], capture_output=True, text=True, check=True)
    report['version'] = version.stdout.strip()
    with tempfile.TemporaryDirectory(prefix='identity-xmlsec-') as directory:
        d = Path(directory)
        key, cert = d/'key.pem', d/'cert.pem'
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
                        '-keyout', str(key), '-out', str(cert), '-subj', '/CN=synthetic-xmlsec-test',
                        '-days', '1'], capture_output=True, check=True)
        os.chmod(key, 0o600)
        template = d/'template.xml'
        template.write_text(f'''<s:Assertion xmlns:s="{SAML}" xmlns:ds="{DSIG}" ID="assertion-runtime-test" Version="2.0">
<s:Issuer>https://synthetic.example</s:Issuer>
<ds:Signature><ds:SignedInfo>
<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>
<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>
<ds:Reference URI="#assertion-runtime-test"><ds:Transforms>
<ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>
<ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>
</ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
<ds:DigestValue/></ds:Reference></ds:SignedInfo><ds:SignatureValue/><ds:KeyInfo><ds:KeyName>identity-trusted-idp-key</ds:KeyName></ds:KeyInfo></ds:Signature>
<s:Subject><s:NameID>synthetic-subject</s:NameID></s:Subject></s:Assertion>''')
        signed = d/'signed.xml'
        r = subprocess.run([executable, '--sign', '--id-attr:ID', f'{SAML}:Assertion',
                            '--privkey-pem:identity-trusted-idp-key', f'{key},{cert}', '--output', str(signed), str(template)],
                           capture_output=True)
        report['checks'].append({'operation': 'sign RSA-SHA256 assertion', 'exit_code': r.returncode})
        if r.returncode:
            report['error']=r.stderr.decode(errors='replace')
            (ROOT/'evidence/SAML-01/xmlsec-runtime-initial.json').write_text(json.dumps(report,indent=2)+'\n')
        assert r.returncode == 0, 'xmlsec1 signing failed'
        def verify(path):
            # Same command profile used by federation_saml::verify_signature.
            return subprocess.run([executable, '--verify', '--enabled-reference-uris', 'empty,same-doc',
                '--id-attr:ID', f'{SAML}:Assertion', '--node-id', 'assertion-runtime-test',
                '--enabled-key-data', 'key-name', '--pubkey-cert-pem:identity-trusted-idp-key', str(cert), str(path)], capture_output=True)
        valid = verify(signed)
        report['checks'].append({'operation': 'verify original assertion', 'exit_code': valid.returncode})
        assert valid.returncode == 0, 'xmlsec1 rejected its valid signature under the API command profile'
        tampered = d/'tampered.xml'
        tampered.write_text(signed.read_text().replace('synthetic-subject', 'changed-subject'))
        invalid = verify(tampered)
        report['checks'].append({'operation': 'reject changed identity', 'exit_code': invalid.returncode})
        assert invalid.returncode != 0, 'xmlsec1 accepted tampered identity content'
    out = ROOT/'evidence/SAML-01'
    out.mkdir(parents=True, exist_ok=True)
    (out/'xmlsec-runtime.json').write_text(json.dumps(report, indent=2)+'\n')
    print('PASS: xmlsec1 installed; valid RSA-SHA256 assertion verifies; tampered identity rejects')


if __name__ == '__main__':
    main()
