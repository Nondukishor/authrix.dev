#!/usr/bin/env python3
"""Disposable PostgreSQL migration/constraint regression. Uses project's Compose service.
Creates unique databases and drops only those databases, even on failure.
Run: python3 scripts/database_regression.py
"""
import json
from pathlib import Path
import subprocess
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / 'evidence/BASE-03'
RESULTS = []
PREFIX = ['docker', 'compose', 'exec', '-T', 'postgres', 'psql', '-X', '-U', 'identity', '-v', 'ON_ERROR_STOP=1']

def sql(db, source, label, expected=True):
    r = subprocess.run(PREFIX + ['-d', db], input=source, text=True, capture_output=True, cwd=ROOT)
    RESULTS.append(dict(label=label, command=' '.join(PREFIX + ['-d', db]), sql=source,
                        exit_code=r.returncode, output=r.stdout + r.stderr))
    if expected and r.returncode:
        raise AssertionError(f'{label}: {r.stderr}')
    if not expected and (r.returncode == 0 or 'foreign key constraint' not in r.stderr):
        raise AssertionError(f'{label}: expected foreign key rejection, got {r.returncode}: {r.stderr}')
    return r

def uid(n):
    return f"'{uuid.UUID(int=n)}'"
T, T2, R, R2, U, U2, C, C2, P, P2, A, B = map(uid, range(1, 13))
FIXTURE = f"""
INSERT INTO tenants(id,slug) VALUES({T},'synthetic-a'),({T2},'synthetic-b');
INSERT INTO realms(id,tenant_id,name) VALUES({R},{T},'a'),({R2},{T2},'b');
INSERT INTO users(id,tenant_id,username) VALUES({U},{T},'synthetic-a'),({U2},{T2},'synthetic-b');
INSERT INTO oauth_clients(id,realm_id,client_id) VALUES({C},{R},'a'),({C2},{R2},'b');
INSERT INTO organizations(id,tenant_id,name) VALUES({A},{T},'a'),({B},{T},'b');
"""
PROVIDERS = f"INSERT INTO external_identity_providers(id,realm_id,alias,protocol,display_name) VALUES({P},{R},'aa','oidc','A'),({P2},{R2},'bb','oidc','B');"

def migrations(db, files):
    for p in files:
        sql(db, 'BEGIN;\n' + p.read_text() + '\nCOMMIT;', 'apply ' + p.name)

def constraints(db):
    sql(db, f"INSERT INTO oauth_consents VALUES({R},{C},{T},{U},'openid',now());", 'valid tenant consent')
    for label, statement in [
        ('cross-tenant consent', f"INSERT INTO oauth_consents VALUES({R},{C},{T2},{U2},'openid',now());"),
        ('wrong-realm consent client', f"INSERT INTO oauth_consents VALUES({R},{C2},{T},{U},'openid',now());"),
        ('cross-tenant token', f"INSERT INTO oauth_tokens(token_hash,family_id,realm_id,client_pk,tenant_id,user_id,kind,scope,expires_at) VALUES(decode(repeat('99',32),'hex'),gen_random_uuid(),{R},{C},{T2},{U2},'access','openid',now()+interval '1 hour');"),
        ('wrong-realm code client', f"INSERT INTO oauth_codes(code_hash,realm_id,client_pk,tenant_id,user_id,redirect_uri,code_challenge,scope) VALUES(decode(repeat('cd',32),'hex'),{R},{C2},{T},{U},'https://client.example/cb','challenge','openid');"),
        ('cross-tenant external link', f"INSERT INTO external_identity_links(realm_id,provider_id,issuer,external_sub,tenant_id,user_id) VALUES({R},{P},'https://idp.example','subject',{T2},{U2});"),
        ('wrong-realm broker provider', f"INSERT INTO federation_oidc_transactions(state_hash,realm_id,provider_id,nonce,verifier,return_to,browser_binding) VALUES(decode(repeat('ef',32),'hex'),{R},{P2},'nonce','verifier','/',decode(repeat('ab',32),'hex'));"),
        ('cross-tenant WebAuthn', f"INSERT INTO webauthn_challenges(challenge_hash,tenant_id,user_id,ceremony) VALUES(decode(repeat('aa',32),'hex'),{T},{U2},'authentication');"),
    ]:
        sql(db, statement, label, expected=False)
    # Invalid writes roll back while valid original data survives.
    r = sql(db, f"SELECT count(*) FROM oauth_consents WHERE tenant_id={T};", 'valid consent survives')
    assert '\n     1\n' in r.stdout, r.stdout
    for label, source in [('self cycle', f'UPDATE organizations SET parent_id=id WHERE id={A};'),
                          ('cross-tenant hierarchy', f"INSERT INTO organizations(tenant_id,parent_id,name) VALUES({T2},{A},'bad');")]:
        r = subprocess.run(PREFIX+['-d',db],input=source,text=True,capture_output=True,cwd=ROOT)
        RESULTS.append(dict(label=label,sql=source,exit_code=r.returncode,output=r.stdout+r.stderr))
        assert r.returncode != 0 and ('organization cycle' in r.stderr or 'invalid parent or tenant' in r.stderr)
    # Holding the first hierarchy lock makes the reciprocal move wait and then reject.
    first = subprocess.Popen(PREFIX+['-d',db],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,cwd=ROOT)
    first.stdin.write(f'BEGIN; UPDATE organizations SET parent_id={B} WHERE id={A}; SELECT pg_sleep(2); COMMIT;\n')
    first.stdin.close()
    time.sleep(0.5)
    second = subprocess.run(PREFIX+['-d',db], input=f'UPDATE organizations SET parent_id={A} WHERE id={B};',text=True,capture_output=True,cwd=ROOT)
    stdout=first.stdout.read(); stderr=first.stderr.read(); first.wait()
    RESULTS.extend([dict(label='concurrent first move',exit_code=first.returncode,output=stdout+stderr),dict(label='concurrent reciprocal move',exit_code=second.returncode,output=second.stdout+second.stderr)])
    assert first.returncode == 0 and second.returncode != 0 and 'organization cycle' in second.stderr
    sql(db, f'UPDATE organizations SET parent_id=NULL WHERE id={A}; UPDATE organizations SET parent_id={A} WHERE id={B};', 'valid move retry')
    sql(db, f'UPDATE organizations SET parent_id=NULL WHERE id={B};', 'restore independent roots')
    audit_controls(db)

