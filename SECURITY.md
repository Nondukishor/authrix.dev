# Security Policy

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Instead, report vulnerabilities privately using **GitHub Security Advisories** ("Report a vulnerability" under the repository's **Security** tab).

Please include as much of the following information as possible:

- Affected component, endpoint, or protocol flow
- Step-by-step reproduction instructions or a minimal proof of concept
- Potential security impact (for example, cross-tenant data access, token forgery, CSRF, SSRF, or authentication bypass)
- Any suggested mitigation or patch, if known

## Response Process

1. Maintainers aim to acknowledge receipt within **72 hours**.
2. We will investigate, assess severity, and coordinate a fix before public disclosure.
3. Credit will be given to the reporter in release notes/advisories unless you prefer to remain anonymous.

## Security Status & Threat Model

Before deploying this server, review:

- [docs/SECURITY-STATUS.md](docs/SECURITY-STATUS.md) — Current verification scope and known limitations
- [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md) — Security boundaries, mitigations, and residual risks
- [docs/OPERATIONS-RUNBOOK.md](docs/OPERATIONS-RUNBOOK.md) — Production hardening and key-management guidance
