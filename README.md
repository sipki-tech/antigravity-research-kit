<p align="center">
  <img src="plugins/antigravity-deep-research/assets/logo.svg" alt="Deep Research icon" width="96" height="96" />
</p>

<h1 align="center">Antigravity Deep Research</h1>

<p align="center">
  <strong>Evidence-first multi-agent deep research for Google Antigravity (<code>agy 1.5.18+</code>)</strong><br />
  Parallel scouts · Adversarial Red-Team verifier · Editorial report writer · Zero-dep citation CLI
</p>

<p align="center">
  <img alt="Google Antigravity 1.5.18+" src="https://img.shields.io/badge/Google%20Antigravity-agy%201.5.18%2B-4285F4?style=flat-square&logo=google&logoColor=white" />
  <img alt="Node >= 20" src="https://img.shields.io/badge/Node-%3E%3D20-339933?style=flat-square&logo=nodedotjs&logoColor=white" />
  <img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-0EA5E9?style=flat-square" />
  <img alt="Zero API keys" src="https://img.shields.io/badge/API%20keys-0%20required-10B981?style=flat-square" />
  <img alt="MIT License" src="https://img.shields.io/badge/license-MIT-6366F1?style=flat-square" />
</p>

---

## Why this plugin exists

Most community "deep research" skills are generic persona prompts that break down in Google Antigravity for two concrete reasons:

1. **Antigravity's `search_web` returns summaries plus Google grounding redirect URLs** (`vertexaisearch.cloud.google.com/grounding-api-redirect/...`) and has no built-in `WebFetch` tool — so agents rely on snippets and leak ugly redirect links into reports.
2. **Single-agent search suffers from context rot and confirmation bias** — raw results crowd out contradictions, stale dates slip through, and claims go unverified.

`antigravity-deep-research` pairs a clean **Coordinator + 3 isolated native subagents** with a **zero-dependency Node 20+ CLI (`research-cli.mjs`)** that unwraps grounding redirects, extracts clean full pages with `<meta>` publication dates, queries primary technical/academic APIs with zero keys, and mechanically audits every citation in the final report.

```mermaid
flowchart TD
  User["/deep-research · /research-compare · /research-verify"] --> Coord["Coordinator Skill\n(ask_question · update_steps · parallel invoke_subagent)"]
  Coord --> Init["research-cli init\nUnicode dossier + prior-research scan"]
  Init --> Scouts["Parallel research-scout (1..6)\nsearch_web + research-cli fetch/source"]
  Scouts --> Notes["research_notes/<title>/*.md\nTakeaway | Cited | Inferences | Gaps"]
  Notes --> Verifier["research-verifier (deep & /research-verify)\nRed-Team counter-evidence + audit --check-urls"]
  Notes --> Writer["research-writer (policy: off, no network)\nBLUF + signpost headers + hard citation drop-rule"]
  Verifier --> Writer
  Writer --> Audit["research-cli audit\n0 grounding redirects · 0 fabricated URLs · 0 dead links"]
  Audit --> Deliver["Deliver reports/<title>.md + 3-5 sentence summary"]
```

## Quickstart

```bash
# Install locally from this repository
agy plugin install plugins/antigravity-deep-research

# Verify installation
agy plugin list
```

Optional shell alias and global dossier directory (otherwise dossiers default to the current workspace so Antigravity App, IDE, and cloud Remote Agents work without non-workspace permission prompts):

```bash
alias research-cli='node ~/.gemini/config/plugins/antigravity-deep-research/scripts/research-cli.mjs'
# Optional: keep all research_notes/ and reports/ in one central vault instead of cwd
export DEEP_RESEARCH_DIR="$HOME/Research"
```

