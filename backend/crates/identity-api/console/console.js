// Account and admin consoles. Same-origin only; every value from the API is rendered as text.
const kind = document.body.dataset.console;
const realm = location.pathname.split('/')[2];
const base = `/realms/${realm}`;
const app = document.getElementById('app');

class ApiError extends Error {}

async function api(method, path, body) {
  const init = { method, credentials: 'same-origin', headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(base + path, init);
  const text = res.status === 204 ? '' : await res.text();
  // Signed out, or the realm now requires a step (password change, verification, ...):
  // reloading the console page lets the server route the browser there.
  if (res.status === 401 || (res.status === 403 && text === 'interaction_required')) {
    location.reload();
    throw new ApiError('Your session needs attention. Reloading…');
  }
  if (!res.ok) throw new ApiError(text || `Request failed (${res.status})`);
  return text ? JSON.parse(text) : null;
}

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [p, v] of Object.entries(value)) el.style.setProperty(p, v);
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

let toastTimer;
function toast(message, error = false) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = h('div', { class: error ? 'toast error' : 'toast', role: error ? 'alert' : 'status' }, message);
  document.body.append(el);
  toastTimer = setTimeout(() => el.remove(), 5000);
}
async function attempt(action, success) {
  try {
    const result = await action();
    if (success) toast(success);
    return result;
  } catch (e) {
    toast(e.message, true);
    throw e;
  }
}
function when(text) {
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? text : d.toLocaleString();
}
function fullName(u) {
  return [u.first_name, u.last_name].filter(Boolean).join(' ');
}

function bar(title, who) {
  const here = `${base}/console/${kind}`;
  return h('header', { class: 'bar' },
    h('div', { class: 'bar-inner' },
      h('div', { class: 'console-brand' },
        h('span', { class: 'brand-mark', 'aria-hidden': 'true' }, 'I'),
        h('span', {}, 'Identity')),
      h('nav', { class: 'console-nav', 'aria-label': 'Consoles' },
        h('a', { href: `${base}/console/account`, 'aria-current': kind === 'account' ? 'page' : undefined }, 'Your account'),
        h('a', { href: `${base}/console/admin`, 'aria-current': kind === 'admin' ? 'page' : undefined }, 'Administration')),
      h('div', { class: 'bar-session' },
        who ? h('span', { class: 'who' }, 'Signed in as ', h('strong', {}, who)) : null,
        h('form', { method: 'post', action: `/browser/logout?return_to=${encodeURIComponent(here)}` },
          h('button', { type: 'submit' }, 'Sign out')))),
    h('div', { class: 'console-heading' },
      h('p', { class: 'eyebrow' }, kind === 'admin' ? 'Organization workspace' : 'Personal workspace'),
      h('h1', {}, title),
      h('p', { class: 'heading-copy' }, kind === 'admin'
        ? 'Find people, review access, and manage users within your organization.'
        : 'Manage your profile, sign-in methods, and active sessions.')));
}

function scrollTable(label, attrs, ...children) {
  return h('div', { class: 'table-scroll', role: 'region', 'aria-label': label, tabindex: '0' },
    h('table', attrs, ...children));
}

// ---------------- Account console ----------------

async function account() {
  const me = await api('GET', '/account-api');
  const sessions = await api('GET', '/account-api/sessions');
  app.replaceChildren(
    bar('Your account', me.username),
    h('main', { class: 'page account' },
      h('nav', { class: 'account-nav', 'aria-label': 'Account settings' },
        [['profile', 'Profile'], ['preferences', 'Preferences'], ['password', 'Password'], ['two-factor', 'Two-factor'], ['passkeys', 'Passkeys'],
          ['sessions', 'Sessions'], ['linked', 'Linked accounts']].map(([id, label]) => h('a', { href: `#${id}` }, label))),
      profilePanel(me), metadataPanel(me), passwordPanel(me), twoFactorPanel(me),
      passkeyPanel(me), sessionsPanel(sessions), linkedPanel(me)));
}

