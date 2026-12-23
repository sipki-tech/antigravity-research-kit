<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.svg" />
    <img src="docs/assets/banner-dark.svg" alt="antigravity-research-kit — Evidence-First Multi-Agent Deep Research for Google Antigravity" width="100%" />
  </picture>
</p>

<p align="center">
  <a href="https://antigravity.google"><img alt="Google Antigravity 1.5.18+" src="https://img.shields.io/badge/Google%20Antigravity-agy%201.5.18%2B-4285F4?style=flat-square&logo=google&logoColor=white" /></a>
  <img alt="Surfaces: CLI · App · IDE · Cloud" src="https://img.shields.io/badge/Surfaces-CLI%20%C2%B7%20App%20%C2%B7%20IDE%20%C2%B7%20Cloud-6366F1?style=flat-square" />
  <a href="https://github.com/sipki-tech/antigravity-research-kit/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/sipki-tech/antigravity-research-kit/ci.yml?style=flat-square&label=CI" /></a>
  <img alt="Node.js 20+" src="https://img.shields.io/badge/Node-%3E%3D20-339933?style=flat-square&logo=nodedotjs&logoColor=white" />
  <img alt="0 dependencies" src="https://img.shields.io/badge/dependencies-0-0EA5E9?style=flat-square" />
  <img alt="0 API keys required" src="https://img.shields.io/badge/API%20keys-0%20required-10B981?style=flat-square" />
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-475569?style=flat-square" /></a>
</p>

<p align="center">
  <strong>Evidence-first multi-agent deep research for Google Antigravity.</strong><br />
  Replaces prompt-only research skills with isolated native subagents, an adversarial Red-Team verifier, a scoped <code>PreToolUse</code> security guard, editorial synthesis, subtractive HTML/SVG + Nano Banana 3 visuals, and a zero-dependency citation CLI.<br />
  <sub><strong>English</strong> · <a href="README.ru.md">Русский</a></sub>
</p>

---

## Why `antigravity-research-kit`

Generic "deep research" prompts break down in real Google Antigravity sessions for three concrete reasons:

1. **Antigravity has no built-in `WebFetch` tool, and `search_web` emits Google grounding redirects** (`vertexaisearch.cloud.google.com/grounding-api-redirect/...`) — causing naive agents to summarize thin snippets and leak unreadable redirect URLs into final reports.
2. **Single-agent search suffers from context rot and confirmation bias** — dozens of raw search results crowd the main window, silently dropping contradictions, stale release dates, and vendor-benchmark caveats.
3. **Citations go unchecked** — writers invent or subtly mangle URLs, leave dead links behind, and mix verified primary facts with speculation.

`antigravity-research-kit` fixes all three with a **clean Coordinator + 4 isolated native subagents** backed by a **zero-dependency Node 20+ CLI (`research-cli.mjs`)** and a **subagent-scoped `PreToolUse` security guard (`research-guard.mjs`)** — with **zero API keys required**, **zero main-session intrusion**, **zero always-on rules**, and **zero MCP subprocesses**.

```mermaid
flowchart TD
  User["/deep-research · /research-compare · /research-verify · /research-visuals"] --> Coord["Coordinator Skill\nask_question · update_steps · parallel invoke_subagent\n(never searches or writes prose directly)"]
  Coord --> Init["research-cli init\nNon-destructive Unicode dossier + shared _cache/ + visuals/"]
  Init --> Scouts["Parallel research-scout (1..6)\nsearch_web + research-cli fetch (HTML/PDF) / source + _cache\nPreToolUse research-guard · 10-15 call budget · T1/T2/T3 tiers"]
  Coord -. "Internal MCP docs\n(only if requested)" .-> Internal["Built-in self (1 angle)"]
  Coord -. "Optional hybrid\n(if gemini-api configured)" .-> Gemini["gemini-api\nmanaged Deep Research"]
  Scouts --> Notes["research_notes/<title>/*.md\nTakeaway · Cited Findings · Inferences · Gaps"]
  Notes --> Verifier["research-verifier (deep & /research-verify)\nRed-Team counter-evidence + audit --check-urls\n-> _verification.md"]
  Notes --> Writer["research-writer (policy: off · offline)\nBLUF · numeric signpost headers · hard citation drop-rule"]
  Verifier --> Writer
  Writer --> Visualizer["research-visualizer (auto / on & /research-visuals)\nHTML/SVG 2x + Nano Banana 3 · read_file vision QA · export-html\nPreToolUse research-guard · -> visuals/<slug>/*.png + report.html"]
  Visualizer --> Audit["research-cli audit --notes --check-urls\n0 grounding redirects · 0 fabricated URLs · 0 missing visuals · 0 dead links"]
  Audit --> Deliver["Deliver reports/<title>.md + reports/<title>.html + 3-5 sentence summary"]
```

