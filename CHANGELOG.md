# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[SemVer](https://semver.org/).

## [0.3.0] — 2026-12-24

Integrated Google `research-visuals` subtractive visualization pipeline —
HTML/SVG 2x Retina charts and diagrams, Gemini Nano Banana 3 illustrations,
transparent RGBA cutaways, and maps, vision-audited figure embedding,
self-contained base64 HTML report export, and visual-asset citation auditing.

### Added

- **New skill `research-visuals` (`skills/research-visuals/SKILL.md`,
  `references/visual-craft.md`, `references/nano-banana-3.md`):**
  standalone `/research-visuals` Coordinator skill and complete subtractive
  craft + Nano Banana 3 routing references (native Markdown tables, 6 modality
  routes, flat `#FFFFFF` ground, `#111111`/`#575B5F`/`#D8DCE0` tokens, single
  focal accent, report-language label parity, and 10-point `read_file` vision
  QA checklist).
- **New guarded isolated subagent `research-visualizer`
  (`agents/research-visualizer.md`, `scripts/lib/guard.mjs`):**
  isolated native subagent (`model: inherit`, `inheritMcp: false`,
  `tools: [read_file, write_file, edit_file, run_command, generate_image]`)
  deterministically contained by `PreToolUse` `research-guard` to
  `render-html`, `nb3`, `export-html`, `copy-visual`, and `audit` subcommands
  and strictly assigned report + `reports/visuals/<visualSlug>/` write scope.
- **Zero-dependency visuals engine (`scripts/lib/visuals.mjs`,
  `research-cli.mjs`, `fetch.mjs`, `dossier.mjs`):**
  - `research-cli render-html`: validates standalone HTML/CSS/SVG strictly
    offline (blocking external network URLs, `<iframe>`, network JS APIs, and
    `../` escapes) and renders 2x Retina PNGs via cross-platform auto-discovered
    headless Chrome/Chromium/Edge/Brave with an isolated temporary profile.
  - `research-cli nb3`: zero-dependency pure-Node client for
    `gemini-nano-banana-3` on the Interactions API (`Api-Revision: 2026-05-20`,
    supporting `generate`, `transparent`, `svg`, `restyle`, `upscale`,
    `--mask`, `--previous-interaction-id`, corporate `HTTPS_PROXY` via POST
    body support in `fetch.mjs`, and bounded retries), with automatic fallback
    to authenticated `gemini-api` CLI when `GEMINI_API_KEY` is unset.
  - `research-cli copy-visual`: validates binary raster magic bytes
    (`PNG`/`JPEG`/`WEBP`/`GIF`) and atomically copies `generate_image` outputs
    into `reports/visuals/<visualSlug>/`.
  - `research-cli export-html`: converts `reports/<title>.md` into a
    self-contained, XSS-safe, print-ready, base64-inlined `reports/<title>.html`
    with `<figure>` + `*Sources:*` `<figcaption>` pairing and path-traversal
    protection.
  - Unicode-safe `slugifyVisualDir()` and `visualsDir` / `visualsRelDir` /
    `htmlReportPath` fields returned by `research-cli init` (plus
    `hasHtmlReport` in `list`).
- **Visual asset integrity checks (`scripts/lib/audit.mjs`):**
  `research-cli audit` now verifies every local `![alt](visuals/...)` image
  exists, is non-empty, and stays inside `reports/` (`missing_visual_asset`),
  plus catches placeholder, unsafe-scheme, or grounding-redirect image sources.

### Changed

- **Coordinator skills (`deep-research`, `research-compare`):** added `visuals`
  mode (`off` for `quick`/text-only, `auto` default for `standard`/`deep`/
  `hybrid`, `on` when requested), invoking `research-visualizer` between
  `research-writer` and the mandatory `research-cli audit` gate and re-exporting
  HTML if audit fixes modify the report.
- **CI (`.github/workflows/ci.yml`):** bumped `antigravity-meta-plugin-kit`
  checkout pin from `v0.7.1` to `v0.8.0`.
- **Docs & metadata:** updated `README.md`, `README.ru.md` (1:1 heading parity),
  `plugins/antigravity-research-kit/README.md`, `SECURITY.md`, `plugin.json`,
  and `test/manifest.test.mjs` (`4 skills, 4 agents, 1 hook`).

### Fixed

- Reworded placeholder rule in `agents/research-writer.md` to clear
  `antigravity-meta-plugin-kit v0.8.0` `ship --strict` placeholder scanner with
  zero warnings.

### Backlog

