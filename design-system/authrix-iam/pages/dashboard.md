# Authrix IAM — Full Application Layout Blueprint

> **Applies to:** `apps/dashboard` (IAM Control Plane, Universal Login, Account Console) and `apps/landing`.
> Structured after enterprise IAM / OAuth consoles (Auth0 / Keycloak-grade information architecture) mapped directly to Authrix's real modules and APIs.

---

## 1. Global 5-Zone IAM Control Plane Shell

```text
+---------------------------------------------------------------------------------------------------+
| [ZONE 1: UTILITY BAR · 48px fixed]   Brand · Docs · API Swagger · Language Flag · Notifications   |
+------------------------+--------------------------------------------------------------------------+
| [ZONE 2: SIDEBAR]      | [ZONE 3: CONTEXT HEADER · 64px sticky, glass backdrop]                   |
| Dark Forest (#061B13)  | [≡] Breadcrumb: Workspace / Environment > Section   [Env Switcher ▾] [↻] |
| 260px (72px rail)      +--------------------------------------------------------------------------+
|                        | [ZONE 4: FLUID MAIN CANVAS · max-width 1440px, padding 24px]             |
| [≡] Workspace Name     |                                                                          |
|  ● Environment         |  Page Header (H1 + 1-line subtitle + 1 Primary CTA on right)             |
|                        |  ----------------------------------------------------------------------  |
| [ Search sections ⌘K ] |  [ KPI 1 ]     [ KPI 2 ]     [ KPI 3 ]     [ KPI 4 ]  (4-col grid)       |
|                        |                                                                          |
| OVERVIEW               |  +----------------------------------------------+  +------------------+  |
|  • Getting Started     |  | Primary Operational Surface                  |  | Contextual Rail  |  |
|  • Activity            |  | (Table / Form / Protocol Tabs / Analytics)   |  | or Slide-Over    |  |
|                        |  |                                              |  | Detail Drawer    |  |
| APPLICATIONS           |  |                                              |  | [ZONE 5: 480px]  |  |
|  ▾ Applications        |  |                                              |  | (on row select)  |  |
|    • Applications      |  +----------------------------------------------+  +------------------+  |
|    • APIs              |                                                                          |
|    • SSO Integrations  |                                                                          |
|    • App Profile       |                                                                          |
|                        |                                                                          |
| IDENTITY & ACCESS      |                                                                          |
|  • Authentication      |                                                                          |
|  • Organizations (N)   |                                                                          |
|  • Users               |                                                                          |
|  • Roles               |                                                                          |
|  • Branding            |                                                                          |
|  • Security            |                                                                          |
|                        |                                                                          |
| OPERATIONS             |                                                                          |
|  ▾ Actions             |                                                                          |
|    • Triggers          |                                                                          |
|    • Library           |                                                                          |
|    • Forms             |                                                                          |
|    • Code              |                                                                          |
|  • Event Streams       |                                                                          |
|  • Monitoring          |                                                                          |
|                        |                                                                          |
| WORKSPACE              |                                                                          |
|  • Marketplace         |                                                                          |
|  • Extensions          |                                                                          |
|  • Settings            |                                                                          |
|  • Billing             |                                                                          |
|                        |                                                                          |
| [Account Settings ↗]   |                                                                          |
+------------------------+--------------------------------------------------------------------------+
```

### Responsive Breakpoint Matrix

| Viewport | Sidebar (`Zone 2`) | Header (`Zone 3`) | Content Grid (`Zone 4`) | Drawers (`Zone 5`) |
|---|---|---|---|---|
| **Mobile (`375px–599px`)** | Temporary overlay drawer below 48px utility bar | Hamburger trigger + compact title + env chip | 1-column stack, `16px` padding, scrollable tables | Full-width `100vw` sheet |
| **Tablet (`600px–1023px`)** | Persistent collapsible rail (`72px` default, `260px` expanded) | Breadcrumbs + env switcher | 2-column KPIs, 1-column master tables | `420px` right drawer |
| **Desktop (`1024px–1439px`)** | Persistent `260px` sidebar (collapsible to `72px` rail) | Full breadcrumbs + quick actions | 4-column KPIs, 2-column cards, 2:1 splits | `480px` right drawer |
| **Wide (`>= 1440px`)** | Persistent `260px` sidebar | Full breadcrumbs + quick actions | Centered `max-width: 1440px` canvas (`24px` gutter) | `520px` right drawer |

---

## 2. Canonical IAM Page Layout Templates

Every section in `apps/dashboard` uses one of these 5 repeatable layout templates so operators build instant muscle memory:

### Template A — Overview & Monitoring (`home`, `activity`, `monitoring`)
1. **Header Row**: Title + subtitle + right-aligned `Refresh` (outlined) and 1 primary CTA (contained).
2. **Health / Alert Banner Slot**: Full-width semantic `Alert` (`success` when healthy, `warning`/`error` when threshold tripped or pipeline paused).
3. **4-Column KPI Strip**: `gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", lg: "repeat(4, 1fr)" }`. Each card shows `OVERLINE` label, large tabular figure (`h4`), and 1-line comparison/context caption.
4. **Analytical Split**: 2-column SVG trend charts with accessible expandable data-table alternatives, followed by a full-width filterable event table.

