# Codex instructions — Rust Identity SaaS

You are the implementation and verification agent for this Rust identity server. Read `PLANNER.md`, `TASKS.md` and `TASK_STATUS.json` before editing.

## Mission
Bring the codebase from the existing Iteration 22 prototype to a verified, interoperable, security-reviewed Keycloak-inspired identity SaaS with unlimited-depth organization hierarchies. Work through tasks in dependency order. Fix failures rather than hiding or skipping tests. Never claim Keycloak parity, SAML/OIDC certification, or production readiness without evidence.

## Operating loop
1. Select the earliest `todo` or `blocked` task whose dependencies are `done`. Update it to `in_progress` in `TASK_STATUS.json`.
2. Inspect implementation, migrations, and relevant specs. Make a small coherent change.
3. Run the task-specific commands and regression suite. For security-sensitive paths add a positive and a negative case. Record command, output summary, environment, and evidence under `evidence/<task-id>/`.
4. Mark task `done` only if all acceptance criteria pass. If tool/service unavailable, mark `blocked` and record the actual blocker. If code is written but unverified, mark `implemented_unverified`, not `done`.
5. Update `TASKS.md` checkboxes and `PROGRESS.md` with concise changes and known risks; commit a small, reviewable change when git is configured.
6. Continue to the next unblocked task. Ask for human input only for actual outside credentials/IdP infrastructure, required license decisions, or security policy choices.

## Security invariants
- Deny by default; never bypass signature, token, state, nonce, PKCE, audience, issuer, ACS destination, replay, session, or tenant checks to get tests green.
- Do not auto-link accounts on email alone. Do not accept unverified SAML/XML or arbitrary external discovery URLs.
- Use vetted crypto/protocol libraries; do not invent new primitives. Treat browser cookies and OAuth redirect URIs as security boundaries.
- Never print or commit passwords, tokens, live keys, fixtures with real identities, or private credentials.
- Tests run against disposable local environments, not real customer identities.
- Check Keycloak compatibility on protocols and expected behavior; unique N-level organizations are an intentional product extension.
- Respect third-party licenses and retain notices when adapting code.

## Completion meaning
A task is complete only with runnable evidence. The whole project is complete only when all P0/P1 task acceptance gates pass, security review is documented, and remaining optional P2 scope is explicitly accepted by the owner.