- Optional headless browser fallback integration for `js_rendered_spa` pages
  when `chrome-devtools` MCP is explicitly enabled by the user.
- Optional direct PDF export subcommand via headless Chromium `--print-to-pdf`
  on top of `reports/<title>.html`.

## [0.2.0] — 2026-12-20

Deterministic subagent security containment, pure-Node PDF & corporate proxy
fetching, shared within-dossier caching, stricter citation auditing, and
bilingual EN/RU documentation parity.

### Added

- **Subagent-scoped `PreToolUse` / `PostToolUse` security guard (`hooks.json`,
  `scripts/research-guard.mjs`, `scripts/lib/guard.mjs`):**
  - `PostToolUse(invoke_subagent)` registers each spawned `research-scout` and
    `research-verifier` child `conversationId` and its Coordinator-assigned
    Markdown output scope into per-session atomic state files (`0600`, 24h TTL).
  - `PreToolUse` returns `{}` immediately (`< 1 ms`, zero file I/O) on main
    sessions (`conversationId === rootConversationId`) and non-research
    subagents, while deterministically restricting guarded scouts/verifiers to:
    `run_command` strictly invoking `node "<PLUGIN_ROOT>/scripts/research-cli.mjs"
    <fetch|resolve|source|audit|list>` (blocking shell chaining, redirection,
    and arbitrary commands), `write_file`/`edit_file` strictly within assigned
    Markdown note paths, and `read_file` blocked on local secret/credential
    paths (`~/.ssh`, `~/.aws`, `.env*`, `~/.gemini/antigravity-cli`, etc.).
- **Zero-dependency PDF text extraction (`scripts/lib/pdf.mjs`, `fetch.mjs`):**
  pure Node.js (`node:zlib`) parser supporting uncompressed and `/FlateDecode`
  streams (with `10 MB` decompression cap), `/ToUnicode` CMaps, `BT..ET`
  (`Tj`/`TJ`/`'`/`"`) operators, WinAnsi/UTF-16BE decoding, and PDF metadata
  (`/Title`, `/Author`, `/CreationDate`); returns honest `pdf_encrypted` /
  `pdf_no_extractable_text` diagnostics for encrypted or scanned PDFs.
- **Corporate HTTP/HTTPS proxy support (`scripts/lib/fetch.mjs`):** honors
  `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` (`CONNECT` TLS tunnel with SNI
  for `https:`, absolute-URI forwarding for `http:`, optional `Proxy-Authorization`)
  while preserving synchronous SSRF checks and wire/decompression caps.
- **JS-rendered SPA detection (`scripts/lib/html.mjs`):** flags empty HTTP 200
  client-side SPA shells (`id="root"`, `__next`, `__nuxt`, `<noscript>`) as
  `reason: "js_rendered_spa"` so scouts pivot immediately to `search_web` or
  primary APIs.
- **Concurrency-safe within-dossier cache (`scripts/lib/cache.mjs`,
  `dossier.mjs`, `research-cli.mjs`):** `init` returns `cacheDir`
  (`<notesDir>/_cache`), shared across parallel `research-scout` runs via
  `--cache-dir` / `RESEARCH_CACHE_DIR` / `--no-cache` / `--cache-ttl` (atomic
  `tmp` + `renameSync` writes, 6h default TTL, zero credentials cached;
  bypassed by `audit --check-urls`).
- **Per-host liveness breakdown (`scripts/lib/audit.mjs`, `research-cli.mjs`):**
  `audit --check-urls` emits sorted `hostSummary` (`host`, `total`, `ok`,
  `blocked`, `transient`, `dead`) and `stats.uniqueHosts`.
- **Russian documentation mirror (`README.ru.md`)** in strict section-for-section
  lockstep with `README.md`, enforced by automated heading/link parity checks in
  `test/manifest.test.mjs`.

### Changed

- **`audit` `zero_citations` strictness (`scripts/lib/audit.mjs`, `research-cli.mjs`):**
  reports with zero external HTTP(S) citations now fail `audit` (`ok: false`,
  error code `zero_citations`) by default; pass `--allow-zero-citations` to
  downgrade to a warning.
- **`resolve --json` output consistency (`scripts/research-cli.mjs`):** now
  always returns a JSON array `[{...}]` (even for a single URL), removing the
  polymorphic object-vs-array output quirk from `v0.1.x`.
- **Skills, subagents, & docs:** updated `deep-research`, `research-compare`,
  `research-verify`, `research-scout`, `research-verifier`, `README.md`,
  `plugins/antigravity-research-kit/README.md`, and `SECURITY.md` for `v0.2.0`.

