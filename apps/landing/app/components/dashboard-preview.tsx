"use client";

import { identityColors } from "../design-tokens";


import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Button, Box } from "@mui/material";

const navigation = [
  "Overview",
  "Applications",
  "Users",
  "Roles",
  "Organizations",
  "Authentication",
  "Connections",
  "Branding",
  "Security",
  "Logs",
  "Settings",
] as const;

type DashboardSection = (typeof navigation)[number];

const users = [
  { initials: "JD", name: "Jordan Davis", email: "jordan@example.test", status: "Active", method: "Passkey" },
  { initials: "SK", name: "Sam Kim", email: "sam@example.test", status: "Active", method: "Password + MFA" },
  { initials: "AR", name: "Avery Reed", email: "avery@example.test", status: "Invited", method: "—" },
];

const applications = [
  { name: "Acme Store", type: "Web application", users: "1,842", status: "Active" },
  { name: "Customer Portal", type: "Single-page app", users: "639", status: "Active" },
  { name: "Internal Tools", type: "Web application", users: "82", status: "Setup" },
];

function Panel({ children }: { children: ReactNode }) {
  return <Box component="section" sx={{ minWidth: 0, borderRadius: 4, border: 1, borderColor: "divider", bgcolor: "background.paper", p: { xs: 2.5, sm: 3 }, boxShadow: 1 }}>{children}</Box>;
}

function PanelTitle({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <Box component="div" sx={{"display":"flex","alignItems":"center","justifyContent":"space-between","gap":2}}>
      <Box component="h2" sx={{"fontSize":"1rem","fontWeight":600,"color":identityColors.ink}}>{title}</Box>
      {action}
    </Box>
  );
}

function DemoButton({ children, onClick, secondary = false }: { children: ReactNode; onClick: () => void; secondary?: boolean }) {
  return (
    <Button
      onClick={onClick}
      type="button"
      variant={secondary ? "outlined" : "contained"}>
      {children}
    </Button>
  );
}

function StatusPill({ children, good = true }: { children: ReactNode; good?: boolean }) {
  return (
    <Box component="span" sx={[{"display":"inline-flex","alignItems":"center","gap":0.75,"borderRadius":"9999px","px":1.25,"py":0.5,"fontSize":"0.75rem","fontWeight":500}, good ? {"backgroundColor":identityColors.primaryLight,"color":identityColors.success} : {"backgroundColor":identityColors.warningLight,"color":identityColors.warning}]}>
      <Box component="span" aria-hidden="true" sx={[{"width":0.75,"height":0.75,"borderRadius":"9999px"}, good ? {"backgroundColor":identityColors.success} : {"backgroundColor":identityColors.warning}]} />
      {children}
    </Box>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Panel>
      <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":500,"color":identityColors.muted}}>{label}</Box>
      <Box component="p" sx={{"mt":1.5,"fontSize":"1.875rem","fontWeight":600,"letterSpacing":"-.025em","color":identityColors.ink}}>{value}</Box>
      <Box component="p" sx={{"mt":1,"fontSize":"0.75rem","color":identityColors.muted}}>{detail}</Box>
    </Panel>
  );
}

