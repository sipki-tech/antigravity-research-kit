# Subtractive Research Visual Craft & Routing

Design and routing reference for `research-visualizer` and `/research-visuals`, adapting Google's `research-visuals` subtractive craft for `antigravity-research-kit`.

Turn verified evidence into subtractive visuals: start with **one unboxed subject at full scale** and add framing only when removing it breaks understanding.

## 1. Restraint & Visual Count

- **Text-only ask:** emit `0` visuals and stop immediately.
- **Text-first topics** (short memos, policy/legal essays, quick lookups): `0` to `2` visuals only when a visual genuinely clarifies a mechanism or dataset.
- **Data-rich, quarterly, architectural, technical, or scientific reports:** `2` to `4` **distinct visual families** (never emit four identical bar charts; mix e.g. a slope/small-multiple chart, a timeline, an architecture flow, and an editorial/hardware visual).
- **Never duplicate an adjacent table:** if the report already shows the exact matrix in a Markdown table, visualize a different dimension (delta, distribution, architecture, timeline, or spatial breakdown) or skip the visual.

## 2. Six Modality Routes

Read [`nano-banana-3.md`](nano-banana-3.md) before any Nano Banana 3 call.

1. **Tables & spec matrices:** write native Markdown (or HTML) tables — **never** render a table as a PNG.
2. **Charts, exact data, timelines, and software flows (`code` mode):**
   - Author standalone HTML with inline CSS and inline SVG (zero external URLs, zero CDN fonts/scripts, zero matplotlib).
   - Render at 2x Retina via:
     ```bash
     node "<CLI>" render-html "<visualsDir>/01_<slug>.html" --out "<visualsDir>/01_<slug>.png" --width 960 --height 640 --scale 2 --json
     ```
   - This is also the universal fallback when neither Nano Banana 3 (`GEMINI_API_KEY` / `gemini-api`) nor built-in `generate_image` is available. (If headless Chrome/Chromium/Edge/Brave is unavailable on a minimalist host, save a clean standalone `<visualsDir>/01_<slug>.svg` instead.)
3. **Flat schematics, UI frames, taxonomies, and spatial layouts (`image -> code` or `code -> image`):**
   - **`image -> code`:** generate a fast `1K` (`medium`) Nano Banana 3 layout sketch (`01_<slug>_comp.png`) strictly as visual composition reference, **leave it out of the HTML**, and rebuild cleanly in HTML/SVG with verified geometry and labels (never for quantitative charts).
   - **`code -> image`:** render a verified HTML/SVG draft first (`01_<slug>_draft.png`), then pass it to Nano Banana 3 `restyle` (`2K`, `high`, plus optional binary PNG `--mask`) while keeping every word, unit, arrow direction, bar height, and digit verbatim.
4. **Cutaways, hardware assemblies, and labeled anatomy (`image + code`):**
   - Generate an isolated, text-free **transparent RGBA** Nano Banana 3 cutout (`transparent` mode, `2K`, `high`, `01_<slug>_cutout.png`), place it unstretched (`object-fit: contain`) on the flat `#FFFFFF` HTML canvas using relative `src="01_<slug>_cutout.png"`, and add quiet `#D8DCE0` hairline leader lines with unboxed HTML labels in open margins.
   - **Hard rule:** never place HTML labels over an opaque raster image. If transparent RGBA generation is unavailable, author a clean vector schematic in HTML/SVG instead.
5. **Maps, biology, and natural science (`image` mode):**
   - Generate directly with Nano Banana 3 (`generate`, `2K`, `high`), keeping only short labels inside the image — or refine a verified HTML/SVG draft (`code -> image`) when exact plotted geographic coordinates matter.
6. **Creative forms:**
   - Use exploded isometric views, architectural cross-sections, editorial metaphors, historical or physical scenes, stylized maps, or tactile studio illustrations in Nano Banana 3 whenever a topic warrants a richer visual.
   - Keep every visual detail faithful to verified facts, match the seamless `#FFFFFF` ground and single accent hue, keep plotted datasets in HTML/SVG, and put dense labels in HTML over a transparent cutout.

## 3. Subtractive Surface, Palette & Typography

Apply one uniform flat ground across every visual in the report (both HTML/SVG and generated backgrounds):