### Backlog

- Bump `.github/workflows/ci.yml` `antigravity-meta-plugin-kit` checkout pin
  from `v0.7.1` to `v0.8.0` once `meta-plugin-kit v0.8.0` is tagged.
- Optional headless browser fallback integration for `js_rendered_spa` pages
  when `chrome-devtools` MCP is explicitly enabled by the user.

## [0.1.2] — 2026-12-19

Urgent reliability, security, and parser hotfix for `v0.1.1` across SSRF
transport, host-throttled URL auditing, source collectors, and subagent prompt
hardening.

### Fixed

- **Premature silent exit in `runHostThrottledPool` (`scripts/lib/audit.mjs`):**
  removed `timer.unref?.()` on the per-host delay timer so Node.js no longer
  exits with status `0` and empty stdout when all active requests complete
  faster than `hostDelayMs` while same-host URLs remain queued.
- **DNS-rebinding TOCTOU SSRF guard (`scripts/lib/fetch.mjs`, `ssrf.mjs`):**
  replaced unpinned `globalThis.fetch` default with a zero-dependency
  `node:http`/`node:https` transport (`pinnedHttpFetch` + `createPinnedLookup`)
  that connects exclusively to the validated IP addresses returned by
  `assertSafeUrl`, preserves TLS SNI (`servername`), handles `gzip`/`deflate`/`br`
  with wire/output byte caps, and blocks additional reserved IP ranges
  (`192.88.99.0/24`, `3fff::/20`, `2001:10::/28`, `2001:20::/28`).
- **Deterministic network/TLS error classification (`scripts/lib/fetch.mjs`):**
  stopped matching `fetch failed` unconditionally as transient so `ECONNREFUSED`
  and expired/invalid TLS certificates fail immediately as `dead_link` instead
  of retrying and downgrading to `url_check_transient`; preserved `err.cause?.code`
  and `err.cause?.message` via `formatNetworkError()`.
- **Redirect, canonical URL, charset, and header fixes (`scripts/lib/fetch.mjs`):**
  marked stuck Google grounding redirects and headerless `3xx` responses as
  `ok: false`; validated `<link rel="canonical">` against private/grounding/credential
  URLs; respected `Content-Type` `charset=` via `TextDecoder`; fixed
  case-insensitive header overrides; synced `DEFAULT_USER_AGENT` directly from
  `plugin.json`.
- **Markdown citation parser & symlink safety (`scripts/lib/audit.mjs`):**
  stopped `(url)` parsing on newlines so unclosed parens cannot swallow
  following paragraphs; implemented CommonMark multi-backtick inline code span
  stripping and matching fence lengths; excluded `|` and unbalanced `}` from
  bare URLs; flagged `javascript:`/`data:`/`vbscript:` (`unsafe_link_scheme`)
  and scheme typos/`www.` (`malformed_url`); fixed case-insensitive `HTTP://`;
  warned on `--prior` without `--notes`; guarded `collectMarkdownFiles` against
  symlink loops.
- **HTML converter & metadata extractor (`scripts/lib/html.mjs`):** preserved
  `<pre>` indentation by restoring `<pre>` blocks after whitespace cleanup with
  per-call random sentinel tokens (preventing `@@TOKEN_0@@` collisions);
  ignored HTML comments and `<svg>`/`<template>` when extracting `<title>`;
  accepted JSON-LD `; charset=...` parameters; validated calendar dates in
  `normalizeDateString()`; stripped visually hidden DOM subtrees
  (`display:none`, `visibility:hidden`, `opacity:0`, `font-size:0`, `hidden`,
  `aria-hidden="true"`).
- **Primary-source collectors (`scripts/lib/sources.mjs`):**
  - Removed silent `gh auth token` invocation (uses explicit
    `GITHUB_TOKEN`/`GH_TOKEN` only, retries unauthenticated on HTTP `401`,
    fetches `per_page=30` issues before PR filtering, and surfaces partial
    `/releases`/`/issues` failures in `warnings[]`).
  - Upgraded arXiv `absUrl`/`pdfUrl` from `http://` to `https://`, detected
    HTTP-200 arXiv error entries, validated `--sort`, and preserved `AND`/`OR`/
    `ANDNOT` operators in `buildArxivSearchQuery()`.
  - Fixed entity-encoded HTML leakage in RSS/Atom summaries, empty Atom `<feed>`
    format detection, `javascript:` URL filtering, and npm packument failure
    warnings.
