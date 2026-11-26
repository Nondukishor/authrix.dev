# Authrix IAM — Design System Master Specification

> **Source of Truth:** Aligns `ui-ux-pro-max` dense dashboard intelligence (Variance 4/10, Motion 2/10, Density 8/10) with Authrix's existing emerald + forest-dark token system in `packages/ui/src/tokens/design-tokens.json` and `packages/ui/src/theme/theme.ts`.
> When implementing dashboard pages, read `design-system/authrix-iam/pages/dashboard.md` for page-level layouts and overrides.

---

## 1. Visual Identity & Semantic Color Tokens

Follows the **Trust & Authority IAM** palette: crisp light operational canvas (`#FAFCFA`) paired with a deep forest-dark navigation rail (`#061B13`) and high-contrast emerald primary actions (`#087A4E`). Every foreground/background pair meets WCAG 2.1 AA (`>= 4.5:1` normal text, `>= 3:1` UI controls).

| Semantic Role | Token (`identityColors`) | Hex / Value | Usage |
|---|---|---|---|
| Primary Action | `primary` | `#087A4E` | Primary CTAs, active nav indicator, focus rings (`3px solid`) |
| Primary Hover | `primaryDark` | `#075738` | Button hover, dark badge emphasis |
| Primary Tint | `primaryLight` | `#E3F3E9` | Selected rows, active chips, subtle callout fill |
| Sidebar Canvas | `forest` | `#061B13` | Persistent IAM left navigation shell, dark hero banners |
| Sidebar Elevated | `forestLight` | `#104C31` | Active nav pill on dark, environment gradient end |
| On-Dark Text | `onDark` | `#E2F1E7` | Sidebar labels, dark-surface headings |
| On-Dark Muted | `onDarkMuted` | `#D5E9DE` | Sidebar section headers, secondary captions on dark |
| Page Canvas | `background` | `#FAFCFA` | Main dashboard viewport background |
| Card Surface | `paper` | `#FFFFFF` | Cards, tables, dialogs, detail drawers (`borderRadius: 16px`) |
| Subtle Surface | `surface` | `#F0F7F2` | Code wells, table headers, read-only metadata wells |
| Primary Ink | `ink` | `#102B20` | Headings, table cells, primary copy |
| Muted Ink | `muted` | `#536B5E` | Helper text, timestamps, secondary labels |
| Hairline Border | `border` | `#D5E4DA` | Card outlines (`1px solid`), table dividers, inputs |
| Status: Success | `success` / `successLight` | `#237348` / `#E3F3E9` | Active clients, verified emails, healthy pipelines |
| Status: Warning | `warning` / `warningLight` | `#98600E` / `#FFF4DA` | Paused streams, staging env, one-time secret banners |
| Status: Danger | `error` / `errorLight` | `#B43E38` / `#FCE9E6` | Destructive actions, failed logins, revoked grants |

### Environment Identity Badges (Critical IAM Safety Signal)
Operators must never confuse Development with Production:
- **Development**: `#087A4E` dot + neutral pill
- **Staging / UAT**: `#98600E` amber dot + outlined warning pill
- **Production**: `#B43E38` crimson dot + high-contrast topbar pill + explicit confirmation dialog on destructive mutations

---

## 2. Typography & Technical Readability

- **UI Sans**: `Inter, "Noto Sans Bengali", "Segoe UI", Roboto, sans-serif` (base `16px`, body `14px–16px`, line-height `1.5–1.65`)
- **Technical Monospace**: `"Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace` — mandatory for `client_id`, `realm_id`, issuer URLs, redirect URIs, JWKS JSON, SD-JWT disclosures, HMAC secrets, and `font-variant-numeric: tabular-nums` on all KPI counters and table metrics.
- **Hierarchy Scale**:
  - Page Title (`h1`/`h5` in console): `24px`, `700`, tracking `-0.025em`
  - Section Heading (`h2`/`h6`): `18px`, `650`, tracking `-0.015em`
  - Card Title: `15px`, `650`
  - Sidebar Group Label (`overline`): `11px`, `700`, uppercase, tracking `+0.08em`
  - Body / Table Cell: `14px`, `400–500`
  - Long tokens (URLs, UUIDs, JWTs): `overflow-wrap: anywhere` inside shrinkable flex/grid children (`minWidth: 0`).

---

## 3. Dense IAM Spacing & Elevation Scale (Density 8/10)

| Token | Value | Application |
|---|---|---|
| `space-1` | `4px` | Icon-to-label gap, tight chip spacing |
| `space-2` | `8px` | Nav item gap, inline button groups, dense table cell vertical padding |
| `space-3` | `12px` | Form helper spacing, compact card internal gaps |
| `space-4` | `16px` | Standard card grid gap (`gap: 2`), mobile page padding |
| `space-5` | `20px` | Card internal padding (`p: 2.5`) |
| `space-6` | `24px` | Vertical stack between page sections (`spacing={3}`), desktop padding |
| `space-8` | `32px` | Major page header separation |

- **Elevation**: Prefer crisp `1px solid #D5E4DA` borders + `shadowCard` (`0 5px 22px rgba(6,27,19,.06)`) for resting panels; `shadowRaised` for popovers/menus; `shadowFloating` for slide-over drawers and modals.
- **Motion (2/10 — Subtle)**: `150ms–200ms ease` on hover/active/drawer transitions only; zero decorative bounce; `@media (prefers-reduced-motion: reduce)` disables all transitions immediately.

---

## 4. Accessibility & Security UX Non-Negotiables

1. **Keyboard & Focus**: Visible `3px solid #087A4E` (`outline-offset: 3px`) focus rings; `Cmd/Ctrl+K` quick section search; Escape closes every modal/drawer.
2. **Touch & Pointer Targets**: Minimum `44x44px` for icon buttons (`Toggle navigation`, drawer close, row action menus); `>= 8px` gap between adjacent actions.
3. **Color Never Alone**: Every status chip pairs semantic color with explicit text (`Active`, `Paused`, `Disabled`, `Installed`) and/or SVG icon.
4. **One-Time Secrets**: Client secrets, webhook `whsec_`, stream `stsec_`, workflow `wfsec_`, and recovery codes appear once inside a high-contrast warning banner with explicit Copy + confirmation, never re-rendered on reload.
5. **Destructive Separation**: Delete application, revoke all sessions, and disable user sit in a visually isolated Danger Zone or require typed confirmation.
