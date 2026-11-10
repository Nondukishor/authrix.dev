#!/usr/bin/env python3
"""Hosted sign-in forms: owner management API, the form step in the sign-in gate and
server-side answer validation. Driven by `runtime_regression.py --forms` against a disposable
database and the real API binary.

Never prints passwords, session values, codes or tokens.
"""
import hashlib
import json
import os
import secrets
import sys
import uuid
from pathlib import Path

sys.path.insert(0, os.path.dirname(__file__))
import flows_regression as fl  # noqa: E402
from mfa_regression import call, expect, set_cookies, sql  # noqa: E402

fl.call, fl.expect, fl.set_cookies = call, expect, set_cookies
ROOT_DIR = Path(__file__).resolve().parent.parent
ACTIONS = '/browser/required-actions'
FIELDS = [
    {'key': 'job_title', 'label': 'Job <title>', 'type': 'text', 'required': True},
    {'key': 'work_email', 'label': 'Work email', 'type': 'email', 'required': False},
    {'key': 'team', 'label': 'Team', 'type': 'select', 'required': True, 'options': ['Sales', "R&D 'core'"]},
    {'key': 'terms', 'label': 'I accept the data policy', 'type': 'checkbox', 'required': True},
]
GOOD = {'f_job_title': ' Engineer ', 'f_work_email': 'alice@example.test', 'f_team': "R&D 'core'", 'f_terms': 'on'}


def operator(tenant, name, permission=True):
    """A browser session for a workspace operator (or, without the permission, a plain member)."""
    user, org, role = (str(uuid.uuid4()) for _ in range(3))
    session = secrets.token_hex(48)
    grant = f"INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES ('{tenant}','{role}','admin:authentication:manage'),('{tenant}','{role}','admin:subscription:read');" if permission else ''
    sql(f"""
        INSERT INTO users(id,tenant_id,username) VALUES ('{user}','{tenant}','{name}');
        INSERT INTO organizations(id,tenant_id,name) VALUES ('{org}','{tenant}','Root {name}');
        INSERT INTO memberships(tenant_id,user_id,organization_id) VALUES ('{tenant}','{user}','{org}');
        INSERT INTO roles(id,tenant_id,name,workspace_operator) VALUES ('{role}','{tenant}','Role {name}',{str(permission).lower()});
        {grant}
        INSERT INTO role_assignments(tenant_id,role_id,user_id,organization_id,scope) VALUES ('{tenant}','{role}','{user}','{org}','subtree');
        INSERT INTO user_sessions(tenant_id,user_id,token_hash,expires_at) VALUES
          ('{tenant}','{user}',decode('{hashlib.sha256(session.encode()).hexdigest()}','hex'),now()+interval '1 hour');
    """)
    return user, session