| Token | Hex / Value | Usage |
|---|---|---|
| Ground (default) | `#FFFFFF` | Seamless blend into white Markdown/HTML/PDF pages |
| Soft neutral (optional) | `#F5F5F7` | Subtle bar/band background only when needed (never warm cream or beige) |
| Keynote dark (explicit only) | `#0B0D11` | Reserve strictly when the user explicitly requests dark keynote visuals |
| Primary ink | `#111111` | Headings, focal data labels, primary strokes |
| Secondary ink | `#575B5F` | Axis ticks, units, supporting series labels |
| Hairlines | `#D8DCE0` | `1px` axis rules, subtle leader lines, group dividers |
| Focal accent | 1 restrained hue (e.g. `#1D4ED8`, `#0F766E`, or `#B45309`) | Highlights the single primary takeaway; add a second hue only when multi-series comparison strictly requires it |

**Chrome to cut ruthlessly:**
- NO card boxes, outer frames, tinted wrapper panels, drop shadows, gradients, or colored left accent borders.
- NO subtitles, ALL-CAPS kickers, decorative badge pills, figure numbers (`Figure 1:`), or in-canvas source footers (sources go in italic `*Sources: ...*` Markdown directly below the image!).
- Separate logical groups with generous whitespace or quiet `1px #D8DCE0` hairlines.

**Typography & quantitative discipline:**
- At most **one** concise, declarative sentence-case heading per visual (omit entirely on standalone cutaways or objects already named in adjacent prose).
- Plain system sans-serif (`system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`) with `font-variant-numeric: tabular-nums`.
- Proper Unicode subscripts/superscripts (`CO₂`, `10⁶`, `m²`); monospace (`ui-monospace, SFMono-Regular, Menlo, monospace`) **only** for literal code/CLI tokens.
- Add a solid ground halo behind any SVG text crossing a line (`paint-order: stroke; stroke: #FFFFFF; stroke-width: 4px; stroke-linejoin: round;`).
- **Label directly:** place values on bars, line endpoints, and flow nodes instead of forcing readers to cross-reference a detached legend; show each metric once.
- **Language parity:** match the report's language for all titles, axes, and callouts (e.g., Russian labels for Russian reports, English for English reports), keeping copy literal and free of buzzwords, raw file slugs, nested parentheses, or em dashes.
- **Honest plotting:** plot verified points from notes/report only; pair raw numbers beside multipliers (`3.2× (128 vs 40 req/s)`); prefer aligned small multiples over dual Y-axes; keep axis ticks uniform unless explicitly labeled logarithmic or broken.

## 4. File Naming, Subtraction Pass & 10-Point Vision QA

Keep HTML sources (`01_<slug>.html`), intermediates (`01_<slug>_draft.png`, `01_<slug>_comp.png`, `01_<slug>_cutout.png`), and final PNGs (`01_<slug>.png`) directly inside `<visualsDir>`.

Before embedding any visual, run a subtraction pass (remove redundant gridlines/marks and enlarge the subject) and **open every final PNG with `read_file`** to verify all 10 points:

1. **Spelling & language:** zero typos, garbled glyphs, or mixed-language leftovers.
2. **Verbatim numbers:** every digit, unit, and date matches `research_notes/` and `<reportPath>` verbatim.
3. **Leader-dot & arrow accuracy:** leader dots hit exact anatomy/component targets; flow arrows point in the true causal/data direction.
4. **Axis ticks & scale:** uniform ticks, zero truncated/misleading baselines on bar charts, log/broken scales clearly marked.
5. **Legend & series color match:** every direct label or color key matches its plotted series.
6. **Zero clipping or overlap:** no text cut off at the 960×640 edge, no colliding labels, comfortable outer margin (`>= 24px`).
7. **Seamless flat ground:** `#FFFFFF` edge-to-edge with no gray bounding box or unwanted drop shadow.
8. **Zero chrome slop:** no card borders, pills, kickers, figure numbers, or in-canvas source footers.
9. **Non-redundancy:** adds genuine visual clarity beyond adjacent prose and Markdown tables.
10. **Clean visual hierarchy:** single focal takeaway jumps out within 2 seconds.

If inspection catches a defect: **fix at most once** (using HTML/SVG edit + re-render, or `nb3 --previous-interaction-id` for a targeted single-label fix), **fall back to clean HTML/SVG**, or **drop** the visual completely rather than shipping a flawed image.

## 5. Report Embedding & HTML Export

Embed each kept PNG at the exact narrative section it illuminates inside `<reportPath>`:

```markdown
![Declarative sentence-case takeaway](<visualsRelDir>/01_<slug>.png)
*Sources: [Primary Source A](https://canonical-url-a), [Primary Source B](https://canonical-url-b).*
```

Copy every source URL character-for-character from `<reportPath>` or `<notesDir>`. Then export the self-contained base64-inlined HTML report:

```bash
node "<CLI>" export-html "<reportPath>" --out "<htmlReportPath>" --json
```
