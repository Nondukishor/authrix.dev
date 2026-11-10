#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

BROWSER_ORIGIN=${BROWSER_ORIGIN:-http://localhost:3000}
WEBAUTHN_ORIGIN=${WEBAUTHN_ORIGIN:-$BROWSER_ORIGIN}
WEBAUTHN_RP_ID=${WEBAUTHN_RP_ID:-localhost}
export BROWSER_ORIGIN WEBAUTHN_ORIGIN WEBAUTHN_RP_ID

docker compose up --detach --build --wait postgres identity-saas dashboard landing
printf 'Identity UI is ready at %s (OIDC issuer: %s)\n' "$BROWSER_ORIGIN" "${OIDC_ISSUER_BASE:-configured in .env}"