> **Surfaces:** Works natively across **Antigravity CLI**, **Antigravity App (2.0)**, **Antigravity IDE**, IDE extensions, and **Remote Control** (`antigravity.google.com`). For Google-managed cloud **Remote Agents** (which don't mount local `~/.gemini/config/plugins/`), copy `plugins/antigravity-deep-research/` into `.agents/plugins/antigravity-deep-research/` inside a connected GitHub repository — zero `npm install` needed.

## Skills & Subagents

| Component | Name | Role |
|---|---|---|
| Skill | `deep-research` (`/deep-research`) | Main Coordinator: scope clarification, incremental dossier continuity, MECE decomposition, parallel scout orchestration, max 1 gap round, final citation audit |
| Skill | `research-compare` (`/research-compare`) | Technical due diligence preset: hard GitHub/npm/PyPI/HN metrics + production pitfalls + Decision Matrix + ready-to-commit ADR |
| Skill | `research-verify` (`/research-verify`) | Truth, citation, and Red-Team audit for any existing report (Gemini Deep Research, ChatGPT, internal RFCs) |
| Subagent | `research-scout` | Parallel angle researcher (`model: inherit`, `inheritMcp: false`, 10–15 tool-call cap) |
| Subagent | `research-verifier` | Adversarial Red-Team & fact-checker (`model: inherit`, `inheritMcp: false`, 6–10 tool-call cap) |
| Subagent | `research-writer` | Offline editorial synthesizer (`model: inherit`, `inheritMcp: false`, `commandExecutionPolicy: off`) |

## Depth Modes

| Mode | Pipeline | Best for |
|---|---|---|
| `quick` | 1–2 scouts → writer → `audit` | Focused factual or narrow technical lookups |
| `standard` *(default)* | 3–4 parallel scouts → (max 1 gap round) → writer → `audit --check-urls` | Everyday deep research, market & tech briefs |
| `deep` | 4–6 parallel scouts → (max 1 gap round) → **`research-verifier`** → writer → `audit --check-urls` | Architecture decisions, investment/market DD, disputed topics |
| `hybrid` *(optional)* | Local primary-source scouts + `gemini-api` `deep-research-preview-04-2026` in parallel → `research-verifier` → writer → `audit` | Maximum web breadth cross-checked against primary APIs |

## CLI Reference (`research-cli.mjs`)

| Command | Purpose |
|---|---|
| `init <title> [--dir .] [--json]` | Create non-destructive Unicode `research_notes/<title>/` & `reports/` and list prior dossiers |
| `list [--dir .] [--json]` | List existing research dossiers and reports |
| `resolve <url...> [--json]` | Unwrap Google grounding redirects to canonical direct URLs (SSRF-safe) |
| `fetch <url> [--max-chars 12000] [--json]` | SSRF-safe full-page fetch → clean Markdown + `<title>`, canonical URL, `<meta>` / JSON-LD dates, paywall/CAPTCHA detection |
| `source github <owner/repo \| --search query>` | Repo stats, latest releases, recent issues (auto-uses `GITHUB_TOKEN` or `gh auth token` if available) |
| `source arxiv <query> [--limit 8] [--sort relevance\|submitted]` | Relevant or recent arXiv papers via Atom API (title, authors, dates, abs/PDF URLs, abstract) |
| `source hn <query> [--limit 10] [--after YYYY-MM-DD]` | Hacker News stories via Algolia API (points, comments, dates, URLs) |
| `source npm <pkg>` / `source pypi <pkg>` | Registry versions, publish dates, licenses, deprecation flags, npm weekly downloads |
| `source rss <feed-url> [--limit 10]` | RSS 2.0 / Atom parser with exact publication dates |
| `audit <report.md> [--notes <dir>]... [--prior <file-or-dir>]... [--check-urls] [--strict] [--json]` | Deterministic citation gate: catches grounding redirects, hallucinated URLs absent from notes, dead 404s, unresolved placeholders |

## Footprint & Verification

- **Zero global intrusion:** no `hooks.json`, no `always_on` rules, no MCP servers, no npm packages.
- **Built & verified with [`antigravity-meta-plugin-kit`](https://github.com/sipki-tech/antigravity-meta-plugin-kit):**

```bash
npm test
node ~/.gemini/config/plugins/antigravity-meta-plugin-kit/scripts/meta-kit.mjs lint --strict .
agy plugin validate --strict --json plugins/antigravity-deep-research
```
