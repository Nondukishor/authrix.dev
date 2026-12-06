import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function configPaths() {
  const dir = path.join(os.homedir(), ".isauthrisk");
  return { dir, file: path.join(dir, "config.json") };
}

export class IsauthriskApiError extends Error {
  constructor(message, { status = 0, code = "request_failed", requestId } = {}) {
    super(message);
    this.name = "IsauthriskApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export function loadConfig() {
  const { file } = configPaths();
  let fileCfg = {};
  try {
    if (fs.existsSync(file)) {
      fileCfg = JSON.parse(fs.readFileSync(file, "utf8"));
    }
  } catch {
    fileCfg = {};
  }
  return {
    baseUrl: (process.env.ISAUTHRISK_URL || fileCfg.baseUrl || "http://127.0.0.1:8080").replace(/\/+$/, ""),
    origin: (process.env.ISAUTHRISK_ORIGIN || fileCfg.origin || "http://localhost:3000").replace(/\/+$/, ""),
    token: process.env.ISAUTHRISK_API_TOKEN || fileCfg.token || "",
    realm: process.env.ISAUTHRISK_REALM || fileCfg.realm || "",
    email: fileCfg.email || "",
    cookies: fileCfg.cookies && typeof fileCfg.cookies === "object" ? { ...fileCfg.cookies } : {},
    configPath: file,
  };
}

export function saveConfig(partial) {
  const { dir, file } = configPaths();
  let current = {};
  try {
    if (fs.existsSync(file)) {
      current = JSON.parse(fs.readFileSync(file, "utf8"));
    }
  } catch {
    current = {};
  }
  const next = { ...current };
  if (partial.baseUrl !== undefined) next.baseUrl = String(partial.baseUrl).replace(/\/+$/, "");
  if (partial.origin !== undefined) next.origin = String(partial.origin).replace(/\/+$/, "");
  if (partial.realm !== undefined) next.realm = String(partial.realm);
  if (partial.token !== undefined) next.token = String(partial.token);
  if (partial.email !== undefined) next.email = String(partial.email);
  if (partial.cookies !== undefined) next.cookies = partial.cookies;

  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  return {
    baseUrl: next.baseUrl || "http://127.0.0.1:8080",
    origin: next.origin || "http://localhost:3000",
    realm: next.realm || "",
    email: next.email || "",
    hasToken: Boolean(next.token),
    hasSession: Boolean(next.cookies && Object.keys(next.cookies).length > 0),
    configPath: file,
  };
}

function sanitizeErrorText(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw.charCodeAt(i);
    out += c < 32 || c === 127 ? " " : raw[i];
  }
  const clean = out.replace(/\s+/g, " ").trim();
  return clean.length > 280 ? `${clean.slice(0, 279).trimEnd()}…` : clean;
}

function extractSetCookies(headers) {
  const rawList =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : headers.get("set-cookie")
        ? [headers.get("set-cookie")]
        : [];
  const parsed = {};
  for (const entry of rawList) {
    if (!entry) continue;
    const first = entry.split(";")[0];
    const eq = first.indexOf("=");
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const val = first.slice(eq + 1).trim();
    if (!val || /Max-Age=0/i.test(entry)) {
      parsed[name] = null;
    } else {
      parsed[name] = val;
    }
  }
  return parsed;
}

