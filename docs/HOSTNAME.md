# Hostname options (Keycloak hostname v2)

The server maps the Keycloak 26 hostname v2 options to environment variables. It is always
hostname-strict: the issuer never follows request headers.

| Keycloak option | Variable | Behavior |
| --- | --- | --- |
| `hostname` (full URL) | `OIDC_ISSUER_BASE` | Frontend URL. The issuer, `authorization_endpoint`, `end_session_endpoint` and browser links use it. Must be a canonical HTTPS URL. |
| `hostname-backchannel-dynamic` | `HOSTNAME_BACKCHANNEL_DYNAMIC=true` | Server-to-server endpoints follow the URL a trusted proxy reports for the request. Requires `PROXY_HEADERS`. |
| `proxy-headers` | `PROXY_HEADERS=forwarded` or `xforwarded` | Which headers carry the request URL: RFC 7239 `Forwarded` (`proto`, `host`) or `X-Forwarded-Proto`, `X-Forwarded-Host` and optional `X-Forwarded-Port`. |
| `proxy-trusted-addresses` | `PROXY_TRUSTED_ADDRESSES` | Comma-separated IP addresses or CIDR ranges. Required with `PROXY_HEADERS`. Proxy headers from any other peer are ignored. |
| `hostname-admin` | `HOSTNAME_ADMIN` | Admin console origin (HTTPS, or `http://localhost` for development). Accepted as the `Origin` of console API requests only; end-user browser flows still require `BROWSER_ORIGIN` or `BROWSER_ORIGINS`. |
| `hostname-strict=false` | not supported | The frontend URL is always configured. |

## Backchannel endpoints

With dynamic backchannel URLs on and a trusted proxy request, discovery lists these endpoints under
the proxied origin: `token_endpoint`, `pushed_authorization_request_endpoint`,
`device_authorization_endpoint`, `revocation_endpoint`, `introspection_endpoint`, `jwks_uri`,
`userinfo_endpoint` and `backchannel_authentication_endpoint`. The issuer does not change.

The same backchannel URL is also accepted as:

- the DPoP `htu` for token and userinfo requests, in addition to the frontend URL;
- the `aud` of `private_key_jwt` and `client_secret_jwt` client assertions, in addition to the
  issuer and the frontend token endpoint.

## Rules

- The first element of each header is used (the hop nearest the client).
- A forwarded URL needs both a host and a protocol. Only `http` and `https` are accepted. Hosts
  with credentials, paths, queries or fragments are ignored, and the request falls back to the
  frontend URL.
- The bare `Host` header is never used. Keycloak uses it when proxy headers are off.
- `layer` in `hostname.rs` removes any client-sent `X-Identity-Backchannel-Origin` header before
  it sets its own value.
- The API listens on loopback. In the bundled container, `socat` forwards port 8080, so every peer
  appears as `127.0.0.1`. Trust `127.0.0.1` there only when the ingress in front of the container
  overwrites the proxy headers.

## Evidence

- Unit tests: `cargo test -p identity-api hostname`.
- Runtime: track 9 of `scripts/runtime_regression.py --keycloak-gaps`
  (`evidence/KC-GAPS/checks.json`). The harness runs the API with `xforwarded` mode and
  `127.0.0.1` trusted. `forwarded` mode and untrusted peers are covered by unit tests only.