---

## Quickstart (30 seconds)

### 1. Install natively in Google Antigravity

```bash
agy plugin install https://github.com/sipki-tech/antigravity-research-kit
```

Verify the install:

```bash
agy plugin list
# antigravity-research-kit (enabled, 0.3.0) — 4 skills, 4 agents, 1 hook
```

Optional shell helpers (add to `~/.zshrc` or `~/.bashrc`):

```bash
# Run the bundled zero-dep CLI from any folder
alias research-cli='node "$HOME/.gemini/config/plugins/antigravity-research-kit/scripts/research-cli.mjs"'

# Optional: store all research_notes/ and reports/ in one central vault instead of cwd
export DEEP_RESEARCH_DIR="$HOME/Research"
```

### 2. Run a research pipeline in any Antigravity session

```text
/deep-research Analyze WebAssembly component-model adoption in production (2025-2026)

/research-compare Compare Valkey, Dragonfly, and Redis for a high-throughput caching tier and write an ADR

/research-verify reports/my-report.md

/research-visuals reports/my-report.md
```

### 3. Surface compatibility

| Surface | Support | Notes |
|---|---|---|
| **Antigravity CLI (`agy 1.5.18+`)** | Native | Global `~/.gemini/config/plugins/antigravity-research-kit/` |
| **Antigravity App (2.0)** & **IDE** | Native | Auto-synced with CLI; displays `logo.svg`, README, and 3 clickable starter chips |
| **Remote Control (`antigravity.google.com`)** | Native | Drives your local workstation/server install from any desktop or mobile browser |
| **Cloud Remote Agents (`agy --remote-agent`)** | Workspace | Copy `plugins/antigravity-research-kit/` into `.agents/plugins/antigravity-research-kit/` in a connected GitHub repo — zero `npm install` needed |
| **Corporate Proxy (`HTTP_PROXY`/`HTTPS_PROXY`)** | Native | Honors `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` (`CONNECT` TLS tunnel with SNI) while preserving SSRF checks |
| **Terminal Sandbox mode** | Graceful | If outbound HTTP from shell is blocked, scouts automatically fall back to `search_web` and log the fetch restriction under `Gaps` |

---

## Skills & Subagents

### Skills (`skills/`)

| Skill | Invocation | What it does |
|---|---|---|
| **`deep-research`** | Auto + `/deep-research` | Clean Coordinator: clarifies only material ambiguities (`ask_question`), tracks incremental dossier history (`research-cli list/init` + shared `_cache/`), decomposes MECE (`1 / 3 / 4 / 5 / 6+`), launches parallel `research-scout`s, enforces max **1** gap-closing round, triggers `research-verifier` (`deep`/`hybrid`) + `research-writer` + optional `research-visualizer`, and gates delivery on `research-cli audit --notes --check-urls`. |
| **`research-compare`** | Auto + `/research-compare` | Technical due diligence & architecture comparison preset (`comparison-adr` profile): mandates hard primary metrics via `research-cli source github/npm/pypi/hn`, researches production pitfalls & postmortems, outputs a weighted **Decision Matrix** + copy-ready **ADR**, and optionally adds benchmark/topology visuals. |
| **`research-verify`** | Auto + `/research-verify` | Standalone truth & link audit for **any existing report** (yours, Gemini Deep Research, ChatGPT, RFC): runs `research-cli audit --check-urls` + Red-Team `research-verifier` and delivers a tagged Trust & Citation Scorecard without editing the file unless asked. |
| **`research-visuals`** | Auto + `/research-visuals` | Standalone subtractive visualization skill for **any verified report**: routes charts/timelines/flows to standalone HTML/SVG 2x PNGs and cutaways/diagrams/maps to Gemini Nano Banana 3 (with automatic built-in `generate_image` and pure HTML/SVG fallbacks), audits every PNG via `read_file`, embeds verified figures + `*Sources:*` captions, and exports a base64-inlined `reports/<title>.html`. |

