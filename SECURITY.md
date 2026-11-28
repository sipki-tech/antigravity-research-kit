# Security Policy

## Supported Versions

Security fixes are applied to the latest minor release on `main`:

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately through GitHub Security Advisories:

- https://github.com/sipki-tech/antigravity-research-kit/security/advisories/new

Include:

- A clear description of the issue and affected files or `research-cli` commands.
- Minimal reproduction steps or a proof of concept (for example, SSRF bypass, path traversal, or HTML/Markdown injection).
- Potential security impact and any suggested remediation.

### Response Expectations

- Acknowledgement within **72 hours**.
- Triage and remediation timeline once confirmed, followed by a coordinated fix release.

## Security Model

- Zero external runtime dependencies (Node.js `>= 20` built-ins only).
- `research-cli fetch` enforces SSRF protection (blocking private/loopback/link-local IPv4/IPv6 ranges, non-HTTP(S) schemes, and unsafe redirects) and response size/timeout caps.
- No credentials or telemetry are collected or transmitted.
