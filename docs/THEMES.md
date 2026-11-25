# Installable login themes (Login v2)

A workspace owner installs versioned theme packages into the tenant's theme library and
selects one per environment (realm). This is the counterpart of Keycloak Login Theme v2
(`keycloak.v2`, PatternFly 5 look), restricted to content that cannot execute code.
Evidence: tracks 8 and 11 in `evidence/KC-GAPS/checks.json` and `evidence/KC-LOGIN-V2/results.json`.

## Shipped default look (`keycloak.v2`) and page coverage

Every interactive authentication page renders with the PatternFly 5 Login v2 centered card
structure (`.pf-v5-c-login.kc-login`, `.pf-v5-c-login__header.kc-login-header`,
`.pf-v5-c-login__main.login-main.kc-login-card`, `.kc-login-title`, `.kc-login-body`) and
sets `data-kc-page` so installed themes can style all pages uniformly or target individual
page types:

| Keycloak page type | `data-kc-page` | Routes |
| --- | --- | --- |
| `login` | `login` | `/login`, `/browser/first-broker-login`, `/browser/passwordless` |
| `register` | `register` | `/browser/signup` |
| `reset` | `reset` | `/browser/reset-password`, `/browser/reset-password/confirm`, `UPDATE_PASSWORD` action |
| `otp` | `otp` | `/browser/mfa`, `CONFIGURE_TOTP` action, `/browser/passwordless/code` |
| `webauthn` | `webauthn` | `/browser/passkeys` |
| `consent` | `consent` | `/browser/consent`, `/realms/{realm}/device`, `/realms/{realm}/protocol/openid-connect/logout` |
| `error` | `error` | `/browser/error`, `/browser/denied`, screen refusal states |
| `info` | `info` | `/browser/info`, `/browser/complete`, `/browser/verify-email`, `VERIFY_EMAIL` action, `/realms/{realm}/ciba` |
| `update-profile` | `update-profile` | `UPDATE_PROFILE` action and hosted forms on `/browser/required-actions` |
| `terms` | `terms` | `TERMS_AND_CONDITIONS` action on `/browser/required-actions` |

## Package format

```json
{
  "name": "acme",
  "version": "1.0.0",
  "type": "login",
  "properties": {
    "primary_color": "#0066cc",
    "background_color": "#fafafa",
    "layout": "keycloak.v2"
  },
  "css": ".kc-login-card { border-radius: 8px } [data-kc-page='consent'] .kc-login-title { letter-spacing: -0.01em }",
  "messages": { "en": { "Sign in": "Log in to Acme" }, "fr": { "Sign in": "Connexion Acme" } },
  "logo": "<base64 PNG>",
  "favicon": "<base64 PNG or ICO>"
}
```

- `name`: lowercase letters, digits and dashes, up to 63 characters. `version`:
  `MAJOR.MINOR.PATCH`. A tenant can hold many versions; each name and version installs once.
- `type`: only `login`. Account, admin and email themes are not supported. Email has its
  own templates (`docs/EMAIL-TEMPLATES.md`).
- `properties.layout`: optional `"keycloak.v2"` (default PatternFly 5 centered card) or
  `"split"` (two-column brand aside + form).
- `css`: up to 64 KiB. The same rules as realm branding CSS apply: no `<script`,
  `</style`, `javascript:`, `expression(`, `@import`, `behavior:` or `-moz-binding`. The
  login page Content Security Policy also blocks external images, fonts and connections.
- `messages`: up to 20 locales (`ll` or `ll-RR`), each with up to 500 plain-text
  replacements keyed by the English source text. A locale uses its exact entries, then its
  base language. Other locales keep their normal translations.
- `logo`: an 8-bit RGBA PNG up to 2048×2048 and 1 MiB. `favicon`: a PNG up to 512×512 or
  an ICO, up to 256 KiB. Both pass the existing branding image validators.
- Unknown fields are rejected, so FreeMarker templates and scripts cannot be smuggled in.

## API

Management routes need `admin:branding:manage` and a browser session (dashboard):

| Route | Purpose |
| --- | --- |
| `GET /realms/{realm}/buyer-api/themes` | List the tenant's themes and which realms use them |
| `POST /realms/{realm}/buyer-api/themes` | Install a package (409 for a duplicate version) |
| `GET /realms/{realm}/buyer-api/themes/{id}/package` | Export the package unchanged |
| `DELETE /realms/{realm}/buyer-api/themes/{id}` | Uninstall (409 while any realm uses it) |
| `PUT /realms/{realm}/buyer-api/login-theme` | Select `{"theme_id": id}` or clear with `null` |
| `GET /browser/theme-context` | Resolve active login theme for `return_to`, `realm_id`, action `key`, or browser cookie |

Theme images are served at `/browser/theme-assets/{id}/logo|favicon` only while an
enabled realm uses the theme, with `nosniff` and a sandbox CSP. Install, uninstall and
selection are audited. The dashboard Branding page has a Login themes section for these
actions.

## Quick Theme visual editor (`KC-QUICK-THEME`)

In the dashboard **Branding → Login themes** section, **Quick Theme builder** (and
**Customize** on any installed theme) opens a visual WYSIWYG editor that:

- Edits theme `name`, `version` (auto-incrementing `PATCH` when customizing an existing
  theme), `properties.layout` (`keycloak.v2` centered card or `split` brand panel),
  `primary_color`, `background_color`, PNG `logo`, PNG/ICO `favicon`, sanitized `css`,
  and per-locale `messages` overrides.
- Renders a live preview across all 10 Keycloak login page types inside a scriptless,
  CSP-locked `<iframe sandbox="allow-same-origin">` (`default-src 'none'; img-src data:;
  style-src 'unsafe-inline'`) so custom CSS is isolated from the dashboard DOM and
  cannot run scripts or fetch external resources.
- Produces a standard `.json` theme package for download or installs and applies it
  directly through `POST /realms/{realm}/buyer-api/themes` and
  `PUT /realms/{realm}/buyer-api/login-theme`. FreeMarker templates and scripts are
  never exposed or accepted.

## Precedence

The theme sits under the realm's explicit branding. It sets the primary and background
colors (an explicit realm background color wins). Its logo and favicon apply only when the
realm has none. Theme CSS comes before the realm's custom CSS, so realm CSS can refine it.
Application and organization branding still apply on top, as before.

## Not implemented

Templates (FreeMarker or otherwise), scripts, theme inheritance, account/admin/email theme
types, operator-installed global themes and Keycloak theme JAR import.
