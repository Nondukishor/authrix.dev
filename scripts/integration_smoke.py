#!/usr/bin/env python3
"""Real HTTP + Postgres-through-API smoke checks. Requires running API and migrated PG."""
import json
import os
import secrets
import urllib.error
import urllib.request
import uuid

ROOT = os.environ.get('API_URL', 'http://127.0.0.1:8080').rstrip('/')
SECRET = os.environ['ADMIN_API_TOKEN']

def request(method, path, data=None, admin=False, bearer=None):
    headers = {'Content-Type': 'application/json'}
    if admin:
        headers['Authorization'] = f'Bearer {SECRET}'
    if bearer is not None:
        headers['Authorization'] = f'Bearer {bearer}'
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(ROOT + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw and raw[:1] in (b'{', b'[') else raw.decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors='replace')

def check(status, expected, operation):
    if status != expected:
        raise AssertionError(f'{operation}: expected HTTP {expected}, received {status}')

check(request('GET', '/health')[0], 200, 'health')
check(request('POST', '/v1/tenants', {'slug': 'blocked'})[0], 401, 'admin guard')
slug = 'test-' + uuid.uuid4().hex[:16]
status, tenant = request('POST', '/v1/tenants', {'slug': slug}, True)
check(status, 201, 'create tenant')
status, realm = request('POST', '/v1/realms', {'tenant_id': tenant['id'], 'name': 'smokerealm'}, True)
check(status, 201, 'create realm')
status, discovery = request('GET', f"/realms/{realm['id']}/.well-known/openid-configuration")
check(status, 200, 'OIDC discovery')
assert discovery['issuer'] == f"{os.environ['OIDC_ISSUER_BASE']}/realms/{realm['id']}"
assert discovery['token_endpoint'].startswith(discovery['issuer'])
assert 'client_secret_basic' in discovery['token_endpoint_auth_methods_supported']
check(request('GET', f"/realms/{realm['id']}/protocol/openid-connect/certs")[0], 200, 'JWKS')
status, org = request('POST','/v1/organizations',{'tenant_id':tenant['id'],'name':'parent'},True)
check(status,201,'create parent org')
status, child = request('POST','/v1/organizations',{'tenant_id':tenant['id'],'parent_id':org['id'],'name':'child'},True)
check(status,201,'create child org')
status, _ = request('POST',f"/v1/organizations/{org['id']}/move",{'tenant_id':tenant['id'],'parent_id':child['id']},True)
check(status,400,'reject organization cycle')
status, second_tenant = request('POST','/v1/tenants',{'slug':'test-'+uuid.uuid4().hex[:16]},True)
check(status,201,'create tenant two')
# Directory data lives in an environment: a tenant without one cannot hold users yet.
check(request('POST','/v1/users',{'tenant_id':second_tenant['id'],'username':'no-environment'},True)[0],400,'reject user without an environment')
check(request('POST','/v1/realms',{'tenant_id':second_tenant['id'],'name':'smokerealm'},True)[0],201,'create realm two')
status, _ = request('POST','/v1/organizations',{'tenant_id':second_tenant['id'],'parent_id':org['id'],'name':'leak'},True)
check(status,400,'reject cross-tenant parent')
# Extended BASE-04 checks use generated synthetic credentials and never print tokens.
print('PASS: admin guard, tenant/realm creation, OIDC discovery/JWKS, organization cycles, cross-tenant protection')

check(request('POST', '/v1/tenants', {'slug':'blocked'}, bearer='invalid')[0],401,'wrong admin token')
check(request('POST', f"/v1/organizations/{org['id']}/move", {'tenant_id':second_tenant['id'],'parent_id':None},True)[0],404,'wrong-tenant move')
def create(path, data, label):
    status, result=request('POST',path,data,True)
    check(status,201,label)
    return result
user=create('/v1/users',{'tenant_id':tenant['id'],'username':'synthetic-user'},'create user')
other_user=create('/v1/users',{'tenant_id':second_tenant['id'],'username':'synthetic-user'},'create other tenant user')
check(request('POST','/v1/memberships',{'tenant_id':tenant['id'],'user_id':other_user['id'],'organization_id':org['id']},True)[0],404,'reject cross-tenant membership')
role=create('/v1/roles',{'tenant_id':tenant['id'],'name':'reader','permissions':['documents:read']},'create role')
assignment={'tenant_id':tenant['id'],'user_id':user['id'],'role_id':role['id'],'organization_id':org['id'],'scope':'subtree'}
check(request('POST','/v1/role-assignments',assignment,True)[0],403,'deny assignment without membership')
check(request('POST','/v1/memberships',{'tenant_id':tenant['id'],'user_id':user['id'],'organization_id':org['id']},True)[0],201,'membership')
check(request('POST','/v1/role-assignments',assignment,True)[0],201,'assign role')
for target_tenant,target_user,target_org,permission,expected in [
    (tenant['id'],user['id'],child['id'],'documents:read',True),
    (tenant['id'],user['id'],child['id'],'documents:delete',False),
    (second_tenant['id'],user['id'],child['id'],'documents:read',False),
    (tenant['id'],other_user['id'],child['id'],'documents:read',False),
]:
    status,result=request('POST','/v1/authorization/check',{'tenant_id':target_tenant,'user_id':target_user,'organization_id':target_org,'permission':permission},True)
    check(status,200,'authorization check')
    assert result['allowed'] is expected, 'authorization boundary failure'
password=secrets.token_urlsafe(32)
check(request('POST','/v1/credentials/password',{'tenant_id':tenant['id'],'user_id':user['id'],'password':password},True)[0],204,'set password')
check(request('POST','/v1/login',{'tenant_id':tenant['id'],'username':user['username'],'password':'incorrect'})[0],401,'bad password')
check(request('POST','/v1/login',{'tenant_id':second_tenant['id'],'username':user['username'],'password':password})[0],401,'cross-tenant login')
check(request('POST','/v1/login',{'tenant_id':str(uuid.uuid4()),'username':'unknown','password':password})[0],401,'unknown tenant login')
status,session=request('POST','/v1/login',{'tenant_id':tenant['id'],'username':user['username'],'password':password})
check(status,200,'password login')
assert session['token_type']=='Bearer'
token=session['access_token']
status,identity=request('GET','/v1/me',bearer=token)
check(status,200,'session identity')
assert identity['tenant_id']==tenant['id'] and identity['user_id']==user['id']
check(request('POST','/v1/tenants',{'slug':'blocked'},bearer=token)[0],401,'user cannot administer')
check(request('POST','/v1/logout',bearer=token)[0],204,'logout')
check(request('GET','/v1/me',bearer=token)[0],401,'reject revoked session')
print('PASS: role inheritance, membership/tenant boundaries, password login, admin escalation denial, session revocation')
