---
name: research-compare
description: >-
  Technical due diligence and architecture comparison preset producing hard
  GitHub/npm/PyPI/HN metrics, production pitfall analysis, a Decision Matrix,
  and a ready-to-commit ADR. Use when the user says "/research-compare" or asks
  to compare libraries, frameworks, databases, cloud services, or make a
  build-vs-buy architecture choice. Don't use for general market essays or
  literature reviews (use /deep-research), coding tasks, or auditing existing
  reports (use /research-verify).
---

# Technical Due Diligence & Architecture Comparison

## Goal

Produce a reproducible, evidence-backed technical comparison and Architecture Decision Record (ADR) comparing 2–5 concrete technologies, libraries, or architectural options using the `deep-research` multi-agent pipeline with `profile = comparison-adr`.

## Locate Bundled CLI

Derive `<PLUGIN_ROOT>` as an **absolute path** from this skill's path (three levels up from `skills/research-compare/SKILL.md`), falling back to `$HOME/.gemini/config/plugins/antigravity-research-kit` or `<workspace>/.agents/plugins/antigravity-research-kit` (never pass literal `~` inside double quotes). Set `<CLI> = <PLUGIN_ROOT>/scripts/research-cli.mjs`.

## Instructions

1. **Load Coordinator rules & profile:** read `<PLUGIN_ROOT>/skills/deep-research/SKILL.md` and `<PLUGIN_ROOT>/skills/deep-research/references/profiles.md` (`comparison-adr` profile).
2. **Establish comparison parameters** (ask via `ask_question` ONLY if interactive tools are available and the decision context or candidate options are genuinely missing; otherwise state explicit assumptions and proceed):
   - Candidate options (2–5 technologies/tools/patterns)
   - Primary workload / scale / team constraints
   - Evaluation criteria (e.g., latency, operational burden, maintenance health, license, lock-in, cost)
3. **Initialize dossier** (`node "<CLI>" list --json` → `node "<CLI>" init "<title>" --json`; pass `--dir <path>` only if the user requested a specific directory) and publish `update_steps` when available.
4. **Mandate hard primary metrics in MECE scout decomposition:**
   - Assign **one `research-scout` per candidate option** (for 2–4 candidates) OR split by **hard metrics + architecture + production pitfalls + benchmarks** (for 5+ candidates).
   - Every scout prompt MUST pass `<CLI>` and `<cacheDir>` (`--cache-dir "<cacheDir>"`) and instruct running exact zero-key CLI collectors where applicable:
     - `node "<CLI>" source github <owner/repo>` (maintenance cadence, last push, recent releases, top open issues, license, archived flag)
     - `node "<CLI>" source npm <pkg>` or `node "<CLI>" source pypi <pkg>` (latest version, deprecation, weekly downloads, dependency count)
     - Separate short Hacker News queries (Algolia treats spaces as AND — do **not** use `OR` syntax):
       `node "<CLI>" source hn "<option> production" --after <YYYY-MM-DD>` and `node "<CLI>" source hn "<option> migration" --after <YYYY-MM-DD>`
   - Instruct scouts to verify vendor benchmarks against independent critiques and log missing benchmarks under `### Gaps`.
5. **Recommend `deep` verification for architecture bets:** invoke `research-verifier` to Red-Team the winning candidate (checking breaking changes, license shifts, abandoned maintainers, and benchmark caveats) unless the user asked for `quick`.
6. **Synthesize with `research-writer`** using `profile = comparison-adr` (hard metrics table + architectural prose + Decision Matrix + copy-ready ADR block).
7. **Optional subtractive visuals (`research-visualizer`):** unless the user requested text-only or `quick` mode without visuals, invoke `research-visualizer` when verified benchmark series or system architecture/data-flow diagrams clarify the trade-off beyond native Markdown tables. Keep the ecosystem metrics table and Decision Matrix as native Markdown tables (never PNG) and export `reports/<title>.html`.
8. **Run mandatory citation & visual-asset gate:** `node "<CLI>" audit "<reportPath>" --notes "<notesDir>" --check-urls --json` (fixing once via `research-writer` or `research-visualizer` and re-running `export-html` if `<reportPath>` changed) and deliver clickable links to `<reportPath>` (plus `<htmlReportPath>` if exported) and a crisp recommendation summary.

## Definition of Done

- Every compared option has verified maintenance/release data with canonical URLs (or explicit `Gaps` if closed-source).
- Final report includes a side-by-side metrics table, Decision Matrix, and concrete ADR (`Context / Decision / Consequences / Revisit triggers`).
- `node "<CLI>" audit` passes with `ok: true` (`0` grounding redirects, `0` fabricated URLs).

## Constraints

- Never recommend an option solely from vendor marketing claims; require primary docs/release data plus practitioner caveats.
- Keep scout tool budgets `<= 15` calls and gap-closing rounds `<= 1`.

## Rationalizations

- "I already know the stars and license of these two popular libraries" -> licenses change (BSL/SSPL/ELv2) and repos go stale; always pull fresh data via `node "<CLI>" source`.
- "A pros/cons bullet list is enough" -> engineering choices need concrete numbers, explicit constraints, and revisit triggers inside an ADR.