function formatCookieHeader(jar) {
  return Object.entries(jar)
    .filter(([, v]) => typeof v === "string" && v.length > 0)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

export class IsauthriskClient {
  constructor(opts = {}) {
    const cfg = loadConfig();
    this.baseUrl = (opts.baseUrl || cfg.baseUrl).replace(/\/+$/, "");
    this.origin = (opts.origin || cfg.origin).replace(/\/+$/, "");
    this.token = opts.token !== undefined ? opts.token : cfg.token;
    this.realm = opts.realm !== undefined ? opts.realm : cfg.realm;
    this.email = cfg.email || "";
    this.cookies = opts.cookies !== undefined ? { ...opts.cookies } : { ...cfg.cookies };
  }

  hasSession() {
    return Object.keys(this.cookies).some((k) => Boolean(this.cookies[k]));
  }

  mergeCookies(headers, persist = true) {
    const updates = extractSetCookies(headers);
    let changed = false;
    for (const [k, v] of Object.entries(updates)) {
      if (v === null) {
        if (k in this.cookies) {
          delete this.cookies[k];
          changed = true;
        }
      } else if (this.cookies[k] !== v) {
        this.cookies[k] = v;
        changed = true;
      }
    }
    if (changed && persist) {
      saveConfig({ cookies: this.cookies });
    }
    return changed;
  }

  requireToken() {
    if (!this.token) {
      throw new IsauthriskApiError(
        "Missing isauthrisk.com API token. Set ISAUTHRISK_API_TOKEN or run `isauthrisk config set --token <token>`.",
        { status: 401, code: "missing_token" },
      );
    }
  }

  requireSession() {
    if (!this.hasSession()) {
      throw new IsauthriskApiError(
        "Not signed in. Run `isauthrisk login --email <email> --password <password>` first.",
        { status: 401, code: "missing_session" },
      );
    }
  }

  resolveRealm(realm) {
    const id = realm || this.realm;
    if (!id) {
      throw new IsauthriskApiError(
        "Missing realm ID. Pass --realm <id>, set ISAUTHRISK_REALM, or run `isauthrisk login` / `isauthrisk projects use --realm <id>`.",
        { status: 400, code: "missing_realm" },
      );
    }
    return id;
  }

  async refreshUserSession() {
    if (!this.hasSession()) return false;
    const cookieHeader = formatCookieHeader(this.cookies);
    try {
      const res = await fetch(`${this.baseUrl}/browser/session/refresh`, {
        method: "POST",
        headers: {
          Origin: this.origin,
          Cookie: cookieHeader,
        },
        redirect: "manual",
      });
      if (!res.ok) return false;
      this.mergeCookies(res.headers, true);
      return true;
    } catch {
      return false;
    }
  }

  /** Sign in as a registered workspace owner/user and persist the session cookies (chmod 600). */
  async login({ email, password }) {
    if (!email || !password) {
      throw new IsauthriskApiError("Both email and password are required.", {
        status: 400,
        code: "invalid_args",
      });
    }
    const form = new URLSearchParams({ email, password });
    let res;
    try {
      res = await fetch(`${this.baseUrl}/browser/buyer-login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Origin: this.origin,
        },
        body: form.toString(),
        redirect: "manual",
      });
    } catch (err) {
      throw new IsauthriskApiError(
        `Could not reach isauthrisk.com API at ${this.baseUrl}: ${err instanceof Error ? err.message : "network error"}`,
        { status: 0, code: "network_error" },
      );
    }

    const location = res.headers.get("location") || "";
    if (res.status >= 400) {
      const text = sanitizeErrorText(await res.text());
      throw new IsauthriskApiError(text || `Sign-in failed (HTTP ${res.status})`, {
        status: res.status,
        code: res.status === 401 ? "invalid_credentials" : `http_${res.status}`,
      });
    }

    if (location.includes("/browser/mfa")) {
      throw new IsauthriskApiError(
        "This account requires MFA (TOTP). Complete MFA sign-in in the browser or use an API token.",
        { status: 403, code: "mfa_required" },
      );
    }

    this.cookies = {};
    this.mergeCookies(res.headers, false);
    if (!this.hasSession()) {
      throw new IsauthriskApiError("Sign-in succeeded without issuing a session cookie. Check ISAUTHRISK_ORIGIN.", {
        status: 500,
        code: "missing_session_cookie",
      });
    }

    this.email = email.trim().toLowerCase();
    saveConfig({
      baseUrl: this.baseUrl,
      origin: this.origin,
      email: this.email,
      cookies: this.cookies,
    });

    // Discover user's workspaces and automatically set default realm if none is configured.
    let workspaces = null;
    try {
      workspaces = await this.listProjects();
      const firstRealm =
        workspaces?.workspaces?.[0]?.environments?.[0]?.realm_id ||
        workspaces?.environments?.[0]?.realm_id ||
        "";
      if (firstRealm) {
        this.realm = firstRealm;
        saveConfig({ realm: firstRealm });
      }
    } catch {
      // Login succeeded; workspace lookup can be retried later.
    }

    return {
      authenticated: true,
      email: this.email,
      baseUrl: this.baseUrl,
      defaultRealm: this.realm || null,
      workspaces: workspaces?.workspaces ?? [],
    };
  }

  async logout() {
    if (this.hasSession()) {
      try {
        await fetch(`${this.baseUrl}/browser/logout`, {
          method: "POST",
          headers: {
            Origin: this.origin,
            Cookie: formatCookieHeader(this.cookies),
          },
          redirect: "manual",
        });
      } catch {
        // Always clear local cookies even if server is unreachable.
      }
    }
    this.cookies = {};
    this.email = "";
    saveConfig({ cookies: {}, email: "" });
    return { loggedOut: true };
  }

  async request(method, pathname, { body, auth = "token", _retried = false } = {}) {
    if (auth === "token" || auth === true) this.requireToken();
    if (auth === "session") this.requireSession();
    if (auth === "any" && !this.hasSession() && !this.token) {
      throw new IsauthriskApiError(
        "Authentication required. Run `isauthrisk login` or set ISAUTHRISK_API_TOKEN.",
        { status: 401, code: "unauthenticated" },
      );
    }

    const url = `${this.baseUrl}${pathname}`;
    const headers = { Accept: "application/json", Origin: this.origin };
    if (auth === "session" || (auth === "any" && this.hasSession())) {
      headers.Cookie = formatCookieHeader(this.cookies);
    } else if ((auth === "token" || auth === true || auth === "any") && this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (body !== undefined) headers["Content-Type"] = "application/json";

    let res;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new IsauthriskApiError(
        `Could not reach isauthrisk.com API at ${this.baseUrl}: ${err instanceof Error ? err.message : "network error"}`,
        { status: 0, code: "network_error" },
      );
    }

    if (res.status === 401 && (auth === "session" || (auth === "any" && this.hasSession())) && !_retried) {
      if (await this.refreshUserSession()) {
        return this.request(method, pathname, { body, auth, _retried: true });
      }
    }

    if (auth === "session" || (auth === "any" && this.hasSession())) {
      this.mergeCookies(res.headers, true);
    }

    const raw = res.status === 204 ? "" : await res.text();
    if (!res.ok) {
      let msg = "";
      let code = `http_${res.status}`;
      const trimmed = raw.trim();
      if (trimmed && !/^<!doctype|^<html/i.test(trimmed)) {
        try {
          const parsed = JSON.parse(trimmed);
          if (typeof parsed === "string") msg = sanitizeErrorText(parsed);
          else if (parsed && typeof parsed === "object") {
            if (typeof parsed.error === "string") code = parsed.error;
            msg = sanitizeErrorText(
              String(parsed.error_description || parsed.message || parsed.detail || parsed.error || ""),
            );
          }
        } catch {
          msg = sanitizeErrorText(trimmed);
        }
      }
      throw new IsauthriskApiError(msg || `isauthrisk.com API returned HTTP ${res.status}`, {
        status: res.status,
        code,
        requestId: res.headers.get("x-request-id") || undefined,
      });
    }

    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }

  async health() {
    return this.request("GET", "/health", { auth: false });
  }

  async discovery(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    const oidc = await this.request("GET", `/realms/${realmId}/.well-known/openid-configuration`, {
      auth: false,
    });
    let jwks = null;
    if (oidc && typeof oidc === "object" && typeof oidc.jwks_uri === "string") {
      try {
        const res = await fetch(oidc.jwks_uri);
        if (res.ok) jwks = await res.json();
      } catch {
        jwks = null;
      }
    }
    return { oidc, jwks };
  }

  // --- Registered User Session: Projects (Workspaces) & Environments ---
  async listProjects() {
    return this.request("GET", "/buyer-api/workspaces", { auth: "session" });
  }

  async createProject(name, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/realms/${realmId}/buyer-api/workspaces`, {
      auth: "session",
      body: { name },
    });
  }

  async createEnvironment(workspaceId, environment, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request(
      "POST",
      `/realms/${realmId}/buyer-api/workspaces/${encodeURIComponent(workspaceId)}/environments`,
      { auth: "session", body: { environment } },
    );
  }

  async projectSummary(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/summary`, { auth: "session" });
  }

  // --- Registered User Session: Applications ---
  async listApplications(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/applications`, { auth: "session" });
  }

  async createApplication(payload, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/realms/${realmId}/buyer-api/applications`, {
      auth: "session",
      body: payload,
    });
  }

  async updateApplication(appId, payload, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("PATCH", `/realms/${realmId}/buyer-api/applications/${encodeURIComponent(appId)}`, {
      auth: "session",
      body: payload,
    });
  }

  // --- Registered User Session: Settings (Auth, Security, Branding, Domains, Connections, Hooks, Streams, Email, Export/Import) ---
  async getAuthPolicy(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/authentication-policy`, { auth: "session" });
  }

  async updateAuthPolicy(patch, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    const current = await this.getAuthPolicy(realm);
    const merged = { ...(current || {}), ...patch };
    await this.request("PUT", `/realms/${realmId}/buyer-api/authentication-policy`, {
      auth: "session",
      body: merged,
    });
    return this.getAuthPolicy(realm);
  }

  async getSecurityPolicy(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/security-policy`, { auth: "session" });
  }

  async updateSecurityPolicy(patch, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    const current = await this.getSecurityPolicy(realm);
    const merged = { ...(current || {}), ...patch };
    await this.request("PUT", `/realms/${realmId}/buyer-api/security-policy`, {
      auth: "session",
      body: merged,
    });
    return this.getSecurityPolicy(realm);
  }

  async getBranding(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/branding`, { auth: "session" });
  }

  async updateBranding(patch, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    const current = await this.getBranding(realm);
    const merged = {
      brand_name: current?.brand_name ?? "isauthrisk.com",
      welcome_message: current?.welcome_message ?? "",
      primary_color: current?.primary_color ?? "#1A4BE0",
      background_color: current?.background_color ?? null,
      custom_css: current?.custom_css ?? null,
      ...patch,
    };
    await this.request("PUT", `/realms/${realmId}/buyer-api/branding`, {
      auth: "session",
      body: merged,
    });
    return this.getBranding(realm);
  }

  async listDomains(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/domains`, { auth: "session" });
  }

  async createDomain(hostname, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/realms/${realmId}/buyer-api/domains`, {
      auth: "session",
      body: { hostname },
    });
  }

  async verifyDomain(domainId, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/realms/${realmId}/buyer-api/domains/${encodeURIComponent(domainId)}/verify`, {
      auth: "session",
    });
  }

  async deleteDomain(domainId, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("DELETE", `/realms/${realmId}/buyer-api/domains/${encodeURIComponent(domainId)}`, {
      auth: "session",
    });
  }

  async listConnections(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/connections`, { auth: "session" });
  }

  async createConnection(payload, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/realms/${realmId}/buyer-api/connections`, {
      auth: "session",
      body: payload,
    });
  }

  async listHooks(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/hooks`, { auth: "session" });
  }

  async createHook(payload, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/realms/${realmId}/buyer-api/hooks`, {
      auth: "session",
      body: payload,
    });
  }

  async deleteHook(hookId, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("DELETE", `/realms/${realmId}/buyer-api/hooks/${encodeURIComponent(hookId)}`, {
      auth: "session",
    });
  }

  async listStreams(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/streams`, { auth: "session" });
  }

  async createStream(payload, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/realms/${realmId}/buyer-api/streams`, {
      auth: "session",
      body: payload,
    });
  }

  async deleteStream(streamId, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("DELETE", `/realms/${realmId}/buyer-api/streams/${encodeURIComponent(streamId)}`, {
      auth: "session",
    });
  }

  async getEmailProvider(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/email-provider`, { auth: "session" });
  }

  async updateEmailProvider(payload, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("PUT", `/realms/${realmId}/buyer-api/email-provider`, {
      auth: "session",
      body: payload,
    });
  }

  async listEmailTemplates(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/email-templates`, { auth: "session" });
  }

  async exportRealm(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/realms/${realmId}/buyer-api/realm/export`, { auth: "session" });
  }

  async importRealm(payload, realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/realms/${realmId}/buyer-api/realm/import`, {
      auth: "session",
      body: payload,
    });
  }

  // --- Operator /v1 provisioning endpoints ---
  async createTenant({ name, slug }) {
    return this.request("POST", "/v1/tenants", { body: { name, slug } });
  }

  async createRealm({ tenant_id, name, slug, issuer }) {
    return this.request("POST", "/v1/realms", { body: { tenant_id, name, slug, issuer } });
  }

  async registerClient(payload) {
    return this.request("POST", "/v1/clients", { body: payload });
  }

  async createOrganization({ tenant_id, realm_id, name, parent_id }) {
    return this.request("POST", "/v1/organizations", {
      body: {
        tenant_id,
        realm_id: realm_id || this.realm || undefined,
        name,
        parent_id: parent_id || null,
      },
    });
  }

  // --- Keycloak-compatible Admin REST API (/admin/realms/{realm_id}/...) ---
  async getRealm(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/admin/realms/${realmId}`, { auth: "any" });
  }

  async listClients(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/admin/realms/${realmId}/clients`, { auth: "any" });
  }

  async createRealmClient(realm, payload) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/admin/realms/${realmId}/clients`, { auth: "any", body: payload });
  }

  async listUsers(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/admin/realms/${realmId}/users`, { auth: "any" });
  }

  async createRealmUser(realm, payload) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/admin/realms/${realmId}/users`, { auth: "any", body: payload });
  }

  async listGroups(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/admin/realms/${realmId}/groups`, { auth: "any" });
  }

  async listRoles(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/admin/realms/${realmId}/roles`, { auth: "any" });
  }

  async createRealmRole(realm, payload) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("POST", `/admin/realms/${realmId}/roles`, { auth: "any", body: payload });
  }

  async listIdentityProviders(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/admin/realms/${realmId}/identity-provider/instances`, { auth: "any" });
  }

  async listEvents(realm) {
    const realmId = encodeURIComponent(this.resolveRealm(realm));
    return this.request("GET", `/admin/realms/${realmId}/events`, { auth: "any" });
  }
}
