"use client";
/**
 * Account Console v3 equivalent (Keycloak ACCOUNT_V3). Every read and change goes through the
 * Account REST API (/realms/{realm}/account) with a bearer token for the `account-console`
 * client; the page never uses the browser session cookie for data.
 */
import { useText } from "@identity/i18n/text";
import { identityColors } from "@identity/ui/tokens";
import { BrandMark } from "@identity/ui/components/brand-mark";
import { landingUrl } from "@identity/ui/utils/urls";
import { Box, Button, TextField } from "@mui/material";
import { useCallback, useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import {
  ACCOUNT_CLIENT_ID,
  AccountApiError,
  AccountClient,
  completeSignIn,
  consoleBase,
  signIn,
} from "@/lib/account-oidc";

type Attribute = { name: string; displayName?: string; required: boolean; readOnly: boolean };
type Profile = {
  id: string;
  username: string;
  email?: string;
  emailVerified?: boolean;
  firstName?: string;
  lastName?: string;
  userProfileMetadata?: { attributes: Attribute[] };
};
type Credential = { id: string; type: string; userLabel?: string; createdDate?: number };
type CredentialType = {
  type: string;
  category: string;
  displayName: string;
  helptext?: string;
  removeable: boolean;
  userCredentialMetadatas: { credential: Credential }[];
};
type SessionClient = { clientId: string; clientName?: string };
type DeviceSession = {
  id: string;
  ipAddress?: string;
  started: number;
  lastAccess: number;
  expires: number;
  browser: string;
  current?: boolean;
  clients: SessionClient[];
};
type Device = {
  os: string;
  osVersion?: string;
  device?: string;
  mobile: boolean;
  current?: boolean;
  lastAccess: number;
  sessions: DeviceSession[];
};
type LinkedAccount = {
  connected: boolean;
  providerAlias: string;
  providerName: string;
  displayName: string;
  linkedUsername?: string;
  social: boolean;
};
type Consent = {
  createdDate: number;
  lastUpdatedDate: number;
  grantedScopes: { id: string; name: string; displayText?: string }[];
};
type Application = {
  clientId: string;
  clientName?: string;
  userConsentRequired: boolean;
  inUse: boolean;
  offlineAccess: boolean;
  consent?: Consent;
};

type Page = { path: string; title: string };
const PAGES: Page[] = [
  { path: "personal-info", title: "Personal info" },
  { path: "account-security/signing-in", title: "Signing in" },
  { path: "account-security/device-activity", title: "Device activity" },
  { path: "account-security/linked-accounts", title: "Linked accounts" },
  { path: "applications", title: "Applications" },
];

type Run = (action: () => Promise<unknown>, success: string) => Promise<boolean>;

const card = {
  minWidth: 0,
  borderRadius: "16px",
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: identityColors.border,
  backgroundColor: identityColors.paper,
  p: 2.5,
  "@media (min-width:600px)": { p: 3.5 },
} as const;
const muted = { fontSize: "0.875rem", color: identityColors.muted } as const;
const list = { listStyle: "none", p: 0, m: 0, "& > li + li": { borderTop: `1px solid ${identityColors.border}` } } as const;
const row = {
  display: "flex",
  flexDirection: "column",
  gap: 1.5,
  py: 2,
  "@media (min-width:600px)": { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
} as const;

function pageFor(realm: string, pathname: string): Page {
  const rest = pathname.slice(consoleBase(realm).length).replace(/^\/+|\/+$/g, "");
  return PAGES.find((page) => page.path === rest) ?? PAGES[0];
}

function when(seconds: number | undefined, locale: string): string {
  if (!seconds) return "—";
  // Keycloak sends sessions in seconds and credentials and consents in milliseconds.
  const ms = seconds < 1e11 ? seconds * 1000 : seconds;
  return new Date(ms).toLocaleString(locale);
}

export function AccountConsoleV3({ realm }: { realm: string }) {
  const tx = useText();
  const [client, setClient] = useState<AccountClient | null>(null);
  const [page, setPage] = useState<Page>(PAGES[0]);
  const [fatal, setFatal] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [username, setUsername] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const result = await completeSignIn(realm);
        if (!active) return;
        if (result.kind === "none") {
          await signIn(realm, window.location.pathname);
          return;
        }
        if (result.kind === "error") {
          setFatal(result.message);
          return;
        }
        window.history.replaceState(null, "", result.returnTo);
        setPage(pageFor(realm, result.returnTo));
        setClient(new AccountClient(realm, result.tokens));
      } catch (reason) {
        if (active) setFatal(reason instanceof Error ? reason.message : "Sign-in could not be completed.");
      }
    })();
    const onPop = () => setPage(pageFor(realm, window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => {
      active = false;
      window.removeEventListener("popstate", onPop);
    };
  }, [realm]);

  useEffect(() => {
    document.title = `${tx(page.title)} · ${tx("Account Console")}`;
  }, [page, tx]);

  const navigate = (target: Page) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    window.history.pushState(null, "", `${consoleBase(realm)}/${target.path}`);
    setPage(target);
    setError("");
    setStatus("");
    document.getElementById("account-main")?.focus();
  };

  const run: Run = useCallback(
    async (action, success) => {
      setError("");
      setStatus("");
      try {
        await action();
        setStatus(tx(success));
        return true;
      } catch (reason) {
        if (reason instanceof AccountApiError && reason.status === 401) {
          await signIn(realm, window.location.pathname);
          return false;
        }
        setError(reason instanceof Error ? reason.message : tx("The request could not be completed."));
        return false;
      }
    },
    [realm, tx],
  );

  const signOutHref = `/realms/${realm}/protocol/openid-connect/logout?${new URLSearchParams({ client_id: ACCOUNT_CLIENT_ID })}`;

  return (
    <Box sx={{ minHeight: "100vh", backgroundColor: identityColors.background }}>
      <Box component="a" href="#account-main" sx={{ position: "absolute", left: -9999, "&:focus": { left: 16, top: 16, zIndex: 10, backgroundColor: identityColors.paper, p: 1 } }}>
        {tx("Skip to content")}
      </Box>
      <Box component="header" sx={{ backgroundColor: identityColors.forest, color: identityColors.paper }}>
        <Box sx={{ mx: "auto", display: "flex", minHeight: 64, maxWidth: "80rem", alignItems: "center", justifyContent: "space-between", gap: 2, px: 2, "@media (min-width:600px)": { px: 3 } }}>
          <Box component="a" aria-label={tx("Identity home")} href={landingUrl()}>
            <BrandMark inverse />
          </Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, minWidth: 0 }}>
            {username ? (
              <Box component="p" sx={{ fontSize: "0.875rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {username}
              </Box>
            ) : null}
            <Box component="a" href={signOutHref} sx={{ color: identityColors.paper, fontWeight: 600, fontSize: "0.875rem", whiteSpace: "nowrap" }}>
              {tx("Sign out")}
            </Box>
          </Box>
        </Box>
      </Box>
      <Box sx={{ mx: "auto", maxWidth: "80rem", px: 2, py: 3, display: "grid", gap: 3, "@media (min-width:600px)": { px: 3 }, "@media (min-width:900px)": { gridTemplateColumns: "15rem minmax(0,1fr)" } }}>
        <Box component="nav" aria-label={tx("Account Console")}>
          <Box component="ul" sx={{ listStyle: "none", p: 0, m: 0, display: "flex", flexWrap: "wrap", gap: 0.5, "@media (min-width:900px)": { flexDirection: "column" } }}>
            {PAGES.map((item) => (
              <li key={item.path}>
                <Box
                  component="a"
                  href={`${consoleBase(realm)}/${item.path}`}
                  onClick={navigate(item)}
                  aria-current={item.path === page.path ? "page" : undefined}
                  sx={{ display: "flex", minHeight: 44, alignItems: "center", borderRadius: "8px", px: 1.5, color: identityColors.ink, textDecoration: "none", "&:hover": { backgroundColor: identityColors.paper }, '&[aria-current="page"]': { backgroundColor: identityColors.primaryLight, color: identityColors.primaryDark, fontWeight: 600 } }}
                >
                  {tx(item.title)}
                </Box>
              </li>
            ))}
          </Box>
        </Box>
        <Box component="main" id="account-main" tabIndex={-1} sx={{ minWidth: 0, outline: "none" }}>
          <Box component="h1" sx={{ fontSize: "1.75rem", fontWeight: 700, color: identityColors.ink, mb: 2 }}>
            {tx(page.title)}
          </Box>
          <Box aria-live="polite" sx={{ mb: status || error ? 2 : 0 }}>
            {status ? <Box component="p" role="status" sx={{ color: identityColors.primaryDark }}>{status}</Box> : null}
            {error ? <Box component="p" role="alert" sx={{ color: "#b42318" }}>{error}</Box> : null}
          </Box>
          {fatal ? (
            <Box sx={card}>
              <Box component="p" role="alert">{fatal}</Box>
              <Button sx={{ mt: 2 }} variant="contained" onClick={() => void signIn(realm, window.location.pathname)}>
                {tx("Sign in again")}
              </Button>
            </Box>
          ) : !client ? (
            <Box component="p" role="status" sx={muted}>{tx("Signing you in…")}</Box>
          ) : (
            <Current page={page} client={client} run={run} onProfile={setUsername} />
          )}
        </Box>
      </Box>
    </Box>
  );
}

