// WebAuthn browser adapter: converts binary values between JSON base64url and ArrayBuffer.
const $ = id => document.getElementById(id);
const configNode = $('passkey-config');
const config = configNode
  ? configNode.dataset.tenantId && configNode.dataset.returnTo
    ? { tenantId: configNode.dataset.tenantId, returnTo: configNode.dataset.returnTo }
    : JSON.parse(configNode.textContent)
  : null;
const msg = text => { if ($('pk-message')) $('pk-message').textContent = text; };
const decode = value => {
  const s = value.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(s.padEnd(Math.ceil(s.length / 4) * 4, '='));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
};
const encode = value => {
  const data = new Uint8Array(value);
  let binary = '';
  data.forEach(b => binary += String.fromCharCode(b));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const request = async (url, body, signal) => {
  const response = await fetch(url, { method:'POST', credentials:'same-origin',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify(body), signal });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).trim();
    throw new Error(detail ? detail + ' (' + response.status + ')' : 'Passkey operation failed (' + response.status + ')');
  }
  const type = response.headers.get('Content-Type') || '';
  return type.includes('application/json') ? response.json() : null;
};
function registrationOptions(data) {
 const pk = data.publicKey || data;
 pk.challenge = decode(pk.challenge);
 pk.user.id = decode(pk.user.id);
 pk.excludeCredentials = (pk.excludeCredentials || []).map(c => ({...c, id:decode(c.id)}));
 return { publicKey:pk };
}
function authenticationOptions(data) {
 const pk = data.publicKey || data;
 pk.challenge = decode(pk.challenge);
 pk.allowCredentials = (pk.allowCredentials || []).map(c => ({...c,id:decode(c.id)}));
 return { publicKey:pk };
}
function jsonCredential(credential) {
 const response = credential.response;
 const body = { id:credential.id, rawId:encode(credential.rawId), type:credential.type,
   authenticatorAttachment:credential.authenticatorAttachment || undefined,
   clientExtensionResults:credential.getClientExtensionResults(), response:{} };
 if (response.clientDataJSON) body.response.clientDataJSON = encode(response.clientDataJSON);
 for (const field of ['attestationObject','authenticatorData','signature','userHandle']) {
   if (response[field]) body.response[field] = encode(response[field]);
 }
 return body;
}
let conditionalController = null;
let signingIn = false;
function abortConditional() {
 if (conditionalController) {
  conditionalController.abort();
  conditionalController = null;
 }
}
async function signIn() {
 if (!window.PublicKeyCredential || !navigator.credentials) throw Error('Passkeys unavailable in this browser');
 const username = $('pk-user').value.trim();
 if (!username) throw Error('Enter a username');
 signingIn = true;
 abortConditional();
 await new Promise(r => setTimeout(r, 0));
 try {
  const ceremony = await request('/v1/passkeys/login/start',{tenant_id:config.tenantId,username});
  abortConditional();
  const credential = await navigator.credentials.get(authenticationOptions(ceremony.options));
  if (!credential) throw Error('No passkey selected');
  await request('/browser/passkeys/login/finish',{ceremony_id:ceremony.ceremony_id,credential:jsonCredential(credential)});
  location.assign(config.returnTo);
 } finally {
  signingIn = false;
 }
}
async function enroll() {
 if (!window.PublicKeyCredential || !navigator.credentials) throw Error('Passkeys unavailable in this browser');
 abortConditional();
 const ceremony = await request('/v1/passkeys/register/start',{});
 const credential = await navigator.credentials.create(registrationOptions(ceremony.options));
 if (!credential) throw Error('Passkey registration cancelled');
 await request('/v1/passkeys/register/finish',{ceremony_id:ceremony.ceremony_id,credential:jsonCredential(credential)});
 msg('Passkey registered successfully.');
}
async function startConditionalUi() {
 if (!config || !$('pk-user') || !window.PublicKeyCredential || !PublicKeyCredential.isConditionalMediationAvailable) return;
 if (!(await PublicKeyCredential.isConditionalMediationAvailable())) return;
 $('pk-user').setAttribute('autocomplete', 'username webauthn');
 $('pk-user').addEventListener('change', async () => {
  if (signingIn) return;
  const username = $('pk-user').value.trim();
  if (!username) return;
  abortConditional();
  const controller = new AbortController();
  conditionalController = controller;
  try {
   const ceremony = await request('/v1/passkeys/login/start', { tenant_id: config.tenantId, username }, controller.signal);
   if (controller.signal.aborted || signingIn) return;
   const opts = authenticationOptions(ceremony.options);
   opts.mediation = 'conditional';
   opts.signal = controller.signal;
   const credential = await navigator.credentials.get(opts);
   if (!credential || controller.signal.aborted || signingIn) return;
   await request('/browser/passkeys/login/finish', { ceremony_id: ceremony.ceremony_id, credential: jsonCredential(credential) }, controller.signal);
   location.assign(config.returnTo);
  } catch {
   // Conditional mediation aborted or unavailable; explicit sign-in button remains active.
  }
 });
}
if ($('pk-signin')) $('pk-signin').addEventListener('click', () => signIn().catch(e => msg(e.message)));
if ($('pk-enroll')) $('pk-enroll').addEventListener('click', () => enroll().catch(e => msg(e.message)));
void startConditionalUi();