### Isolated Native Subagents (`agents/`)

All four subagents follow strict `agy 1.5.18+` contracts: `subagent: true`, `mainAgent: false`, `model: inherit` (never downgrading Neon/Carbon/Claude sessions), `inheritMcp: false` (zero MCP context bloat), and explicit native `tools:` lists.

| Subagent | `commandExecutionPolicy` | Native `tools:` | Role & Discipline |
|---|---|---|---|
| **`research-scout`** | `auto` *(guarded by `PreToolUse`)* | `search_web`, `run_command`, `read_file`, `write_file` | Covers ONE narrow MECE angle (10–15 tool-call cap). Unwraps grounding redirects and reads full HTML/PDF pages via `research-cli fetch/source` with shared `_cache/`. Writes strict `Takeaway / Cited Findings / Inferences / Gaps` notes with `[T1]/[T2]/[T3]` tiers and explicit `YYYY-MM-DD` dates. |
| **`research-verifier`** | `auto` *(guarded by `PreToolUse`)* | `search_web`, `run_command`, `read_file`, `write_file` | Adversarial Red-Team fact-checker (6–10 call cap). Reuses or runs `research-cli audit --check-urls`, hunts counter-evidence, deprecations, and benchmark flaws, and writes `_verification.md` tagging claims `[VERIFIED]`, `[DISPUTED]`, `[STALE]`, `[UNVERIFIED]`, `[DEAD_LINK]`. |
| **`research-writer`** | `off` *(offline, 0 shell)* | `read_file`, `write_file`, `edit_file` | Pure offline editor synthesizing notes + `_verification.md` (+ optional prior research where newer notes win). Applies editorial craft (active ~6-word title, dense BLUF, numeric signpost headers, steelmanning, hard drop-rule for uncited major claims) across 4 profiles. |
| **`research-visualizer`** | `auto` *(guarded by `PreToolUse`)* | `read_file`, `write_file`, `edit_file`, `run_command`, `generate_image` | Subtractive visual designer (8–20 call cap, zero web access). Turns verified reports/notes into 0–4 non-redundant visual families via HTML/SVG 2x (`render-html`) and Nano Banana 3 (`nb3` / `generate_image` + `copy-visual`), inspects every PNG with `read_file`, embeds verified figures, and exports self-contained `reports/<title>.html` (`export-html`). |

---

## Depth Modes & Report Profiles

| Depth | Pipeline | Best for |
|---|---|---|
| **`quick`** | 1–2 `research-scout` → `research-writer` → `audit --check-urls` | Focused factual lookups with verified citations |
| **`standard`** *(default)* | 3–4 parallel `research-scout` → (max 1 gap round) → `research-writer` → `audit --check-urls` | Everyday deep research, market briefs, literature reviews |
| **`deep`** | 4–6 parallel `research-scout` → (max 1 gap round) → **`research-verifier`** → `research-writer` → `audit --check-urls` | High-stakes architecture bets, due diligence, disputed topics |
| **`hybrid`** *(optional)* | Local primary-source scouts + `gemini-api` managed Deep Research in parallel → `research-verifier` → `research-writer` → `audit --check-urls` | Maximum web breadth cross-checked against hard primary APIs |

**Profiles (`skills/deep-research/references/profiles.md`):** `narrative` (default essay prose) · `comparison-adr` (metrics table + Decision Matrix + ADR) · `market-brief` · `strategic-decision`.