function profilePanel(me) {
  const form = h('form', { 'aria-labelledby': 'profile-h' },
    h('label', {}, 'Username', h('input', { value: me.username, readonly: true, name: 'username' })),
    h('label', {}, 'Email',
      h('input', { type: 'email', name: 'email', maxlength: 254, value: me.email ?? '', autocomplete: 'email' })),
    me.email
      ? h('p', {}, me.email_verified ? h('span', { class: 'tag ok' }, 'Verified') : h('span', { class: 'tag off' }, 'Not verified'))
      : null,
    h('label', {}, 'First name',
      h('input', { name: 'first_name', maxlength: 100, value: me.first_name ?? '', autocomplete: 'given-name' })),
    h('label', {}, 'Last name',
      h('input', { name: 'last_name', maxlength: 100, value: me.last_name ?? '', autocomplete: 'family-name' })),
    h('button', { type: 'submit', class: 'primary' }, 'Save profile'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    await attempt(() => api('PUT', '/account-api/profile', {
      email: f.get('email'), first_name: f.get('first_name'), last_name: f.get('last_name'),
    }), 'Profile saved');
    account();
  });
  return h('section', { class: 'panel', id: 'profile' }, h('h2', { id: 'profile-h' }, 'Profile'), form);
}

// user_metadata only: application metadata is administrator-only and is not shown here.
function metadataPanel(me) {
  const text = h('textarea', {
    name: 'user_metadata', rows: 6, maxlength: 16384, spellcheck: 'false',
    'aria-describedby': 'metadata-help',
  });
  text.value = JSON.stringify(me.user_metadata ?? {}, null, 2);
  const form = h('form', { 'aria-labelledby': 'preferences-h' },
    h('label', {}, 'Your metadata (JSON object)', text),
    h('p', { class: 'field-help', id: 'metadata-help' },
      'Applications may read these values. At most 16 KiB, 4 levels deep.'),
    h('button', { type: 'submit' }, 'Save metadata'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let value;
    try {
      value = JSON.parse(text.value || '{}');
    } catch {
      return toast('Metadata must be valid JSON.', true);
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return toast('Metadata must be a JSON object.', true);
    }
    await attempt(() => api('PUT', '/account-api/metadata', { user_metadata: value }), 'Metadata saved');
    account();
  });
  return h('section', { class: 'panel', id: 'preferences' }, h('h2', { id: 'preferences-h' }, 'Preferences'), form);
}

function passwordPanel(me) {
  const panel = h('section', { class: 'panel', id: 'password' }, h('h2', {}, 'Password'));
  if (me.directory_managed) {
    panel.append(h('p', { class: 'notice' }, "Your password is managed by your organization's directory."));
    return panel;
  }
  const form = h('form', {},
    me.has_password
      ? h('label', {}, 'Current password',
        h('input', { type: 'password', name: 'current', required: true, autocomplete: 'current-password' }))
      : h('p', { class: 'muted' }, 'You sign in through another provider. You can also set a password.'),
    h('label', {}, 'New password',
      h('input', { type: 'password', name: 'new', required: true, minlength: 12, maxlength: 1024, autocomplete: 'new-password' })),
    h('label', {}, 'Confirm new password',
      h('input', { type: 'password', name: 'confirm', required: true, minlength: 12, maxlength: 1024, autocomplete: 'new-password' })),
    h('button', { type: 'submit' }, me.has_password ? 'Change password' : 'Set password'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    if (f.get('new') !== f.get('confirm')) return toast('The new passwords do not match.', true);
    await attempt(() => api('POST', '/account-api/password', {
      current_password: f.get('current'), new_password: f.get('new'),
    }), 'Password changed. Your other sessions were signed out.');
    account();
  });
  panel.append(form);
  return panel;
}

function twoFactorPanel(me) {
  const panel = h('section', { class: 'panel', id: 'two-factor' }, h('h2', {}, 'Two-factor authentication'));
  if (me.totp) {
    panel.append(h('p', {}, h('span', { class: 'tag ok' }, 'On'), ' An authenticator app protects your sign-in.'));
  } else {
    panel.append(h('p', {}, 'Add an authenticator app so a password alone cannot open your account.'),
      h('button', {
        type: 'button', onclick: async () => {
          await attempt(() => api('POST', '/account-api/totp'));
          location.reload();
        },
      }, 'Set up authenticator'));
  }
  return panel;
}

