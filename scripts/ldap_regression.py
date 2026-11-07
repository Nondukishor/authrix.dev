#!/usr/bin/env python3
"""Disposable OpenLDAP TLS interoperability and lifecycle tests; never logs credentials.
The runtime harness calls prepare()/cleanup(); all keys and data live under ignored target/.
"""
import datetime
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import time
import uuid

ROOT=Path(__file__).resolve().parents[1]
CONTAINER=None
TEST_DIR=None


def prepare():
    global CONTAINER,TEST_DIR
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import ExtendedKeyUsageOID,NameOID
    TEST_DIR=ROOT/'target'/'ldap-tests'/uuid.uuid4().hex
    TEST_DIR.mkdir(parents=True,mode=0o700)
    (TEST_DIR/'db').mkdir(mode=0o700)
    now=datetime.datetime.now(datetime.timezone.utc)
    ca_key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'disposable LDAP CA')])
    ca=(x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(ca_key.public_key()).serial_number(x509.random_serial_number())
        .not_valid_before(now-datetime.timedelta(minutes=5)).not_valid_after(now+datetime.timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=True,path_length=0),critical=True)
        .add_extension(x509.KeyUsage(False,False,False,False,False,True,True,False,False),critical=True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()),critical=False).sign(ca_key,hashes.SHA256()))
    key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    leaf=(x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'localhost')]))
        .issuer_name(name).public_key(key.public_key()).serial_number(x509.random_serial_number())
        .not_valid_before(now-datetime.timedelta(minutes=5)).not_valid_after(now+datetime.timedelta(days=1))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName('localhost')]),critical=False)
        .add_extension(x509.BasicConstraints(ca=False,path_length=None),critical=True)
        .add_extension(x509.KeyUsage(True,False,True,False,False,False,False,False,False),critical=True)
        .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()),critical=False)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()),critical=False)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH,ExtendedKeyUsageOID.CLIENT_AUTH]),critical=False).sign(ca_key,hashes.SHA256()))
    def private(name,data):
        path=TEST_DIR/name;path.write_bytes(data);path.chmod(0o600);return path
    private('ca.pem',ca.public_bytes(serialization.Encoding.PEM))
    unrelated_name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'unrelated test CA')])
    unrelated=(x509.CertificateBuilder().subject_name(unrelated_name).issuer_name(unrelated_name).public_key(key.public_key())
        .serial_number(x509.random_serial_number()).not_valid_before(now-datetime.timedelta(minutes=5)).not_valid_after(now+datetime.timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=True,path_length=0),critical=True).sign(key,hashes.SHA256()))
    private('unrelated-ca.pem',unrelated.public_bytes(serialization.Encoding.PEM))
    private('server.pem',leaf.public_bytes(serialization.Encoding.PEM))
    private('server.key',key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
    bind=secrets.token_urlsafe(32);user_password=secrets.token_urlsafe(32)
    password_file=private('bind-password',bind.encode())
    # Use the directory's own vetted password-hash utility; no password argv/logs.
    with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    CONTAINER='identity-ldap-'+uuid.uuid4().hex[:16]
    env={'LDAP_ALLOWED_ENDPOINTS':f'ldaps://localhost:{port},ldaps://127.0.0.1:{port}',
         'LDAP_CA_FILE':str(TEST_DIR/'ca.pem'),'FEDERATION_LDAP_SECRET_DIRECTORY':bind,
         'FEDERATION_LDAP_SECRET_UNLISTED':bind,'FEDERATION_LDAP_SECRET_WRONG':bind,'FEDERATION_LDAP_SECRET_BADHOST':bind,
         'LDAP_TEST_DIR':str(TEST_DIR),'LDAP_TEST_PORT':str(port),'LDAP_TEST_PASSWORD':user_password,'LDAP_TEST_CONTAINER':CONTAINER}
    env_file=private('container.env',f"LDAP_ORGANISATION=Synthetic Directory\nLDAP_DOMAIN=example.test\nLDAP_ADMIN_PASSWORD={bind}\nLDAP_CONFIG_PASSWORD={secrets.token_urlsafe(32)}\nLDAP_TLS=true\nLDAP_TLS_ENFORCE=true\nLDAP_TLS_VERIFY_CLIENT=try\nLDAP_TLS_CRT_FILENAME=server.pem\nLDAP_TLS_KEY_FILENAME=server.key\nLDAP_TLS_CA_CRT_FILENAME=ca.pem\n".encode())
    r=subprocess.run(['docker','run','-d','--name',CONTAINER,'--hostname','localhost','-p',f'127.0.0.1:{port}:636','--env-file',str(env_file),
        '-v',f'{TEST_DIR}:/test:ro','-v',f'{TEST_DIR}:/container/service/slapd/assets/certs:ro',
        'osixia/openldap:1.5.0@sha256:18742e9c449c9c1afe129d3f2f3ee15fb34cc43e5f940a20f3399728f41d7c28','--copy-service'],capture_output=True,text=True)
    assert r.returncode==0,'disposable OpenLDAP container could not start'
    directory_env={**os.environ,**env}
    cmd=['docker','exec','--env','LDAPTLS_CACERT=/test/ca.pem','--env','LDAPTLS_REQCERT=demand',CONTAINER,
         'ldapwhoami','-x','-H','ldaps://localhost:636','-D','cn=admin,dc=example,dc=test','-y','/test/bind-password']
    ready=False
    deadline=time.monotonic()+90
    attempt=0
    while time.monotonic()<deadline:
        r=subprocess.run(cmd,capture_output=True,text=True)
        if r.returncode==0:
            ready=True;break
        if attempt % 5 == 0:
            state=subprocess.run(['docker','inspect','--format','{{.State.Status}}',CONTAINER],capture_output=True,text=True)
            if state.stdout.strip()=='exited':break
        attempt+=1
        time.sleep(.2)
    if not ready:
        import ssl
        diagnostics={}
        try:
            context=ssl.create_default_context(cafile=str(TEST_DIR/'ca.pem'))
            with socket.create_connection(('127.0.0.1',port),timeout=3) as sock:
                with context.wrap_socket(sock,server_hostname='localhost') as tls:diagnostics['tls_version']=tls.version()
        except Exception as error:diagnostics['tls_error']=str(error)
        trace=subprocess.run(cmd+['-d','1'],capture_output=True,text=True)
        diagnostics['client_tls_errors']=[line for line in trace.stderr.splitlines() if any(w in line.lower() for w in ['tls','certificate','hostname'])]
        logs=subprocess.run(['docker','logs',CONTAINER],capture_output=True,text=True)
        raw=logs.stdout+logs.stderr
        for line in env_file.read_text().splitlines():
            if 'PASSWORD=' in line:raw=raw.replace(line.split('=',1)[1],'[REDACTED]')
        errors=[line for line in raw.splitlines() if any(word in line.lower() for word in ['error','permission','failed','read-only','certificate','tls']) and not any(word in line.lower() for word in ['password','secret','rootpw'])]
        (ROOT/'evidence/LDAP-01/directory-readiness-error.json').write_text(json.dumps({'exit_code':r.returncode,'stderr':r.stderr,'sanitized_errors':errors,'diagnostics':diagnostics},indent=2)+'\n')
        raise AssertionError('disposable LDAPS directory not ready; see sanitized readiness evidence')
    private('user-password',user_password.encode())
    user_hash=subprocess.run(['docker','exec',CONTAINER,'slappasswd','-T','/test/user-password'],capture_output=True,text=True,check=True).stdout.strip()
    initial=''
    for i in range(5):
        initial+=f'dn: uid=user{i},dc=example,dc=test\nobjectClass: inetOrgPerson\nuid: user{i}\ncn: Synthetic {i}\nsn: Synthetic\nuserPassword: {user_hash}\n\n'
    run_directory('ldapadd',initial,directory_env)
    # Only print environment-independent version information into evidence.
    r=subprocess.run(['docker','exec',CONTAINER,'slapd','-VV'],capture_output=True,text=True)
    (ROOT/'evidence/LDAP-01/environment.json').write_text(json.dumps({'directory_version':r.stdout+r.stderr,'tls':'per-run CA; hostname verification required','page_size':2},indent=2)+'\n')
    return env


def cleanup():
    global CONTAINER
    if CONTAINER is not None:
        r=subprocess.run(['docker','rm','-f','-v',CONTAINER],capture_output=True,text=True)
        assert r.returncode==0,'disposable LDAP container cleanup failed'
        CONTAINER=None


def run_directory(binary,source,env=None):
    env=env or os.environ.copy()
    cmd=['docker','exec','-i','--env','LDAPTLS_CACERT=/test/ca.pem','--env','LDAPTLS_REQCERT=demand',env['LDAP_TEST_CONTAINER'],
         binary,'-x','-H','ldaps://localhost:636','-D','cn=admin,dc=example,dc=test','-y','/test/bind-password']
    r=subprocess.run(cmd,input=source,capture_output=True,text=True,env=env)
    assert r.returncode==0,f'{binary} fixture operation failed (exit {r.returncode}); no credentials logged'


def main():
    from oauth_regression import call,expect
    admin={'Authorization':'Bearer '+os.environ['ADMIN_API_TOKEN']}
    def create(path,data):return expect(call('POST',path,data,admin),201,'LDAP fixture')[1]
    tenant=create('/v1/tenants',{'slug':'ldap-'+uuid.uuid4().hex[:16]})['id']
    realm=create('/v1/realms',{'tenant_id':tenant,'name':'directory-test'})['id']
    port=os.environ['LDAP_TEST_PORT']
    config=dict(url=f'ldaps://localhost:{port}',base_dn='dc=example,dc=test',bind_dn='cn=admin,dc=example,dc=test',page_size=2,disabled_attribute='employeeType',disabled_value='disabled')
    def provider(alias,cfg):
        p=create('/v1/identity-providers',dict(realm_id=realm,alias=alias,protocol='ldap',display_name='Synthetic LDAP',configuration=cfg))
        expect(call('PATCH',f'/v1/realms/{realm}/identity-providers/{alias}',{'enabled':True},admin),204,'enable LDAP provider')
        return p
    for url in ['ldap://localhost:389',f'ldaps://user:pass@localhost:{port}',f'ldaps://localhost:{port}/dc=example']:
        expect(call('POST','/v1/identity-providers',dict(realm_id=realm,alias='unsafe',protocol='ldap',display_name='Unsafe',configuration={**config,'url':url}),admin),400,'reject unsafe LDAP URL')
    p=provider('directory',config)
    path=f'/v1/realms/{realm}/identity-providers/directory/ldap/sync'
    expect(call('POST',path,{'full':True}),401,'LDAP sync requires administrator')
    first=expect(call('POST',path,{'full':True},admin),200,'full LDAP sync')[1]
    assert first['created']==5 and first['entries']==5 and first['pages']>=3
    ca_file=Path(os.environ['LDAP_CA_FILE']);original_ca=ca_file.read_bytes()
    try:
        ca_file.write_bytes((Path(os.environ['LDAP_TEST_DIR'])/'unrelated-ca.pem').read_bytes())
        expect(call('POST',path,{'full':True},admin),503,'untrusted LDAP CA fails closed')
    finally:ca_file.write_bytes(original_ca)
    second=expect(call('POST',path,{'full':True},admin),200,'idempotent LDAP sync')[1]
    assert second['created']==0 and second['updated']==5
    password=os.environ['LDAP_TEST_PASSWORD']
    def login(name='user0',pwd=password,tenant_id=tenant):return call('POST','/v1/login',{'tenant_id':tenant_id,'username':name,'password':pwd})
    expect(login(pwd='wrong-password'),401,'LDAP wrong password')
    expect(login(pwd=''),401,'LDAP empty password cannot anonymously bind')
    token=expect(login(),200,'LDAP authenticated bind')[1]['access_token']
    identity=expect(call('GET','/v1/me',headers={'Authorization':'Bearer '+token}),200,'LDAP session identity')[1]
    uid=identity['user_id']
    expect(call('POST','/v1/credentials/password',dict(tenant_id=tenant,user_id=uid,password=password),admin),409,'LDAP password remains directory-owned')
    expect(login(tenant_id=str(uuid.uuid4())),401,'LDAP tenant isolation')
    # Incremental rename keeps the stable entryUUID and local user ID; >= watermark is inclusive.
    time.sleep(1.1)
    run_directory('ldapmodify','dn: uid=user0,dc=example,dc=test\nchangetype: modrdn\nnewrdn: uid=renamed\ndeleteoldrdn: 1\n\n')
    delta=expect(call('POST',path,{'full':False},admin),200,'incremental LDAP rename')[1]
    assert not delta['full'] and delta['created']==0
    repeated=expect(call('POST',path,{'full':False},admin),200,'inclusive timestamp retry')[1]
    assert repeated['entries']==1 and repeated['created']==0, 'incremental filter must exclude older unchanged entries'
    renamed=expect(login('renamed'),200,'LDAP renamed account bind')[1]['access_token']
    assert expect(call('GET','/v1/me',headers={'Authorization':'Bearer '+renamed}),200,'stable imported identity')[1]['user_id']==uid
    expect(login('user0'),401,'old LDAP username no longer authenticates')
    # A conflicting preexisting local username aborts the whole import; no auto-link.
    create('/v1/users',{'tenant_id':tenant,'username':'taken'})
    time.sleep(1.1)
    run_directory('ldapmodify','dn: uid=renamed,dc=example,dc=test\nchangetype: modrdn\nnewrdn: uid=taken\ndeleteoldrdn: 1\n\n')
    expect(call('POST',path,{'full':False},admin),409,'conflicting local account never auto-links')
    assert expect(call('GET','/v1/me',headers={'Authorization':'Bearer '+renamed}),200,'sync conflict rollback preserves session')[1]['user_id']==uid
    run_directory('ldapmodify','dn: uid=taken,dc=example,dc=test\nchangetype: modrdn\nnewrdn: uid=renamed\ndeleteoldrdn: 1\n\n')
    expect(call('POST',path,{'full':False},admin),200,'retry LDAP sync after conflict')
    # Remote disable revokes every existing session for that mapped account.
    time.sleep(1.1)
    run_directory('ldapmodify','dn: uid=renamed,dc=example,dc=test\nchangetype: modify\nadd: employeeType\nemployeeType: disabled\n\n')
    expect(call('POST',path,{'full':False},admin),200,'incremental remote disable')
    expect(call('GET','/v1/me',headers={'Authorization':'Bearer '+renamed}),401,'disabled LDAP session revoked')
    expect(login('renamed'),401,'disabled LDAP login rejected')
    deleted=expect(login('user1'),200,'LDAP account before deletion')[1]['access_token']
    run_directory('ldapdelete','uid=user1,dc=example,dc=test\n')
    full=expect(call('POST',path,{'full':True},admin),200,'full reconciliation detects directory deletion')[1]
    assert full['disabled']>=1
    expect(call('GET','/v1/me',headers={'Authorization':'Bearer '+deleted}),401,'deleted LDAP session revoked')
    expect(login('user1'),401,'deprovisioned LDAP account denied')
    # Network/bind failures cannot make a partial snapshot deprovision users.
    provider('wrong',{**config,'bind_dn':'cn=missing,dc=example,dc=test'})
    expect(call('POST',f'/v1/realms/{realm}/identity-providers/wrong/ldap/sync',{'full':True},admin),503,'LDAP service bind failure')
    provider('badhost',{**config,'url':f'ldaps://127.0.0.1:{port}'})
    expect(call('POST',f'/v1/realms/{realm}/identity-providers/badhost/ldap/sync',{'full':True},admin),503,'LDAP hostname mismatch')
    provider('unlisted',{**config,'url':'ldaps://not-allowlisted.example:636'})
    expect(call('POST',f'/v1/realms/{realm}/identity-providers/unlisted/ldap/sync',{'full':True},admin),503,'LDAP endpoint allowlist')
    surviving=expect(login('user2'),200,'surviving directory account')[1]['access_token']
    expect(call('PATCH',f'/v1/realms/{realm}/identity-providers/directory',{'enabled':False},admin),204,'disable directory provider')
    expect(call('GET','/v1/me',headers={'Authorization':'Bearer '+surviving}),401,'disabled provider revokes LDAP sessions')
    expect(login('user2'),401,'disabled provider denies bind login')
    print('PASS: verified LDAPS, critical paging, idempotent/incremental sync, stable IDs, conflict rollback, tenant boundaries, directory bind, disable/delete/provider session revocation and TLS/allowlist negatives')


if __name__=='__main__':main()
