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
  Replaces prompt-only research skills with isolated native subagents, an adversarial Red-Team verifier, editorial report synthesis, and a zero-dependency citation CLI.
</p>

---

## Why `antigravity-research-kit`

Generic "deep research" prompts break down in real Google Antigravity sessions for three concrete reasons:

1. **Antigravity has no built-in `WebFetch` tool, and `search_web` emits Google grounding redirects** (`vertexaisearch.cloud.google.com/grounding-api-redirect/...`) — causing naive agents to summarize thin snippets and leak unreadable redirect URLs into final reports.
2. **Single-agent search suffers from context rot and confirmation bias** — dozens of raw search results crowd the main window, silently dropping contradictions, stale release dates, and vendor-benchmark caveats.
3. **Citations go unchecked** — writers invent or subtly mangle URLs, leave dead links behind, and mix verified primary facts with speculation.

`antigravity-research-kit` fixes all three with a **clean Coordinator + 3 isolated native subagents** backed by a **zero-dependency Node 20+ CLI (`research-cli.mjs`)** — with **zero API keys required**, **zero global hooks**, **zero always-on rules**, and **zero MCP subprocesses**.

```mermaid
flowchart TD
  User["/deep-research · /research-compare · /research-verify"] --> Coord["Coordinator Skill\nask_question · update_steps · parallel invoke_subagent\n(never searches or writes prose directly)"]
  Coord --> Init["research-cli init\nNon-destructive Unicode dossier + prior-run continuity"]
  Init --> Scouts["Parallel research-scout (1..6)\nsearch_web + research-cli fetch / source\n10-15 call budget · T1/T2/T3 tiers"]
  Coord -. "Internal MCP docs\n(only if requested)" .-> Internal["Built-in self (1 angle)"]
  Coord -. "Optional hybrid\n(if gemini-api configured)" .-> Gemini["gemini-api\nmanaged Deep Research"]
  Scouts --> Notes["research_notes/<title>/*.md\nTakeaway · Cited Findings · Inferences · Gaps"]
  Notes --> Verifier["research-verifier (deep & /research-verify)\nRed-Team counter-evidence + audit --check-urls\n-> _verification.md"]
  Notes --> Writer["research-writer (policy: off · offline)\nBLUF · numeric signpost headers · hard citation drop-rule"]
  Verifier --> Writer
  Writer --> Audit["research-cli audit --notes --check-urls\n0 grounding redirects · 0 fabricated URLs · 0 dead links"]
  Audit --> Deliver["Deliver reports/<title>.md + 3-5 sentence summary"]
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
# antigravity-research-kit (enabled, 0.1.2) — 3 skills, 3 agents
```

Optional shell helpers (add to `~/.zshrc` or `~/.bashrc`):

```bash
# Run the bundled zero-dep CLI from any folder
alias research-cli='node ~/.gemini/config/plugins/antigravity-research-kit/scripts/research-cli.mjs'

# Optional: store all research_notes/ and reports/ in one central vault instead of cwd
export DEEP_RESEARCH_DIR="$HOME/Research"
```

### 2. Run a research pipeline in any Antigravity session

```text
/deep-research Analyze WebAssembly component-model adoption in production (2025-2026)

/research-compare Compare Valkey, Dragonfly, and Redis for a high-throughput caching tier and write an ADR

/research-verify reports/my-report.md
```

### 3. Surface compatibility

| Surface | Support | Notes |
|---|---|---|
| **Antigravity CLI (`agy 1.5.18+`)** | Native | Global `~/.gemini/config/plugins/antigravity-research-kit/` |
| **Antigravity App (2.0)** & **IDE** | Native | Auto-synced with CLI; displays `logo.svg`, README, and 3 clickable starter chips |
| **Remote Control (`antigravity.google.com`)** | Native | Drives your local workstation/server install from any desktop or mobile browser |
| **Cloud Remote Agents (`agy --remote-agent`)** | Workspace | Copy `plugins/antigravity-research-kit/` into `.agents/plugins/antigravity-research-kit/` in a connected GitHub repo — zero `npm install` needed |
| **Terminal Sandbox mode** | Graceful | If outbound HTTP from shell is blocked, scouts automatically fall back to `search_web` and log the fetch restriction under `Gaps` |

---

## Skills & Subagents

### Skills (`skills/`)

