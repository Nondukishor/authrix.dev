# SAML Single Logout (SAML-02)

Originally source-only in Iteration 22; rebuilt and verified in SAML-02.

## Endpoints
- `POST /realms/{realm_id}/broker/{alias}/saml/logout` starts SP-initiated logout. It requires a same-origin `Origin` header and a browser session that was created through this SAML provider.
- `GET|POST /realms/{realm_id}/broker/{alias}/saml/slo` is the single SingleLogoutService endpoint for the HTTP-Redirect and HTTP-POST bindings. It receives IdP LogoutRequests and LogoutResponses to our requests. SP metadata advertises it for both bindings.
- Provider `configuration.slo_redirect_url` is the IdP's SLO endpoint (HTTPS only, validated when the provider is saved). Our outbound LogoutRequests and LogoutResponses are always sent there as signed HTTP-Redirect messages.

## Session correlation
On login, the ACS records the assertion's NameID, NameID `Format` and `AuthnStatement@SessionIndex` for the new local session (`federation_saml_sessions`, migration 0023). The row is deleted together with the session.

## SP-initiated
The LogoutRequest carries the session's NameID, Format and SessionIndex. The local session, and its session-bound OAuth tokens, end before the browser is redirected, so an unavailable IdP cannot keep the session alive. The LogoutResponse, over either binding, must be signed and match the stored request ID and RelayState. It must have status Success and arrive within 5 minutes. Both the transaction and the response ID are single-use.

## IdP-initiated
A LogoutRequest must have:
- a valid signature;
- `Destination` equal to our SLO URL;
- an exact, plain-text `Issuer`;
- an `IssueInstant` no older than 5 minutes and no more than 60 seconds in the future;
- if present, an unexpired `NotOnOrAfter`;
- exactly one plain-text `NameID` (`BaseID` and `EncryptedID` are rejected);
- at most 16 SessionIndex values.

Request IDs are single-use per provider.

The request ends the local sessions at this provider with that NameID, compared with the format when both sides record one, and with any listed SessionIndex. When no SessionIndex is listed, it ends every session of that subject at that provider. The SP then answers with a signed Success LogoutResponse that echoes RelayState. If the ended session belongs to the current browser, its cookie is cleared.

## Signatures
- HTTP-Redirect: RSA-SHA256 over the original percent-encoded `SAMLRequest|SAMLResponse`, `RelayState` (if present) and `SigAlg`, in protocol order, using a pinned IdP certificate. An XML signature inside a Redirect message is rejected.
- HTTP-POST: exactly one signature in the document. It must be a direct child of the root and reference the root ID, with enveloped + exclusive c14n transforms only. It is verified by xmlsec1 with strict key selection against pinned certificates.

## Not supported
- Back-channel SOAP logout and the Artifact binding.
- Logout orchestration across different upstream providers.
- Ending sessions created before migration 0023 through an IdP-initiated LogoutRequest; those sessions expire within 1 hour.

Verified by `python3 scripts/runtime_regression.py --saml` (mock-IdP fixtures for both bindings plus the Rust reference IdP front-channel logout chain). Evidence: `evidence/SAML-02/`. Local evidence only; not a conformance certification.