function sessionsPanel(list) {
  const rows = list.map((s) => h('tr', {},
    h('td', {}, when(s.created_at), s.current ? h('span', { class: 'tag ok' }, ' This browser') : null),
    h('td', {}, when(s.expires_at)),
    h('td', {}, h('button', {
      type: 'button', class: 'danger', 'data-session': s.id,
      onclick: async () => {
        await attempt(() => api('DELETE', `/account-api/sessions/${s.id}`), 'Session signed out');
        if (s.current) location.reload(); else account();
      },
    }, 'Sign out'))));
  return h('section', { class: 'panel', id: 'sessions' }, h('h2', {}, 'Signed-in sessions'),
    scrollTable('Signed-in sessions', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Started'), h('th', {}, 'Expires'), h('th', {}, ''))),
      h('tbody', {}, rows)));
}

function passkeyPanel(me) {
  const panel = h('section', { class: 'panel', id: 'passkeys' }, h('h2', {}, 'Passkeys'));
  if (me.passkeys.length === 0) panel.append(h('p', { class: 'muted' }, 'You have no passkeys yet.'));
  else {
    panel.append(scrollTable('Passkeys', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Added'), h('th', {}, 'Last used'), h('th', {}, ''))),
      h('tbody', {}, me.passkeys.map((p) => h('tr', {},
        h('td', {}, when(p.created_at)), h('td', {}, p.last_used_at ? when(p.last_used_at) : 'Never'),
        h('td', {}, h('button', {
          type: 'button', class: 'danger', onclick: async () => {
            await attempt(() => api('DELETE', `/account-api/passkeys/${p.id}`), 'Passkey removed');
            account();
          },
        }, 'Remove')))))));
  }
  panel.append(h('p', {}, h('a', { href: '/browser/passkeys' }, 'Add a passkey')));
  return panel;
}

function linkedPanel(me) {
  const panel = h('section', { class: 'panel', id: 'linked' }, h('h2', {}, 'Linked accounts'));
  if (me.linked_accounts.length === 0) {
    panel.append(h('p', { class: 'muted' }, 'No external accounts are linked to this one.'));
    return panel;
  }
  panel.append(scrollTable('Linked accounts', {}, h('tbody', {}, me.linked_accounts.map((l) => h('tr', {},
    h('td', {}, l.display_name, ' ', h('span', { class: 'tag' }, l.protocol.toUpperCase())),
    h('td', {}, 'Linked ', when(l.linked_at)),
    h('td', {}, h('button', {
      type: 'button', class: 'danger', onclick: async () => {
        await attempt(() => api('DELETE', `/account-api/linked-accounts/${encodeURIComponent(l.alias)}`), 'Account unlinked');
        account();
      },
    }, 'Unlink')))))));
  return panel;
}

// ---------------- Admin console ----------------

const ACTIONS = ['UPDATE_PASSWORD', 'CONFIGURE_TOTP', 'UPDATE_PROFILE', 'VERIFY_EMAIL', 'TERMS_AND_CONDITIONS'];
const ACTION_LABELS = {
  UPDATE_PASSWORD: 'Change password', CONFIGURE_TOTP: 'Set up authenticator', UPDATE_PROFILE: 'Review profile',
  VERIFY_EMAIL: 'Verify email', TERMS_AND_CONDITIONS: 'Accept terms',
};
const state = { scopes: [], scope: null, org: null, tree: [], users: [], selected: null, query: '' };

function heldAt(orgId) {
  // Permissions granted at the scope apply to the scope itself; only subtree grants reach below it.
  const scope = state.scope;
  if (!scope) return new Set();
  return new Set(scope.permissions.filter((p) => orgId === scope.organization_id || p.subtree).map((p) => p.permission));
}

async function admin() {
  state.me = (await api('GET', '/account-api')).username;
  state.scopes = await api('GET', '/admin-api/scopes');
  if (state.scopes.length === 0) {
    app.replaceChildren(bar('Organization administration', state.me),
      h('main', { class: 'page account' }, h('section', { class: 'panel', id: 'no-scope' },
        h('h2', {}, 'Nothing to administer'),
        h('p', {}, 'You do not hold an administrative role in any organization of this realm. An administrator of your organization can grant you one.'))));
    return;
  }
  await chooseScope(state.scopes[0]);
}