def audit_controls(db):
    sql(db, f"INSERT INTO audit_events(tenant_id,actor_kind,action,resource_id) VALUES({T},'operator','test.operator',{T});", 'operator audit row')
    sql(db, f"INSERT INTO audit_events(tenant_id,actor_kind,actor_id,action,resource_id) VALUES({T},'user',{U},'test.user',{U});", 'user audit row')
    for label, statement, needle in [
        ('operator row cannot carry a user id', f"INSERT INTO audit_events(tenant_id,actor_kind,actor_id,action) VALUES({T},'operator',{U},'bad');", 'audit_actor_shape'),
        ('user row requires an actor', f"INSERT INTO audit_events(tenant_id,actor_kind,action) VALUES({T},'user','bad');", 'audit_actor_shape'),
        ('historical kind is not a new write', f"INSERT INTO audit_events(tenant_id,actor_kind,action) VALUES({T},'historical','bad');", 'audit actor must be operator or user'),
        ('audit update rejected', f"UPDATE audit_events SET action='tampered' WHERE action='test.operator';", 'audit_events are append-only'),
        ('audit delete rejected', "DELETE FROM audit_events WHERE action='test.operator';", 'audit_events are append-only'),
        ('audit truncate rejected', 'TRUNCATE audit_events;', 'audit_events are append-only'),
    ]:
        r = subprocess.run(PREFIX + ['-d', db], input=statement, text=True, capture_output=True, cwd=ROOT)
        RESULTS.append(dict(label=label, sql=statement, exit_code=r.returncode, output=r.stdout + r.stderr))
        if r.returncode == 0 or needle not in r.stderr:
            raise AssertionError(f'{label}: expected rejection containing {needle!r}, got {r.returncode}: {r.stderr}')
    r = sql(db, f"SELECT action FROM audit_events WHERE tenant_id={T} AND action='test.operator';", 'operator audit survives')
    assert 'test.operator' in r.stdout, r.stdout


def main():
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    names = ['identity_verify_' + uuid.uuid4().hex[:16] for _ in range(2)]
    files = sorted((ROOT/'backend/migrations').glob('*.sql'))
    assert [int(p.name.split('_')[0]) for p in files] == list(range(1, len(files)+1))
    try:
        for db in names:
            sql('postgres', f'CREATE DATABASE {db};', 'create disposable database')
        migrations(names[0], files)
        sql(names[0], FIXTURE+PROVIDERS, 'fresh fixtures')
        constraints(names[0])
        migrations(names[1], files[:9])
        sql(names[1], FIXTURE, 'legacy fixtures at migration 0009')
        sql(names[1], f"INSERT INTO oauth_tokens(token_hash,family_id,realm_id,client_pk,tenant_id,user_id,kind,scope,expires_at) VALUES(decode(repeat('ab',32),'hex'),gen_random_uuid(),{R},{C},{T},{U},'access','openid',now()+interval '1 hour');", 'legacy unbound token')
        migrations(names[1], files[9:])
        r=sql(names[1], "SELECT count(*) FROM oauth_tokens WHERE revoked_at IS NOT NULL;", 'legacy unbound token revoked')
        assert '\n     1\n' in r.stdout
        sql(names[1], PROVIDERS, 'upgraded provider fixture')
        constraints(names[1])
        # A failed migration transaction must leave no partial DDL; retry can succeed.
        source='BEGIN; CREATE TABLE migration_rollback_probe(id integer); SELECT 1/0; COMMIT;'
        r=subprocess.run(PREFIX+['-d',names[0]],input=source,text=True,capture_output=True,cwd=ROOT)
        RESULTS.append(dict(label='failed migration rollback',sql=source,exit_code=r.returncode,output=r.stdout+r.stderr))
        assert r.returncode != 0
        sql(names[0], 'BEGIN; CREATE TABLE migration_rollback_probe(id integer); DROP TABLE migration_rollback_probe; COMMIT;', 'retry after rollback')
        print('PASS: fresh and upgrade migrations, tenant constraints, concurrent hierarchy moves, rollback and retry')
    finally:
        for db in names:
            sql('postgres', f'DROP DATABASE IF EXISTS {db};', 'drop disposable database')
        (EVIDENCE/'database-results.json').write_text(json.dumps(RESULTS,indent=2)+'\n')

if __name__ == '__main__':
    main()
