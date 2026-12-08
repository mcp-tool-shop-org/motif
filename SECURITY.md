# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| 1.3.x   | Yes       |
| 1.2.x   | Yes       |
| < 1.2   | No        |

## Reporting a Vulnerability

Please report security vulnerabilities privately via [GitHub Security Advisories](https://github.com/mcp-tool-shop-org/motif/security/advisories/new) or by email at **64996768+mcp-tool-shop@users.noreply.github.com**. Please do not open public issues for security vulnerabilities.

Include:
- Description of the vulnerability
- Steps to reproduce
- Version affected
- Potential impact

### Response Timeline

| Action | Target |
|--------|--------|
| Acknowledge report | 48 hours |
| Assess severity | 7 days |
| Release fix / coordinated disclosure | 90 days |

## Scope

Motif is a **local-only** adaptive soundtrack authoring studio.

- **Data touched:** User-created soundtrack pack files (JSON), audio asset references, project metadata stored in browser local storage
- **Data NOT touched:** No server-side storage, no cloud sync, no file system access beyond browser sandbox
- **No network egress** — all authoring and playback in Studio happens client-side (the optional CLI generation lane in `@motif-studio/sample-lab` only runs when explicitly invoked from a terminal)
- **No secrets handling** — Studio does not read, store, or transmit credentials
- **No telemetry** is collected or sent
- **Permissions required:** None beyond standard browser APIs (Web Audio API)
