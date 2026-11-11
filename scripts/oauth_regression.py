#!/usr/bin/env python3
"""Real HTTP OAuth positive/negative tests. Requires running disposable API.
Never prints passwords, client secrets, authorization codes or tokens.
"""
import base64
import hashlib
import json
import os
import re
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
# runtime_regression.py exports the origin it configured for the disposable API.
BROWSER_ORIGIN = os.environ.get('BROWSER_ORIGIN', 'http://localhost:8080')

ROOT=os.environ.get('API_URL','http://127.0.0.1:8080')
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None
HTTP=urllib.request.build_opener(NoRedirect)

def call(method,path,data=None,headers=None,form=False):
    headers=dict(headers or {})
    if data is not None:
        headers['Content-Type']='application/x-www-form-urlencoded' if form else 'application/json'
        data=(urllib.parse.urlencode(data) if form else json.dumps(data)).encode()
    req=urllib.request.Request(ROOT+path,data=data,headers=headers,method=method)
    try:r=HTTP.open(req,timeout=15)
    except urllib.error.HTTPError as e:r=e
    raw=r.read().decode()
    try:body=json.loads(raw)
    except ValueError:body=raw
    return r.code,body,r.headers

def expect(response,status,label):
    assert response[0]==status,f'{label}: expected {status}, got {response[0]}'
    return response