function Current({
  page,
  client,
  run,
  onProfile,
}: {
  page: Page;
  client: AccountClient;
  run: Run;
  onProfile: (username: string) => void;
}) {
  // The header shows who is signed in on every page.
  useEffect(() => {
    void client.call<Profile>("/").then((p) => onProfile(p.username), () => undefined);
  }, [client, onProfile]);
  switch (page.path) {
    case "account-security/signing-in":
      return <SigningIn client={client} run={run} />;
    case "account-security/device-activity":
      return <DeviceActivity client={client} run={run} />;
    case "account-security/linked-accounts":
      return <LinkedAccounts client={client} run={run} />;
    case "applications":
      return <Applications client={client} run={run} />;
    default:
      return <PersonalInfo client={client} run={run} />;
  }
}

/** Loads one resource and reloads it after a change. */
function useResource<T>(client: AccountClient, path: string) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    client.call<T>(path).then(
      (value) => {
        if (!active) return;
        setData(value);
        setFailed("");
      },
      (reason: unknown) => {
        if (active) setFailed(reason instanceof Error ? reason.message : "Could not be loaded.");
      },
    );
    return () => {
      active = false;
    };
  }, [client, path, version]);
  const load = useCallback(async () => setVersion((v) => v + 1), []);
  return { data, failed, load };
}

