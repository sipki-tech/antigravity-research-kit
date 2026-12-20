# Security Policy

## Supported Versions

Security fixes are applied to the latest minor release on `main`:

| Version | Supported |
| --- | --- |
| `0.2.x` | Yes |
| `0.1.x` | No |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately through GitHub Security Advisories:

- https://github.com/sipki-tech/antigravity-research-kit/security/advisories/new

Include:

- A clear description of the issue and affected files, `research-cli` commands, or `research-guard` hook rules.
- Minimal reproduction steps or a proof of concept (for example, SSRF bypass, hook guard bypass, path traversal, or HTML/PDF/Markdown injection).
- Potential security impact and any suggested remediation.

### Response Expectations

- Acknowledgement within **72 hours**.
- Triage and remediation timeline once confirmed, followed by a coordinated fix release.

## Security Model

- Zero external runtime dependencies (Node.js `>= 20` built-ins only).
- **Subagent-scoped `PreToolUse` / `PostToolUse` security guard (`hooks.json` + `scripts/research-guard.mjs`):** tracks spawned `research-scout` and `research-verifier` child `conversationId`s via `PostToolUse(invoke_subagent)` (with fail-open fast pass-through `{}` for main user sessions and unrelated subagents). Enforces that guarded subagents can only run `node "<PLUGIN_ROOT>/scripts/research-cli.mjs" <fetch|resolve|source|audit|list>` (blocking shell chaining, redirection, and arbitrary binaries), write strictly to assigned Markdown note paths, and cannot read local credential/secret files (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`, `.env*`, `~/.gemini/antigravity-cli`, etc.).
- `research-cli` enforces SSRF protection with DNS-pinned `node:http` / `node:https` connections (blocking private/loopback/link-local/reserved IPv4 and 128-bit IPv6 ranges, non-HTTP(S) schemes, embedded credentials, unsafe redirects, and DNS-rebinding TOCTOU windows), TLS SNI verification, explicit `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` support without relaxing synchronous SSRF checks, and strict streaming wire-size, PDF decompression (`10 MB`), and timeout caps.
- No telemetry is collected and no ambient CLI credentials (such as `gh auth token`) are read or transmitted. The only optional credential is an explicit user-provided `GITHUB_TOKEN` / `GH_TOKEN` environment variable for higher GitHub API rate limits (automatically falling back to unauthenticated requests on HTTP `401`, stripped on cross-origin redirects, and never persisted to `_cache/`).
- Extracted web and PDF content is wrapped in explicit `<<<UNTRUSTED_WEB_CONTENT>>>` boundaries and stripped of hidden DOM subtrees (`display:none`, `visibility:hidden`, `opacity:0`, `font-size:0`, `hidden`, `aria-hidden="true"`) as defense-in-depth against indirect prompt injection.