def main():
    started_at=int(time.time())
    admin={'Authorization':'Bearer '+os.environ['ADMIN_API_TOKEN']}
    def create(path,data):return expect(call('POST',path,data,admin),201,'create fixture')[1]
    tenant=create('/v1/tenants',{'slug':'oauth-'+uuid.uuid4().hex[:16]})['id']
    realm=create('/v1/realms',{'tenant_id':tenant,'name':'oauth-test'})['id']
    user=create('/v1/users',{'tenant_id':tenant,'username':'synthetic-user'})['id']
    password=secrets.token_urlsafe(32)
    expect(call('POST','/v1/credentials/password',{'tenant_id':tenant,'user_id':user,'password':password},admin),204,'password fixture')
    login=expect(call('POST','/v1/login',{'tenant_id':tenant,'username':'synthetic-user','password':password}),200,'login')[1]
    session=login['access_token'];browser={'Cookie':'identity_session='+session,'Origin':BROWSER_ORIGIN}
    prefix=f'/realms/{realm}/protocol/openid-connect/'
    redirect='https://client.example/callback?existing=1'
    clients=[create('/v1/clients',{'realm_id':realm,'client_id':name,'redirect_uris':[redirect],'confidential':confidential}) for name,confidential in [('public-test',False),('confidential test+client',True)]]
    for client in clients:
        verifier=secrets.token_urlsafe(48)
        challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        state=secrets.token_urlsafe(24)
        params=dict(client_id=client['client_id'],redirect_uri=redirect,response_type='code',code_challenge=challenge,code_challenge_method='S256',scope='openid',state=state,nonce=secrets.token_urlsafe(24))
        def auth(changes=None):return call('GET',prefix+'auth?'+urllib.parse.urlencode({**params,**(changes or {})}),headers=browser)
        for changes,label in [({'code_challenge_method':'plain'},'plain PKCE'),({'redirect_uri':redirect+'/evil'},'redirect suffix'),({'scope':'admin'},'unsupported scope'),({'state':'short'},'invalid state'),({'code_challenge':'bad'},'malformed challenge')]:
            expect(auth(changes),400,label)
        first=expect(auth(),303,'consent required')
        consent=first[2]['Location'];assert consent.startswith('/browser/consent?')
        page=expect(call('GET',consent,headers=browser),200,'consent page')
        csrf=re.search("name='csrf' value='([^']+)'",page[1]).group(1)
        expect(call('POST','/browser/consent',{'csrf':csrf,'decision':'approve'},{**browser,'Origin':'https://evil.example'},True),403,'cross-origin consent')
        expect(call('POST','/browser/consent',{'csrf':'0'*64,'decision':'approve'},browser,True),403,'bad csrf')
        expect(call('POST','/browser/consent',{'csrf':csrf,'decision':'approve'},browser,True),303,'approve consent')
        expect(call('POST','/browser/consent',{'csrf':csrf,'decision':'approve'},browser,True),403,'csrf replay')
        def code():
            r=expect(auth(),303,'authorization code');target=urllib.parse.urlsplit(r[2]['Location']);q=urllib.parse.parse_qs(target.query)
            assert q['state']==[state] and q['existing']==['1']
            return q['code'][0]
        secret=client.get('client_secret')
        token_headers={}
        if secret:
            encoded_id=urllib.parse.quote_plus(client['client_id'])
            token_headers['Authorization']='bAsIc   '+base64.b64encode((encoded_id+':'+secret).encode()).decode()
        def exchange(c,changes=None,headers=None):
            data=dict(grant_type='authorization_code',client_id=client['client_id'],code=c,redirect_uri=redirect,code_verifier=verifier)
            data.update(changes or {})
            return call('POST',prefix+'token',data,token_headers if headers is None else headers,True)
        c=code()
        invalid=expect(exchange(c,{'code_verifier':'x'*64}),400,'wrong verifier')
        assert invalid[1]=={'error':'invalid_grant'}
        assert invalid[2].get('Cache-Control')=='no-store'
        expect(exchange(c,{'redirect_uri':redirect+'/evil'}),400,'token redirect mismatch')
        if secret:
            expect(exchange(c,headers={}),401,'missing client authentication')
            bad={'Authorization':'Basic '+base64.b64encode((encoded_id+':'+'x'*96).encode()).decode()}
            expect(exchange(c,headers=bad),401,'bad client authentication')
            expect(exchange(c,{'client_secret':secret}),400,'multiple client authentication methods')
        token_response=expect(exchange(c),200,'token exchange')
        assert token_response[2].get('Cache-Control')=='no-store', 'token response must not be cached'
        token=token_response[1]
        if os.environ.get('VERIFY_OIDC')=='1':
            from oidc_validation import validate_id_token
            discovery=expect(call('GET',f'/realms/{realm}/.well-known/openid-configuration'),200,'discovery')[1]
            issuer=os.environ['OIDC_ISSUER_BASE']+'/realms/'+realm
            assert discovery['issuer']==issuer
            assert discovery['authorization_endpoint']==issuer+'/protocol/openid-connect/auth'
            assert discovery['token_endpoint']==issuer+'/protocol/openid-connect/token'
            assert discovery['jwks_uri']==issuer+'/protocol/openid-connect/certs'
            jwks=expect(call('GET',prefix+'certs'),200,'JWKS')[1]
            assert all('d' not in k for k in jwks['keys']), 'JWKS must not publish private keys'
            validate_id_token(token['id_token'],jwks,issuer,client['client_id'],params['nonce'],user,started_at)
            wrong_realm=str(uuid.uuid4())
            expect(call('GET',f'/realms/{wrong_realm}/protocol/openid-connect/userinfo',headers={'Authorization':'Bearer '+token['access_token']}),404,'unknown realm userinfo')

        expect(exchange(c),400,'single-use code')
        expect(call('GET',prefix+'userinfo',headers={'Authorization':'Bearer '+token['access_token']}),200,'access token accepted')
        refreshed=expect(call('POST',prefix+'token',dict(grant_type='refresh_token',client_id=client['client_id'],refresh_token=token['refresh_token']),token_headers,True),200,'refresh rotation')[1]
        assert refreshed['refresh_token']!=token['refresh_token']
        expect(call('GET',prefix+'userinfo',headers={'Authorization':'Bearer '+token['access_token']}),401,'prior access revoked')
        expect(call('POST',prefix+'token',dict(grant_type='refresh_token',client_id=client['client_id'],refresh_token=token['refresh_token']),token_headers,True),400,'refresh replay')
        expect(call('GET',prefix+'userinfo',headers={'Authorization':'Bearer '+refreshed['access_token']}),401,'replay revokes family')
        token=expect(exchange(code()),200,'second token exchange')[1]
        expect(call('POST',prefix+'revoke',dict(client_id=client['client_id'],token=token['refresh_token']),token_headers,True),200,'revoke family')
        expect(call('GET',prefix+'userinfo',headers={'Authorization':'Bearer '+token['access_token']}),401,'revoked family denied')
    if os.environ.get('VERIFY_OIDC')=='1':print('PASS: independent PyJWT/cryptography signature, issuer/audience/nonce/time/AMR/ACR and JWKS validation with negatives')
    print('PASS: public/confidential S256, consent/CSRF, state, redirect, scope, client-auth negatives, code replay, refresh rotation/replay and revocation')

if __name__=='__main__':main()
