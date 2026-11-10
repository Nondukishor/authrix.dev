#!/usr/bin/env python3
"""AUTHZ-01 groups, composite roles, N-level organization inheritance and delegated administration.
Driven by `runtime_regression.py --authz`, which supplies an isolated DATABASE_URL.
Never prints passwords or session tokens.
"""
import os
import secrets
import sys
import uuid

sys.path.insert(0, os.path.dirname(__file__))
from mfa_regression import call, expect, sql  # noqa: E402

ADMIN = {'Authorization': 'Bearer ' + os.environ['ADMIN_API_TOKEN']}


def post(path, body, status, label, headers=ADMIN):
    return expect(call('POST', path, body, headers), status, label)[1]


class Tenant:
    def __init__(self, label):
        self.id = post('/v1/tenants', {'slug': f'{label}-' + uuid.uuid4().hex[:12]}, 201, 'tenant')['id']
        # Directory data lives in an environment; the first realm is the tenant's Development directory.
        post('/v1/realms', {'tenant_id': self.id, 'name': 'directory'}, 201, 'realm')

    def org(self, name, parent=None):
        return post('/v1/organizations', {'tenant_id': self.id, 'parent_id': parent, 'name': name}, 201, 'org')['id']

    def user(self, name, password=False):
        uid = post('/v1/users', {'tenant_id': self.id, 'username': name}, 201, 'user')['id']
        if not password:
            return uid, None
        secret = secrets.token_urlsafe(32)
        expect(call('POST', '/v1/credentials/password', {'tenant_id': self.id, 'user_id': uid, 'password': secret}, ADMIN), 204, 'password')
        token = post('/v1/login', {'tenant_id': self.id, 'username': name, 'password': secret}, 200, 'login', {})['access_token']
        return uid, {'Authorization': 'Bearer ' + token}

    def member(self, user, org):
        post('/v1/memberships', {'tenant_id': self.id, 'user_id': user, 'organization_id': org}, 201, 'membership')

    def role(self, name, perms):
        return post('/v1/roles', {'tenant_id': self.id, 'name': name, 'permissions': perms}, 201, 'role')['id']

    def group(self, name, parent=None, status=201, label='group'):
        body = post('/v1/groups', {'tenant_id': self.id, 'parent_id': parent, 'name': name}, status, label)
        return body['id'] if status == 201 else None

    def composite(self, role, child, status=201, label='composite'):
        post('/v1/role-composites', {'tenant_id': self.id, 'role_id': role, 'child_role_id': child}, status, label)

    def group_role(self, group, role, org, scope, status=201, label='group role'):
        post('/v1/group-role-assignments', {'tenant_id': self.id, 'group_id': group, 'role_id': role,
             'organization_id': org, 'scope': scope}, status, label)

    def join(self, group, user, status=201, label='group member'):
        post('/v1/group-members', {'tenant_id': self.id, 'group_id': group, 'user_id': user}, status, label)

    def assign(self, user, role, org, scope):
        post('/v1/role-assignments', {'tenant_id': self.id, 'user_id': user, 'role_id': role,
             'organization_id': org, 'scope': scope}, 201, 'direct assignment')

    def can(self, user, org, permission):
        return post('/v1/authorization/check', {'tenant_id': self.id, 'user_id': user, 'organization_id': org,
                    'permission': permission}, 200, 'check')['allowed']

    def effective(self, user, org):
        body = expect(call('GET', f'/v1/tenants/{self.id}/users/{user}/effective-permissions?organization_id={org}',
                           headers=ADMIN), 200, 'effective permissions')[1]
        return {p['permission']: p['subtree'] for p in body['permissions']}


def delegate(session, user, role, org, scope, status, label):
    expect(call('POST', '/v1/delegated/role-assignments', {'user_id': user, 'role_id': role,
           'organization_id': org, 'scope': scope}, session), status, label)


