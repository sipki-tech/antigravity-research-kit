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
- `research-cli` enforces SSRF protection with DNS-pinned `node:http` / `node:https` connections (blocking private/loopback/link-local/reserved IPv4 and 128-bit IPv6 ranges, non-HTTP(S) schemes, embedded credentials, unsafe redirects, and DNS-rebinding TOCTOU windows), TLS SNI verification, and strict streaming byte/wire-size/timeout caps.
- No telemetry is collected and no ambient CLI credentials (such as `gh auth token`) are read or transmitted. The only optional credential is an explicit user-provided `GITHUB_TOKEN` / `GH_TOKEN` environment variable for higher GitHub API rate limits (automatically falling back to unauthenticated requests on HTTP `401` and stripped on cross-origin redirects).
- Extracted web content is wrapped in explicit `<<<UNTRUSTED_WEB_CONTENT>>>` boundaries and stripped of hidden DOM subtrees (`display:none`, `visibility:hidden`, `opacity:0`, `font-size:0`, `hidden`, `aria-hidden="true"`) as defense-in-depth against indirect prompt injection.