| Skill | Invocation | What it does |
|---|---|---|
| **`deep-research`** | Auto + `/deep-research` | Clean Coordinator: clarifies only material ambiguities (`ask_question`), tracks incremental dossier history (`research-cli list/init`), decomposes MECE (`1 / 3 / 4 / 5 / 6+`), launches parallel `research-scout`s, enforces max **1** gap-closing round, triggers `research-verifier` (`deep`/`hybrid`) + `research-writer`, and gates delivery on `research-cli audit --notes --check-urls`. |
| **`research-compare`** | Auto + `/research-compare` | Technical due diligence & architecture comparison preset (`comparison-adr` profile): mandates hard primary metrics via `research-cli source github/npm/pypi/hn`, researches production pitfalls & postmortems, and outputs a weighted **Decision Matrix** + copy-ready **ADR**. |
| **`research-verify`** | Auto + `/research-verify` | Standalone truth & link audit for **any existing report** (yours, Gemini Deep Research, ChatGPT, RFC): runs `research-cli audit --check-urls` + Red-Team `research-verifier` and delivers a tagged Trust & Citation Scorecard without editing the file unless asked. |

### Isolated Native Subagents (`agents/`)

All three subagents follow strict `agy 1.5.18+` contracts: `subagent: true`, `mainAgent: false`, `model: inherit` (never downgrading Neon/Carbon/Claude sessions), `inheritMcp: false` (zero MCP context bloat), and explicit native `tools:` lists.

| Subagent | `commandExecutionPolicy` | Native `tools:` | Role & Discipline |
|---|---|---|---|
| **`research-scout`** | `auto` | `search_web`, `run_command`, `read_file`, `write_file` | Covers ONE narrow MECE angle (10–15 tool-call cap). Unwraps grounding redirects and reads full pages via `research-cli fetch/source`. Writes strict `Takeaway / Cited Findings / Inferences / Gaps` notes with `[T1]/[T2]/[T3]` tiers and explicit `YYYY-MM-DD` dates. |
| **`research-verifier`** | `auto` | `search_web`, `run_command`, `read_file`, `write_file` | Adversarial Red-Team fact-checker (6–10 call cap). Reuses or runs `research-cli audit --check-urls`, hunts counter-evidence, deprecations, and benchmark flaws, and writes `_verification.md` tagging claims `[VERIFIED]`, `[DISPUTED]`, `[STALE]`, `[UNVERIFIED]`, `[DEAD_LINK]`. |
| **`research-writer`** | `off` *(offline, 0 shell)* | `read_file`, `write_file`, `edit_file` | Pure offline editor synthesizing notes + `_verification.md` (+ optional prior research where newer notes win). Applies editorial craft (active ~6-word title, dense BLUF, numeric signpost headers, steelmanning, hard drop-rule for uncited major claims) across 4 profiles. |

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

Pure Node.js `>= 20` (`node:http`, `node:https`, `node:zlib`, `node:dns/promises`, `node:util`, zero `node_modules`).