def main():
    t = Tenant('authz')
    other = Tenant('authzx')
    realm = post('/v1/realms', {'tenant_id': t.id, 'name': 'authz-test'}, 201, 'realm')['id']
    # Six-level organization chain: orgs[0] is the root.
    orgs = [t.org('root')]
    for i in range(1, 6):
        orgs.append(t.org(f'level-{i}', orgs[-1]))
    foreign_org = other.org('foreign-root')

    # --- Group hierarchy: cycles, tenant boundaries, sibling uniqueness ---
    eng = t.group('eng')
    backend = t.group('backend', eng)
    sre = t.group('sre', backend)
    expect(call('POST', f'/v1/groups/{eng}/move', {'tenant_id': t.id, 'parent_id': sre}, ADMIN), 400, 'group cycle via descendant')
    expect(call('POST', f'/v1/groups/{eng}/move', {'tenant_id': t.id, 'parent_id': eng}, ADMIN), 400, 'group self-parent')
    foreign_group = other.group('foreign')
    expect(call('POST', f'/v1/groups/{eng}/move', {'tenant_id': t.id, 'parent_id': foreign_group}, ADMIN), 400, 'cross-tenant group parent')
    expect(call('POST', f'/v1/groups/{eng}/move', {'tenant_id': other.id, 'parent_id': None}, ADMIN), 404, 'group moved under wrong tenant')
    t.group('crossparent', foreign_group, 400, 'create under cross-tenant parent')
    t.group('backend', eng, 409, 'duplicate sibling group name')
    t.group('  ', None, 400, 'blank group name')

    # --- Composite roles: transitive expansion, cycle and tenant checks ---
    reader = t.role('reader', ['doc:read'])
    editor = t.role('editor', ['doc:write'])
    owner = t.role('owner', ['doc:admin'])
    deploy = t.role('deployer', ['deploy'])
    foreign_role = other.role('foreign', ['foreign:all'])
    t.composite(editor, reader)
    t.composite(owner, editor)
    t.composite(reader, owner, 400, 'composite cycle')
    t.composite(reader, reader, 400, 'composite self-reference')
    t.composite(owner, foreign_role, 404, 'cross-tenant composite child')

    # --- Nested group roles with N-level org inheritance ---
    carol, _ = t.user('carol')
    dave, _ = t.user('dave')
    outsider, _ = t.user('outsider')
    t.join(sre, carol)
    t.join(eng, dave)
    t.join(sre, carol, 409, 'duplicate group membership')
    foreign_user, _ = other.user('foreigner')
    t.join(sre, foreign_user, 404, 'cross-tenant group member')
    t.group_role(eng, editor, orgs[1], 'subtree')
    t.group_role(sre, deploy, orgs[2], 'local')
    t.group_role(eng, foreign_role, orgs[1], 'subtree', 404, 'cross-tenant group role')
    t.group_role(eng, reader, foreign_org, 'subtree', 404, 'cross-tenant group organization')
    t.group_role(eng, reader, orgs[1], 'everywhere', 400, 'invalid group role scope')
    for org in orgs[1:]:
        assert t.can(carol, org, 'doc:read'), 'grandchild group member inherits composite role through subtree'
        assert t.can(carol, org, 'doc:write'), 'group-mapped role applies at every descendant org'
        assert t.can(dave, org, 'doc:read'), 'direct group member inherits role'
    assert not t.can(carol, orgs[0], 'doc:read'), 'subtree grant must not reach ancestors'
    assert not t.can(carol, orgs[3], 'doc:admin'), 'composite expansion must not flow upward'
    assert not t.can(outsider, orgs[5], 'doc:read'), 'non-members receive nothing'
    assert t.can(carol, orgs[2], 'deploy'), 'local group role applies at its organization'
    assert not t.can(carol, orgs[3], 'deploy'), 'local group role must not inherit downward'
    assert not t.can(dave, orgs[2], 'deploy'), 'parent-group members do not inherit child-group roles'
    assert t.effective(carol, orgs[3]) == {'doc:read': True, 'doc:write': True}, 'effective access listing'
    assert t.effective(carol, orgs[2]) == {'deploy': False, 'doc:read': True, 'doc:write': True}, 'effective access at local grant'
    assert t.effective(carol, foreign_org) == {}, 'no effective access in another tenant'
    assert not other.can(carol, orgs[3], 'doc:read'), 'check under wrong tenant denied'

    # Moving a group re-derives inheritance; removing membership and disabling users revoke access.
    expect(call('POST', f'/v1/groups/{sre}/move', {'tenant_id': t.id, 'parent_id': None}, ADMIN), 204, 'detach group')
    assert not t.can(carol, orgs[3], 'doc:read'), 'detached group loses ancestor-group roles'
    assert t.can(carol, orgs[2], 'deploy'), 'detached group keeps its own roles'
    expect(call('POST', f'/v1/groups/{sre}/move', {'tenant_id': t.id, 'parent_id': backend}, ADMIN), 204, 'reattach group')
    assert t.can(carol, orgs[3], 'doc:read'), 'reattached group regains inheritance'
    expect(call('DELETE', '/v1/group-members', {'tenant_id': t.id, 'group_id': eng, 'user_id': dave}, ADMIN), 204, 'remove group member')
    assert not t.can(dave, orgs[3], 'doc:read'), 'removed member loses group roles'
    sql(f"UPDATE users SET enabled=false WHERE id='{carol}'")
    assert not t.can(carol, orgs[3], 'doc:read'), 'disabled user denied group-derived access'
    assert t.effective(carol, orgs[3]) == {}, 'disabled user has no effective access'
    sql(f"UPDATE users SET enabled=true WHERE id='{carol}'")

    # --- Delegated administration bounded by reach and held permissions ---
    delegator = t.role('delegated-admin', ['admin:roles:assign', 'doc:read'])
    escalating = t.role('escalating', [])
    t.composite(escalating, owner)
    alice, alice_session = t.user('alice', password=True)
    bob, _ = t.user('bob')
    mallory, mallory_session = t.user('mallory', password=True)
    for org in orgs:
        t.member(bob, org)
    unjoined = t.org('no-bob', orgs[3])
    t.member(alice, orgs[2])
    t.assign(alice, delegator, orgs[2], 'subtree')
    expect(call('PUT', f'/v1/realms/{realm}/authentication-policy', {'otp': 'required'}, ADMIN),
           204, 'require OTP for delegated admin')
    delegate(alice_session, bob, reader, orgs[4], 'subtree', 403,
             'pending OTP enrollment blocks delegated role assignment')
    expect(call('PUT', f'/v1/realms/{realm}/authentication-policy', {'otp': 'conditional'}, ADMIN),
           204, 'restore conditional OTP policy')
    delegate(alice_session, bob, reader, orgs[4], 'subtree', 201, 'delegated grant within reach')
    assert t.can(bob, orgs[5], 'doc:read'), 'delegated subtree grant takes effect'
    delegate(alice_session, bob, reader, orgs[1], 'local', 403, 'delegation above reach')
    delegate(alice_session, bob, editor, orgs[3], 'local', 403, 'delegation of unheld permission')
    delegate(alice_session, bob, escalating, orgs[3], 'local', 403, 'delegation escalating via composite')
    delegate(alice_session, bob, foreign_role, orgs[3], 'local', 403, 'delegation of cross-tenant role')
    delegate(alice_session, bob, reader, unjoined, 'local', 403, 'delegation to non-member')
    delegate(alice_session, bob, reader, foreign_org, 'local', 403, 'delegation into another tenant')
    delegate(alice_session, bob, reader, orgs[3], 'global', 400, 'delegation with invalid scope')
    delegate(mallory_session, bob, reader, orgs[3], 'local', 403, 'delegation without admin permission')
    delegate({}, bob, reader, orgs[3], 'local', 401, 'delegation without session')
    delegate(ADMIN, bob, reader, orgs[3], 'local', 401, 'admin token is not a user session')
    assert not t.can(bob, orgs[3], 'doc:write'), 'denied delegations grant nothing'
    # Local delegation reach cannot mint subtree-scoped grants.
    t.member(mallory, orgs[1])
    t.assign(mallory, delegator, orgs[1], 'local')
    delegate(mallory_session, bob, reader, orgs[1], 'subtree', 403, 'local delegator granting subtree')
    delegate(mallory_session, bob, reader, orgs[1], 'local', 201, 'local delegator granting local')
    # Delegation authority can itself come from a group.
    erin, erin_session = t.user('erin', password=True)
    admins = t.group('org-admins')
    t.join(admins, erin)
    t.group_role(admins, delegator, orgs[3], 'subtree')
    delegate(erin_session, bob, reader, orgs[3], 'local', 201, 'group-derived delegation')
    delegate(erin_session, bob, reader, orgs[2], 'local', 403, 'group-derived delegation above reach')
    audited = sql(f"SELECT count(*) FROM audit_events WHERE tenant_id='{t.id}' AND action='role.delegated_assignment'")
    assert audited == '3', 'every accepted delegation is audited'

    # --- Admin plane stays admin-only ---
    expect(call('POST', '/v1/groups', {'tenant_id': t.id, 'name': 'x'}), 401, 'group creation without admin token')
    expect(call('POST', '/v1/role-composites', {'tenant_id': t.id, 'role_id': reader, 'child_role_id': owner}, alice_session), 401, 'user session on admin plane')
    expect(call('GET', f'/v1/tenants/{t.id}/users/{bob}/effective-permissions?organization_id={orgs[1]}'), 401, 'effective access without admin token')
    print('PASS: groups, composite roles, N-level inheritance, delegated admin bounds and isolation')


if __name__ == '__main__':
    main()
