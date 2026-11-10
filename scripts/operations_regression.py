#!/usr/bin/env python3
"""Disposable recovery/failover exercise. Never use with customer identities."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'evidence/OPER-01'
SQL=['docker','compose','exec','-T','postgres','psql','-X','-U','identity','-v','ON_ERROR_STOP=1','-At']
CHECKS=[]

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None
HTTP=urllib.request.build_opener(NoRedirect)

def call(port,method,path,body=None,headers=None,form=False):
    h=dict(headers or {})
    if body is not None:
        h['Content-Type']='application/x-www-form-urlencoded' if form else 'application/json'
        body=(urllib.parse.urlencode(body) if form else json.dumps(body)).encode()
    request=urllib.request.Request(f'http://127.0.0.1:{port}'+path,data=body,headers=h,method=method)
    try:r=HTTP.open(request,timeout=10)
    except urllib.error.HTTPError as error:r=error
    raw=r.read().decode()
    try:value=json.loads(raw)
    except ValueError:value=raw
    return r.status,value,r.headers

def expect(r,status,label):
    CHECKS.append(dict(check=label,expected_status=status,actual_status=r[0],passed=r[0]==status))
    assert r[0]==status,label
    return r

def command(cmd,label,**options):
    r=subprocess.run(cmd,cwd=ROOT,**options)
    CHECKS.append(dict(check=label,exit_code=r.returncode))
    assert r.returncode==0,label
    return r

def sql(db,source):
    r=subprocess.run(SQL+['-d',db],input=source,text=True,capture_output=True,cwd=ROOT)
    assert r.returncode==0,'isolated database command failed'
    return r.stdout.strip()

def main():
    OUT.mkdir(parents=True,exist_ok=True)
    env=os.environ.copy()
    for line in (ROOT/'.env').read_text().splitlines():
        if line and not line.startswith('#') and '=' in line:
            k,v=line.split('=',1);env[k]=v
    env.update(BROWSER_ORIGIN='http://localhost:8080',ALLOW_INSECURE_BROWSER_COOKIES='true')
    base=urllib.parse.urlsplit(env['DATABASE_URL'])
    names=['identity_ops_'+uuid.uuid4().hex[:16] for _ in range(2)]
    created=[];processes=[];logs=[];backup_dir=ROOT/'target/operations'
    backup_dir.mkdir(parents=True,exist_ok=True)
    archive=backup_dir/(uuid.uuid4().hex+'.dump')
    started=time.monotonic()
    def node(port,db):
        private=env.copy();private.update(LISTEN_ADDR=f'127.0.0.1:{port}',DATABASE_URL=urllib.parse.urlunsplit(base._replace(path='/'+db)))
        log=(OUT/f'api-{port}.log').open('w');logs.append(log)
        proc=subprocess.Popen([str(ROOT/'backend/target/debug/identity-api')],env=private,cwd=ROOT,stdout=log,stderr=subprocess.STDOUT);processes.append(proc)
        for _ in range(100):
            assert proc.poll() is None,'exercise API exited'
            try:
                if call(port,'GET','/health')[0]==200:break
            except (OSError,TimeoutError):pass
            time.sleep(.2)
        else:raise AssertionError('exercise API health timeout')
        return proc
    try:
        for db in names:
            sql('postgres',f'CREATE DATABASE {db};');created.append(db)
        a=node(8082,names[0]);b=node(8083,names[0])
        admin={'Authorization':'Bearer '+env['ADMIN_API_TOKEN']}
        create=lambda path,body:expect(call(8082,'POST',path,body,admin),201,'synthetic fixture')[1]
        tenant=create('/v1/tenants',{'slug':'operations-'+uuid.uuid4().hex[:10]})['id']
        realm=create('/v1/realms',{'tenant_id':tenant,'name':'recovery'})['id']
        user=create('/v1/users',{'tenant_id':tenant,'username':'synthetic-recovery-user'})['id']
        password=secrets.token_urlsafe(24)
        expect(call(8082,'POST','/v1/credentials/password',{'tenant_id':tenant,'user_id':user,'password':password},admin),204,'recovery credential')
        client=create('/v1/clients',{'realm_id':realm,'client_id':'recovery-client','redirect_uris':['https://client.example/callback']})
        login={'tenant_id':tenant,'username':'synthetic-recovery-user','password':password}
        session=expect(call(8082,'POST','/v1/login',login),200,'node A login')[1]['access_token']
        auth={'Authorization':'Bearer '+session}
        expect(call(8083,'GET','/v1/me',headers=auth),200,'node B shares session')
        expect(call(8083,'GET','/v1/ops/metrics'),401,'metrics require operator')
        expect(call(8083,'GET','/v1/ops/metrics',headers=auth),401,'user cannot scrape global metrics')
        metrics=expect(call(8083,'GET','/v1/ops/metrics',headers=admin),200,'operator metrics')
        assert 'identity_http_requests_total' in metrics[1] and 'identity_http_duration_seconds_sum' in metrics[1]
        probe=expect(call(8083,'GET','/health',headers={'X-Request-ID':'untrusted-input'}),200,'trace correlation')
        assert probe[2]['X-Request-ID']!='untrusted-input' and len(probe[2]['X-Request-ID'])==36
        a.terminate();a.wait(timeout=10)
        expect(call(8083,'GET','/v1/me',headers=auth),200,'API node failover')
        # Kill only client backends in this run's disposable database.
        terminated = sql(names[0], """
            SELECT pg_terminate_backend(pid, 5000)
            FROM pg_stat_activity
            WHERE datname = current_database()
              AND backend_type = 'client backend'
              AND pid <> pg_backend_pid()
        """).splitlines()
        assert terminated and all(result == 't' for result in terminated), 'pool backends must be terminated'
        expect(call(8083, 'GET', '/v1/me', headers=auth), 200, 'live API pool reconnects after backend termination')
        assert b.poll() is None, 'original API process must survive'
        CHECKS.append(dict(check='terminated disposable pool backends', count=len(terminated), passed=True))
        expect(call(8083,'POST','/v1/logout',headers=auth),204,'revoke before backup')
        expect(call(8083,'GET','/v1/me',headers=auth),401,'revocation survives failover')
        active=expect(call(8083,'POST','/v1/login',login),200,'active recovery session')[1]['access_token']
        prefix=f'/realms/{realm}/protocol/openid-connect/'
        browser={'Cookie':'identity_session='+active,'Origin':'http://localhost:8080'}
        def issue(port):
            verifier=secrets.token_urlsafe(48)
            challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
            q=dict(client_id=client['client_id'],redirect_uri='https://client.example/callback',response_type='code',scope='openid',state=secrets.token_urlsafe(20),nonce=secrets.token_urlsafe(20),code_challenge=challenge,code_challenge_method='S256')
            path=prefix+'auth?'+urllib.parse.urlencode(q)
            r=expect(call(port,'GET',path,headers=browser),303,'recovery authorize')
            if r[2]['Location'].startswith('/browser/consent?'):
                page=expect(call(port,'GET',r[2]['Location'],headers=browser),200,'recovery consent')
                csrf=re.search("name='csrf' value='([^']+)'",page[1]).group(1)
                expect(call(port,'POST','/browser/consent',{'csrf':csrf,'decision':'approve'},browser,True),303,'recovery consent approve')
                r=expect(call(port,'GET',path,headers=browser),303,'recovery code')
            code=urllib.parse.parse_qs(urllib.parse.urlsplit(r[2]['Location']).query)['code'][0]
            token=expect(call(port,'POST',prefix+'token',dict(grant_type='authorization_code',client_id=client['client_id'],code=code,code_verifier=verifier,redirect_uri='https://client.example/callback'),form=True),200,'recovered private key signs')[1]
            import jwt
            keys=expect(call(port,'GET',prefix+'certs'),200,'recovery public keys')[1]['keys']
            key=jwt.PyJWK.from_dict(next(k for k in keys if k['kid']==jwt.get_unverified_header(token['id_token'])['kid'])).key
            claims=jwt.decode(token['id_token'],key,algorithms=['RS256'],issuer=env['OIDC_ISSUER_BASE']+'/realms/'+realm,audience=client['client_id'])
            assert claims['sub']==user
            return token
        token=issue(8083)
        with archive.open('xb') as dest:
            os.chmod(archive,0o600)
            command(['docker','compose','exec','-T','postgres','pg_dump','-U','identity','-Fc',names[0]],'consistent custom-format backup',stdout=dest,stderr=subprocess.PIPE)
        digest=hashlib.sha256(archive.read_bytes()).hexdigest()
        command(['docker','compose','exec','-T','postgres','pg_restore','--list'], 'backup catalog validation',input=archive.read_bytes(),stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        corrupt=subprocess.run(['docker','compose','exec','-T','postgres','pg_restore','--list'],input=archive.read_bytes()[:20],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,cwd=ROOT)
        assert corrupt.returncode!=0,'corrupt backup must reject'
        CHECKS.append(dict(check='truncated archive rejected',exit_code=corrupt.returncode,expected_failure=True))
        restore_start=time.monotonic()
        command(['docker','compose','exec','-T','postgres','pg_restore','-U','identity','--no-owner','--single-transaction','-d',names[1]],'restore into empty disposable database',input=archive.read_bytes(),stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        c=node(8084,names[1])
        expect(call(8084,'GET','/v1/me',headers=auth),401,'restored revocation remains denied')
        expect(call(8084,'GET','/v1/me',headers={'Authorization':'Bearer '+active}),200,'restored live session')
        expect(call(8084,'GET',prefix+'userinfo',headers={'Authorization':'Bearer '+token['access_token']}),200,'restored access token')
        restored_token=issue(8084)
        expect(call(8084,'GET',prefix+'userinfo',headers={'Authorization':'Bearer '+restored_token['access_token']}),200,'new grants after recovery')
        assert sql(names[0],f"SELECT count(*) FROM users WHERE tenant_id='{tenant}'")==sql(names[1],f"SELECT count(*) FROM users WHERE tenant_id='{tenant}'")=='1'
        CHECKS.append(dict(check='recovery measurements',backup_sha256=digest,restore_to_serving_seconds=round(time.monotonic()-restore_start,3),exercise_seconds=round(time.monotonic()-started,3),archive_removed_on_exit=True))
        for p in processes:
            if p.poll() is None:p.terminate();p.wait(timeout=10)
        for log in logs:log.flush()
        all_logs=''.join((OUT/f'api-{port}.log').read_text() for port in [8082,8083,8084])
        assert all(secret not in all_logs for secret in [password,session,active,token['access_token'],token['id_token'],env['ADMIN_API_TOKEN']]),'secret appeared in API telemetry'
        events=[json.loads(line) for line in all_logs.splitlines() if line.startswith('{')]
        assert any(e.get('event')=='http.request' and e.get('request_id') for e in events),'structured trace missing'
        print('PASS: protected metrics, sanitized trace correlation, two API nodes/session failover, consistent backup, corrupt-archive rejection, isolated restore, revocation and signing-key recovery')
    finally:
        for p in processes:
            if p.poll() is None:p.terminate();p.wait(timeout=10)
        for log in logs:log.close()
        archive.unlink(missing_ok=True)
        for db in created:sql('postgres',f'DROP DATABASE {db};')
        (OUT/'operations-checks.json').write_text(json.dumps(CHECKS,indent=2)+'\n')

if __name__=='__main__':main()
