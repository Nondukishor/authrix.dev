"use client";
import { sessionFetch } from "@/lib/session-fetch";

import { landingUrl } from "@identity/ui/utils/urls";
import { useText } from "@identity/i18n/text";


import { identityColors } from "@identity/ui/tokens";


import { Button, Box } from "@mui/material";
import { useCallback, useEffect, useState } from "react";

type Scope = {
  organization_id: string;
  name: string;
  permissions: { permission: string; subtree: boolean }[];
};
type Organization = {
  id: string;
  parent_id: string | null;
  name: string;
  depth: number;
};
type User = {
  id: string;
  username: string;
  email: string | null;
  enabled: boolean;
  organizations: string[];
};
type DashboardData = {
  scope: Scope;
  organizations: Organization[];
  users: User[];
};
type DashboardSection = "Overview" | "Users" | "Organizations" | "Access";

class DashboardError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await sessionFetch(`/api-backend${path}`, {
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  const body = response.status === 204 ? "" : await response.text();
  if (!response.ok) {
    throw new DashboardError(body || `Identity service returned ${response.status}`, response.status);
  }
  return (body ? JSON.parse(body) : null) as T;
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  const tx = useText();

  return (
    <Box component="article" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"boxShadow":"0 1px 2px 0 rgb(0 0 0 / .05)","@media (min-width:600px)":{"p":3}}}>
      <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":500,"color":identityColors.muted}}>{tx(label)}</Box>
      <Box component="p" sx={{"mt":1.5,"fontSize":"1.875rem","fontWeight":600,"letterSpacing":"-.025em","color":identityColors.ink}}>{value}</Box>
      <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","color":identityColors.muted}}>{tx(detail)}</Box>
    </Box>
  );
}

