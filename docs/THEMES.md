# Installable login themes

A workspace owner installs versioned theme packages into the tenant's theme library and
selects one per environment (realm). This is the counterpart of Keycloak themes, limited to
content that cannot run code. Evidence: track 8 in `evidence/KC-GAPS/checks.json`.

## Package format

```json
{
  "name": "acme",
  "version": "1.0.0",
  "type": "login",
  "properties": { "primary_color": "#123456", "background_color": "#fafafa" },
  "css": ".login-main { border-radius: 4px }",
  "messages": { "en": { "Sign in": "Log in to Acme" }, "fr": { "Sign in": "Connexion Acme" } },
  "logo": "<base64 PNG>",
  "favicon": "<base64 PNG or ICO>"
}
```

- `name`: lowercase letters, digits and dashes, up to 63 characters. `version`:
  `MAJOR.MINOR.PATCH`. A tenant can hold many versions; each name and version installs once.
- `type`: only `login`. Account, admin and email themes are not supported. Email has its
  own templates (`docs/EMAIL-TEMPLATES.md`).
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

All routes need `admin:branding:manage` and a browser session (dashboard).

| Route | Purpose |
| --- | --- |
| `GET /realms/{realm}/buyer-api/themes` | List the tenant's themes and which realms use them |
| `POST /realms/{realm}/buyer-api/themes` | Install a package (409 for a duplicate version) |
| `GET /realms/{realm}/buyer-api/themes/{id}/package` | Export the package unchanged |
| `DELETE /realms/{realm}/buyer-api/themes/{id}` | Uninstall (409 while any realm uses it) |
| `PUT /realms/{realm}/buyer-api/login-theme` | Select `{"theme_id": id}` or clear with `null` |

Theme images are served at `/browser/theme-assets/{id}/logo|favicon` only while an
enabled realm uses the theme, with `nosniff` and a sandbox CSP. Install, uninstall and
selection are audited. The dashboard Branding page has a Login themes section for these
actions.

## Precedence

The theme sits under the realm's explicit branding. It sets the primary and background
colors (an explicit realm background color wins). Its logo and favicon apply only when the
realm has none. Theme CSS comes before the realm's custom CSS, so realm CSS can refine it.
Application and organization branding still apply on top, as before.

## Not implemented

Templates (FreeMarker or otherwise), scripts, theme inheritance, account/admin/email theme
types, operator-installed global themes and Keycloak theme JAR import.
