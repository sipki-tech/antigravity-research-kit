---
name: research-visuals
description: >-
  Turn verified research reports and notes into subtractive visuals — HTML/SVG
  2x charts, timelines, and software flows plus Gemini Nano Banana 3 cutaways,
  diagrams, maps, and editorial illustrations — embed verified figures, and
  export a self-contained base64-inlined HTML report. Use when the user says
  "/research-visuals" or asks to illustrate a report, add charts or diagrams,
  or build a visual quarterly report. Don't use for conducting fresh research
  from scratch (use /deep-research), tech comparisons from scratch (use
  /research-compare), text-only requests, or citation audits without visuals
  (use /research-verify).
---

# Research Visuals (`/research-visuals`)

## Goal

Act as Coordinator for visual synthesis on an **already-verified** research report: delegate visual design, HTML/SVG 2x rendering, optional Nano Banana 3 generation, vision QA, report embedding, and base64-inlined HTML export to the isolated `research-visualizer` subagent, then run the deterministic citation and visual-asset audit gate.

## Locate Bundled CLI

Derive `<PLUGIN_ROOT>` as an **absolute path** from this skill's path (three levels up from `skills/research-visuals/SKILL.md`), falling back to `$HOME/.gemini/config/plugins/antigravity-research-kit` or `<workspace>/.agents/plugins/antigravity-research-kit` (never pass literal `~` inside double quotes). Set:

```text
<CLI> = <PLUGIN_ROOT>/scripts/research-cli.mjs
```

## Instructions

1. **Respect restraint immediately:** if the user asks for text-only output or explicitly declines visuals, emit `0` visuals and stop.
2. **Resolve target report & matching notes:**
   - Identify `<reportPath>` from the user's message (if omitted, run `node "<CLI>" list --json` to locate recent dossiers/reports, or ask concisely if interactive `ask_question` is available).
   - Check for a matching `research_notes/<title>/` folder (`<notesDir>`) alongside `reports/` so every plotted data point and figure `*Sources: ...*` caption matches verified notes verbatim.
   - Derive `<visualsDir>` (`<reportDir>/visuals/<visualSlug>` where `<visualSlug>` is the report title lowercased with non-letter/digit runs replaced by `-`, matching `research-cli init`), `<visualsRelDir>` (`visuals/<visualSlug>`), and `<htmlReportPath>` (`<reportDir>/<title>.html`).
3. **Delegate to `research-visualizer`:** invoke `research-visualizer` via `invoke_subagent` passing:
   - Exact `<PLUGIN_ROOT>` and `<CLI>` paths
   - Exact `<reportPath>`, `<htmlReportPath>`, `<visualsDir>`, `<visualsRelDir>`, and `<notesDir>` (or `"none"` if standalone)
   - Visuals mode (`on` for explicit `/research-visuals`, or `auto` when invoked from `/deep-research`) plus any user art-direction constraints (e.g., dark keynote `#0B0D11` vs default seamless `#FFFFFF` ground, specific requested charts/maps)
   - Stop calling tools and wait reactively for `research-visualizer` to finish.
4. **Run mandatory citation & visual-asset audit gate:**
   ```bash
   node "<CLI>" audit "<reportPath>" --check-urls --json
   ```
   *(Pass `--notes "<notesDir>"` whenever `<notesDir>` exists.)*
   - Verify `ok: true` (`0` missing visual assets, `0` grounding redirects, `0` fabricated caption URLs, `0` dead links).
   - If `audit` reports any `missing_visual_asset` or citation error introduced during visual embedding, message `research-visualizer` **once** with the exact error list to repair `<reportPath>` and re-run `node "<CLI>" export-html "<reportPath>" --out "<htmlReportPath>" --json`, then re-run `audit` with `--check-urls` still enabled.
5. **Deliver:** send a concise summary stating how many visuals were kept (and their modalities), with clickable links to `<reportPath>`, `<htmlReportPath>`, and the kept PNG/SVG files.

## Definition of Done

- Kept visuals follow subtractive craft (`#FFFFFF` default flat ground, native tables kept as Markdown, verified numbers only) and passed `read_file` visual inspection.
- Every kept visual is embedded in `<reportPath>` via `![Declarative title](<visualsRelDir>/01_<slug>.png)` with an italic `*Sources: ...*` line below.
- Self-contained base64-inlined `<htmlReportPath>` exported via `research-cli export-html`.
- `research-cli audit` passes with `ok: true` and `missingVisualAssets: 0`.

## Constraints

- Never render tables or spec matrices as PNG images — keep them as native Markdown/HTML tables.
- Never fabricate data points, extrapolate unverified series, or invent source URLs in figure captions.
- Never place HTML text labels over an opaque raster image (only over a transparent RGBA cutout or clean HTML/SVG canvas).

## Rationalizations

- "I'll hand-code HTML/SVG and run Chrome directly in the main Coordinator thread" -> visual iteration bloats the main context and bypasses `research-visualizer`'s scoped `PreToolUse` guard; always delegate to `research-visualizer`.
- "The SVG/HTML looks fine in code, no need to inspect the PNG" -> clipped labels, colliding ticks, and broken arrows only show up visually; `research-visualizer` must open every final PNG via `read_file`.
- "I'll copy the adjacent Markdown table into a bar chart too" -> duplicating an existing table adds visual noise; visualize trends, architectures, breakdowns, or spatial relationships that tables cannot show at a glance.
