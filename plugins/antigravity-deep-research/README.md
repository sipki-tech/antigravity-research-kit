<p align="center">
  <img src="assets/logo.svg" alt="Deep Research icon" width="96" height="96" />
</p>

# Deep Research (`antigravity-deep-research`)

Evidence-first local multi-agent deep research for **Google Antigravity (`agy 1.5.18+`)**. Works out of the box with **zero API keys**, **zero npm dependencies**, **zero global hooks**, and **zero always-on rules**.

## Install

```bash
agy plugin install plugins/antigravity-deep-research
# or once published:
agy plugin install https://github.com/sipki-tech/antigravity-deep-research
```

## Commands & Skills

| Command / Skill | Trigger | What it does |
|---|---|---|
| `/deep-research` | Automatic + slash | Coordinates MECE parallel `research-scout` workers, optional Red-Team verification, editorial synthesis (`research-writer`), and deterministic URL/citation auditing |
| `/research-compare` | Automatic + slash | Technical due diligence & architecture comparison: pulls GitHub/npm/PyPI/HN metrics, researches production pitfalls, and outputs a Decision Matrix + ADR |
| `/research-verify <path>` | Automatic + slash | Audits any existing report (yours, Gemini Deep Research, ChatGPT, RFC) for grounding redirects, dead links, fabricated URLs, stale dates, and counter-evidence |

## Subagents

- **`research-scout`** (`model: inherit`, `inheritMcp: false`): parallel worker (10–15 call budget) using `search_web` + `research-cli fetch/source`, writing strict `Takeaway / Cited Findings / Inferences / Gaps` notes.
- **`research-verifier`** (`model: inherit`, `inheritMcp: false`): adversarial Red-Team fact-checker hunting counter-evidence, deprecations, and dead links (`_verification.md`).
- **`research-writer`** (`model: inherit`, `inheritMcp: false`, `commandExecutionPolicy: off`): pure offline editor synthesizing notes into publication-grade narrative prose (BLUF, numeric signpost headers, hard drop-rule for uncited major claims).

## Bundled CLI (optional shell alias)

```bash
alias research-cli='node ~/.gemini/config/plugins/antigravity-deep-research/scripts/research-cli.mjs'
# Optional: store all research_notes/ and reports/ in a central folder instead of cwd
export DEEP_RESEARCH_DIR="$HOME/Research"
research-cli init "Valkey vs Redis 2026"
research-cli list
research-cli resolve "https://vertexaisearch.cloud.google.com/grounding-api-redirect/..."
research-cli fetch https://example.org
research-cli source github owner/repo
research-cli source arxiv "speculative decoding"
research-cli audit reports/my-report.md --notes "research_notes/my-report" --check-urls
```
