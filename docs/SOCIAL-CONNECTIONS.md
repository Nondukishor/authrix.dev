# Social connections (GAP-SOCIAL)

Preset connections for Google, Microsoft, Apple, LinkedIn, GitHub and Facebook. Code: `backend/crates/identity-api/src/social.rs` and `federation_oidc.rs`, migration `0067_social_connections.sql`. Regression: `PG_BIN=… .venv/bin/python scripts/social_regression.py`. It runs against one local HTTPS mock, never against real providers or accounts.

## Presets

| Preset | Protocol | Issuer or endpoints | Token client auth | Scope |
|---|---|---|---|---|
| `google` | OIDC | `https://accounts.google.com` | `client_secret_basic` | `openid profile email` |
| `microsoft` | OIDC | `https://login.microsoftonline.com/{tenant}/v2.0` | `client_secret_basic` | `openid profile email` |
| `apple` | OIDC | `https://appleid.apple.com` | `client_secret_post` with an ES256 client-secret JWT | `openid` (`response_mode=query`) |
| `linkedin` | OIDC | `https://www.linkedin.com/oauth` | `client_secret_post` | `openid profile email` |
| `github` | OAuth 2.0 | `github.com/login/oauth/authorize`, `…/access_token`, `api.github.com/user` | `client_secret_post` | `read:user user:email` |
| `facebook` | OAuth 2.0 | `facebook.com/v19.0/dialog/oauth`, `graph.facebook.com/v19.0/oauth/access_token`, `…/me?fields=…` | `client_secret_post` | `public_profile email` |

**Creating one.** Owners call `POST /realms/{realm}/buyer-api/connections` with `{alias, display_name, preset, client_id}`, or use the dashboard's provider selector. A preset connection can't take an `issuer`. Two presets need extra fields:
- **Microsoft:** `microsoft_tenant`, the Entra directory ID as a lowercase GUID. The multi-tenant `common`, `organizations` and `consumers` endpoints publish a templated issuer, which can't be validated exactly, so they are refused.
- **Apple:** `apple_team_id` and `apple_key_id` (10 uppercase letters or digits each). The connection secret is the `.p8` private key in PEM form, and the API refuses a secret that isn't a valid ES256 key. Each token exchange signs a 5-minute client-secret JWT.

**Common to all presets:**
- The existing lifecycle applies: secret, validate, assign applications, then enable.
- Every secret is encrypted at rest and never returned.

## Security properties

- **OIDC presets** reuse the broker, including:
  - discovery whose `issuer` must match exactly, with endpoints that must be public HTTPS;
  - RS256 signature checks against the provider's JWKS;
  - `iss`, `aud`, `azp`, `exp` and `iat` checks;
  - `nonce`, `state`, PKCE S256 and the browser-binding cookie.
  - For Microsoft, a token from another Entra tenant fails the issuer check.
- **OAuth 2.0 presets** fetch only the endpoints pinned in code; configuration and provider responses can't change them.
  - `state`, PKCE S256 and the browser-binding cookie are enforced. There is no ID token, so there is no nonce.
  - A `200` token response carrying an `error`, a non-bearer token type, or a profile without a valid ID is refused.
  - The subject is the permanent numeric account ID (GitHub `id`, Facebook `id`), never the changeable login name.
- **No automatic linking.**
  - Every preset goes through the explicit-link check, then first broker login.
  - Email, username and name are only hints there; a matching email never signs anyone in.
  - Links are keyed by provider, canonical issuer or identifier, and subject.
- Some providers ignore PKCE (Apple, LinkedIn for web apps). The server still sends and checks it, and state, nonce and the browser binding still apply.

## Test origin

- `FEDERATION_SOCIAL_TEST_ORIGIN=https://host:port` sends every preset to `https://host:port/<preset>/<original path>`. Links still use the canonical issuer.
- It is honoured only for an HTTPS origin whose host is also in `FEDERATION_ALLOW_PRIVATE_HOSTS`. Otherwise preset logins fail with 503.
- It exists for disposable test environments only.

## Not covered

- Other providers (X, Amazon and so on), and Microsoft multi-tenant or personal-account sign-in.
- Apple `form_post` with name and email.
- Google One Tap.
- Live interoperability with the real providers: no real accounts are used.
