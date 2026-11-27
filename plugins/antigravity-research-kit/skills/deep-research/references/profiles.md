# Report Profiles

Pass the matching profile name and structure rules to `research-writer` (which always retains the active-verb H1 title, dense BLUF paragraph, signpost headers, inline `([Source](URL))` citations, and hard citation drop-rule).

## 1. `narrative` (Default — general, scientific, historical, policy, trends)
- **Structure:** H1 Title → BLUF → 3–5 narrative signpost sections → Conclusion (1–2 paragraphs, novel implications + explicit gaps).
- **Formatting:** dense narrative prose throughout; avoid bullet lists unless presenting unavoidable structured specs.

## 2. `comparison-adr` (Technical Due Diligence, Libraries, Databases, Architectures)
- **Structure:**
  1. H1 Title → BLUF (clear recommendation + trade-off condition)
  2. Signpost section: Hard ecosystem & maintenance metrics table (GitHub stars, last push, release cadence, open issues, license, npm/PyPI downloads/status)
  3. Signpost sections (2–3): Architectural trade-offs, performance/benchmarks, and production pitfalls/postmortems
  4. Signpost section: Decision Matrix (weighted criteria vs options) + **ADR block** (`Status: Proposed`, `Context`, `Decision`, `Consequences`, `Revisit triggers`)
- **Formatting:** narrative analysis between tables; never dump raw metric bullet lists without interpretation.

## 3. `market-brief` (Markets, Competitors, Product Strategy)
- **Structure:**
  1. H1 Title → BLUF (strategic bottom line)
  2. Signpost sections (3–4): Market dynamics & verified sizing, competitive positioning & recent moves (with explicit `YYYY-MM-DD` window), user pain & structural tailwinds/headwinds
  3. Conclusion: Actionable strategic implications, risks, and unresolved data gaps.

## 4. `strategic-decision` (Build vs Buy, Migration, High-Stakes Choices)
- **Structure:**
  1. H1 Title → BLUF (recommended option + key assumption it depends on)
  2. Signpost sections (3–4): Decision framing & constraints, option analysis (steelmanning the top alternative), risk/cost/reversibility comparison table
  3. Conclusion: Recommended path, concrete next milestone, and signals that would invalidate the choice.
