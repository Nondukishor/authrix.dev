"use client";
import { sessionFetch } from "@/lib/session-fetch";
import { EmailCodes } from "./email-codes";
import { RecoveryCodes } from "./recovery-codes";
import { MetadataEditor } from "./metadata-editor";

import { landingUrl } from "@identity/ui/utils/urls";
import { useText } from "@identity/i18n/text";


import { identityColors } from "@identity/ui/tokens";


import { Button, Box, MenuItem, TextField } from "@mui/material";
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { BrandMark } from "@identity/ui/components/brand-mark";

type ConsoleKind = "account" | "admin";

type Passkey = { id: string; created_at: string; last_used_at: string | null };
type LinkedAccount = { alias: string; display_name: string; protocol: string; linked_at: string };
type Account = {
  realm_id: string;
  username: string;
  email: string | null;
  email_verified: boolean;
  first_name: string | null;
  last_name: string | null;
  has_password: boolean;
  directory_managed: boolean;
  totp: boolean;
  recovery_codes_remaining: number;
  email_mfa: boolean;
  passkeys: Passkey[];
  linked_accounts: LinkedAccount[];
  user_metadata?: Record<string, unknown>;
};
type Session = { id: string; created_at: string; expires_at: string; current: boolean };
type ScopePermission = { permission: string; subtree: boolean };
type Scope = { organization_id: string; name: string; permissions: ScopePermission[] };
type Organization = { id: string; parent_id: string | null; name: string; depth: number };
type UserRow = {
  id: string;
  username: string;
  email: string | null;
  enabled: boolean;
  organizations: string[];
};
type Membership = { organization_id: string; name: string };
type Assignment = { id: string; role: string; organization: string; scope: string };
type UserDetail = {
  id: string;
  username: string;
  email: string | null;
  email_verified: boolean;
  first_name: string | null;
  last_name: string | null;
  enabled: boolean;
  totp: boolean;
  active_sessions: number;
  required_actions: string[];
  memberships: Membership[];
  linked_providers: string[];
  assignments: Assignment[];
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
};
type Role = { id: string; name: string };

class ConsoleError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function api<T>(
  realm: string,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await sessionFetch(`/api-backend/realms/${realm}${path}`, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = response.status === 204 ? "" : await response.text();
  if (!response.ok) {
    throw new ConsoleError(text || `Request failed (${response.status})`, response.status);
  }
  return (text ? JSON.parse(text) : null) as T;
}

function formatTime(value: string, locale: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale);
}

function fullName(user: UserDetail): string {
  return [user.first_name, user.last_name].filter(Boolean).join(" ");
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  const tx = useText();

  return (
    <Box component="section" sx={{"minWidth":0,"scrollMarginTop":6,"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"boxShadow":"0 1px 2px 0 rgb(0 0 0 / .05)","@media (min-width:600px)":{"p":3.5}}} id={id}>
      <Box component="h2" sx={{"fontSize":"1.25rem","fontWeight":600,"letterSpacing":"-.025em","color":identityColors.ink}}>{tx(title)}</Box>
      <Box component="div" sx={{"mt":2.5}}>{children}</Box>
    </Box>
  );
}

function Field({
  label,
  name,
  type = "text",
  value,
  required = false,
  maxLength,
  minLength,
  autoComplete,
  readOnly = false,
}: {
  label: string;
  name: string;
  type?: string;
  value?: string | null;
  required?: boolean;
  maxLength?: number;
  minLength?: number;
  autoComplete?: string;
  readOnly?: boolean;
}) {
  const tx = useText();

  return (
    <TextField label={tx(label)} name={name} type={type} autoComplete={autoComplete} defaultValue={value ?? ""}
      slotProps={{ htmlInput: { maxLength, minLength, readOnly } }} required={required} fullWidth />
  );
}

function PrimaryButton({ children, disabled = false }: { children: ReactNode; disabled?: boolean }) {
  return (
    <Button
      disabled={disabled}
      type="submit"
      variant="contained">
      {children}
    </Button>
  );
}

function SecondaryButton({
  children,
  onClick,
  disabled = false,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      disabled={disabled}
      onClick={onClick}
      type="button"
      variant="outlined">
      {children}
    </Button>
  );
}

function StateMessage({ error, status }: { error: string; status: string }) {
  const tx = useText();

  return (
    <Box component="div" aria-live="polite" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1.5}}}>
      {error ? (
        <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.error,"backgroundColor":identityColors.errorLight,"px":2,"py":1.5,"fontSize":"0.875rem","color":identityColors.error}} role="alert">
          {tx(error)}
        </Box>
      ) : null}
      {status ? (
        <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.primaryLight,"px":2,"py":1.5,"fontSize":"0.875rem","color":identityColors.success}} role="status">
          {tx(status)}
        </Box>
      ) : null}
    </Box>
  );
}