| Subcommand | What it does |
|---|---|
| `init <title> [--dir <path>] [--json]` | Creates non-destructive Unicode `research_notes/<title>/` & `reports/` (defaults to `$DEEP_RESEARCH_DIR` or cwd) and lists prior dossiers |
| `list [--dir <path>] [--json]` | Lists existing research dossiers and reports for incremental follow-ups |
| `resolve <url...> [--json]` | Unwraps Google grounding redirects (`vertexaisearch.cloud.google.com/grounding-api-redirect/...`) to canonical URLs (`HEAD` → `Range` → plain `GET` fallback) |
| `fetch <url> [--max-chars 12000] [--json]` | SSRF-safe full-page fetch → clean Markdown (preserving inline `<code>` / `<pre>` generics), `<title>`, canonical URL, `<meta>` / JSON-LD dates, and honest paywall/anti-bot detection |
| `source github <owner/repo \| --search q>` | Repo health, latest 5 releases, top open issues (public API by default; optionally uses explicit `GITHUB_TOKEN`/`GH_TOKEN` with `401` anonymous fallback; never reads `gh auth token`) |
| `source arxiv <query> [--limit 8] [--sort relevance\|submitted]` | `AND`-tokenized arXiv Atom API search (title, authors, dates, abs/PDF URLs, abstract) |
| `source hn <query> [--limit 10] [--after YYYY-MM-DD]` | Hacker News Algolia story search with exact timestamps, points, and comment counts |
| `source npm <pkg>` / `source pypi <pkg>` | Lightweight `/latest` npm + weekly downloads (works on giant packuments like `typescript` and scoped `@types/node`) and PyPI registry metadata |
| `source rss <feed-url> [--limit 10]` | SSRF-safe RSS 2.0 & Atom parser with CDATA unwrapping and relative-URL resolution |
| `audit <report.md> [--notes <dir>]... [--prior <path>]... [--check-urls] [--strict] [--json]` | Deterministic citation gate across inline, reference-style, autolink, and bare URLs: flags grounding redirects, hallucinated URLs absent from notes, placeholders, dead `404`s (soft-warns on `403`/`429`) |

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
    "errorCount": 0,
    "warningCount": 0
  },
  "errors": [],
  "warnings": []
}
```

</details>

<details>
<summary><strong>Repository layout</strong></summary>

```text
antigravity-research-kit/
├── docs/assets/
│   ├── banner-dark.svg
│   └── banner-light.svg
├── plugins/antigravity-research-kit/
│   ├── plugin.json                     # strict flat JSON manifest (agy 1.5.18+)
│   ├── README.md                       # Marketplace detail card
│   ├── assets/logo.svg                 # 256×256 icon with ~10% safe padding
│   ├── agents/
│   │   ├── research-scout.md           # parallel angle worker (policy: auto)
│   │   ├── research-verifier.md        # Red-Team fact-checker (policy: auto)
│   │   └── research-writer.md          # offline editorial writer (policy: off)
│   ├── skills/
│   │   ├── deep-research/
│   │   │   ├── SKILL.md                # Coordinator runbook
│   │   │   └── references/profiles.md  # 4 report profiles
│   │   ├── research-compare/SKILL.md   # Tech DD + ADR preset
│   │   └── research-verify/SKILL.md    # Standalone report audit
│   └── scripts/
│       ├── research-cli.mjs            # executable zero-dep router
│       └── lib/
│           ├── ssrf.mjs                # IPv4 + 128-bit IPv6 guard, URL normalizer
│           ├── html.mjs                # metadata, JSON-LD dates, HTML->Markdown
│           ├── fetch.mjs               # safe redirects, header stripping, body cap
│           ├── sources.mjs             # github, arxiv, hn, npm, pypi, rss
│           ├── dossier.mjs             # Unicode dossier init/list + DEEP_RESEARCH_DIR
│           └── audit.mjs               # inline/ref/autolink/bare citation auditor
└── test/                               # zero-dep node:test suite (5 files)
```

</details>

---

## Security & Footprint Guarantees

- **Zero global intrusion:** ships **no `hooks.json`**, **no `always_on` rules**, **no `mcp_config.json`**, and **zero npm dependencies**.
- **Defense-in-depth SSRF guard (`ssrf.mjs` + `fetch.mjs`):** blocks `localhost`, private/reserved IPv4 and 128-bit IPv6 ranges (including loopback, RFC1918, cloud metadata `169.254.169.254`, IPv4-mapped/compatible/translated, NAT64, 6to4, ORCHID, RFC 9637), non-HTTP protocols, and embedded credentials; closes DNS-rebinding TOCTOU via IP-pinned `node:http`/`node:https` sockets with TLS SNI; re-validates every redirect hop; strips `Authorization`, `Cookie`, and `Proxy-Authorization` on cross-origin redirects; enforces a shared deadline and strict wire/decompressed byte caps.
- **Anti-bot & paywall honesty:** never attempts to bypass CAPTCHAs, Turnstile, or paywalls — reports `403`/`429`/interstitials cleanly so scouts log them transparently as `Gaps`.

---

## Development & Verification

Built, linted, and audited with [`sipki-tech/antigravity-meta-plugin-kit`](https://github.com/sipki-tech/antigravity-meta-plugin-kit):

```bash
# 1. Zero-dependency unit & CLI e2e tests (Node >= 20)
npm test

# 2. Offline strict Antigravity plugin lint (0 warnings)
node ~/.gemini/config/plugins/antigravity-meta-plugin-kit/scripts/meta-kit.mjs lint --strict .

# 3. Official Google Antigravity validator (findings: [])
agy plugin validate --strict --json plugins/antigravity-research-kit
```

## License

[MIT](LICENSE) © sipki-tech