---

## Bundled Zero-Dependency CLI (`research-cli.mjs`)

Pure Node.js `>= 20` (`node:http`, `node:https`, `node:tls`, `node:zlib`, `node:dns/promises`, `node:crypto`, `node:util`, zero `node_modules`).

| Subcommand | What it does |
|---|---|
| `init <title> [--dir <path>] [--json]` | Creates non-destructive Unicode `research_notes/<title>/` (with shared `cacheDir = research_notes/<title>/_cache`) & `reports/`, returns `visualsDir` / `visualsRelDir` / `htmlReportPath`, and lists prior dossiers |
| `list [--dir <path>] [--json]` | Lists existing research dossiers, Markdown reports, and exported HTML reports for incremental follow-ups |
| `resolve <url...> [--cache-dir <dir>] [--no-cache] [--json]` | Host-throttled Google grounding redirect unwrapper (`HEAD` → `Range` → plain `GET` fallback). `--json` always returns an array `[{...}]` |
| `fetch <url> [--max-chars 12000] [--cache-dir <dir>] [--no-cache] [--json]` | SSRF-safe HTML, Markdown, and pure-Node PDF text fetcher with `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` support, `<title>`, canonical URL, `<meta>` / JSON-LD / PDF dates, and honest `js_rendered_spa` / paywall / anti-bot / `pdf_encrypted` detection |
| `source github <owner/repo \| --search q>` | Repo health, latest 5 releases, top open issues (public API by default; optionally uses explicit `GITHUB_TOKEN`/`GH_TOKEN` with `401` anonymous fallback; never reads `gh auth token`; supports `--cache-dir`) |
| `source arxiv <query> [--limit 8] [--sort relevance\|submitted]` | `AND`-tokenized arXiv Atom API search returning `https://` abs/PDF URLs, authors, dates, and abstracts (supports `--cache-dir`) |
| `source hn <query> [--limit 10] [--after YYYY-MM-DD]` | Hacker News Algolia story search with exact timestamps, points, and comment counts (supports `--cache-dir`) |
| `source npm <pkg>` / `source pypi <pkg>` | Lightweight `/latest` npm + weekly downloads (works on giant packuments like `typescript` and scoped `@types/node`) and PyPI registry metadata (supports `--cache-dir`) |
| `source rss <feed-url> [--limit 10]` | SSRF-safe RSS 2.0 & Atom parser with CDATA unwrapping, HTML entity decoding, and URL scheme filtering (supports `--cache-dir`) |
| `render-html <input.html> --out <output.png> [--width 960] [--height 640] [--scale 2] [--json]` | Validates standalone offline HTML/CSS/SVG (blocking external URLs, `<iframe>`, network JS, and `../` escapes) and renders 2x Retina PNG via auto-discovered headless Chrome/Chromium/Edge/Brave with an isolated temp profile |
| `nb3 <generate\|transparent\|svg\|restyle\|upscale> --out <path> [--prompt ...] [--input ...] [--mask ...] [--ratio 3:2] [--size 2K] [--thinking high] [--previous-interaction-id ...] [--json]` | Pure-Node Gemini Nano Banana 3 client (`Interactions API 2026-05-20`, proxy-aware, 3x retry) with automatic `gemini-api` CLI fallback when `GEMINI_API_KEY` is unset (zero-key Antigravity `generate_image` + HTML/SVG fallbacks stay built in) |
| `copy-visual <srcImg> --out <destImg> [--json]` | Verifies binary raster magic bytes (`PNG`/`JPEG`/`WEBP`/`GIF`) and atomically copies generated rasters into `reports/visuals/<visualSlug>/` |
| `export-html <report.md> [--out <report.html>] [--json]` | Converts `reports/<title>.md` into a self-contained, XSS-safe, print-ready, base64-inlined `reports/<title>.html` (pairing `![alt](src)` + `*Sources:*` into semantic `<figure>/<figcaption>`) |
| `audit <report.md> [--notes <dir>]... [--prior <path>]... [--check-urls] [--allow-zero-citations] [--strict] [--json]` | Deterministic citation & visual-asset gate across inline, reference-style, autolink, bare URLs, and Markdown images: fails on grounding redirects, uncited reports (`zero_citations`), fabricated URLs absent from notes, missing/empty/escaping local visuals (`missing_visual_asset`), placeholders, unsafe schemes, and dead `404`/TLS/DNS links; emits per-host `hostSummary` |

