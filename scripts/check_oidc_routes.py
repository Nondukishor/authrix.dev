#!/usr/bin/env python3
"""Offline source consistency checks only; not a Rust or OIDC conformance test."""
from pathlib import Path
import re
base = Path(__file__).resolve().parents[1]
main=(base/'backend/crates/identity-api/src/main.rs').read_text()
oidc=(base/'backend/crates/identity-api/src/oidc.rs').read_text()
oauth=(base/'backend/crates/identity-api/src/oauth.rs').read_text()
for endpoint,handler in [('auth','authorize'),('token','token'),('revoke','revoke')]:
    assert f'"/realms/{{realm_id}}/protocol/openid-connect/{endpoint}"' in main
    assert f'"{endpoint if endpoint != "auth" else "authorization"}_endpoint"' in oidc or endpoint == 'revoke'
    assert re.search(rf'pub\(super\)\s+async\s+fn\s+{handler}\s*\(\s*Path\(realm_id\)\s*:\s*Path<Uuid>', oauth)
assert 'q.realm_id' not in oauth
assert 'auth_time' in (base/'backend/migrations/0005_oidc_interop.sql').read_text()
print('OK: OIDC realm-scoped route/source consistency checks')