export function ConsoleApp({ realm, kind }: { realm: string; kind: ConsoleKind }) {
  const tx = useText();

  const here = `/realms/${realm}/console/${kind}`;
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const data = await api<Account>(realm, "/account-api");
    setAccount(data);
    return data;
  }, [realm]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        await reload();
      } catch (reason) {
        if (!active) return;
        if (reason instanceof ConsoleError && reason.status === 401) {
          // Full navigation drops client state before re-authenticating.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign(`/login?${new URLSearchParams({ return_to: here })}`);
          return;
        }
        if (
          reason instanceof ConsoleError &&
          reason.status === 403 &&
          reason.message === "interaction_required"
        ) {
          // Required actions are rendered by the backend.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign(`/browser/required-actions?${new URLSearchParams({ return_to: here })}`);
          return;
        }
        setError(reason instanceof Error ? reason.message : "The account could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [here, reload]);

  async function run(action: () => Promise<unknown>, success: string, refresh = true) {
    setError("");
    setStatus("");
    try {
      await action();
      if (refresh) await reload();
      setStatus(success);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The request could not be completed.");
    }
  }

  return (
    <Box component="div" sx={{"minHeight":"100vh","backgroundColor":identityColors.background}}>
      <Box component="header" sx={{"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.onDarkDivider,"backgroundColor":identityColors.forest,"color":identityColors.paper}}>
        <Box component="div" sx={{"mx":"auto","display":"flex","minHeight":8,"maxWidth":"80rem","alignItems":"center","justifyContent":"space-between","gap":2.5,"px":2,"@media (min-width:600px)":{"px":3},"@media (min-width:1200px)":{"px":5}}}>
          <Box component="a" aria-label={tx("Identity home")} href={landingUrl()} sx={{"borderRadius":"4px"}}>
            <BrandMark inverse />
          </Box>
          <Box component="nav" aria-label={tx("Console navigation")} sx={{"display":"none","alignItems":"center","gap":0.5,"@media (min-width:600px)":{"display":"flex"}}}>
            <Box component="a" sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","px":2,"color":identityColors.border,"&:hover":{"backgroundColor":identityColors.onDarkHover}}} href={`/dashboard?realm=${realm}`}>{tx("Workspace dashboard")}</Box>
            <Box component="a"
              aria-current={kind === "account" ? "page" : undefined}
              sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderBottomWidth":"2px","borderStyle":"solid","borderColor":"transparent","px":2,"py":1,"fontWeight":500,"color":identityColors.border,"transition":"color 150ms, background-color 150ms, border-color 150ms","&:hover":{"backgroundColor":identityColors.onDarkHover,"color":identityColors.paper},"&[aria-current=\"page\"]":{"borderColor":identityColors.mint,"backgroundColor":identityColors.onDarkHover,"color":identityColors.paper}}}
              href={`/realms/${realm}/console/account`}
            >
              {tx("Account")}</Box>
            <Box component="a"
              aria-current={kind === "admin" ? "page" : undefined}
              sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderBottomWidth":"2px","borderStyle":"solid","borderColor":"transparent","px":2,"py":1,"fontWeight":500,"color":identityColors.border,"transition":"color 150ms, background-color 150ms, border-color 150ms","&:hover":{"backgroundColor":identityColors.onDarkHover,"color":identityColors.paper},"&[aria-current=\"page\"]":{"borderColor":identityColors.mint,"backgroundColor":identityColors.onDarkHover,"color":identityColors.paper}}}
              href={`/realms/${realm}/console/admin`}
            >
              {tx("Administration")}</Box>
          </Box>
          <Box component="div" sx={{"display":"flex","alignItems":"center","gap":1.5}}>
            <Box component="p" sx={{"display":"none","fontSize":"0.875rem","color":identityColors.border,"@media (min-width:900px)":{"display":"block"}}} aria-live="polite">
              {account ? `Signed in as ${account.username}` : tx("")}
            </Box>
            <form method="post" action={`/browser/logout?return_to=${encodeURIComponent(here)}`}>
              <Button type="submit" variant="text">
                {tx("Sign out")}</Button>
            </form>
          </Box>
        </Box>
      </Box>

      <Box component="section" sx={{"backgroundImage":identityColors.brandGradient,"backgroundColor":identityColors.forest,"color":identityColors.paper}}>
        <Box component="div" sx={{"mx":"auto","maxWidth":"80rem","px":2,"py":4,"@media (min-width:600px)":{"px":3,"py":6},"@media (min-width:1200px)":{"px":5}}}>
          <Box component="p" sx={{"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":"0.16em","color":identityColors.mint}}>
            {kind === "admin" ? tx("Organization workspace") : tx("Personal workspace")}
          </Box>
          <Box component="h1" sx={{"mt":1.5,"fontSize":"1.875rem","fontWeight":700,"letterSpacing":"-.025em","@media (min-width:600px)":{"fontSize":"3rem"}}}>
            {kind === "admin" ? tx("Organization administration") : tx("Your account")}
          </Box>
          <Box component="p" sx={{"mt":1.5,"maxWidth":"48rem","fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.border}}>
            {kind === "admin"
              ? tx("Find people, review access, and manage users within your organization.")
              : tx("Manage your profile, sign-in methods, and active sessions.")}
          </Box>
          <Box component="nav" aria-label={tx("Mobile console navigation")} sx={{"mt":2.5,"display":"flex","flexWrap":"wrap","gap":1,"@media (min-width:600px)":{"display":"none"}}}>
            <Box component="a" sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.onDarkBorder,"px":1.5,"fontSize":"0.875rem"}} href={`/dashboard?realm=${realm}`}>{tx("Workspace dashboard")}</Box>
            <Box component="a" sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.onDarkBorder,"px":1.5,"fontSize":"0.875rem"}} href={`/realms/${realm}/console/account`} aria-current={kind === "account" ? "page" : undefined}>{tx("Your account")}</Box>
            <Box component="a" sx={{"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.onDarkBorder,"px":1.5,"fontSize":"0.875rem"}} href={`/realms/${realm}/console/admin`} aria-current={kind === "admin" ? "page" : undefined}>{tx("Administration")}</Box>
          </Box>
        </Box>
      </Box>
      <Box component="main" sx={{"mx":"auto","maxWidth":"80rem","px":2,"pb":8,"pt":3,"@media (min-width:600px)":{"px":3},"@media (min-width:1200px)":{"px":5}}}>
        <StateMessage error={error} status={status} />
        {loading ? (
          <Box component="p" sx={{"mt":4,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":3,"color":identityColors.muted}} role="status">
            {tx("Loading your workspace…")}</Box>
        ) : account ? (
          kind === "admin" ? (
            <AdminConsole realm={realm} run={run} />
          ) : (
            <AccountConsole account={account} realm={realm} run={run} />
          )
        ) : !error ? (
          <Box component="p" sx={{"mt":4,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":3,"color":identityColors.muted}}>{tx("Your workspace is unavailable.")}</Box>
        ) : null}
      </Box>
    </Box>
  );
}

function AccountConsole({
  account,
  realm,
  run,
}: {
  account: Account;
  realm: string;
  run: (action: () => Promise<unknown>, success: string, refresh?: boolean) => Promise<void>;
}) {
  const tx = useText();

  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionsError, setSessionsError] = useState("");
  const [passwordError, setPasswordError] = useState("");

  const loadSessions = useCallback(async () => {
    try {
      setSessions(await api<Session[]>(realm, "/account-api/sessions"));
      setSessionsError("");
    } catch (reason) {
      setSessionsError(reason instanceof Error ? reason.message : "Sessions could not be loaded.");
    }
  }, [realm]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- existing fetch-on-mount loader; tracked for migration to a data-fetching hook.
    void loadSessions();
  }, [loadSessions]);

  async function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(
      () =>
        api(realm, "/account-api/profile", "PUT", {
          email: form.get("email"),
          first_name: form.get("first_name"),
          last_name: form.get("last_name"),
        }),
      "Profile saved. A changed email address must be verified.",
    );
  }

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = values.get("new_password");
    if (password !== values.get("confirm_password")) {
      setPasswordError("The new passwords do not match.");
      return;
    }
    setPasswordError("");
    await run(
      () =>
        api(realm, "/account-api/password", "POST", {
          current_password: values.get("current_password"),
          new_password: password,
        }),
      "Password changed. Your other sessions were signed out.",
    );
    form.reset();
  }

  return (
    <Box component="div" sx={{"display":"grid","gap":3,"@media (min-width:1200px)":{"gridTemplateColumns":"220px minmax(0,1fr)"}}}>
      <Box component="nav" aria-label={tx("Account settings")} sx={{"height":"fit-content","borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":1.5,"@media (min-width:1200px)":{"position":"sticky","top":12}}}>
        <Box component="ul" sx={{"display":"grid","gridTemplateColumns":"repeat(2, minmax(0, 1fr))","gap":0.5,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(3, minmax(0, 1fr))"},"@media (min-width:1200px)":{"gridTemplateColumns":"repeat(1, minmax(0, 1fr))"}}}>
          {[
            ["profile", "Profile"],
            ["preferences", "Preferences"],
            ["password", "Password"],
            ["two-factor", "Two-factor"],
            ["passkeys", "Passkeys"],
            ["sessions", "Sessions"],
            ["linked", "Linked accounts"],
          ].map(([id, label]) => (
            <li key={id}>
              <Box component="a" sx={{"display":"flex","minHeight":5.5,"alignItems":"center","borderRadius":"8px","px":1.5,"fontSize":"0.875rem","fontWeight":500,"color":identityColors.muted,"&:hover":{"backgroundColor":identityColors.background,"color":identityColors.ink}}} href={`#${id}`}>
                {tx(label)}
              </Box>
            </li>
          ))}
        </Box>
      </Box>

      <Box component="div" sx={{"display":"grid","minWidth":0,"gap":2.5}}>
        <Section id="profile" title={tx("Profile")}>
          <Box component="form" sx={{"display":"grid","gap":2,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"}}} onSubmit={submitProfile}>
            <Field label={tx("Username")} name="username" value={account.username} readOnly />
            <Field label={tx("Email")} name="email" type="email" value={account.email} maxLength={254} autoComplete="email" />
            {account.email ? (
              <Box component="p" sx={{"@media (min-width:600px)":{"gridColumn":"span 2 / span 2"},"fontSize":"0.875rem","color":identityColors.muted}}>
                {tx("Email status:")}{tx(" ")}
                <Box component="span" sx={account.email_verified ? {"fontWeight":600,"color":identityColors.primaryDark} : {"fontWeight":600,"color":identityColors.warning}}>
                  {account.email_verified ? tx("Verified") : tx("Not verified")}
                </Box>
              </Box>
            ) : null}
            <Field label={tx("First name")} name="first_name" value={account.first_name} maxLength={100} autoComplete="given-name" />
            <Field label={tx("Last name")} name="last_name" value={account.last_name} maxLength={100} autoComplete="family-name" />
            <Box component="div" sx={{"@media (min-width:600px)":{"gridColumn":"span 2 / span 2"}}}>
              <PrimaryButton>{tx("Save profile")}</PrimaryButton>
            </Box>
          </Box>
        </Section>

        <Section id="preferences" title={tx("Preferences")}>
          <MetadataEditor
            id="account-metadata"
            fields={[
              {
                name: "user_metadata",
                label: "Your metadata (JSON object)",
                help: "Applications may read these values. At most 16 KiB, 4 levels deep.",
                value: account.user_metadata ?? {},
              },
            ]}
            onSave={async (body) => {
              await run(
                () => api(realm, "/account-api/metadata", "PUT", body),
                "Metadata saved.",
                true,
              );
            }}
          />
        </Section>

        <Section id="password" title={tx("Password")}>
          {account.directory_managed ? (
            <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.primaryLight,"p":2,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.ink}}>
              {tx("Your password is managed by your organization&apos;s directory.")}</Box>
          ) : (
            <Box component="form" sx={{"display":"grid","gap":2,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"}}} onSubmit={submitPassword}>
              {account.has_password ? (
                <Field label={tx("Current password")} name="current_password" type="password" required autoComplete="current-password" />
              ) : (
                <Box component="p" sx={{"@media (min-width:600px)":{"gridColumn":"span 2 / span 2"},"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
                  {tx("You sign in through another provider. You can also set a local password.")}</Box>
              )}
              <Field label={tx("New password")} name="new_password" type="password" required minLength={12} maxLength={1024} autoComplete="new-password" />
              <Field label={tx("Confirm new password")} name="confirm_password" type="password" required minLength={12} maxLength={1024} autoComplete="new-password" />
              {passwordError ? (
                <Box component="p" sx={{"@media (min-width:600px)":{"gridColumn":"span 2 / span 2"},"fontSize":"0.875rem","color":identityColors.error}} role="alert">{passwordError}</Box>
              ) : null}
              <Box component="div" sx={{"@media (min-width:600px)":{"gridColumn":"span 2 / span 2"}}}>
                <PrimaryButton>{account.has_password ? tx("Change password") : tx("Set password")}</PrimaryButton>
              </Box>
            </Box>
          )}
        </Section>

        <Section id="two-factor" title={tx("Two-factor authentication")}>
          {account.totp ? (
            <Box component="p" sx={{"display":"flex","alignItems":"flex-start","gap":1.5,"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>
              <Box component="span" sx={{"mt":0.5,"display":"inline-flex","width":2.5,"height":2.5,"flexShrink":0,"alignItems":"center","justifyContent":"center","borderRadius":"9999px","backgroundColor":identityColors.primaryLight,"color":identityColors.primaryDark}} aria-hidden="true">
                <Box component="svg" sx={{"width":1.75,"height":1.75}} viewBox="0 0 16 16" fill="none">
                  <path d="m3 8 3.2 3.2L13 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </Box>
              </Box>
              {tx("An authenticator app protects your sign-in.")}</Box>
          ) : null}
          {account.totp ? (
            <RecoveryCodes
              remaining={account.recovery_codes_remaining}
              generate={() => api<{ codes: string[] }>(realm, "/account-api/recovery-codes", "POST")}
              onGenerated={() => run(async () => undefined, "Recovery codes created.")}
            />
          ) : (
            <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2}}}>
              <Box component="p" sx={{"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>
                {tx("Add an authenticator app so a password alone cannot open your account.")}</Box>
              <SecondaryButton
                onClick={() =>
                  void run(
                    () => api(realm, "/account-api/totp", "POST"),
                    "Authenticator setup started.",
                    false,
                  )
                }
              >
                {tx("Set up authenticator")}</SecondaryButton>
            </Box>
          )}
          <EmailCodes
            enabled={account.email_mfa}
            email={account.email}
            emailVerified={account.email_verified}
            turnOn={() => api(realm, "/account-api/email-mfa", "POST")}
            turnOff={() => api(realm, "/account-api/email-mfa", "DELETE")}
            onChanged={(message) => run(async () => undefined, message)}
          />
        </Section>

        <Section id="passkeys" title={tx("Passkeys")}>
          {account.passkeys.length === 0 ? (
            <Box component="p" sx={{"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>{tx("You have no passkeys yet.")}</Box>
          ) : (
            <Box component="div" sx={{"overflowX":"auto","borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border}}>
              <Box component="table" sx={{"width":"100%","minWidth":"560px","textAlign":"left","fontSize":"0.875rem"}}>
                <Box component="caption" sx={{"position":"absolute","width":"1px","height":"1px","p":0,"m":"-1px","overflow":"hidden","clip":"rect(0, 0, 0, 0)","whiteSpace":"nowrap","border":0}}>{tx("Registered passkeys")}</Box>
                <Box component="thead" sx={{"backgroundColor":identityColors.background,"color":identityColors.muted}}>
                  <tr>
                    <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Added")}</Box>
                    <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Last used")}</Box>
                    <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Action")}</Box>
                  </tr>
                </Box>
                <Box component="tbody" sx={{"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
                  {account.passkeys.map((passkey) => (
                    <tr key={passkey.id}>
                      <Box component="td" sx={{"px":2,"py":1.5}}>{formatTime(passkey.created_at, tx.locale)}</Box>
                      <Box component="td" sx={{"px":2,"py":1.5}}>{passkey.last_used_at ? formatTime(passkey.last_used_at, tx.locale) : tx("Never")}</Box>
                      <Box component="td" sx={{"px":2,"py":1.5}}>
                        <Button 
                          
                          onClick={() =>
                            void run(
                              () => api(realm, `/account-api/passkeys/${passkey.id}`, "DELETE"),
                              "Passkey removed.",
                            )
                          }
                          type="button"
                         variant="text">
                          {tx("Remove")}</Button>
                      </Box>
                    </tr>
                  ))}
                </Box>
              </Box>
            </Box>
          )}
          <Box component="a" sx={{"mt":2,"display":"inline-flex","minHeight":5.5,"alignItems":"center","fontWeight":600,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}} href="/browser/passkeys">
            {tx("Add a passkey")}</Box>
        </Section>

        <Section id="sessions" title={tx("Signed-in sessions")}>
          {sessionsError ? <Box component="p" sx={{"mb":2,"fontSize":"0.875rem","color":identityColors.error}} role="alert">{sessionsError}</Box> : null}
          {sessions.length ? (
            <Box component="div" sx={{"overflowX":"auto","borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border}}>
              <Box component="table" sx={{"width":"100%","minWidth":"560px","textAlign":"left","fontSize":"0.875rem"}}>
                <Box component="caption" sx={{"position":"absolute","width":"1px","height":"1px","p":0,"m":"-1px","overflow":"hidden","clip":"rect(0, 0, 0, 0)","whiteSpace":"nowrap","border":0}}>{tx("Active browser sessions")}</Box>
                <Box component="thead" sx={{"backgroundColor":identityColors.background,"color":identityColors.muted}}>
                  <tr>
                    <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Started")}</Box>
                    <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Expires")}</Box>
                    <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Action")}</Box>
                  </tr>
                </Box>
                <Box component="tbody" sx={{"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
                  {sessions.map((session) => (
                    <tr key={session.id}>
                      <Box component="td" sx={{"px":2,"py":1.5}}>
                        {formatTime(session.created_at, tx.locale)}
                        {session.current ? <Box component="span" sx={{"ml":1,"borderRadius":"9999px","backgroundColor":identityColors.primaryLight,"px":1.25,"py":0.5,"fontSize":"0.75rem","fontWeight":600,"color":identityColors.primaryDark}}>{tx("This browser")}</Box> : null}
                      </Box>
                      <Box component="td" sx={{"px":2,"py":1.5}}>{formatTime(session.expires_at, tx.locale)}</Box>
                      <Box component="td" sx={{"px":2,"py":1.5}}>
                        <Button 
                          
                          onClick={() =>
                            void run(async () => {
                              await api(realm, `/account-api/sessions/${session.id}`, "DELETE");
                              await loadSessions();
                              if (session.current) window.location.assign(landingUrl());
                            }, "Session signed out.", false)
                          }
                          type="button"
                         variant="text">
                          {tx("Sign out")}</Button>
                      </Box>
                    </tr>
                  ))}
                </Box>
              </Box>
            </Box>
          ) : (
            <Box component="p" sx={{"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>{tx("No active sessions were returned.")}</Box>
          )}
        </Section>

        <Section id="linked" title={tx("Linked accounts")}>
          {account.linked_accounts.length ? (
            <Box component="ul" sx={{"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
              {account.linked_accounts.map((linked) => (
                <Box component="li" sx={{"display":"flex","flexDirection":"column","justifyContent":"space-between","gap":1.5,"py":2,"&:first-child":{"pt":0},"@media (min-width:600px)":{"flexDirection":"row","alignItems":"center"}}} key={linked.alias}>
                  <div>
                    <Box component="p" sx={{"fontWeight":600,"color":identityColors.ink}}>{linked.display_name}</Box>
                    <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>
                      {linked.protocol.toUpperCase()} {tx("· linked ")}{formatTime(linked.linked_at, tx.locale)}
                    </Box>
                  </div>
                  <Button 
                     sx={{ "alignSelf":"start" }}
                    onClick={() =>
                      void run(
                        () =>
                          api(
                            realm,
                            `/account-api/linked-accounts/${encodeURIComponent(linked.alias)}`,
                            "DELETE",
                          ),
                        "Account unlinked.",
                      )
                    }
                    type="button"
                   variant="text">
                    {tx("Unlink")}</Button>
                </Box>
              ))}
            </Box>
          ) : (
            <Box component="p" sx={{"fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>{tx("No external accounts are linked to this one.")}</Box>
          )}
        </Section>
      </Box>
    </Box>
  );
}

const ACTION_LABELS: Record<string, string> = {
  UPDATE_PASSWORD: "Change password",
  CONFIGURE_TOTP: "Set up authenticator",
  UPDATE_PROFILE: "Review profile",
  VERIFY_EMAIL: "Verify email",
  TERMS_AND_CONDITIONS: "Accept terms",
};

function orderedTree(nodes: Organization[], rootId: string): Organization[] {
  const root = nodes.find((node) => node.id === rootId);
  if (!root) return [];
  const children = new Map<string, Organization[]>();
  for (const node of nodes) {
    if (node.id === rootId) continue;
    const parent = node.parent_id ?? "";
    const list = children.get(parent) ?? [];
    list.push(node);
    children.set(parent, list);
  }
  const ordered: Organization[] = [];
  const seen = new Set<string>();
  const pending = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    ordered.push(node);
    const descendants = children.get(node.id) ?? [];
    for (let index = descendants.length - 1; index >= 0; index--) {
      pending.push(descendants[index]);
    }
  }
  return ordered;
}

function AdminConsole({
  realm,
  run,
}: {
  realm: string;
  run: (action: () => Promise<unknown>, success: string, refresh?: boolean) => Promise<void>;
}) {
  const tx = useText();

  const [scopes, setScopes] = useState<Scope[]>([]);
  const [scope, setScope] = useState<Scope | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [users, setUsers] = useState<UserRow[]>([]);
  const [selected, setSelected] = useState<UserDetail | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [provisioning, setProvisioning] = useState<"user" | "organization" | null>(null);

  const tree = useMemo(
    () => (scope ? orderedTree(organizations, scope.organization_id) : []),
    [organizations, scope],
  );
  const selectedOrg = tree.find((node) => node.id === organizationId);

  const loadUsers = useCallback(async (org: string, term: string) => {
    setLoading(true);
    setError("");
    try {
      const suffix = term ? `?q=${encodeURIComponent(term)}` : "";
      setUsers(await api<UserRow[]>(realm, `/admin-api/orgs/${org}/users${suffix}`));
      setSelected(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Users could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [realm]);

  const loadScope = useCallback(async (nextScope: Scope) => {
    setScope(nextScope);
    setOrganizationId(nextScope.organization_id);
    setSelected(null);
    setQuery("");
    setSearch("");
    setError("");
    try {
      const nodes = await api<Organization[]>(
        realm,
        `/admin-api/orgs/${nextScope.organization_id}/organizations`,
      );
      setOrganizations(nodes);
      await loadUsers(nextScope.organization_id, "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Organization access could not be loaded.");
    }
  }, [loadUsers, realm]);

  useEffect(() => {
    let active = true;
    api<Scope[]>(realm, "/admin-api/scopes")
      .then(async (result) => {
        if (!active) return;
        setScopes(result);
        if (result.length) await loadScope(result[0]);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Administrative access could not be loaded.");
      });
    return () => {
      active = false;
    };
  }, [loadScope, realm]);

  function permissionsAt(orgId: string): Set<string> {
    if (!scope) return new Set();
    return new Set(
      scope.permissions
        .filter((permission) => orgId === scope.organization_id || permission.subtree)
        .map((permission) => permission.permission),
    );
  }

  async function selectOrganization(orgId: string) {
    setOrganizationId(orgId);
    setSelected(null);
    await loadUsers(orgId, query);
  }

  async function openUser(userId: string) {
    if (!organizationId) return;
    setError("");
    try {
      const detail = await api<UserDetail>(
        realm,
        `/admin-api/orgs/${organizationId}/users/${userId}`,
      );
      setSelected(detail);
      if (permissionsAt(organizationId).has("admin:roles:assign")) {
        try {
          setRoles(await api<Role[]>(realm, `/admin-api/orgs/${organizationId}/roles`));
        } catch (reason) {
          setRoles([]);
          setError(reason instanceof Error ? reason.message : "Roles could not be loaded.");
        }
      } else {
        setRoles([]);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "User details could not be loaded.");
    }
  }

  async function refreshSelected(message: string) {
    const id = selected?.id;
    await loadUsers(organizationId, query);
    if (id) await openUser(id);
    void run(async () => {}, message, false);
  }

  async function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuery(search.trim());
    await loadUsers(organizationId, search.trim());
  }

  async function inviteUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organizationId) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    setProvisioning("user");
    setError("");
    try {
      await api(realm, `/admin-api/orgs/${organizationId}/users`, "POST", {
        username: values.get("username"),
        email: values.get("email"),
        password: values.get("password"),
      });
      form.reset();
      await loadUsers(organizationId, query);
      await run(async () => {}, "User created. A verification link was sent.", false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The user could not be created.");
    } finally {
      setProvisioning(null);
    }
  }

  async function changeOrganization(event: FormEvent<HTMLFormElement>, action: "create" | "rename" | "move" | "delete") {
    event.preventDefault();
    if (!scope || !organizationId || provisioning) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    setProvisioning("organization");
    setError("");
    try {
      await api(realm, `/admin-api/orgs/${organizationId}/lifecycle`, "POST", { action, ...fields });
      form.reset();
      await loadScope(scope);
      await run(async () => {}, "Organization change saved.", false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The organization could not be changed.");
    } finally {
      setProvisioning(null);
    }
  }

  if (!scopes.length && !error) {
    return (
      <Box component="div" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":3.5}}>
        <Box component="h2" sx={{"fontSize":"1.25rem","fontWeight":600,"color":identityColors.ink}}>{tx("Nothing to administer")}</Box>
        <Box component="p" sx={{"mt":1.5,"maxWidth":"42rem","fontSize":"1rem","lineHeight":"1.75rem","color":identityColors.muted}}>
          {tx("You do not hold an administrative role in any organization in this workspace. An administrator of your organization can grant you one.")}</Box>
      </Box>
    );
  }

  return (
    <Box component="div" sx={{"display":"grid","gap":2.5,"@media (min-width:1536px)":{"gridTemplateColumns":"300px minmax(0,1fr)"}}}>
      <Box component="nav" aria-label={tx("Organizations")} sx={{"height":"fit-content","borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5}}>
        {scopes.length > 1 ? (
          <TextField select label={tx("Administrative role at")} fullWidth sx={{ mb: 2.5 }} onChange={(event) => {
            const nextScope = scopes.find((item) => item.organization_id === event.target.value);
            if (nextScope) void loadScope(nextScope);
          }} value={scope?.organization_id ?? ""}>
            {scopes.map((item) => <MenuItem key={item.organization_id} value={item.organization_id}>{item.name}</MenuItem>)}
          </TextField>
        ) : null}
        <Box component="h2" sx={{"fontSize":"1.125rem","fontWeight":600,"color":identityColors.ink}}>{tx("Organizations")}</Box>
        <Box component="ul" sx={{"mt":1.5,"& > :not([hidden]) ~ :not([hidden])":{"marginTop":0.5}}}>
          {tree.map((node) => (
            <li key={node.id}>
              <Button 
                aria-current={node.id === organizationId ? "true" : undefined}
                 sx={{ "display":"flex", "width":"100%" }}
                onClick={() => void selectOrganization(node.id)}
                style={{ paddingInlineStart: `${16 + Math.min(Math.max(node.depth, 0), 12) * 12}px` }}
                title={tx(`Organization level ${node.depth + 1}`)}
                type="button"
               variant="text">
                <Box component="span" sx={{"mr":1,"width":0.75,"height":0.75,"flexShrink":0,"borderRadius":"9999px","backgroundColor":identityColors.muted}} aria-hidden="true" />
                <Box component="span" sx={{"overflow":"hidden","textOverflow":"ellipsis","whiteSpace":"nowrap"}}>{node.name}</Box>
                <Box component="span" sx={{"position":"absolute","width":"1px","height":"1px","p":0,"m":"-1px","overflow":"hidden","clip":"rect(0, 0, 0, 0)","whiteSpace":"nowrap","border":0}}>{tx(", level ")}{node.depth + 1}</Box>
              </Button>
            </li>
          ))}
        </Box>
      </Box>

      <Box component="section" sx={{"minWidth":0,"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"@media (min-width:600px)":{"p":3.5}}} aria-labelledby="people-title">
        <Box component="div" sx={{"display":"flex","flexDirection":"column","justifyContent":"space-between","gap":2,"@media (min-width:600px)":{"flexDirection":"row","alignItems":"flex-end"}}}>
          <div>
            <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":500,"color":identityColors.muted}}>{tx("Organization")}</Box>
            <Box component="h2" sx={{"mt":0.5,"fontSize":"1.25rem","fontWeight":600,"color":identityColors.ink}} id="people-title">
              {tx("People in ")}{selectedOrg?.name ?? scope?.name ?? "your organization"}
            </Box>
          </div>
          <Box component="form" sx={{"display":"flex","width":"100%","gap":1,"@media (min-width:600px)":{"maxWidth":"28rem"}}} role="search" onSubmit={submitSearch}>
            <TextField id="user-search" label={tx("Find a user")} size="small" type="search" sx={{ minWidth: 0, flex: "1 1 0%" }}
              slotProps={{ htmlInput: { maxLength: 200 } }} onChange={(event) => setSearch(event.target.value)} value={search} />
            <Button   type="submit" variant="text">
              {tx("Search")}</Button>
          </Box>
        </Box>

        {permissionsAt(organizationId).has("admin:users:manage") ? (
          <Box component="form" sx={{"mt":3,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.background,"p":2,"@media (min-width:600px)":{"p":2.5}}} onSubmit={inviteUser}>
            <Box component="div" sx={{"display":"flex","flexDirection":"column","justifyContent":"space-between","gap":1,"@media (min-width:600px)":{"flexDirection":"row","alignItems":"flex-start"}}}>
              <div>
                <Box component="h3" sx={{"fontWeight":600,"color":identityColors.ink}}>{tx("Invite a user")}</Box>
                <Box component="p" sx={{"mt":0.5,"maxWidth":"42rem","fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
                  {tx("The account joins this organization. The user must verify this email before they can sign in.")}</Box>
              </div>
            </Box>
            <Box component="div" sx={{"mt":2,"display":"grid","gap":2,"@media (min-width:1200px)":{"gridTemplateColumns":"repeat(3, minmax(0, 1fr))"}}}>
              <Field autoComplete="username" label={tx("Username")} maxLength={200} name="username" required />
              <Field autoComplete="email" label={tx("Email")} maxLength={254} name="email" required type="email" />
              <Field autoComplete="new-password" label={tx("Temporary password")} maxLength={1024} minLength={12} name="password" required type="password" />
            </Box>
            <Box component="p" sx={{"mt":0.5,"fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.muted}}>{tx("Use at least 12 characters; this workspace may require a longer password. Share the temporary password through an approved secure channel.")}</Box>
            <Box component="div" sx={{"mt":2}}><PrimaryButton disabled={provisioning !== null}>{provisioning === "user" ? tx("Creating user…") : tx("Create and send verification")}</PrimaryButton></Box>
          </Box>
        ) : null}

        {selectedOrg && scope?.permissions.some(permission => permission.permission === "admin:organizations:manage" && permission.subtree) ? (
          <Box component="details" key={selectedOrg.id} sx={{"mt":2,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"p":2}}>
            <Box component="summary" sx={{"minHeight":5.5,"cursor":"pointer","py":1.5,"fontWeight":600}}>{tx("Manage organization")}</Box>
            <Box component="div" sx={{"display":"grid","gap":2,"@media (min-width:900px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"}}}>
              <Box component="form" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1}}} onSubmit={event => void changeOrganization(event, "create")}>
                <Field label={tx("Child organization name")} name="name" maxLength={200} required />
                <PrimaryButton disabled={provisioning !== null}>{tx("Create child")}</PrimaryButton>
              </Box>
              <Box component="form" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1}}} onSubmit={event => void changeOrganization(event, "rename")}>
                <Field label={tx("New organization name")} name="name" maxLength={200} required />
                <PrimaryButton disabled={provisioning !== null}>{tx("Rename organization")}</PrimaryButton>
              </Box>
              {selectedOrg.parent_id ? <>
                <Box component="form" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1}}} onSubmit={event => void changeOrganization(event, "move")}>
                  <TextField select name="parent_id" label={tx("New parent organization")} required defaultValue="">
                    <MenuItem value="" disabled>{tx("Select a parent")}</MenuItem>
                    {tree.filter(node => node.id !== selectedOrg.id && node.id !== selectedOrg.parent_id).map(node =>
                      <MenuItem key={node.id} value={node.id}>{node.name} {tx("· Level ")}{node.depth + 1}</MenuItem>)}
                  </TextField>
                  <PrimaryButton disabled={provisioning !== null}>{tx("Move organization")}</PrimaryButton>
                </Box>
                <Box component="form" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":1}}} onSubmit={event => void changeOrganization(event, "delete")}>
                  <Field label={tx(`Enter ${selectedOrg.name} to delete`)} name="confirm_name" maxLength={200} required />
                  <Box component="p" sx={{"fontSize":"0.875rem","color":identityColors.muted}}>{tx("Only organizations without children, memberships, or role assignments can be deleted.")}</Box>
                  <Button  type="submit" disabled={provisioning !== null}  variant="text">{tx("Delete organization")}</Button>
                </Box>
              </> : null}
            </Box>
          </Box>
        ) : null}

        <Box component="div" sx={{"mt":2.5}}>
          {error ? <Box component="p" sx={{"mb":2,"borderRadius":"8px","backgroundColor":identityColors.errorLight,"px":2,"py":1.5,"fontSize":"0.875rem","color":identityColors.error}} role="alert">{tx(error)}</Box> : null}
          {loading ? <Box component="p" sx={{"py":2.5,"fontSize":"0.875rem","color":identityColors.muted}} role="status">{tx("Loading users…")}</Box> : null}
          {!loading && users.length === 0 ? (
            <Box component="p" sx={{"py":2.5,"fontSize":"0.875rem","color":identityColors.muted}}>
              {query ? tx("No users match this search.") : tx("No users belong to this organization yet.")}
            </Box>
          ) : null}
          {users.length ? (
            <Box component="div" sx={{"overflowX":"auto","borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border}}>
              <Box component="table" sx={{"width":"100%","minWidth":"640px","textAlign":"left","fontSize":"0.875rem"}} id="users">
                <Box component="caption" sx={{"position":"absolute","width":"1px","height":"1px","p":0,"m":"-1px","overflow":"hidden","clip":"rect(0, 0, 0, 0)","whiteSpace":"nowrap","border":0}}>{tx("Users in the selected organization")}</Box>
                <Box component="thead" sx={{"backgroundColor":identityColors.background,"color":identityColors.muted}}>
                  <tr>
                    <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("User")}</Box>
                    <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Email")}</Box>
                    <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Organizations")}</Box>
                    <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Status")}</Box>
                  </tr>
                </Box>
                <Box component="tbody" sx={{"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
                  {users.map((user) => (
                    <Box component="tr" sx={selected?.id === user.id ? {"backgroundColor":identityColors.background} : {}} key={user.id}>
                      <Box component="td" sx={{"px":2,"py":1.5}}>
                        <Button 
                          
                          data-user={user.username}
                          onClick={() => void openUser(user.id)}
                          type="button"
                         variant="text">
                          {user.username}
                        </Button>
                      </Box>
                      <Box component="td" sx={{"px":2,"py":1.5}}>{user.email ?? "—"}</Box>
                      <Box component="td" sx={{"px":2,"py":1.5}}>
                        <Box component="div" sx={{"display":"flex","flexWrap":"wrap","gap":0.75}}>
                          {user.organizations.map((name) => (
                            <Box component="span" sx={{"borderRadius":"9999px","backgroundColor":identityColors.background,"px":1.25,"py":0.5,"fontSize":"0.75rem","fontWeight":500,"color":identityColors.muted}} key={name}>{name}</Box>
                          ))}
                        </Box>
                      </Box>
                      <Box component="td" sx={{"px":2,"py":1.5}}>
                        <Box component="span" sx={user.enabled ? {"borderRadius":"9999px","backgroundColor":identityColors.primaryLight,"px":1.25,"py":0.5,"fontSize":"0.75rem","fontWeight":600,"color":identityColors.primaryDark} : {"borderRadius":"9999px","backgroundColor":identityColors.errorLight,"px":1.25,"py":0.5,"fontSize":"0.75rem","fontWeight":600,"color":identityColors.error}}>
                          {user.enabled ? tx("Active") : tx("Disabled")}
                        </Box>
                      </Box>
                    </Box>
                  ))}
                </Box>
              </Box>
            </Box>
          ) : null}
        </Box>

        {selected ? (
          <UserDetailPanel
            detail={tx(selected)}
            organizationId={organizationId}
            realm={realm}
            roles={roles}
            permissions={permissionsAt(organizationId)}
            onChange={refreshSelected}
          />
        ) : null}
      </Box>
    </Box>
  );
}

function UserDetailPanel({
  detail,
  organizationId,
  realm,
  roles,
  permissions,
  onChange,
}: {
  detail: UserDetail;
  organizationId: string;
  realm: string;
  roles: Role[];
  permissions: Set<string>;
  onChange: (message: string) => Promise<void>;
}) {
  const tx = useText();

  const [error, setError] = useState("");
  const [action, setAction] = useState("UPDATE_PASSWORD");
  const [roleId, setRoleId] = useState(roles[0]?.id ?? "");
  const [membershipId, setMembershipId] = useState(detail.memberships[0]?.organization_id ?? "");
  const [assignmentScope, setAssignmentScope] = useState("local");
  const userPath = `/admin-api/orgs/${organizationId}/users/${detail.id}`;

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- existing fetch-on-mount loader; tracked for migration to a data-fetching hook.
    setRoleId(roles[0]?.id ?? "");
    setMembershipId(detail.memberships[0]?.organization_id ?? "");
  }, [detail.id, detail.memberships, roles]);

  async function runAction(actionFn: () => Promise<unknown>, message: string) {
    setError("");
    try {
      await actionFn();
      await onChange(message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The requested change could not be saved.");
    }
  }

  async function addRequiredAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAction(
      () => api(realm, `${userPath}/required-actions`, "POST", { action }),
      `${detail.username} must ${ACTION_LABELS[action]?.toLowerCase() ?? action} at next sign-in.`,
    );
  }

  async function grantRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAction(
      () =>
        api(realm, "/admin-api/role-assignments", "POST", {
          user_id: detail.id,
          role_id: roleId,
          organization_id: membershipId,
          scope: assignmentScope,
        }),
      "Role granted.",
    );
  }

  return (
    <Box component="div" sx={{"mt":3.5,"scrollMarginTop":6,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.background,"p":2.5,"@media (min-width:600px)":{"p":3}}} id="user-detail" tabIndex={-1} aria-label={tx(`User ${detail.username}`)}>
      <Box component="div" sx={{"display":"flex","flexDirection":"column","justifyContent":"space-between","gap":2,"@media (min-width:600px)":{"flexDirection":"row","alignItems":"flex-start"}}}>
        <div>
          <Box component="h3" sx={{"fontSize":"1.25rem","fontWeight":600,"color":identityColors.ink}}>
            {detail.username}
            <Box component="span" sx={detail.enabled ? {"ml":1,"borderRadius":"9999px","backgroundColor":identityColors.primaryLight,"px":1.25,"py":0.5,"verticalAlign":"middle","fontSize":"0.75rem","fontWeight":600,"color":identityColors.primaryDark} : {"ml":1,"borderRadius":"9999px","backgroundColor":identityColors.errorLight,"px":1.25,"py":0.5,"verticalAlign":"middle","fontSize":"0.75rem","fontWeight":600,"color":identityColors.error}}>
              {detail.enabled ? tx("Active") : tx("Disabled")}
            </Box>
          </Box>
          <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{fullName(detail) || "No profile name"}</Box>
        </div>
        <Box component="div" sx={{"display":"flex","flexWrap":"wrap","gap":1}}>
          {permissions.has("admin:users:manage") ? (
            <Button 
              
              onClick={() =>
                void runAction(
                  () => api(realm, `${userPath}/enabled`, "PUT", { enabled: !detail.enabled }),
                  detail.enabled ? `${detail.username} is disabled and signed out.` : `${detail.username} is enabled.`,
                )
              }
              type="button"
             variant="text">
              {detail.enabled ? tx("Disable user") : tx("Enable user")}
            </Button>
          ) : null}
          {permissions.has("admin:sessions:manage") ? (
            <Button 
              
              onClick={() =>
                void runAction(
                  () => api(realm, `${userPath}/sessions`, "DELETE"),
                  `${detail.username} is signed out everywhere.`,
                )
              }
              type="button"
             variant="text">
              {tx("Sign out everywhere")}</Button>
          ) : null}
          {permissions.has("admin:users:manage") && detail.email && !detail.email_verified ? (
            <Button 
              
              onClick={() =>
                void runAction(
                  () => api(realm, `${userPath}/verification`, "POST"),
                  `A new verification link was sent to ${detail.username}.`,
                )
              }
              type="button"
             variant="text">
              {tx("Resend verification")}</Button>
          ) : null}
        </Box>
      </Box>

      <Box component="dl" sx={{"mt":3,"display":"grid","columnGap":4,"rowGap":2,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"}}}>
        <Detail label={tx("Email")}>{detail.email ? `${detail.email} (${detail.email_verified ? "verified" : "not verified"})` : tx("—")}</Detail>
        <Detail label={tx("Authenticator")}>{detail.totp ? tx("Set up") : tx("Not set up")}</Detail>
        <Detail label={tx("Active sessions")}>{detail.active_sessions}</Detail>
        <Detail label={tx("Pending actions")}>
          {detail.required_actions.length
            ? detail.required_actions.map((item) => ACTION_LABELS[item] ?? item).join(", ")
            : tx("None")}
        </Detail>
        <Detail label={tx("Member of")}>{detail.memberships.map((member) => member.name).join(", ") || "—"}</Detail>
        <Detail label={tx("Linked providers")}>{detail.linked_providers.join(", ") || "—"}</Detail>
      </Box>

      {error ? <Box component="p" sx={{"mt":2.5,"borderRadius":"8px","backgroundColor":identityColors.errorLight,"px":2,"py":1.5,"fontSize":"0.875rem","color":identityColors.error}} role="alert">{tx(error)}</Box> : null}

      {permissions.has("admin:users:manage") ? (
        <Box component="form" sx={{"mt":3,"display":"flex","flexDirection":"column","gap":1.5,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":2.5,"@media (min-width:600px)":{"flexDirection":"row","alignItems":"flex-end"}}} onSubmit={addRequiredAction}>
          <TextField select label={tx("Ask the user to")} sx={{ flex: "1 1 0%" }} onChange={(event) => setAction(event.target.value)} value={action}>
            {Object.entries(ACTION_LABELS).map(([value, label]) => <MenuItem key={value} value={value}>{tx(label)}</MenuItem>)}
          </TextField>
          <Button   type="submit" variant="text">
            {tx("Add required action")}</Button>
        </Box>
      ) : null}

      {permissions.has("admin:users:manage") && detail.memberships.some(item => item.organization_id === organizationId) ? (
        <Box component="form" sx={{"mt":3,"display":"grid","gap":1.5,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":2.5,"@media (min-width:600px)":{"gridTemplateColumns":"minmax(0,1fr) auto"}}} onSubmit={async event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          setError("");
          try {
            await api(realm, `/admin-api/orgs/${organizationId}/users/${detail.id}/transfer`, "POST", {
              expected_source_organization_id: organizationId,
              destination_organization_id: values.get("destination_organization_id"),
            });
            await onChange("User membership transferred.");
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Membership transfer failed.");
          }
        }}>
          <TextField select label={tx("Transfer membership to")} name="destination_organization_id" required defaultValue="">
            <MenuItem value="" disabled>{tx("Select destination")}</MenuItem>
            {detail.memberships.filter(item => item.organization_id !== organizationId).map(item =>
              <MenuItem key={item.organization_id} value={item.organization_id}>{item.name}</MenuItem>)}
          </TextField>
          <Box component="div" sx={{"display":"flex","alignItems":"flex-end"}}><PrimaryButton disabled={detail.memberships.length < 2}>{tx("Transfer membership")}</PrimaryButton></Box>
          <Box component="p" sx={{"fontSize":"0.875rem","color":identityColors.muted,"@media (min-width:600px)":{"gridColumn":"span 2 / span 2"}}}>{tx("Transfers this membership only. Other memberships and role assignments stay in place.")}</Box>
        </Box>
      ) : null}

      <Box component="div" sx={{"mt":3,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":2.5}}>
        <Box component="h4" sx={{"fontSize":"1rem","fontWeight":600,"color":identityColors.ink}}>{tx("Roles")}</Box>
        {detail.assignments.length ? (
          <Box component="div" sx={{"mt":1.5,"overflowX":"auto","borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper}}>
            <Box component="table" sx={{"width":"100%","minWidth":"480px","textAlign":"left","fontSize":"0.875rem"}} id="assignments">
              <Box component="caption" sx={{"position":"absolute","width":"1px","height":"1px","p":0,"m":"-1px","overflow":"hidden","clip":"rect(0, 0, 0, 0)","whiteSpace":"nowrap","border":0}}>{tx("Direct role assignments")}</Box>
              <Box component="thead" sx={{"backgroundColor":identityColors.background,"color":identityColors.muted}}>
                <tr>
                  <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Role")}</Box>
                  <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Organization")}</Box>
                  <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Applies to")}</Box>
                  <Box component="th" sx={{"px":2,"py":1.5,"fontWeight":600}}>{tx("Action")}</Box>
                </tr>
              </Box>
              <Box component="tbody" sx={{"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
                {detail.assignments.map((assignment) => (
                  <tr key={assignment.id}>
                    <Box component="td" sx={{"px":2,"py":1.5}}>{assignment.role}</Box>
                    <Box component="td" sx={{"px":2,"py":1.5}}>{assignment.organization}</Box>
                    <Box component="td" sx={{"px":2,"py":1.5}}>{assignment.scope === "subtree" ? tx("This organization and descendants") : tx("This organization only")}</Box>
                    <Box component="td" sx={{"px":2,"py":1.5}}>
                      {permissions.has("admin:roles:assign") ? (
                        <Button 
                          
                          onClick={() =>
                            void runAction(
                              () => api(realm, `/admin-api/role-assignments/${assignment.id}`, "DELETE"),
                              "Role revoked.",
                            )
                          }
                          type="button"
                         variant="text">
                          {tx("Revoke")}</Button>
                      ) : null}
                    </Box>
                  </tr>
                ))}
              </Box>
            </Box>
          </Box>
        ) : (
          <Box component="p" sx={{"mt":1.5,"fontSize":"0.875rem","color":identityColors.muted}}>{tx("No roles granted directly within your reach.")}</Box>
        )}

        {permissions.has("admin:roles:assign") && roles.length && detail.memberships.length ? (
          <Box component="form" sx={{"mt":2,"display":"grid","gap":1.5,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"},"@media (min-width:1536px)":{"gridTemplateColumns":"repeat(4, minmax(0, 1fr))"}}} onSubmit={grantRole}>
            <TextField select label={tx("Role")} onChange={(event) => setRoleId(event.target.value)} value={roleId}>
              {roles.map((role) => <MenuItem key={role.id} value={role.id}>{role.name}</MenuItem>)}
            </TextField>
            <TextField select label={tx("In")} onChange={(event) => setMembershipId(event.target.value)} value={membershipId}>
              {detail.memberships.map((membership) => <MenuItem key={membership.organization_id} value={membership.organization_id}>{membership.name}</MenuItem>)}
            </TextField>
            <TextField select label={tx("Applies to")} onChange={(event) => setAssignmentScope(event.target.value)} value={assignmentScope}>
              <MenuItem value="local">{tx("This organization only")}</MenuItem>
              <MenuItem value="subtree">{tx("This organization and descendants")}</MenuItem>
            </TextField>
            <Box component="div" sx={{"display":"flex","alignItems":"flex-end"}}>
              <PrimaryButton>{tx("Grant role")}</PrimaryButton>
            </Box>
          </Box>
        ) : null}
      </Box>

      {permissions.has("admin:users:manage") ? (
        <Box component="div" sx={{"mt":3,"borderTopWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"pt":2.5}}>
          <Box component="h4" sx={{"fontSize":"1rem","fontWeight":600,"color":identityColors.ink,"mb":1.5}}>{tx("Metadata")}</Box>
          <MetadataEditor
            id="admin-user-metadata"
            fields={[
              {
                name: "user_metadata",
                label: "User metadata (editable by user)",
                help: "Custom attributes visible and editable by the user.",
                value: detail.user_metadata ?? {},
              },
              {
                name: "app_metadata",
                label: "App metadata (administrators only)",
                help: "Custom attributes restricted to administrators and relying parties.",
                value: detail.app_metadata ?? {},
              },
            ]}
            onSave={async (body) => {
              await runAction(
                () => api(realm, `/admin-api/orgs/${organizationId}/users/${detail.id}/metadata`, "PUT", body),
                "User metadata updated.",
              );
            }}
          />
        </Box>
      ) : null}
    </Box>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  const tx = useText();

  return (
    <div>
      <Box component="dt" sx={{"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}>{tx(label)}</Box>
      <Box component="dd" sx={{"mt":0.5,"overflowWrap":"break-word","fontSize":"0.875rem","color":identityColors.ink}}>{children}</Box>
    </div>
  );
}