<details>
<summary><strong>Sample live <code>research-cli audit --notes --check-urls --strict</code> output (real <code>deep</code> + <code>comparison-adr</code> run)</strong></summary>

```json
{
  "ok": true,
  "stats": {
    "totalLinks": 140,
    "uniqueExternalUrls": 76,
    "groundingRedirects": 0,
    "malformedLinks": 0,
    "unresolvedMarkers": 0,
    "noteFilesChecked": 4,
    "uncitedInNotes": 0,
    "liveChecked": 76,
    "liveOk": 76,
    "liveBlocked": 0,
    "liveTransient": 0,
    "liveDead": 0,
    "uniqueHosts": 18,
    "errorCount": 0,
    "warningCount": 0
  },
  "errors": [],
  "warnings": [],
  "hostSummary": [
    { "host": "github.com", "total": 24, "ok": 24, "blocked": 0, "transient": 0, "dead": 0 }
  ]
}
```

</details>

<details>
<summary><strong>Repository layout</strong></summary>

```text
antigravity-research-kit/
├── README.md                           # English documentation (lockstep with README.ru.md)
├── README.ru.md                        # Russian documentation mirror
├── SECURITY.md                         # Security model & reporting policy
├── CHANGELOG.md                        # Keep-a-Changelog release history
├── docs/assets/
│   ├── banner-dark.svg
│   └── banner-light.svg
├── plugins/antigravity-research-kit/
│   ├── plugin.json                     # strict flat JSON manifest (agy 1.5.18+)
│   ├── hooks.json                      # subagent-scoped PreToolUse / PostToolUse guard
│   ├── README.md                       # Marketplace detail card
│   ├── assets/logo.svg                 # 256×256 icon with ~10% safe padding
│   ├── agents/
│   │   ├── research-scout.md           # parallel angle worker (policy: auto, guarded)
│   │   ├── research-verifier.md        # Red-Team fact-checker (policy: auto, guarded)
│   │   ├── research-writer.md          # offline editorial writer (policy: off)
│   │   └── research-visualizer.md      # subtractive HTML/SVG + NB3 designer (policy: auto, guarded)
│   ├── skills/
│   │   ├── deep-research/
│   │   │   ├── SKILL.md                # Coordinator runbook
│   │   │   └── references/profiles.md  # 4 report profiles
│   │   ├── research-compare/SKILL.md   # Tech DD + ADR preset
│   │   ├── research-verify/SKILL.md    # Standalone report audit
│   │   └── research-visuals/
│   │       ├── SKILL.md                # Standalone visual report Coordinator
│   │       └── references/
│   │           ├── visual-craft.md     # Subtractive craft & 10-point QA guide
│   │           └── nano-banana-3.md    # Nano Banana 3 4-tier invocation guide
│   └── scripts/
│       ├── research-cli.mjs            # executable zero-dep router
│       ├── research-guard.mjs          # fail-open PreToolUse / PostToolUse hook entrypoint
│       └── lib/
│           ├── guard.mjs               # subagent-scoped command/write/read policy engine
│           ├── ssrf.mjs                # IPv4 + 128-bit IPv6 guard, URL normalizer
│           ├── html.mjs                # metadata, JSON-LD dates, SPA check, HTML->Markdown
│           ├── pdf.mjs                 # zero-dep FlateDecode/CMap PDF text extractor
│           ├── fetch.mjs               # pinned HTTP/HTTPS + proxy transport, redirect/body caps
│           ├── cache.mjs               # concurrency-safe atomic dossier cache (_cache/)
│           ├── sources.mjs             # github, arxiv, hn, npm, pypi, rss
│           ├── dossier.mjs             # Unicode dossier init/list + visual slugs + DEEP_RESEARCH_DIR
│           ├── visuals.mjs             # HTML/SVG 2x Chrome render, NB3 client, copy-visual, export-html
│           └── audit.mjs               # citation + visual-asset auditor + hostSummary
└── test/                               # zero-dep node:test suite (8 files)
```