function Loading({ failed, children }: { failed: string; children: ReactNode }) {
  const tx = useText();
  if (failed) return <Box component="p" role="alert">{failed}</Box>;
  return children ?? <Box component="p" role="status" sx={muted}>{tx("Loading…")}</Box>;
}

const FIELD_LABELS: Record<string, string> = {
  username: "Username",
  email: "Email",
  firstName: "First name",
  lastName: "Last name",
};

function PersonalInfo({ client, run }: { client: AccountClient; run: Run }) {
  const { data, failed, load } = useResource<Profile>(client, "/");
  return (
    <Loading failed={failed}>
      {/* Remount on every load so the form starts from the saved values. */}
      {data ? <ProfileForm key={JSON.stringify(data)} data={data} client={client} run={run} reload={load} /> : null}
    </Loading>
  );
}

function ProfileForm({
  data,
  client,
  run,
  reload,
}: {
  data: Profile;
  client: AccountClient;
  run: Run;
  reload: () => Promise<void>;
}) {
  const tx = useText();
  const [form, setForm] = useState<Record<string, string>>({
    username: data.username,
    email: data.email ?? "",
    firstName: data.firstName ?? "",
    lastName: data.lastName ?? "",
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const attributes =
    data.userProfileMetadata?.attributes.filter((a) => a.name in FIELD_LABELS) ??
    Object.keys(FIELD_LABELS).map((name) => ({ name, required: false, readOnly: name === "username" }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFieldErrors({});
    const ok = await run(async () => {
      try {
        await client.call("/", "POST", { ...form, id: data.id });
      } catch (reason) {
        if (reason instanceof AccountApiError && reason.status === 400) {
          const body = reason.body as { errors?: { field: string; errorMessage: string }[] } | null;
          setFieldErrors(Object.fromEntries((body?.errors ?? []).map((e) => [e.field, e.errorMessage])));
        }
        throw reason;
      }
    }, "Your account has been updated.");
    if (ok) await reload();
  }

  return (
    <Box component="form" onSubmit={submit} noValidate sx={{ ...card, display: "grid", gap: 2.5, maxWidth: "40rem" }} aria-label={tx("Personal info")}>
      {attributes.map((attribute) => (
        <TextField
          key={attribute.name}
          id={`attr-${attribute.name}`}
          name={attribute.name}
          label={tx(FIELD_LABELS[attribute.name])}
          type={attribute.name === "email" ? "email" : "text"}
          autoComplete={{ username: "username", email: "email", firstName: "given-name", lastName: "family-name" }[attribute.name]}
          value={form[attribute.name] ?? ""}
          required={attribute.required}
          disabled={attribute.readOnly}
          error={Boolean(fieldErrors[attribute.name])}
          helperText={
            fieldErrors[attribute.name] ??
            (attribute.name === "email" && data.email && !data.emailVerified ? tx("Not verified") : undefined)
          }
          onChange={(event) => setForm((current) => ({ ...current, [attribute.name]: event.target.value }))}
        />
      ))}
      <Box sx={{ display: "flex", gap: 1.5 }}>
        <Button type="submit" variant="contained">{tx("Save")}</Button>
        <Button type="button" variant="text" onClick={() => void reload()}>{tx("Cancel")}</Button>
      </Box>
    </Box>
  );
}

function SigningIn({ client, run }: { client: AccountClient; run: Run }) {
  const tx = useText();
  const { data, failed, load } = useResource<CredentialType[]>(client, "/credentials");
  const categories = [...new Set((data ?? []).map((c) => c.category))];
  return (
    <Loading failed={failed}>
      {data ? (
        <Box sx={{ display: "grid", gap: 3 }}>
          {categories.map((category) => (
            <Box component="section" key={category} aria-labelledby={`cat-${category}`} sx={{ display: "grid", gap: 2 }}>
              <Box component="h2" id={`cat-${category}`} sx={{ fontSize: "1.25rem", fontWeight: 600 }}>
                {category === "basic-authentication" ? tx("Basic authentication") : category === "two-factor" ? tx("Two-factor authentication") : tx("Passwordless")}
              </Box>
              {data
                .filter((type) => type.category === category)
                .map((type) => (
                  <Box key={type.type} sx={card} component="section" aria-labelledby={`type-${type.type}`}>
                    <Box component="h3" id={`type-${type.type}`} sx={{ fontSize: "1.05rem", fontWeight: 600 }}>{tx(type.displayName)}</Box>
                    {type.helptext ? <Box component="p" sx={{ ...muted, mt: 0.5 }}>{tx(type.helptext)}</Box> : null}
                    {type.userCredentialMetadatas.length ? (
                      <Box component="ul" sx={{ ...list, mt: 1 }}>
                        {type.userCredentialMetadatas.map(({ credential }) => (
                          <Box component="li" key={credential.id} sx={row}>
                            <div>
                              <Box component="p" sx={{ fontWeight: 500 }}>{credential.userLabel || tx(type.displayName)}</Box>
                              <Box component="p" sx={muted}>{tx("Created")} {when(credential.createdDate, tx.locale)}</Box>
                            </div>
                            {type.removeable ? (
                              <Button
                                variant="outlined"
                                color="error"
                                aria-label={`${tx("Remove")} ${credential.userLabel || tx(type.displayName)}`}
                                onClick={() =>
                                  void run(() => client.call(`/credentials/${encodeURIComponent(credential.id)}`, "DELETE"), "The credential has been removed.").then(load)
                                }
                              >
                                {tx("Remove")}
                              </Button>
                            ) : null}
                          </Box>
                        ))}
                      </Box>
                    ) : (
                      <Box component="p" sx={{ ...muted, mt: 1 }}>{tx("Not set up.")}</Box>
                    )}
                  </Box>
                ))}
            </Box>
          ))}
        </Box>
      ) : null}
    </Loading>
  );
}

function DeviceActivity({ client, run }: { client: AccountClient; run: Run }) {
  const tx = useText();
  const { data, failed, load } = useResource<Device[]>(client, "/sessions/devices");
  const others = (data ?? []).flatMap((d) => d.sessions).some((s) => !s.current);
  return (
    <Loading failed={failed}>
      {data ? (
        <Box sx={{ display: "grid", gap: 2 }}>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, alignItems: "center", justifyContent: "space-between" }}>
            <Box component="p" sx={muted}>{tx("You are signed in on these devices.")}</Box>
            <Box sx={{ display: "flex", gap: 1 }}>
              <Button variant="text" onClick={() => void load()}>{tx("Refresh")}</Button>
              {others ? (
                <Button variant="outlined" color="error" onClick={() => void run(() => client.call("/sessions?current=false", "DELETE"), "Signed out of all other sessions.").then(load)}>
                  {tx("Sign out all other sessions")}
                </Button>
              ) : null}
            </Box>
          </Box>
          <Box component="ul" sx={{ ...list, ...card }}>
            {data.flatMap((device) =>
              device.sessions.map((session) => (
                <Box component="li" key={session.id} sx={row}>
                  <div>
                    <Box component="p" sx={{ fontWeight: 600 }}>
                      {device.os}
                      {device.osVersion ? ` ${device.osVersion}` : ""} · {session.browser}
                      {session.current ? (
                        <Box component="span" sx={{ ml: 1, borderRadius: "9999px", backgroundColor: identityColors.primaryLight, color: identityColors.primaryDark, px: 1.25, py: 0.25, fontSize: "0.75rem" }}>
                          {tx("Current session")}
                        </Box>
                      ) : null}
                    </Box>
                    <Box component="p" sx={muted}>
                      {session.ipAddress ? `${session.ipAddress} · ` : ""}
                      {tx("Last accessed")} {when(session.lastAccess, tx.locale)} · {tx("Started")} {when(session.started, tx.locale)} · {tx("Expires")} {when(session.expires, tx.locale)}
                    </Box>
                    {session.clients.length ? (
                      <Box component="p" sx={muted}>{tx("Clients")}: {session.clients.map((c) => c.clientName || c.clientId).join(", ")}</Box>
                    ) : null}
                  </div>
                  {session.current ? null : (
                    <Button
                      variant="outlined"
                      aria-label={`${tx("Sign out")} ${device.os} ${session.browser}`}
                      onClick={() => void run(() => client.call(`/sessions/${encodeURIComponent(session.id)}`, "DELETE"), "The session has been signed out.").then(load)}
                    >
                      {tx("Sign out")}
                    </Button>
                  )}
                </Box>
              )),
            )}
          </Box>
        </Box>
      ) : null}
    </Loading>
  );
}

function LinkedAccounts({ client, run }: { client: AccountClient; run: Run }) {
  const tx = useText();
  const { data, failed, load } = useResource<LinkedAccount[]>(client, "/linked-accounts");
  const groups: [string, string, LinkedAccount[]][] = [
    ["linked", "Linked login providers", (data ?? []).filter((a) => a.connected)],
    ["unlinked", "Unlinked login providers", (data ?? []).filter((a) => !a.connected)],
  ];
  return (
    <Loading failed={failed}>
      {data ? (
        <Box sx={{ display: "grid", gap: 3 }}>
          {groups.map(([id, title, accounts]) => (
            <Box component="section" key={id} aria-labelledby={`group-${id}`} sx={{ display: "grid", gap: 1.5 }}>
              <Box component="h2" id={`group-${id}`} sx={{ fontSize: "1.25rem", fontWeight: 600 }}>{tx(title)}</Box>
              {accounts.length ? (
                <Box component="ul" sx={{ ...list, ...card }}>
                  {accounts.map((account) => (
                    <Box component="li" key={account.providerAlias} sx={row}>
                      <div>
                        <Box component="p" sx={{ fontWeight: 600 }}>{account.displayName || account.providerAlias}</Box>
                        <Box component="p" sx={muted}>
                          {account.providerName.toUpperCase()}
                          {account.linkedUsername ? ` · ${account.linkedUsername}` : ""}
                        </Box>
                      </div>
                      {account.connected ? (
                        <Button
                          variant="outlined"
                          aria-label={`${tx("Unlink account")} ${account.displayName || account.providerAlias}`}
                          onClick={() => void run(() => client.call(`/linked-accounts/${encodeURIComponent(account.providerAlias)}`, "DELETE"), "The account has been unlinked.").then(load)}
                        >
                          {tx("Unlink account")}
                        </Button>
                      ) : null}
                    </Box>
                  ))}
                </Box>
              ) : (
                <Box component="p" sx={muted}>{tx("None.")}</Box>
              )}
            </Box>
          ))}
        </Box>
      ) : null}
    </Loading>
  );
}

function Applications({ client, run }: { client: AccountClient; run: Run }) {
  const tx = useText();
  const { data, failed, load } = useResource<Application[]>(client, "/applications");
  return (
    <Loading failed={failed}>
      {data ? (
        data.length ? (
          <Box component="ul" sx={{ ...list, ...card }}>
            {data.map((app) => (
              <Box component="li" key={app.clientId} sx={row}>
                <div>
                  <Box component="p" sx={{ fontWeight: 600 }}>
                    {app.clientName || app.clientId}
                    {app.clientId === ACCOUNT_CLIENT_ID ? ` (${tx("this console")})` : ""}
                  </Box>
                  <Box component="p" sx={muted}>
                    {app.inUse ? tx("In use") : tx("Not in use")}
                    {app.offlineAccess ? ` · ${tx("Offline access")}` : ""}
                    {app.userConsentRequired ? "" : ` · ${tx("Internal application")}`}
                  </Box>
                  {app.consent ? (
                    <Box component="p" sx={muted}>
                      {tx("Access granted")}: {app.consent.grantedScopes.map((s) => s.displayText || s.name).join(", ") || tx("sign-in only")} ·{" "}
                      {tx("Granted")} {when(app.consent.createdDate, tx.locale)}
                    </Box>
                  ) : null}
                </div>
                {app.consent ? (
                  <Button
                    variant="outlined"
                    color="error"
                    aria-label={`${tx("Remove access")} ${app.clientName || app.clientId}`}
                    onClick={() => void run(() => client.call(`/applications/${encodeURIComponent(app.clientId)}/consent`, "DELETE"), "Access has been removed.").then(load)}
                  >
                    {tx("Remove access")}
                  </Button>
                ) : null}
              </Box>
            ))}
          </Box>
        ) : (
          <Box component="p" sx={muted}>{tx("No applications have access to your account.")}</Box>
        )
      ) : null}
    </Loading>
  );
}