- **CLI & skill/subagent hardening (`scripts/research-cli.mjs`, `skills/*/SKILL.md`,
  `agents/*.md`):** wrapped `fetch` text in `<<<UNTRUSTED_WEB_CONTENT>>>`
  boundaries and added explicit indirect prompt-injection guardrails to
  `research-scout` and `research-verifier`; switched `<CLI>` fallback from
  quoted `"~/.gemini/..."` to `$HOME/.gemini/...` and absolute `<PLUGIN_ROOT>`
  references; added non-interactive `agy 1.6.0` fallbacks for `ask_question` /
  `update_steps`; added host-throttling to `resolve`, strict integer CLI
  validation, and Windows case-insensitive `isMainModule`; synced `README.md`,
  `SECURITY.md`, scorecard `Transient` counts, and pinned CI `meta-kit` checkout
  to `v0.7.1`.

### Backlog

- Optional within-dossier HTTP/DNS cache across parallel `research-scout` runs.
- Russian documentation mirror (`README.ru.md`) in strict EN/RU lockstep.
- Optional `--check-urls` summary grouped by host for very large (`200+` URL)
  audits.

## [0.1.1] — 2026-12-18

Production hardening from 9 real multi-agent research runs (`140–285` citations
per report) and `agy 1.6.0` compatibility.

### Fixed

- **Markdown link parser in `scripts/lib/audit.mjs`:** masked already-parsed
  inline `[label](url)`, image `![alt](src)`, reference `[id]: url`, and
  `<url>` autolink spans before running bare-URL extraction, and added iterative
  trailing emphasis/wrapper stripping (`*_~»"'`) so links wrapped in bold or
  italic (`**([Source](https://...))**`, `*([#259](https://...))*`) no longer
  emit phantom `https://...)**` URLs.
- **Live URL check burst failures (`scripts/lib/fetch.mjs`, `audit.mjs`,
  `research-cli.mjs`):**
  - Replaced unthrottled `runPool` with `runHostThrottledPool` (default
    `concurrency=5`, `perHostConcurrency=2`, `hostDelayMs=150`) to prevent
    `HTTP 503` storms on GitHub-heavy technical reports while interleaving
    distinct hosts.
  - Added bounded retries (`retries=2`, capped `Retry-After` / exponential
    backoff) in `resolveUrl()` for transient HTTP (`429`, `502`, `503`, `504`)
    and network/timeout errors while keeping deterministic `404`/`410`/`ENOTFOUND`/SSRF
    failures unretried and hard-failing as `dead_link`.
  - Classified exhausted transient `502`/`503`/`504` and network timeouts as
    explicit `url_check_transient` warnings (`stats.liveTransient`, failing
    `--strict`) instead of false `dead_link` errors.
  - Exposed `--concurrency`, `--per-host`, `--retries`, and `--host-delay` CLI
    flags on `research-cli audit`.
- **`agy 1.6.0` manifest test (`test/manifest.test.mjs`):** validated expected
  component counts while allowing zero-count keys added by newer `agy` versions
  (such as `themes: 0`), plus asserted `plugin.json` / `package.json` version
  sync.

### Changed

- **Coordinator & subagent prompt hardening:**
  - `skills/deep-research/SKILL.md`: explicitly forbids dropping `--check-urls`
    on re-audit rounds.
  - `agents/research-scout.md` & `agents/research-verifier.md`: reserve 1 call
    inside the 15/10 hard cap for `write_file`.
  - `agents/research-writer.md`: explicitly forbids normalizing GitHub branch
    names (`/blob/master/` vs `/blob/main/`) or guessing release tags.
- **CI (`.github/workflows/ci.yml`):** upgraded offline check to
  `meta-kit.mjs ship --strict --skip-agy .`.

### Backlog

- Optional within-dossier HTTP/DNS cache across parallel `research-scout` runs.
- Russian documentation mirror (`README.ru.md`) in strict EN/RU lockstep.
- Optional `--check-urls` summary grouped by host for very large (`200+` URL)
  audits.

## [0.1.0] — 2026-11-27

Initial public release of `antigravity-research-kit`: Coordinator skills
(`deep-research`, `research-compare`, `research-verify`), 3 isolated native
subagents (`research-scout`, `research-verifier`, `research-writer`), and
zero-dependency Node 20+ CLI (`research-cli.mjs`) with SSRF-safe fetching,
6 zero-key primary-source collectors, non-destructive Unicode dossiers, and
deterministic citation auditing.