</details>

---

## Security & Footprint Guarantees

- **Zero main-session intrusion:** ships **no `always_on` rules**, **no `mcp_config.json`**, and **zero npm dependencies**. Its `hooks.json` (`research-guard.mjs`) exits immediately with `{}` (`< 1 ms`, zero file I/O) on every main-session tool call (`conversationId === rootConversationId`) and on all non-research subagents.
- **Deterministic subagent containment (`guard.mjs`):** `PostToolUse(invoke_subagent)` records each spawned `research-scout`, `research-verifier`, and `research-visualizer` child `conversationId` and its Coordinator-assigned write scope; `PreToolUse` restricts scouts/verifiers strictly to `node "<PLUGIN_ROOT>/scripts/research-cli.mjs" <fetch|resolve|source|audit|list>` and assigned `.md` note paths, restricts `research-visualizer` strictly to `<render-html|nb3|export-html|copy-visual|audit>` and assigned report/visuals paths, and denies `read_file` on local secret/credential paths (`~/.ssh`, `~/.aws`, `.env*`, `~/.gemini/antigravity-cli`, etc.).
- **Offline visual rendering & export safety (`visuals.mjs` + `audit.mjs`):** `render-html` validates standalone HTML/CSS/SVG strictly offline (no external network requests, `<iframe>`, or `../` escapes) and launches headless Chrome/Chromium/Edge/Brave with a fresh temporary `--user-data-dir`; `copy-visual` verifies binary raster magic bytes before copying; `export-html` escapes all raw HTML/script tags and refuses to base64-inline files or symlinks outside `reports/`; `audit` fails on missing, empty, or out-of-scope local visuals (`missing_visual_asset`).
- **Defense-in-depth SSRF guard (`ssrf.mjs` + `fetch.mjs`):** blocks `localhost`, private/reserved IPv4 and 128-bit IPv6 ranges (including loopback, RFC1918, cloud metadata `169.254.169.254`, IPv4-mapped/compatible/translated, NAT64, 6to4, ORCHID, RFC 9637), non-HTTP protocols, and embedded credentials; closes DNS-rebinding TOCTOU via IP-pinned `node:http`/`node:https` sockets with TLS SNI; honors explicit `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` without relaxing synchronous SSRF checks; re-validates every redirect hop; strips `Authorization`, `Cookie`, and `Proxy-Authorization` on cross-origin redirects; enforces shared timeouts and strict wire/PDF decompression caps.
- **Anti-bot, SPA & PDF honesty:** never attempts to bypass CAPTCHAs, Turnstile, or paywalls — reports `403`/`429`/interstitials, `js_rendered_spa`, `pdf_encrypted`, and `pdf_no_extractable_text` cleanly so scouts pivot to `search_web` / primary APIs and log gaps transparently.

---

## Development & Verification

Built, linted, and audited with [`sipki-tech/antigravity-meta-plugin-kit`](https://github.com/sipki-tech/antigravity-meta-plugin-kit):

```bash
# 1. Zero-dependency unit, hook-wire, PDF, proxy & CLI e2e tests (Node >= 20)
npm test

# 2. Offline strict Antigravity plugin lint & ship pre-flight (0 warnings)
node "$HOME/.gemini/config/plugins/antigravity-meta-plugin-kit/scripts/meta-kit.mjs" lint --strict .
node "$HOME/.gemini/config/plugins/antigravity-meta-plugin-kit/scripts/meta-kit.mjs" ship --strict .

# 3. Official Google Antigravity validator (findings: [])
agy plugin validate --strict --json plugins/antigravity-research-kit
```

## License

[MIT](LICENSE) © sipki-tech
