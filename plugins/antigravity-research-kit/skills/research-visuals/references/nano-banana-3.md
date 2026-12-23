# Gemini Nano Banana 3 Invocation Reference

Invocation contract for `research-visualizer` whenever a visual runs in `image`, `code -> image`, `image -> code`, or `image + code` mode.

## 1. Invocation & Fallback Order

Pick the first working path in the current environment that supports the required feature (such as `transparent` RGBA cutouts or image inputs):

1. **Bundled zero-dependency CLI (`node "<CLI>" nb3 ...`):**
   - Uses `GEMINI_API_KEY` directly against the Gemini Interactions API (`POST https://generativelanguage.googleapis.com/v1beta/interactions`, `Api-Revision: 2026-05-20`, `model: "gemini-nano-banana-3"`, honoring `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` and retrying `429/500/502/503/504` up to 3 times).
   - If `GEMINI_API_KEY` is unset, `research-cli nb3` automatically checks for an authenticated `gemini-api` binary on `PATH` and invokes `gemini-api image -m gemini-nano-banana-3 --output-mime-type image/png`.
   - Supports **all 5 modes**: `generate`, `transparent`, `svg` (`svg_layering`), `restyle` (`--input`, optional binary PNG `--mask`), `upscale`, plus `--previous-interaction-id` for targeted single-defect edits.
   - Exits with status `3` (`code: "missing_api_key"`) when neither `GEMINI_API_KEY` nor authenticated `gemini-api` is configured.
2. **Antigravity built-in Nano Banana (`generate_image` native tool + `node "<CLI>" copy-visual`):**
   - Zero API keys required out of the box in Antigravity sessions.
   - Use for opaque `image` visuals (maps, editorial illustrations, scientific scenes) or `image -> code` layout sketches (`_comp.png`).
   - After `generate_image` returns a saved raster path, validate and copy it into `<visualsDir>` via:
     ```bash
     node "<CLI>" copy-visual "<generatedImagePath>" --out "<visualsDir>/01_<slug>.png" --json
     ```
   - **Important transparency boundary:** built-in `generate_image` produces opaque images; do **not** overlay HTML leader-line labels on opaque rasters — if `nb3 transparent` is unavailable, author a clean vector schematic in HTML/SVG instead.
3. **Universal offline / zero-key fallback (`code` mode):**
   - Render standalone HTML + inline CSS + inline SVG at 2x via `node "<CLI>" render-html "<visualsDir>/01_<slug>.html" --out "<visualsDir>/01_<slug>.png" --width 960 --height 640 --scale 2 --json`.

## 2. Valid Parameters & Gotchas

- **Valid `--ratio` values:** `1:1`, `2:3`, `3:2`, `3:4`, `4:3`, `4:5`, `5:4`, `9:16`, `16:9`, `21:9`, `1:4`, `4:1`, `1:8`, `8:1`.
  - Default to `3:2` to match `960x640` HTML renders (`16:10` is invalid and returns HTTP 400).
- **Resolution (`--size`):**
  - `1K`: fast `image -> code` layout sketches (`_comp.png`).
  - `2K`: default for final visuals, transparent cutouts, and `code -> image` restyles.
  - `4K` or `8K`: only when explicitly requested (`upscale` to `8K` requires at least a `2K` input; `upscale` rejects `1K` and rejects `--prompt`).
- **Thinking level (`--thinking`):**
  - `medium`: fast `1K` layout comps and `svg` layering.
  - `high`: default for final `generate`, `transparent` cutouts, and `restyle` (`2K` + `high` often exceeds 60s; `research-cli nb3` uses a 300s timeout).
- **Transparent RGBA cutouts (`transparent` mode):**
  - Always requests `background: "transparent"` and `mime_type: "image/png"`.
  - Prompt explicitly for: `"Isolated subject only, zero text, crisp silhouette edges, clean transparent margin with zero halo or floor shadow."` (Avoid saying "white background" or "checkerboard".)
- **Hard mask editing (`--mask`):**
  - Requires `--input` (base image between `512x512` and `2K`) and a matching-size binary PNG mask where white pixels (`> 127`) are editable and black pixels (`<= 127`) stay pixel-preserved.
  - Automatically attaches `base_image` / `mask` annotations, omits `aspect_ratio`, and requests `response_modalities: ["text", "image"]`.

## 3. Exact CLI Examples

```bash
# 1. Direct editorial / map / science visual (2K, high)
node "<CLI>" nb3 generate \
  --prompt "Subtractive 3:2 editorial cutaway diagram on flat #FFFFFF ground..." \
  --ratio 3:2 --size 2K --thinking high \
  --out "<visualsDir>/01_<slug>.png" --json

# 2. Fast layout sketch for image -> code (1K, medium — omit from HTML)
node "<CLI>" nb3 generate \
  --prompt "Crisp flat vector composition sketch with strong silhouette balance on #FFFFFF..." \
  --ratio 3:2 --size 1K --thinking medium \
  --out "<visualsDir>/01_<slug>_comp.png" --json

# 3. Transparent RGBA cutout for image + code HTML labeling (2K, high)
node "<CLI>" nb3 transparent \
  --prompt "Isolated subject only, zero text, crisp silhouette edges, clean transparent margin with zero halo or floor shadow." \
  --ratio 3:2 --size 2K --thinking high \
  --out "<visualsDir>/01_<slug>_cutout.png" --json

# 4. Refine verified HTML/SVG draft into finished illustration (code -> image)
node "<CLI>" nb3 restyle \
  --input "<visualsDir>/01_<slug>_draft.png" \
  --prompt "Refine into a finished subtractive 3:2 visual on flat #FFFFFF ground. Keep every word, unit, arrow direction, bar height, and digit verbatim." \
  --ratio 3:2 --size 2K --thinking high \
  --out "<visualsDir>/01_<slug>.png" --json

# 5. Targeted single-defect repair (uses interactionId returned in previous --json)
node "<CLI>" nb3 generate \
  --previous-interaction-id "<interactionId>" \
  --prompt "Fix the right-branch label typo to read Solid-state. Keep everything else unchanged." \
  --ratio 3:2 --size 2K --thinking high \
  --out "<visualsDir>/01_<slug>.png" --json
```