// Depth-first, so every organization sits directly under its parent.
function hierarchy(nodes, rootId) {
  const children = new Map();
  for (const n of nodes) {
    if (!children.has(n.parent_id)) children.set(n.parent_id, []);
    children.get(n.parent_id).push(n);
  }
  const out = [];
  const visit = (n) => { out.push(n); (children.get(n.id) ?? []).forEach(visit); };
  nodes.filter((n) => n.id === rootId).forEach(visit);
  return out;
}

async function chooseScope(scope) {
  state.scope = scope;
  state.tree = hierarchy(await api('GET', `/admin-api/orgs/${scope.organization_id}/organizations`), scope.organization_id);
  await chooseOrg(scope.organization_id);
}

async function chooseOrg(orgId) {
  state.org = orgId;
  state.selected = null;
  await loadUsers();
}

async function loadUsers() {
  const q = state.query ? `?q=${encodeURIComponent(state.query)}` : '';
  state.users = await api('GET', `/admin-api/orgs/${state.org}/users${q}`);
  renderAdmin();
}

function renderAdmin() {
  const orgName = state.tree.find((o) => o.id === state.org)?.name ?? '';
  const side = h('nav', { class: 'panel', 'aria-label': 'Organizations' },
    state.scopes.length > 1
      ? h('label', { class: 'scopes' }, 'Administrative role at',
        h('select', {
          name: 'scope',
          onchange: (e) => chooseScope(state.scopes.find((s) => s.organization_id === e.target.value)),
        }, state.scopes.map((s) => h('option', { value: s.organization_id, selected: s === state.scope }, s.name))))
      : null,
    h('h2', {}, 'Organizations'),
    h('ul', { class: 'tree', id: 'org-tree' }, state.tree.map((o) => h('li', {},
      h('button', {
        type: 'button', style: { '--depth': o.depth }, 'aria-current': o.id === state.org ? 'true' : 'false',
        'data-org': o.id, onclick: () => chooseOrg(o.id),
      }, o.name)))));
  const search = h('form', { class: 'row', role: 'search' },
    h('label', {}, 'Find a user', h('input', { type: 'search', name: 'q', value: state.query, maxlength: 200 })),
    h('button', { type: 'submit', class: 'primary' }, 'Search'));
  search.addEventListener('submit', (e) => {
    e.preventDefault();
    state.query = new FormData(search).get('q').trim();
    attempt(loadUsers);
  });
  const table = state.users.length === 0
    ? h('p', { class: 'muted' }, state.query ? 'No users match this search.' : 'No users belong to this organization yet.')
    : scrollTable('Organization users', { id: 'users' },
      h('thead', {}, h('tr', {}, h('th', {}, 'User'), h('th', {}, 'Email'), h('th', {}, 'Organizations'), h('th', {}, 'Status'))),
      h('tbody', {}, state.users.map((u) => h('tr', { class: u.id === state.selected?.id ? 'selected' : undefined },
        h('td', {}, h('button', { type: 'button', class: 'link', 'data-user': u.username, onclick: () => openUser(u.id) }, u.username)),
        h('td', {}, u.email ?? ''),
        h('td', {}, u.organizations.map((n) => h('span', { class: 'tag' }, n))),
        h('td', {}, u.enabled ? h('span', { class: 'tag ok' }, 'Active') : h('span', { class: 'tag off' }, 'Disabled'))))));
  const held = heldAt(state.org);
  app.replaceChildren(bar('Organization administration', state.me),
    h('main', { class: 'page admin' }, side,
      h('section', { class: 'panel', id: 'people' }, h('h2', {}, `People in ${orgName}`),
        held.has('admin:users:manage') ? inviteUserForm(orgName) : null,
        search,
        state.users.length ? h('p', { class: 'muted result-count' }, `${state.users.length} ${state.users.length === 1 ? 'result' : 'results'}`) : null, table,
        state.selected ? userDetail(state.selected) : null)));
}