### Template B — Directory & Master-Detail (`users`, `roles`, `organizations`, `applications`)
1. **Header Row**: Resource count badge + single primary CTA (`Create user`, `Create role`, `Create organization`, `Create application`).
2. **Toolbar Row**: Search input (`min-width: 260px`) + status/category filter chips + view actions.
3. **Primary Table / Hierarchy Tree**:
   - N-Level Organizations: indented tree rows showing `Organization | Parent | Sub-organizations | Level`, preserving ancestor-to-child order.
   - Users / Roles / Applications: sticky header, `tabular-nums`, explicit `StatusChip`, keyboard-accessible row selection.
4. **Slide-Over Detail Drawer (`480px`)**: Opens on row click without losing filter/scroll position; tabbed inside (`Details | Memberships/Roles | Metadata | Danger Zone`).

### Template C — OAuth / OIDC Application & Protocol Workspace (`application-profile`, `apis`, `authentication`)
1. **Identity Strip**: Application name + type badge (`SPA`, `Web`, `Native`, `M2M`, or custom `client_type_name`) + copyable `client_id` & Issuer URL in monospace `CopyField`.
2. **Horizontal Sub-Tabs** (max 5): `Settings` · `Credentials & Auth` · `URIs & Logout` · `Scopes & Mappers` · `Quickstart`.
3. **Form Cards**: Max width `720px` for prose/inputs; 2-column grid for paired fields (e.g. Access Token TTL + Refresh Idle TTL); sticky/bottom save bar with audited confirmation.
4. **Credentials Card**: Explicit single-method selector (`none`, `client_secret`, `client_secret_jwt`, `private_key_jwt`, `federated_jwt`, `spiffe_jwt`, `kubernetes_jwt`) with progressive disclosure showing only the fields valid for the chosen method.

### Template D — Universal Login & Hosted Protocol Screens (`/login`, `/browser/*`)
Follows `KC-LOGIN-V2` PatternFly 5 parity (`packages/ui/src/components/auth-shell.tsx`):
- **Centered Card Mode (`keycloak.v2`, default)**: Deep forest ambient canvas with centered `440px` elevated card (`borderRadius: 16px`), brand logo at top, single-column form (`44px+` inputs), visible password toggle, paste-friendly fields (WCAG 2.2 Accessible Authentication), passkey/passwordless secondary button below divider, and locale selector in utility bar.
- **Split Mode (`split`)**: 50/50 desktop split (left: workspace brand panel with theme gradient + trust copy; right: clean form surface); collapses to single centered card below `1024px`.
- **10 Covered Flows**: Sign in, Sign up, Passwordless code/link, MFA (TOTP/Email/Recovery), Consent, Required Actions (Profile/Password/OTP/Terms/Hosted Form), First-Broker Link, Device/CIBA Approval, Info, Error.

### Template E — Self-Service Account Console (`/realms/{realm}/console/account`)
- **2-Column Account Shell**: Narrow `220px` left sub-nav (`Profile`, `Security`, `Sessions`, `Linked Accounts`, `Preferences`) + focused `760px` single-column content stack.
- **Step-Up & Destructive Guardrails**: Changing MFA/recovery codes or revoking all sessions clearly indicates step-up requirement and isolates destructive actions.

---

## 3. Navigation & URL Contract

- **Deep-Linkable State**: Every workspace section resolves via `/dashboard?realm=<realm_id>&section=<section_id>` (and optional `&app=<application_id>`), preserving browser back/forward history.
- **Zero Dead Ends**: Every sidebar item resolves to a live API-backed console (zero `Planned` placeholders); restricted owner sections display an explicit permission explanation with a safe path back.
- **Quick Jump**: `Cmd+K` / `Ctrl+K` focuses `"Find a section"` in the sidebar, filtering groups and auto-expanding matching submenus.

---

## 4. Pre-Delivery Verification Checklist

- [ ] All 5 zones align below the `48px` utility bar with zero overlap at `375px`, `768px`, `1024px`, and `1440px`.
- [ ] Zero horizontal overflow on mobile (`375px`); data tables scroll inside labeled `overflowX: "auto"` regions.
- [ ] All interactive controls have `>= 44x44px` hit areas, visible `3px` focus rings, and `aria-label` on icon-only buttons.
- [ ] All technical IDs, URLs, secrets, and numeric columns use monospace / `tabular-nums` and `overflow-wrap: anywhere`.
- [ ] Every status indicator pairs color with text or icon; contrast `>= 4.5:1` verified with axe WCAG 2.1 AA.
- [ ] `prefers-reduced-motion: reduce` suppresses transitions cleanly.
