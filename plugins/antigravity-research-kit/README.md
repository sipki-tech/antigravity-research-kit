<p align="center">
  <img src="assets/logo.svg" alt="Research Kit icon" width="96" height="96" />
</p>

# Research Kit (`antigravity-research-kit`)

Evidence-first local multi-agent deep research for **Google Antigravity (`agy 1.5.18+`)**. Works out of the box with **zero API keys**, **zero npm dependencies**, **zero main-session intrusion** (includes a subagent-scoped `PreToolUse` security guard), and **zero always-on rules**.

## Install

```bash
agy plugin install https://github.com/sipki-tech/antigravity-research-kit
```

## Commands & Skills

| Command / Skill | Trigger | What it does |
|---|---|---|
| `/deep-research` | Automatic + slash | Coordinates MECE parallel `research-scout` workers, optional Red-Team verification, editorial synthesis (`research-writer`), optional subtractive visuals (`research-visualizer`), and deterministic URL/visual auditing |
| `/research-compare` | Automatic + slash | Technical due diligence & architecture comparison: pulls GitHub/npm/PyPI/HN metrics, researches production pitfalls, and outputs a Decision Matrix + ADR (+ optional benchmark/architecture visuals) |
| `/research-verify <path>` | Automatic + slash | Audits any existing report (yours, Gemini Deep Research, ChatGPT, RFC) for grounding redirects, dead links, fabricated URLs, stale dates, and counter-evidence |
| `/research-visuals <path>` | Automatic + slash | Turns a verified report into subtractive HTML/SVG 2x charts and Nano Banana 3 diagrams, cutaways, or maps, embeds audited figures, and exports a self-contained base64 `report.html` |

## Subagents

- **`research-scout`** (`model: inherit`, `inheritMcp: false`): parallel worker (10–15 call budget) using `search_web` + `research-cli fetch/source`, writing strict `Takeaway / Cited Findings / Inferences / Gaps` notes.
- **`research-verifier`** (`model: inherit`, `inheritMcp: false`): adversarial Red-Team fact-checker hunting counter-evidence, deprecations, and dead links (`_verification.md`).
- **`research-writer`** (`model: inherit`, `inheritMcp: false`, `commandExecutionPolicy: off`): pure offline editor synthesizing notes into publication-grade narrative prose (BLUF, numeric signpost headers, hard drop-rule for uncited major claims).
- **`research-visualizer`** (`model: inherit`, `inheritMcp: false`, guarded by `PreToolUse`): subtractive visual designer turning verified reports/notes into HTML/SVG 2x PNGs and Nano Banana 3 visuals, inspecting every PNG via `read_file`, embedding verified figures, and exporting base64-inlined `reports/<title>.html`.

## Bundled CLI (optional shell alias)

```bash
alias research-cli='node ~/.gemini/config/plugins/antigravity-research-kit/scripts/research-cli.mjs'
# Optional: store all research_notes/ and reports/ in a central folder instead of cwd
export DEEP_RESEARCH_DIR="$HOME/Research"
research-cli init "Valkey vs Redis 2026"
research-cli list
research-cli resolve "https://vertexaisearch.cloud.google.com/grounding-api-redirect/..."
research-cli fetch https://example.org
research-cli source github owner/repo
research-cli source arxiv "speculative decoding"
research-cli render-html reports/visuals/my-report/01_chart.html --out reports/visuals/my-report/01_chart.png
research-cli nb3 generate --prompt "Subtractive 3:2 editorial diagram on #FFFFFF" --out reports/visuals/my-report/02_diagram.png
research-cli export-html reports/my-report.md
research-cli audit reports/my-report.md --notes "research_notes/my-report" --check-urls
```