function inviteUserForm(orgName) {
  const form = h('form', { class: 'provision-form', 'aria-labelledby': 'invite-user-h' },
    h('div', { class: 'provision-heading' },
      h('h3', { id: 'invite-user-h' }, 'Invite a user'),
      h('p', { class: 'muted' }, `The account will join ${orgName}. They must verify this email before they can sign in.`)),
    h('div', { class: 'provision-grid' },
      h('label', {}, 'Username', h('input', { name: 'username', required: true, maxlength: 200, autocomplete: 'username' })),
      h('label', {}, 'Email', h('input', { name: 'email', type: 'email', required: true, maxlength: 254, autocomplete: 'email' })),
      h('label', {}, 'Temporary password', h('input', { name: 'password', type: 'password', required: true, minlength: 12, maxlength: 1024, autocomplete: 'new-password', 'aria-describedby': 'invite-password-help' }))),
    h('p', { class: 'field-help', id: 'invite-password-help' }, 'At least 12 characters. Share it with the user through an approved secure channel.'),
    h('button', { type: 'submit', class: 'primary' }, 'Create and send verification'));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    submit.textContent = 'Creating…';
    try {
      await attempt(() => api('POST', `/admin-api/orgs/${state.org}/users`, {
        username: data.get('username'), email: data.get('email'), password: data.get('password'),
      }), 'User created. A verification link was sent.');
      form.reset();
      await loadUsers();
    } finally {
      submit.disabled = false;
      submit.textContent = 'Create and send verification';
    }
  });
  return form;
}

async function openUser(id) {
  state.selected = await attempt(() => api('GET', `/admin-api/orgs/${state.org}/users/${id}`));
  if (kind === 'admin' && state.selected && heldAt(state.org).has('admin:roles:assign')) {
    state.roles = await api('GET', `/admin-api/orgs/${state.org}/roles`).catch(() => []);
  } else state.roles = [];
  renderAdmin();
  document.getElementById('user-detail')?.focus();
}

async function refreshUser(message) {
  const id = state.selected.id;
  await loadUsers();
  await openUser(id);
  toast(message);
}

