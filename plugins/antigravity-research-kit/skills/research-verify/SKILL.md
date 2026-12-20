---
name: research-verify
description: >-
  Truth, citation, and Red-Team audit for an already-written research report,
  RFC, or AI-generated brief (Gemini Deep Research, ChatGPT, local Markdown).
  Use when the user says "/research-verify" or asks to fact-check, audit links,
  or verify citations in an existing report file. Don't use for conducting fresh
  research from scratch (use /deep-research) or comparing libraries (use
  /research-compare).
---

# Verify an Existing Research Report (`/research-verify`)

## Goal

Run a deterministic link/citation audit (`research-cli audit --check-urls`) plus an adversarial Red-Team pass (`research-verifier`) on any existing Markdown or text report, returning an objective Trust & Citation Scorecard without modifying the original file unless asked.

## Locate Bundled CLI

Derive `<PLUGIN_ROOT>` as an **absolute path** from this skill's path (three levels up from `skills/research-verify/SKILL.md`), falling back to `$HOME/.gemini/config/plugins/antigravity-research-kit` or `<workspace>/.agents/plugins/antigravity-research-kit` (never pass literal `~` inside double quotes). Set `<CLI> = <PLUGIN_ROOT>/scripts/research-cli.mjs`.

## Instructions

1. **Resolve inputs:**
   - Identify the target report path from the user's message (if omitted, ask concisely for the file path).
   - Check if a matching `research_notes/<title>/` folder exists nearby so cross-checking can also catch hallucinated URLs.
2. **Run deterministic mechanical audit once:**
   ```bash
   node "<CLI>" audit "<reportPath>" --check-urls --json
   ```
   *(Include `--notes "<notesDir>"` if a matching notes folder exists.)*
3. **Invoke `research-verifier`** via `invoke_subagent`:
   - Pass `<CLI>`, `<reportPath>`, the **complete mechanical audit JSON** from step 2 (instructing the verifier to reuse it directly rather than re-running `audit --check-urls`), and instructions to stress-test the 5–8 highest-stakes quantitative/factual claims for counter-evidence, deprecations, and stale dates (budget 6–10 tool calls).
   - Explicitly instruct **not** to edit `<reportPath>`.
4. **Deliver the Trust & Citation Scorecard:**
   - Present the mechanical stats (live OK / blocked 401-403-429 / transient 502-503-504-timeout / dead 404-TLS-DNS / grounding redirects / uncited in notes / per-host `hostSummary`), the tagged claim audit (`[VERIFIED]` / `[DISPUTED]` / `[STALE]` / `[UNVERIFIED]` / `[DEAD_LINK]`), and prioritized concrete fixes.
   - Offer to apply verified fixes to the report only if the user confirms.

## Definition of Done

- `node "<CLI>" audit --check-urls` executed once on the target file and its JSON reused by `research-verifier`.
- `research-verifier` evaluated the top factual claims and returned canonical counter-URLs for any `[DISPUTED]` or `[STALE]` items.
- Target file remained untouched.

## Constraints

- Never silently rewrite the user's report during `/research-verify`.
- Never bypass paywalls or anti-bot challenges; report `403`/`429` honestly as blocked checks.

## Rationalizations

- "I can visually skim the links without running `--check-urls`" -> dead 404s, fabricated URLs, and hidden grounding redirects look plausible to the eye; always run `node "<CLI>" audit --check-urls`.