export function DashboardLive({ realm }: { realm: string }) {
  const tx = useText();

  const [section, setSection] = useState<DashboardSection>("Overview");
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<DashboardError | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const scopes = await get<Scope[]>(`/realms/${realm}/admin-api/scopes`, signal);
      const scope = scopes.find((item) =>
        item.permissions.some((permission) =>
          ["admin:users:read", "admin:users:manage"].includes(permission.permission),
        ),
      );
      if (!scope) {
        throw new DashboardError("This account has no organization administration scope.", 403);
      }
      const [organizations, users] = await Promise.all([
        get<Organization[]>(
          `/realms/${realm}/admin-api/orgs/${scope.organization_id}/organizations`,
          signal,
        ),
        get<User[]>(`/realms/${realm}/admin-api/orgs/${scope.organization_id}/users`, signal),
      ]);
      setData({ scope, organizations, users });
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setData(null);
      setError(
        caught instanceof DashboardError
          ? caught
          : new DashboardError("Could not load workspace data from the identity service.", 0),
      );
    } finally {
      setLoading(false);
    }
  }, [realm]);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- existing fetch-on-mount loader; tracked for migration to a data-fetching hook.
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const signInReturn = `/dashboard?realm=${realm}`;
  const loginHref = `/browser/login?${new URLSearchParams({ return_to: signInReturn })}`;
  const navigation: DashboardSection[] = ["Overview", "Users", "Organizations", "Access"];

  return (
    <Box component="div" sx={{"minHeight":"100vh","backgroundColor":identityColors.background}}>
      <Box component="header" sx={{"position":"sticky","top":0,"zIndex":10,"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.glass,"backdropFilter":"blur(8px)"}}>
        <Box component="div" sx={{"mx":"auto","display":"flex","minHeight":8,"maxWidth":"1500px","alignItems":"center","justifyContent":"space-between","gap":2,"px":2,"@media (min-width:600px)":{"px":3.5}}}>
          <Box component="a" sx={{"borderRadius":"4px","fontSize":"1.125rem","fontWeight":600,"letterSpacing":"-.025em","color":identityColors.ink}} href={landingUrl()}>
            {tx("Identity")}</Box>
          <Box component="div" sx={{"display":"flex","alignItems":"center","gap":1,"@media (min-width:600px)":{"gap":1.5}}}>
            <Box component="span" sx={{"display":"none","borderRadius":"9999px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.primaryLight,"px":1.5,"py":0.5,"fontSize":"0.75rem","fontWeight":600,"color":identityColors.success,"@media (min-width:600px)":{"display":"inline-flex"}}}>
              {tx("Live workspace")}</Box>
            <Box component="a"
              sx={{"display":"inline-flex","minHeight":5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"px":1.5,"fontSize":"0.875rem","fontWeight":500,"color":identityColors.ink,"transition":"color 150ms, background-color 150ms, border-color 150ms","&:hover":{"backgroundColor":identityColors.background}}}
              href={`/realms/${realm}/console/account`}
            >
              {tx("Account settings")}</Box>
          </Box>
        </Box>
      </Box>

      <Box component="div" sx={{"mx":"auto","display":"grid","maxWidth":"1500px","@media (min-width:1200px)":{"gridTemplateColumns":"230px minmax(0,1fr)"}}}>
        <Box component="aside" sx={{"display":"none","minHeight":"calc(100vh-4rem)","borderRightWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"@media (min-width:1200px)":{"display":"block"}}}>
          <Box component="div" sx={{"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"p":2.5}}>
            <Box component="p" sx={{"fontSize":"0.75rem","fontWeight":600,"textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}>{tx("Workspace")}</Box>
            <Box component="p" sx={{"mt":1,"overflow":"hidden","textOverflow":"ellipsis","whiteSpace":"nowrap","fontWeight":600,"color":identityColors.ink}}>{data?.scope.name ?? "Loading workspace"}</Box>
          </Box>
          <Box component="nav" aria-label={tx("Workspace sections")} sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":0.5},"p":1.5}}>
            {navigation.map((item) => (
              <Button 
                aria-current={section === item ? "page" : undefined}
                
                key={item}
                onClick={() => setSection(item)}
                type="button"
               variant="text">
                {item}
              </Button>
            ))}
          </Box>
          <Box component="div" sx={{"m":2,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.background,"p":2}}>
            <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":600,"color":identityColors.ink}}>{tx("Application setup")}</Box>
            <Box component="p" sx={{"mt":1,"fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.muted}}>
              {tx("Client and application management is not available in the current owner API.")}</Box>
            <Box component="a" sx={{"mt":1,"display":"inline-flex","minHeight":4.5,"alignItems":"center","fontSize":"0.75rem","fontWeight":600,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}} href="/swagger-ui/">
              {tx("Browse API documentation")}</Box>
          </Box>
        </Box>

        <Box component="main" sx={{"minWidth":0,"px":2,"pb":6,"pt":3,"@media (min-width:600px)":{"px":3.5},"@media (min-width:1200px)":{"px":4.5,"pt":4}}}>
          <Box component="div" sx={{"mb":3,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.mint,"backgroundColor":identityColors.paper,"px":2,"py":1.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.ink}} role="note">
            {tx("Workspace data below is loaded from the identity API and filtered by your signed-in organization permissions. Plan billing and application/client management are not connected.")}</Box>
          <Box component="nav" aria-label={tx("Workspace sections")} sx={{"mx":-0.5,"mb":3,"display":"flex","gap":1,"overflowX":"auto","px":0.5,"pb":0.5,"@media (min-width:1200px)":{"display":"none"}}}>
            {navigation.map((item) => (
              <Button 
                aria-current={section === item ? "page" : undefined}
                
                key={item}
                onClick={() => setSection(item)}
                type="button"
               variant="text">
                {item}
              </Button>
            ))}
          </Box>

          <Box component="div" sx={{"mb":3,"display":"flex","flexDirection":"column","justifyContent":"space-between","gap":2,"@media (min-width:600px)":{"flexDirection":"row","alignItems":"flex-end"}}}>
            <div>
              <Box component="p" sx={{"fontSize":"0.875rem","color":identityColors.muted}}>{data?.scope.name ?? "Identity workspace"}</Box>
              <Box component="h1" sx={{"mt":0.5,"fontSize":"1.875rem","fontWeight":600,"letterSpacing":"-.025em","color":identityColors.ink}}>{section}</Box>
              <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
                {section === "Overview"
                  ? tx("A live view of the organizations and users you are authorized to manage.")
                  : `Live ${section.toLowerCase()} data from your identity workspace.`}
              </Box>
            </div>
            {data ? (
              <Button 
                 sx={{ "display":"inline-flex" }}
                onClick={() => {
                  const controller = new AbortController();
                  void load(controller.signal);
                }}
                type="button"
               variant="text">
                {tx("Refresh data")}</Button>
            ) : null}
          </Box>

          {loading ? (
            <Box component="p" sx={{"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"fontSize":"0.875rem","color":identityColors.muted}} role="status">{tx("Loading authorized workspace data…")}</Box>
          ) : error?.status === 401 ? (
            <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":3,"@media (min-width:600px)":{"p":4}}}>
              <Box component="h2" sx={{"fontSize":"1.25rem","fontWeight":600,"color":identityColors.ink}}>{tx("Sign in to your workspace")}</Box>
              <Box component="p" sx={{"mt":1,"maxWidth":"36rem","fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>{tx("Your session is missing or has expired. Sign in to continue to this workspace.")}</Box>
              <Box component="a" sx={{"mt":2.5,"display":"inline-flex","minHeight":5.5,"alignItems":"center","borderRadius":"12px","backgroundColor":identityColors.primary,"px":2.5,"fontWeight":600,"color":identityColors.paper,"&:hover":{"backgroundColor":identityColors.primaryDark}}} href={loginHref}>
                {tx("Sign in")}</Box>
            </Box>
          ) : error ? (
            <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.error,"backgroundColor":identityColors.paper,"p":3}} role="alert">
              <Box component="h2" sx={{"fontWeight":600,"color":identityColors.error}}>
                {error.status === 403 ? tx("Access not available") : tx("Workspace data could not be loaded")}
              </Box>
              <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
                {error.status === 403
                  ? tx("Your signed-in account does not have an organization administration permission for this workspace.")
                  : error.message}
              </Box>
              {error.status === 403 ? (
                <Box component="a" sx={{"mt":2,"display":"inline-flex","minHeight":5,"alignItems":"center","fontWeight":600,"color":identityColors.primary,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}} href={`/realms/${realm}/console/account`}>
                  {tx("Open account settings")}</Box>
              ) : null}
            </Box>
          ) : data ? (
            section === "Overview" ? (
              <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}}>
                <Box component="div" sx={{"display":"grid","gap":2,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"},"@media (min-width:1536px)":{"gridTemplateColumns":"repeat(3, minmax(0, 1fr))"}}}>
                  <Metric label={tx("Organizations in scope")} value={String(data.organizations.length)} detail={tx("Returned by organization-scoped API")} />
                  <Metric label={tx("Users in scope")} value={String(data.users.length)} detail={tx("Returned by the authorized user API")} />
                  <Metric label={tx("Active users")} value={String(data.users.filter((user) => user.enabled).length)} detail={tx("Current enabled accounts")} />
                </Box>
                <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"boxShadow":"0 1px 2px 0 rgb(0 0 0 / .05)","@media (min-width:600px)":{"p":3}}}>
                  <Box component="h2" sx={{"fontSize":"1rem","fontWeight":600,"color":identityColors.ink}}>{tx("Your access")}</Box>
                  <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{tx("Permissions are evaluated by the API for this workspace.")}</Box>
                  <Box component="ul" sx={{"mt":2,"display":"flex","flexWrap":"wrap","gap":1}}>
                    {data.scope.permissions.map((permission) => (
                      <Box component="li" sx={{"borderRadius":"9999px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.background,"px":1.5,"py":0.75,"fontSize":"0.75rem","fontWeight":500,"color":identityColors.ink}} key={permission.permission}>
                        {permission.permission}{permission.subtree ? tx(" · nested organizations") : tx("")}
                      </Box>
                    ))}
                  </Box>
                </Box>
              </Box>
            ) : section === "Users" ? (
              <Box component="section" sx={{"overflow":"hidden","borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"boxShadow":"0 1px 2px 0 rgb(0 0 0 / .05)"}}>
                <Box component="div" sx={{"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"p":2.5,"@media (min-width:600px)":{"p":3}}}>
                  <Box component="h2" sx={{"fontWeight":600,"color":identityColors.ink}}>{tx("Workspace users")}</Box>
                  <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{data.users.length} {tx("users returned for your authorized scope")}</Box>
                </Box>
                <Box component="div" sx={{"overflowX":"auto"}}>
                  <Box component="table" sx={{"width":"100%","minWidth":"600px","textAlign":"left","fontSize":"0.875rem"}}>
                    <Box component="thead" sx={{"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.background,"fontSize":"0.75rem","textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}>
                      <tr><Box component="th" sx={{"px":2.5,"py":1.5,"fontWeight":500}} scope="col">{tx("User")}</Box><Box component="th" sx={{"px":2.5,"py":1.5,"fontWeight":500}} scope="col">{tx("Organizations")}</Box><Box component="th" sx={{"px":2.5,"py":1.5,"fontWeight":500}} scope="col">{tx("Status")}</Box></tr>
                    </Box>
                    <Box component="tbody" sx={{"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
                      {data.users.map((user) => (
                        <tr key={user.id}>
                          <Box component="td" sx={{"px":2.5,"py":2}}><Box component="span" sx={{"display":"block","fontWeight":500,"color":identityColors.ink}}>{user.username}</Box><Box component="span" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>{user.email ?? "No email address"}</Box></Box>
                          <Box component="td" sx={{"px":2.5,"py":2,"color":identityColors.muted}}>{user.organizations.join(", ") || "—"}</Box>
                          <Box component="td" sx={{"px":2.5,"py":2}}><Box component="span" sx={[{"borderRadius":"9999px","px":1.25,"py":0.5,"fontSize":"0.75rem","fontWeight":500}, user.enabled ? {"backgroundColor":identityColors.primaryLight,"color":identityColors.success} : {"backgroundColor":identityColors.background,"color":identityColors.muted}]}>{user.enabled ? tx("Enabled") : tx("Disabled")}</Box></Box>
                        </tr>
                      ))}
                      {data.users.length === 0 ? <tr><Box component="td" sx={{"px":2.5,"py":4,"color":identityColors.muted}} colSpan={3}>{tx("No users are visible in this scope.")}</Box></tr> : null}
                    </Box>
                  </Box>
                </Box>
              </Box>
            ) : section === "Organizations" ? (
              <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"boxShadow":"0 1px 2px 0 rgb(0 0 0 / .05)","@media (min-width:600px)":{"p":3}}}>
                <Box component="h2" sx={{"fontWeight":600,"color":identityColors.ink}}>{tx("Organization hierarchy")}</Box>
                <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{tx("Only organizations within your delegated reach are shown.")}</Box>
                <Box component="ul" sx={{"mt":2.5,"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
                  {data.organizations.map((organization) => (
                    <Box component="li" sx={{"display":"flex","minHeight":6,"alignItems":"center","gap":1.5,"py":1,"fontSize":"0.875rem"}} key={organization.id} style={{ paddingLeft: `${Math.min(organization.depth, 6) * 16}px` }}>
                      <Box component="span" aria-hidden="true" sx={{"width":1,"height":1,"borderRadius":"9999px","backgroundColor":identityColors.primaryDark}} />
                      <Box component="span" sx={{"fontWeight":500,"color":identityColors.ink}}>{organization.name}</Box>
                      <Box component="span" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>{tx("Level ")}{organization.depth + 1}</Box>
                    </Box>
                  ))}
                  {data.organizations.length === 0 ? <Box component="li" sx={{"py":2.5,"fontSize":"0.875rem","color":identityColors.muted}}>{tx("No organizations are visible in this scope.")}</Box> : null}
                </Box>
              </Box>
            ) : (
              <Box component="section" sx={{"borderRadius":"16px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.paper,"p":2.5,"boxShadow":"0 1px 2px 0 rgb(0 0 0 / .05)","@media (min-width:600px)":{"p":3}}}>
                <Box component="h2" sx={{"fontWeight":600,"color":identityColors.ink}}>{tx("Effective access")}</Box>
                <Box component="p" sx={{"mt":0.5,"fontSize":"0.875rem","color":identityColors.muted}}>{tx("These permissions are supplied by the signed-in session and organization scope.")}</Box>
                <Box component="ul" sx={{"mt":2.5,"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
                  {data.scope.permissions.map((permission) => (
                    <Box component="li" sx={{"display":"flex","flexWrap":"wrap","alignItems":"center","justifyContent":"space-between","gap":1,"py":1.5,"fontSize":"0.875rem"}} key={permission.permission}>
                      <Box component="code" sx={{"fontFamily":"monospace","color":identityColors.ink}}>{permission.permission}</Box>
                      <Box component="span" sx={{"color":identityColors.muted}}>{permission.subtree ? tx("This organization and descendants") : tx("This organization only")}</Box>
                    </Box>
                  ))}
                </Box>
              </Box>
            )
          ) : null}
        </Box>
      </Box>
    </Box>
  );
}