function userDetail(u) {
  const held = heldAt(state.org);
  const userPath = `/admin-api/orgs/${state.org}/users/${u.id}`;
  const actions = h('div', { class: 'row' });
  if (held.has('admin:users:manage')) {
    actions.append(h('button', {
      type: 'button', class: u.enabled ? 'danger' : 'primary', id: 'toggle-enabled',
      onclick: async () => {
        await attempt(() => api('PUT', `${userPath}/enabled`, { enabled: !u.enabled }));
        refreshUser(u.enabled ? `${u.username} is disabled and signed out` : `${u.username} is enabled`);
      },
    }, u.enabled ? 'Disable user' : 'Enable user'));
  }
  if (held.has('admin:sessions:manage')) {
    actions.append(h('button', {
      type: 'button', class: 'danger', id: 'end-sessions',
      onclick: async () => {
        await attempt(() => api('DELETE', `${userPath}/sessions`));
        refreshUser(`${u.username} is signed out everywhere`);
      },
    }, 'Sign out everywhere'));
  }
  let actionForm = null;
  if (held.has('admin:users:manage')) {
    actionForm = h('form', { class: 'row', id: 'require-action' },
      h('label', {}, 'Ask the user to',
        h('select', { name: 'action' }, ACTIONS.map((a) => h('option', { value: a }, ACTION_LABELS[a])))),
      h('button', { type: 'submit' }, 'Add required action'));
    actionForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const action = new FormData(actionForm).get('action');
      await attempt(() => api('POST', `${userPath}/required-actions`, { action }));
      refreshUser(`${u.username} must ${ACTION_LABELS[action].toLowerCase()} at next sign-in`);
    });
  }
  let grantForm = null;
  if (held.has('admin:roles:assign') && state.roles?.length && u.memberships.length) {
    grantForm = h('form', { class: 'row', id: 'grant-role' },
      h('label', {}, 'Role', h('select', { name: 'role' }, state.roles.map((r) => h('option', { value: r.id }, r.name)))),
      h('label', {}, 'In', h('select', { name: 'org' }, u.memberships.map((m) => h('option', { value: m.organization_id }, m.name)))),
      h('label', {}, 'Applies to', h('select', { name: 'scope' },
        h('option', { value: 'local' }, 'This organization only'),
        h('option', { value: 'subtree' }, 'It and everything below'))),
      h('button', { type: 'submit', class: 'primary' }, 'Grant role'));
    grantForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(grantForm);
      await attempt(() => api('POST', '/admin-api/role-assignments', {
        user_id: u.id, role_id: f.get('role'), organization_id: f.get('org'), scope: f.get('scope'),
      }));
      refreshUser('Role granted');
    });
  }
  let metadataForm = null;
  if (held.has('admin:users:manage')) {
    const field = (name, value) => {
      const area = h('textarea', { name, rows: 5, maxlength: 16384, spellcheck: 'false' });
      area.value = JSON.stringify(value ?? {}, null, 2);
      return area;
    };
    const userArea = field('user_metadata', u.user_metadata);
    const appArea = field('app_metadata', u.app_metadata);
    metadataForm = h('form', { id: 'user-metadata' },
      h('label', {}, 'User metadata (editable by the user)', userArea),
      h('label', {}, 'App metadata (administrators only)', appArea),
      h('button', { type: 'submit' }, 'Save metadata'));
    metadataForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      let body;
      try {
        body = { user_metadata: JSON.parse(userArea.value || '{}'), app_metadata: JSON.parse(appArea.value || '{}') };
      } catch {
        return toast('Metadata must be valid JSON.', true);
      }
      await attempt(() => api('PUT', `${userPath}/metadata`, body));
      refreshUser('Metadata saved');
    });
  }
  const assignments = u.assignments.length === 0
    ? h('p', { class: 'muted' }, 'No roles granted directly within your reach.')
    : scrollTable('Role assignments', { id: 'assignments' }, h('tbody', {}, u.assignments.map((a) => h('tr', {},
      h('td', {}, a.role), h('td', {}, a.organization),
      h('td', {}, a.scope === 'subtree' ? 'and everything below' : 'only'),
      h('td', {}, held.has('admin:roles:assign') ? h('button', {
        type: 'button', class: 'danger', onclick: async () => {
          await attempt(() => api('DELETE', `/admin-api/role-assignments/${a.id}`));
          refreshUser('Role revoked');
        },
      }, 'Revoke') : null)))));
  return h('div', { class: 'detail', id: 'user-detail', tabindex: '-1', 'aria-label': `User ${u.username}` },
    h('h2', {}, u.username, ' ', u.enabled ? h('span', { class: 'tag ok' }, 'Active') : h('span', { class: 'tag off' }, 'Disabled')),
    h('dl', {},
      h('dt', {}, 'Name'), h('dd', {}, fullName(u) || '—'),
      h('dt', {}, 'Email'), h('dd', {}, u.email ? `${u.email} (${u.email_verified ? 'verified' : 'not verified'})` : '—'),
      h('dt', {}, 'Authenticator'), h('dd', {}, u.totp ? 'Set up' : 'Not set up'),
      h('dt', {}, 'Active sessions'), h('dd', { id: 'session-count' }, String(u.active_sessions)),
      h('dt', {}, 'Pending actions'), h('dd', { id: 'pending-actions' },
        u.required_actions.length ? u.required_actions.map((a) => h('span', { class: 'tag' }, ACTION_LABELS[a] ?? a)) : 'None'),
      h('dt', {}, 'Member of'), h('dd', {}, u.memberships.map((m) => h('span', { class: 'tag' }, m.name))),
      h('dt', {}, 'Linked providers'), h('dd', {}, u.linked_providers.join(', ') || '—')),
    actions, actionForm,
    h('h3', {}, 'Roles'), assignments, grantForm,
    metadataForm ? h('h3', {}, 'Metadata') : null, metadataForm);
}

const start = kind === 'admin' ? admin : account;
start().catch((e) => {
  if (!(e instanceof ApiError)) console.error(e);
  app.replaceChildren(bar(kind === 'admin' ? 'Organization administration' : 'Your account'),
    h('main', { class: 'page account' }, h('section', { class: 'panel', role: 'alert' },
      h('h2', {}, 'This page could not load'), h('p', {}, e.message))));
});