function UserTable() {
  return (
    <Box component="div" sx={{"mt":2.5,"overflowX":"auto"}}>
      <Box component="table" sx={{"width":"100%","minWidth":"560px","textAlign":"left","fontSize":"0.875rem"}}>
        <Box component="thead" sx={{"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"fontSize":"0.75rem","textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}>
          <tr>
            <Box component="th" sx={{"pb":1.5,"pr":2,"fontWeight":500}} scope="col">User</Box>
            <Box component="th" sx={{"pb":1.5,"pr":2,"fontWeight":500}} scope="col">Status</Box>
            <Box component="th" sx={{"pb":1.5,"fontWeight":500}} scope="col">Sign-in method</Box>
          </tr>
        </Box>
        <Box component="tbody" sx={{"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
          {users.map((user) => (
            <tr key={user.email}>
              <Box component="td" sx={{"py":1.5,"pr":2}}>
                <Box component="div" sx={{"display":"flex","alignItems":"center","gap":1.5}}>
                  <Box component="span" aria-hidden="true" sx={{"display":"flex","width":4.5,"height":4.5,"flexShrink":0,"alignItems":"center","justifyContent":"center","borderRadius":"9999px","backgroundColor":identityColors.primaryLight,"fontSize":"0.75rem","fontWeight":600,"color":identityColors.primaryDark}}>{user.initials}</Box>
                  <Box component="span" sx={{"minWidth":0}}>
                    <Box component="span" sx={{"display":"block","fontWeight":500,"color":identityColors.ink}}>{user.name}</Box>
                    <Box component="span" sx={{"display":"block","fontSize":"0.75rem","color":identityColors.muted}}>{user.email}</Box>
                  </Box>
                </Box>
              </Box>
              <Box component="td" sx={{"py":1.5,"pr":2}}><StatusPill good={user.status === "Active"}>{user.status}</StatusPill></Box>
              <Box component="td" sx={{"py":1.5,"color":identityColors.muted}}>{user.method}</Box>
            </tr>
          ))}
        </Box>
      </Box>
    </Box>
  );
}

export function DashboardPreview({ planName }: { planName: string }) {
  const [section, setSection] = useState<DashboardSection>("Overview");
  const [notice, setNotice] = useState("");

  function previewAction(action: string) {
    setNotice(`${action} is a preview control. Workspace changes are not connected or saved.`);
  }

  const sectionDescriptions: Record<DashboardSection, string> = {
    Overview: "Monitor your identity workspace and continue the application setup.",
    Applications: "Configure the applications that use your identity workspace.",
    Users: "Review sample user accounts and their sign-in status.",
    Roles: "Shape roles and access permissions for your organizations.",
    Organizations: "Arrange customer organizations and nested teams.",
    Authentication: "Preview the sign-in methods and session controls for your apps.",
    Connections: "Review identity-provider connections for your workspace.",
    Branding: "Customize the sign-in experience to fit your product.",
    Security: "Review example authentication security policies.",
    Logs: "Inspect a sample timeline of identity events.",
    Settings: "Review workspace details and selected package.",
  };

  return (
    <Box component="div" sx={{"minHeight":"100vh","backgroundColor":identityColors.background}}>
      <Box component="header" sx={{"position":"sticky","top":0,"zIndex":15,"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":"rgba(255, 255, 255, 0.95)","backdropFilter":"blur(8px)"}}>
        <Box component="div" sx={{"mx":"auto","display":"flex","minHeight":8,"maxWidth":"1600px","alignItems":"center","justifyContent":"space-between","gap":2,"px":2,"@media (min-width:600px)":{"px":3}}}>
          <Box component="a" aria-label="Identity home" sx={{"borderRadius":"4px","fontSize":"1.125rem","fontWeight":600,"letterSpacing":"-.025em","color":identityColors.ink}} href="/">
            Identity
          </Box>
          <Box component="div" sx={{"display":"flex","alignItems":"center","gap":1.5}}>
            <Box component="span" sx={{"display":"none","borderRadius":"9999px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.warning,"backgroundColor":identityColors.warningLight,"px":1.5,"py":0.5,"fontSize":"0.75rem","fontWeight":600,"color":identityColors.warning,"@media (min-width:600px)":{"display":"inline-flex"}}}>
              Preview workspace
            </Box>
            <Box component="a" sx={{"display":"inline-flex","minHeight":5,"alignItems":"center","borderRadius":"8px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"px":1.5,"fontSize":"0.875rem","fontWeight":500,"color":identityColors.ink,"&:hover":{"backgroundColor":identityColors.background}}} href="/plans">
              Plans
            </Box>
            <Box component="span" aria-label="Demo owner account" sx={{"display":"flex","width":4.5,"height":4.5,"alignItems":"center","justifyContent":"center","borderRadius":"9999px","backgroundColor":identityColors.primaryLight,"fontSize":"0.75rem","fontWeight":600,"color":identityColors.primaryDark}}>
              AM
            </Box>
          </Box>
        </Box>
      </Box>

      <Box component="div" sx={{"mx":"auto","display":"grid","maxWidth":"1600px","@media (min-width:1200px)":{"gridTemplateColumns":"236px minmax(0,1fr)"}}}>
        <Box component="aside" sx={{"display":"none","minHeight":"calc(100vh-4rem)","borderRightWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":"#fff","@media (min-width:1200px)":{"display":"block"}}}>
          <Box component="div" sx={{"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"p":2.5}}>
            <Box component="p" sx={{"fontSize":"0.75rem","fontWeight":500,"textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}>Workspace</Box>
            <Button 
               sx={{ "mt":1, "display":"flex", "width":"100%" }}
              onClick={() => previewAction("Workspace switcher")}
              type="button"
             variant="text">
              Acme Identity
              <Box component="span" aria-hidden="true" sx={{"color":identityColors.muted}}>⌄</Box>
            </Button>
          </Box>
          <Box component="nav" aria-label="Workspace sections" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":0.5},"p":1.5}}>
            {navigation.map((item) => (
              <Button 
                aria-current={section === item ? "page" : undefined}
                
                key={item}
                onClick={() => { setSection(item); setNotice(""); }}
                type="button"
               variant="text">
                <Box component="span" aria-hidden="true" sx={[{"display":"flex","width":3,"height":3,"alignItems":"center","justifyContent":"center","borderRadius":"6px","fontSize":"10px","fontWeight":600}, section === item ? {"backgroundColor":"#fff","color":identityColors.primaryDark} : {"backgroundColor":identityColors.background,"color":identityColors.muted}]}>
                  {item === "Overview" ? "⌂" : item.slice(0, 1)}
                </Box>
                {item}
              </Button>
            ))}
          </Box>
          <Box component="div" sx={{"mx":1.5,"mt":2,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.primaryLight,"p":2}}>
            <Box component="p" sx={{"fontSize":"0.75rem","fontWeight":600,"color":identityColors.ink}}>Need a hand?</Box>
            <Box component="p" sx={{"mt":0.5,"fontSize":"0.75rem","lineHeight":"1.25rem","color":identityColors.primaryDark}}>Explore the API guide for the current identity service.</Box>
            <Box component="a" sx={{"mt":1,"display":"inline-flex","minHeight":4.5,"alignItems":"center","fontSize":"0.75rem","fontWeight":600,"color":identityColors.primaryDark,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}} href="/swagger-ui/">
              Open API docs
            </Box>
          </Box>
        </Box>

        <Box component="main" sx={{"minWidth":0,"px":2,"pb":6,"pt":3,"@media (min-width:600px)":{"px":3},"@media (min-width:1200px)":{"px":4,"pt":4}}}>
          <Box component="div" sx={{"mb":2.5,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.warning,"backgroundColor":identityColors.warningLight,"px":2,"py":1.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.warning}} role="note">
            <strong>Interactive product preview.</strong> Sample data and controls are for design review only. No account, tenant, billing, or application changes are saved.
          </Box>

          <Box component="nav" aria-label="Workspace sections" sx={{"mx":-0.5,"mb":3,"display":"flex","gap":1,"overflowX":"auto","px":0.5,"pb":0.5,"@media (min-width:1200px)":{"display":"none"}}}>
            {navigation.map((item) => (
              <Button 
                aria-current={section === item ? "page" : undefined}
                
                key={item}
                onClick={() => { setSection(item); setNotice(""); }}
                type="button"
               variant="text">
                {item}
              </Button>
            ))}
          </Box>

          <Box component="div" sx={{"mb":3,"display":"flex","flexDirection":"column","justifyContent":"space-between","gap":2,"@media (min-width:600px)":{"flexDirection":"row","alignItems":"flex-end"}}}>
            <Box component="div" sx={{"minWidth":0}}>
              <Box component="div" sx={{"display":"flex","flexWrap":"wrap","alignItems":"center","gap":1,"fontSize":"0.875rem","color":identityColors.muted}}>
                <span>Acme Identity</span><span aria-hidden="true">/</span><span>{section}</span>
                <Box component="span" sx={{"borderRadius":"9999px","backgroundColor":identityColors.border,"px":1,"py":0.25,"fontSize":"11px","fontWeight":500,"color":identityColors.muted}}>{planName} preview</Box>
              </Box>
              <Box component="h1" sx={{"mt":1,"fontSize":"1.875rem","fontWeight":600,"letterSpacing":"-.025em","color":identityColors.ink,"@media (min-width:600px)":{"fontSize":"2.25rem"}}}>{section}</Box>
              <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>{sectionDescriptions[section]}</Box>
            </Box>
            <DemoButton onClick={() => previewAction(section === "Overview" ? "Create application" : `Add ${section.toLowerCase()}`)}>
              {section === "Overview" || section === "Applications"
                ? "Create application"
                : section === "Users"
                  ? "Add user"
                  : `Manage ${section.toLowerCase()}`}
            </DemoButton>
          </Box>

          {notice ? (
            <Box component="p" sx={{"mb":2.5,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.primaryLight,"px":2,"py":1.5,"fontSize":"0.875rem","color":identityColors.ink}} role="status">
              {notice}
            </Box>
          ) : null}

          {section === "Overview" ? (
            <Overview onAction={previewAction} />
          ) : section === "Applications" ? (
            <Applications onAction={previewAction} />
          ) : section === "Users" ? (
            <Panel><PanelTitle title="Workspace users" action={<Box component="span" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>3 sample accounts</Box>} /><UserTable /></Panel>
          ) : (
            <ConfigurationPanel section={section} onAction={previewAction} />
          )}

          <Box component="p" sx={{"mt":4,"textAlign":"center","fontSize":"0.75rem","color":identityColors.muted}}>
            Preview only · Account provisioning, subscription billing, and workspace controls are not connected.
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

function Overview({ onAction }: { onAction: (action: string) => void }) {
  return (
    <Box component="div" sx={{"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2.5}}}>
      <Box component="div" sx={{"display":"grid","gap":2,"@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"},"@media (min-width:1536px)":{"gridTemplateColumns":"repeat(4, minmax(0, 1fr))"}}}>
        <Stat label="Applications" value="4" detail="Across this sample workspace" />
        <Stat label="Active users" value="2,481" detail="Sample workspace data" />
        <Stat label="Sign-ins today" value="8,204" detail="Example activity volume" />
        <Stat label="Organization health" value="Ready" detail="Example status · no live checks" />
      </Box>

      <Box component="div" sx={{"display":"grid","gap":2.5,"@media (min-width:1536px)":{"gridTemplateColumns":"1.4fr 0.9fr"}}}>
        <Panel>
          <PanelTitle title="Applications" action={<Button   onClick={() => onAction("View all applications")} type="button" variant="text">View all</Button>} />
          <Box component="div" sx={{"mt":2.5,"& > :not([hidden]) ~ :not([hidden])":{"marginTop":0.5}}}>
            {applications.map((app) => (
              <Box component="div" sx={{"display":"flex","flexDirection":"column","justifyContent":"space-between","gap":1.5,"borderRadius":"12px","px":1,"py":1.5,"&:hover":{"backgroundColor":identityColors.background},"@media (min-width:600px)":{"flexDirection":"row","alignItems":"center"}}} key={app.name}>
                <Box component="div" sx={{"display":"flex","minWidth":0,"alignItems":"center","gap":1.5}}>
                  <Box component="span" aria-hidden="true" sx={{"display":"flex","width":5,"height":5,"flexShrink":0,"alignItems":"center","justifyContent":"center","borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":"#fff","fontSize":"0.875rem","fontWeight":600,"color":identityColors.primaryDark}}>{app.name.slice(0, 1)}</Box>
                  <Box component="div" sx={{"minWidth":0}}>
                    <Box component="p" sx={{"overflow":"hidden","textOverflow":"ellipsis","whiteSpace":"nowrap","fontSize":"0.875rem","fontWeight":600,"color":identityColors.ink}}>{app.name}</Box>
                    <Box component="p" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>{app.type}</Box>
                  </Box>
                </Box>
                <Box component="div" sx={{"display":"flex","alignItems":"center","justifyContent":"space-between","gap":2,"@media (min-width:600px)":{"justifyContent":"flex-end"}}}>
                  <Box component="span" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>{app.users} users</Box>
                  <StatusPill good={app.status === "Active"}>{app.status}</StatusPill>
                </Box>
              </Box>
            ))}
          </Box>
        </Panel>

        <Panel>
          <PanelTitle title="Get your app ready" />
          <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>A few steps to shape an identity experience for your product.</Box>
          <Box component="ol" sx={{"mt":2.5,"& > :not([hidden]) ~ :not([hidden])":{"marginTop":2}}}>
            {[
              ["Create an application", true],
              ["Configure allowed callback URLs", true],
              ["Choose sign-in methods", false],
              ["Invite your team", false],
            ].map(([label, complete]) => (
              <Box component="li" sx={{"display":"flex","alignItems":"flex-start","gap":1.5}} key={String(label)}>
                <Box component="span" aria-hidden="true" sx={[{"mt":0.25,"display":"flex","width":2.5,"height":2.5,"flexShrink":0,"alignItems":"center","justifyContent":"center","borderRadius":"9999px","fontSize":"0.75rem"}, complete ? {"backgroundColor":identityColors.primaryLight,"fontWeight":700,"color":identityColors.success} : {"borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.muted,"color":"transparent"}]}>
                  ✓
                </Box>
                <Box component="span" sx={[{"fontSize":"0.875rem"}, complete ? {"color":identityColors.muted,"textDecoration":"line-through"} : {"fontWeight":500,"color":identityColors.ink}]}>{label}</Box>
              </Box>
            ))}
          </Box>
          <Button sx={{ mt: 2.5 }} onClick={() => onAction("Setup checklist")} type="button" variant="text">
            Continue setup <Box component="span" aria-hidden="true" sx={{"ml":0.5}}>→</Box>
          </Button>
        </Panel>
      </Box>

      <Box component="div" sx={{"display":"grid","gap":2.5,"@media (min-width:1536px)":{"gridTemplateColumns":"1.4fr 0.9fr"}}}>
        <Panel>
          <PanelTitle title="Sign-in activity" action={<Box component="span" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>Last 7 days · sample</Box>} />
          <Box component="div" sx={{"mt":3,"display":"flex","height":20,"alignItems":"flex-end","gap":1,"borderBottomWidth":"1px","borderStyle":"solid","borderLeftWidth":"1px","borderColor":identityColors.border,"px":1,"pb":1,"@media (min-width:600px)":{"gap":1.5}}}>
            {[42, 61, 48, 73, 55, 85, 68, 78, 51, 72, 94, 64, 82, 59, 76, 91, 67, 84, 55, 72, 96, 63, 81, 70, 88, 57, 78, 92].map((height, index) => (
              <Box component="span" sx={[{"flex":"1 1 0%","borderTopLeftRadius":1,"borderTopRightRadius":1}, index === 20 ? {"backgroundColor":identityColors.primary} : {"backgroundColor":identityColors.mint}]} key={index} style={{ height: `${height}%` }} />
            ))}
          </Box>
          <Box component="div" sx={{"mt":1,"display":"flex","justifyContent":"space-between","fontSize":"11px","color":identityColors.muted}}><span>7 days ago</span><span>Today</span></Box>
        </Panel>
        <Panel>
          <PanelTitle title="Recent activity" />
          <Box component="ol" sx={{"mt":2,"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
            {[
              ["New user signed in", "Jordan Davis · 2 min ago"],
              ["Application settings updated", "Acme Store · 24 min ago"],
              ["MFA enabled", "Sam Kim · 1 hour ago"],
            ].map(([title, detail]) => (
              <Box component="li" sx={{"py":1.5}} key={title}>
                <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":500,"color":identityColors.ink}}>{title}</Box>
                <Box component="p" sx={{"mt":0.5,"fontSize":"0.75rem","color":identityColors.muted}}>{detail}</Box>
              </Box>
            ))}
          </Box>
        </Panel>
      </Box>
    </Box>
  );
}

function Applications({ onAction }: { onAction: (action: string) => void }) {
  return (
    <Panel>
      <PanelTitle title="Applications" action={<Box component="span" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>Sample configuration</Box>} />
      <Box component="div" sx={{"mt":2.5,"overflowX":"auto"}}>
        <Box component="table" sx={{"width":"100%","minWidth":"640px","textAlign":"left","fontSize":"0.875rem"}}>
          <Box component="thead" sx={{"borderBottomWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"fontSize":"0.75rem","textTransform":"uppercase","letterSpacing":".025em","color":identityColors.muted}}><tr>
            <Box component="th" sx={{"pb":1.5,"pr":2,"fontWeight":500}} scope="col">Application</Box><Box component="th" sx={{"pb":1.5,"pr":2,"fontWeight":500}} scope="col">Type</Box><Box component="th" sx={{"pb":1.5,"pr":2,"fontWeight":500}} scope="col">Users</Box><Box component="th" sx={{"pb":1.5,"fontWeight":500}} scope="col">Status</Box>
          </tr></Box>
          <Box component="tbody" sx={{"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>{applications.map((app) => (
            <tr key={app.name}><Box component="td" sx={{"py":2,"pr":2,"fontWeight":600,"color":identityColors.ink}}>{app.name}</Box><Box component="td" sx={{"py":2,"pr":2,"color":identityColors.muted}}>{app.type}</Box><Box component="td" sx={{"py":2,"pr":2,"color":identityColors.muted}}>{app.users}</Box><Box component="td" sx={{"py":2}}><StatusPill good={app.status === "Active"}>{app.status}</StatusPill></Box></tr>
          ))}</Box>
        </Box>
      </Box>
      <Box component="div" sx={{"mt":2.5,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.background,"p":2}}>
        <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":600,"color":identityColors.ink}}>Example client configuration</Box>
        <Box component="dl" sx={{"mt":1.5,"display":"grid","gap":1.5,"fontSize":"0.875rem","@media (min-width:600px)":{"gridTemplateColumns":"repeat(2, minmax(0, 1fr))"}}}>
          <div><Box component="dt" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>Client ID</Box><Box component="dd" sx={{"mt":0.5,"overflowWrap":"anywhere","fontFamily":"monospace","fontSize":"0.75rem","color":identityColors.ink}}>acme-store-demo</Box></div>
          <div><Box component="dt" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>Client secret</Box><Box component="dd" sx={{"mt":0.5,"fontFamily":"monospace","fontSize":"0.75rem","color":identityColors.muted}}>Hidden · never shown in preview</Box></div>
          <Box component="div" sx={{"@media (min-width:600px)":{"gridColumn":"span 2 / span 2"}}}><Box component="dt" sx={{"fontSize":"0.75rem","color":identityColors.muted}}>Allowed callback URL</Box><Box component="dd" sx={{"mt":0.5,"overflowWrap":"anywhere","fontFamily":"monospace","fontSize":"0.75rem","color":identityColors.ink}}>https://app.example.test/auth/callback</Box></Box>
        </Box>
        <Button sx={{ mt: 2 }} onClick={() => onAction("Application configuration")} type="button" variant="text">Edit configuration</Button>
      </Box>
    </Panel>
  );
}

function ConfigurationPanel({ section, onAction }: { section: DashboardSection; onAction: (action: string) => void }) {
  const sections: Record<Exclude<DashboardSection, "Overview" | "Applications" | "Users">, { title: string; description: string; items: [string, string][] }> = {
    Roles: { title: "Access roles", description: "Example roles for the Acme customer organization.", items: [["Workspace owner", "Full workspace administration"], ["Organization admin", "Manage users in assigned organizations"], ["Member", "Standard application access"]] },
    Organizations: { title: "Organization hierarchy", description: "An illustrative view of nested customer teams.", items: [["Acme", "Root organization · 128 members"], ["Acme / Engineering", "Child organization · 42 members"], ["Acme / Engineering / Platform", "Nested organization · 12 members"]] },
    Authentication: { title: "Sign-in experience", description: "Example settings for how users authenticate to your applications.", items: [["Password sign-in", "Enabled · example setting"], ["Passkeys", "Available · example setting"], ["Multi-factor authentication", "Policy: recommended · example setting"]] },
    Connections: { title: "Identity connections", description: "External identity providers configured for this sample workspace.", items: [["Google Workspace", "Connected · sample"], ["Corporate SAML", "Setup required · sample"], ["Directory sync", "Not connected · sample"]] },
    Branding: { title: "Sign-in page branding", description: "Preview the appearance customers see when signing in.", items: [["Brand name", "Acme"], ["Primary color", "Charcoal with warm gold accents"], ["Sign-in domain", "login.example.test · placeholder"]] },
    Security: { title: "Security policies", description: "Illustrative security posture for the owner workspace.", items: [["MFA policy", "Encourage all users"], ["Session lifetime", "12 hours · example"], ["Brute-force protection", "Enabled · example"]] },
    Logs: { title: "Identity events", description: "Sample audit activity. No production events are shown here.", items: [["Sign-in success", "jordan@example.test · 2 minutes ago"], ["User created", "avery@example.test · 1 hour ago"], ["Application updated", "Acme Store · Yesterday"]] },
    Settings: { title: "Workspace settings", description: "Example owner workspace and selected package information.", items: [["Workspace", "Acme Identity"], ["Owner", "Alex Morgan · demo"], ["Selected package", "Illustrative plan · not billed"]] },
  };
  if (section === "Overview" || section === "Applications" || section === "Users") return null;
  const content = sections[section];

  return (
    <Box component="div" sx={{"display":"grid","gap":2.5,"@media (min-width:1536px)":{"gridTemplateColumns":"1.4fr 0.8fr"}}}>
      <Panel>
        <PanelTitle title={content.title} action={<StatusPill good={false}>Preview settings</StatusPill>} />
        <Box component="p" sx={{"mt":1,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>{content.description}</Box>
        <Box component="dl" sx={{"mt":2.5,"& > :not(:first-of-type)":{"borderTop":`1px solid ${identityColors.border}`},"borderColor":identityColors.border}}>
          {content.items.map(([label, value]) => (
            <Box component="div" sx={{"display":"flex","flexDirection":"column","gap":0.5,"py":2,"@media (min-width:600px)":{"flexDirection":"row","alignItems":"center","justifyContent":"space-between","gap":3}}} key={label}>
              <Box component="dt" sx={{"fontSize":"0.875rem","fontWeight":500,"color":identityColors.ink}}>{label}</Box>
              <Box component="dd" sx={{"overflowWrap":"anywhere","fontSize":"0.875rem","color":identityColors.muted,"@media (min-width:600px)":{"textAlign":"right"}}}>{value}</Box>
            </Box>
          ))}
        </Box>
        <DemoButton onClick={() => onAction(`${section} settings`)} secondary>Manage {section.toLowerCase()}</DemoButton>
      </Panel>
      <Panel>
        <PanelTitle title="About this section" />
        <Box component="p" sx={{"mt":1.5,"fontSize":"0.875rem","lineHeight":"1.5rem","color":identityColors.muted}}>
          This is a design preview of the controls planned for an application owner workspace. Values are examples only and are not connected to the identity API.
        </Box>
        <Box component="div" sx={{"mt":2.5,"borderRadius":"12px","borderWidth":"1px","borderStyle":"solid","borderColor":identityColors.border,"backgroundColor":identityColors.primaryLight,"p":2}}>
          <Box component="p" sx={{"fontSize":"0.875rem","fontWeight":600,"color":identityColors.ink}}>Want to explore API capabilities?</Box>
          <Box component="a" sx={{"mt":1,"display":"inline-flex","minHeight":5,"alignItems":"center","fontSize":"0.875rem","fontWeight":600,"color":identityColors.primaryDark,"textUnderlineOffset":"4px","&:hover":{"textDecoration":"underline"}}} href="/swagger-ui/">Review API documentation</Box>
        </Box>
      </Panel>
    </Box>
  );
}