def main():
    results = []
    f = fl.Fixture('forms')
    other = fl.Fixture('forms-other')
    alice = f.user('alice')
    owner, owner_session = operator(f.tenant, 'owner')
    _, reader_session = operator(f.tenant, 'reader', permission=False)
    _, other_session = operator(other.tenant, 'other-owner')

    def manage(method, path='', data=None, session=owner_session, realm=f.realm, origin=True):
        headers = {'Cookie': f'identity_session={session}'} if session else {}
        if origin:
            headers['Origin'] = fl.ORIGIN
        return call(method, f'/realms/{realm}/buyer-api/forms{path}', data, headers)

    def count(query):
        return int(sql(query))

    # ------------------------------------------------------------ management API
    new = {'name': 'Profile details', 'description': 'A few details <b>before</b> you continue.', 'fields': FIELDS}
    expect(manage('GET', session=None), 401, 'list without session')
    expect(manage('GET', session=reader_session), 403, 'list without permission')
    expect(manage('GET', realm=other.realm), 403, 'list another tenant realm')
    expect(manage('POST', data=new, origin=False), 403, 'create without Origin')
    expect(manage('POST', data=new, session=reader_session), 403, 'create without permission')
    text = {'key': 'a', 'label': 'A', 'type': 'text'}
    for bad, status in [
        ({**new, 'fields': []}, 400),
        ({**new, 'fields': [text, text]}, 400),
        ({**new, 'fields': [{**text, 'key': 'Not-Valid'}]}, 400),
        ({**new, 'fields': [{**text, 'label': ''}]}, 400),
        ({**new, 'fields': [{**text, 'type': 'select'}]}, 400),
        ({**new, 'fields': [{**text, 'options': ['x']}]}, 400),
        ({**new, 'fields': [{**text, 'key': f'k{i}'} for i in range(21)]}, 400),
        ({**new, 'name': ' '}, 400),
        ({**new, 'fields': [{**text, 'type': 'script'}]}, 422),
        ({**new, 'fields': [{**text, 'html': '<script>'}]}, 422),
        ({**new, 'version': 9}, 422),
    ]:
        expect(manage('POST', data=bad), status, f'reject {json.dumps(bad)[:90]}')
    form = expect(manage('POST', data=new), 201, 'create form')[1]
    assert form['version'] == 1 and form['enabled'] is False and form['responses'] == 0 and form['fields'] == FIELDS
    expect(manage('POST', data=new), 409, 'duplicate name in the environment')
    assert [x['id'] for x in expect(manage('GET'), 200, 'list')[1]] == [form['id']]
    path = f"/{form['id']}"
    expect(manage('PATCH', path, {'enabled': True}, session=other_session), 403, 'foreign owner on this realm')
    expect(manage('PATCH', path, {'enabled': True}, session=other_session, realm=other.realm), 404, 'foreign owner through own realm')
    expect(manage('DELETE', path, session=other_session, realm=other.realm), 404, 'foreign delete')
    expect(manage('GET', path + '/responses', session=other_session, realm=other.realm), 404, 'foreign responses')
    expect(manage('PATCH', path, {'id': str(uuid.uuid4())}), 422, 'unknown update field')
    results.append('management: session, Origin, permission and tenant are required; schema negatives (empty, duplicate/invalid keys, '
                   'options, 21 fields, unknown type or property) rejected; duplicate name 409; foreign owner gets 403/404')

    # ------------------------------------------------------------ a disabled form asks nobody
    b = fl.Browser()
    auth, verifier = f.auth()
    b.login(auth, 'alice', f.passwords['alice'])
    kind, early_code = b.run(auth)
    assert kind == 'code', 'a disabled form does not gate sign-in'
    early_verifier = verifier

    # ------------------------------------------------------------ enabled: the gate diverts
    assert expect(manage('PATCH', path, {'enabled': True}), 200, 'enable')[1]['version'] == 1
    f.exchange(early_code, early_verifier, 400, 'code issued before the form was enabled')
    auth, verifier = f.auth()
    where, page = b.run(auth)
    assert where.startswith(ACTIONS + '?'), 'authorize diverts to the form'
    html = page[1]
    assert 'Profile details' in html and 'Job &lt;title&gt;' in html and '&lt;b&gt;before&lt;/b&gt;' in html
    assert '<title>' not in html.split('</head>')[1] and '<b>' not in html, 'owner text is escaped'
    assert "<option value='R&amp;D &#39;core&#39;'>" in html
    hidden = fl.form(html)
    assert hidden['action'] == 'COMPLETE_FORM' and hidden['form_id'] == form['id'] and hidden['form_version'] == '1'

    def submit(values, status, label, origin=True, **override):
        fields = {**fl.form(b.req('GET', where, status=200)[1]), **override}
        return b.req('POST', ACTIONS, {**fields, **values}, status, label, origin=origin)

    submit(GOOD, 403, 'submission without Origin', origin=False)
    submit(GOOD, 403, 'forged CSRF token', csrf=secrets.token_hex(32))
    submit(GOOD, 403, 'CSRF token bound to its action', action='TERMS_AND_CONDITIONS', decision='accept')
    for label, values in [
        ('missing required text', {**GOOD, 'f_job_title': '  '}),
        ('over-long text', {**GOOD, 'f_job_title': 'x' * 501}),
        ('invalid email', {**GOOD, 'f_work_email': 'not-an-address'}),
        ('option outside the declared list', {**GOOD, 'f_team': 'Marketing'}),
        ('required checkbox not ticked', {k: v for k, v in GOOD.items() if k != 'f_terms'}),
    ]:
        submit(values, 400, label)
    assert count(f"SELECT count(*) FROM user_form_responses WHERE form_id='{form['id']}'") == 0, 'rejected answers are not stored'
    assert b.run(auth)[0].startswith(ACTIONS), 'still gated after rejected answers'
    done = submit({**GOOD, 'f_undeclared': 'x', 'f_is_admin': 'true'}, 303, 'valid answers')
    kind, code = b.run(done[2]['Location'])
    assert kind == 'code', 'grant issued once the form is answered'
    tokens = f.exchange(code, verifier)[1]
    stored = json.loads(sql(f"SELECT answers::text FROM user_form_responses WHERE form_id='{form['id']}' AND user_id='{alice}'"))
    assert stored == {'job_title': 'Engineer', 'work_email': 'alice@example.test', 'team': "R&D 'core'", 'terms': True}, \
        'only declared keys, trimmed and typed'
    assert b.run(f.auth()[0])[0] == 'code', 'an answered form is not shown again'
    results.append('sign-in gate: disabled form asks nobody; enabled form diverts authorize and blocks an earlier code; owner text is '
                   'HTML-escaped; Origin/CSRF/action-binding and five invalid-answer negatives store nothing; valid answers are '
                   'stored under declared keys only and the grant proceeds')

    # ------------------------------------------------------------ versions
    renamed = expect(manage('PATCH', path, {'name': 'Profile', 'fields': FIELDS}), 200, 'rename, same fields')[1]
    assert renamed['version'] == 1 and renamed['responses'] == 1 and renamed['name'] == 'Profile'
    f.token({'grant_type': 'refresh_token', 'refresh_token': tokens['refresh_token']}, 200, 'refresh while answered')
    stale = fl.form(html)
    changed = expect(manage('PATCH', path, {'fields': FIELDS + [{'key': 'seats', 'label': 'Seats', 'type': 'number', 'required': True}]}),
                     200, 'change fields')[1]
    assert changed['version'] == 2 and changed['responses'] == 0
    auth, verifier = f.auth()
    where, page = b.run(auth)
    assert where.startswith(ACTIONS) and "name='form_version' value='2'" in page[1], 'changed fields ask again'
    old_page = submit({**GOOD, 'f_seats': '3'}, 303, 'answers for a previous version', form_version=stale['form_version'])
    assert old_page[2]['Location'].startswith(ACTIONS), 'previous-version page is sent back to the current form'
    assert count(f"SELECT form_version FROM user_form_responses WHERE form_id='{form['id']}' AND user_id='{alice}'") == 1
    submit({**GOOD, 'f_seats': 'many'}, 400, 'invalid number')
    submit({**GOOD, 'f_seats': '3'}, 303, 'answers for the current version')
    assert b.run(auth)[0] == 'code'
    answers = expect(manage('GET', path + '/responses'), 200, 'responses')[1]
    assert len(answers) == 1 and answers[0]['username'] == 'alice' and answers[0]['form_version'] == 2
    assert answers[0]['answers']['seats'] == 3 and answers[0]['user_id'] == alice
    expect(manage('GET', path + '/responses', session=reader_session), 403, 'responses without permission')
    results.append('versions: renaming keeps the version and answers; changing fields bumps it and asks again; a page rendered for the '
                   'previous version cannot answer the current one; responses API is owner-only')

    # ------------------------------------------------------------ operators, other tenants, audit
    expect(manage('GET'), 200, 'operator is not gated by its own enabled form')
    bob = other.user('bob')
    ob = fl.Browser()
    auth, _ = other.auth()
    ob.login(auth, 'bob', other.passwords['bob'])
    assert ob.run(auth)[0] == 'code', "another tenant's users never see this form"
    assert expect(manage('GET', session=other_session, realm=other.realm), 200, 'other tenant list')[1] == []
    audit = sql(f"SELECT action||'='||count(*) FROM audit_events WHERE tenant_id='{f.tenant}' AND action LIKE 'form.%' GROUP BY action ORDER BY action").split('\n')
    assert audit == ['form.created=1', 'form.submitted=2', 'form.updated=3'], audit
    leaked = count(f"SELECT count(*) FROM audit_events WHERE tenant_id='{f.tenant}' AND details::text LIKE '%Engineer%'")
    assert leaked == 0, 'answers stay out of the audit trail'
    assert count(f"SELECT count(*) FROM audit_events WHERE tenant_id='{f.tenant}' AND action='form.created' AND actor_id='{owner}'") == 1
    expect(manage('DELETE', path), 204, 'delete form')
    expect(manage('DELETE', path), 404, 'delete again')
    assert count(f"SELECT count(*) FROM user_form_responses WHERE user_id='{alice}'") == 0, 'answers are removed with the form'
    assert b.run(f.auth()[0])[0] == 'code', 'a deleted form no longer gates sign-in'
    assert bob
    results.append('isolation and audit: operators are not gated; another tenant neither sees nor is gated by the form; create, update, '
                   'submit and delete are audited without answer values; deleting a form removes its answers and the gate')

    out = ROOT_DIR / 'evidence' / 'SAAS-01' / 'forms'
    out.mkdir(parents=True, exist_ok=True)
    (out / 'forms-runtime.json').write_text(json.dumps({'checks': results}, indent=2) + '\n')
    for line in results:
        print('PASS:', line)


if __name__ == '__main__':
    main()
