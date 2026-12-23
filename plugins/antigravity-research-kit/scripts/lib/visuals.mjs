import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_USER_AGENT,
  formatNetworkError,
  isTransientNetworkError,
  parseRetryAfterMs,
  pinnedHttpFetch,
  proxiedHttpFetch,
  resolveProxyForUrl,
} from "./fetch.mjs";
import { canonicalizePath, isPathInside, isSensitivePath } from "./guard.mjs";
import { assertSafeUrl } from "./ssrf.mjs";

export const NB3_API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
export const NB3_API_REVISION = "2026-05-20";
export const NB3_MODEL = "gemini-nano-banana-3";
export const VALID_NB3_MODES = new Set(["generate", "transparent", "svg", "restyle", "upscale"]);
export const VALID_NB3_RATIOS = new Set([
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
  "1:4",
  "4:1",
  "1:8",
  "8:1",
]);
export const VALID_NB3_SIZES = new Set(["1K", "2K", "4K", "8K"]);
export const VALID_NB3_THINKING = new Set(["minimal", "medium", "high"]);

const RETRYABLE_HTTP = new Set([429, 500, 502, 503, 504]);
const MAX_NB3_RETRIES = 3;
const MAX_VISUAL_BYTES = 25 * 1024 * 1024;
const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

const defaultSleep = (ms) => new Promise((resolveDone) => setTimeout(resolveDone, ms));

export function inspectImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10) return null;

  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a &&
    buf.toString("ascii", 12, 16) === "IHDR"
  ) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0) {
      return { format: "png", mimeType: "image/png", width, height };
    }
    return null;
  }

  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let offset = 2;
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) break;
      while (offset < buf.length && buf[offset] === 0xff) offset++;
      if (offset >= buf.length) break;
      const marker = buf[offset++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker >= 0xd0 && marker <= 0xd8) continue;
      if (offset + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buf.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && segLen >= 7 && offset + 7 <= buf.length) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        if (width > 0 && height > 0) {
          return { format: "jpeg", mimeType: "image/jpeg", width, height };
        }
      }
      offset += segLen;
    }
    return null;
  }

  if (
    buf.length >= 20 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X" && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      if (width > 0 && height > 0) {
        return { format: "webp", mimeType: "image/webp", width, height };
      }
    } else if (chunk === "VP8L" && buf.length >= 25 && buf[20] === 0x2f) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      if (width > 0 && height > 0) {
        return { format: "webp", mimeType: "image/webp", width, height };
      }
    } else if (
      chunk === "VP8 " &&
      buf.length >= 30 &&
      buf[23] === 0x9d &&
      buf[24] === 0x01 &&
      buf[25] === 0x2a
    ) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) {
        return { format: "webp", mimeType: "image/webp", width, height };
      }
    }
    return { format: "webp", mimeType: "image/webp", width: 1, height: 1 };
  }

  const gifSig = buf.toString("ascii", 0, 6);
  if ((gifSig === "GIF87a" || gifSig === "GIF89a") && buf.length >= 10) {
    const width = buf.readUInt16LE(6);
    const height = buf.readUInt16LE(8);
    if (width > 0 && height > 0) {
      return { format: "gif", mimeType: "image/gif", width, height };
    }
  }

  return null;
}

export function isAllowedBrainRaster(targetPath, { homeDir = homedir() } = {}) {
  if (!targetPath) return false;
  const canon = canonicalizePath(targetPath);
  const brainDir = join(homeDir, ".gemini", "antigravity-cli", "brain");
  if (!isPathInside(canon, brainDir)) return false;
  const norm = canon.replace(/\\/g, "/");
  if (/\/\.system_generated(?:\/|$)/i.test(norm)) return false;
  return /\.(?:png|jpe?g|webp|gif)$/i.test(canon);
}

function safeDecodeUri(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function validateStandaloneVisualHtml(html, htmlDir) {
  const raw = String(html || "");
  if (!raw.trim()) {
    return { ok: false, reason: "Visual HTML file is empty" };
  }

  const forbiddenTag = raw.match(/<(?:iframe|frame|object|embed|base)\b/i);
  if (forbiddenTag) {
    return { ok: false, reason: `Disallowed HTML tag "${forbiddenTag[0]}" in standalone visual` };
  }
  if (/<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.test(raw)) {
    return { ok: false, reason: "Disallowed meta refresh directive in standalone visual" };
  }
  if (/\b(?:fetch\s*\(|XMLHttpRequest\b|WebSocket\b|EventSource\b|navigator\.sendBeacon\b)/i.test(raw)) {
    return { ok: false, reason: "Network API calls are not allowed in standalone visual HTML" };
  }

  const refs = [];
  const attrRe = /(?<=[\s])(?:src|href|xlink:href|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let m;
  while ((m = attrRe.exec(raw)) !== null) {
    refs.push((m[1] ?? m[2] ?? m[3] ?? "").trim());
  }

  const cssImportRe = /@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^;\s)]+))/gi;
  while ((m = cssImportRe.exec(raw)) !== null) {
    refs.push((m[1] ?? m[2] ?? m[3] ?? "").trim());
  }

  const cssUrlRe = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]+))\s*\)/gi;
  while ((m = cssUrlRe.exec(raw)) !== null) {
    refs.push((m[1] ?? m[2] ?? m[3] ?? "").trim());
  }

  for (const val of refs) {
    if (!val || val.startsWith("#")) continue;
    if (/^data:/i.test(val)) {
      if (/^data:(?:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml)|font\/)/i.test(val)) {
        continue;
      }
      return { ok: false, reason: `Disallowed data URI scheme in standalone visual: "${val.slice(0, 48)}"` };
    }
    if (/^(?:https?:|\/\/|ftp:|ws:|wss:|javascript:|vbscript:|file:)/i.test(val)) {
      return { ok: false, reason: `External or unsafe URL "${val}" is not allowed in standalone visual HTML` };
    }
    const cleanRel = safeDecodeUri(val.split(/[?#]/)[0]);
    if (!cleanRel) continue;
    const resolved = resolve(htmlDir, cleanRel);
    if (!isPathInside(resolved, htmlDir)) {
      return { ok: false, reason: `Local asset reference "${val}" escapes the visual directory` };
    }
  }

  return { ok: true };
}

function findExecutableOnPath(names, { env = process.env, platform = process.platform, existsImpl = existsSync } = {}) {
  const pathVal = env?.PATH || env?.Path || "";
  if (!pathVal) return null;
  const dirs = pathVal.split(delimiter).filter(Boolean);
  const exts = platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of dirs) {
    for (const name of names) {
      for (const ext of exts) {
        const candidate = join(dir, `${name}${ext}`);
        try {
          if (existsImpl(candidate)) return candidate;
        } catch {
        }
      }
    }
  }
  return null;
}

export function findHeadlessBrowser({
  explicitPath = "",
  env = process.env,
  platform = process.platform,
  homeDir = homedir(),
  existsImpl = existsSync,
} = {}) {
  const directCandidates = [explicitPath, env?.CHROME_PATH, env?.CHROMIUM_PATH].filter(Boolean);
  for (const candidate of directCandidates) {
    try {
      if (existsImpl(candidate)) return candidate;
    } catch {
    }
  }

  const pathFound = findExecutableOnPath(
    ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"],
    { env, platform, existsImpl },
  );
  if (pathFound) return pathFound;

  if (platform === "darwin") {
    const macCandidates = [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      join(homeDir, "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
    for (const candidate of macCandidates) {
      if (existsImpl(candidate)) return candidate;
    }
  }

  if (platform === "win32") {
    const bases = [env?.ProgramFiles, env?.["ProgramFiles(x86)"], env?.LOCALAPPDATA].filter(Boolean);
    const rels = [
      join("Google", "Chrome", "Application", "chrome.exe"),
      join("Chromium", "Application", "chrome.exe"),
      join("BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      join("Microsoft", "Edge", "Application", "msedge.exe"),
    ];
    for (const base of bases) {
      for (const rel of rels) {
        const candidate = join(base, rel);
        if (existsImpl(candidate)) return candidate;
      }
    }
  }

  return null;
}

export function renderVisualHtml({
  htmlPath,
  outPath,
  width = 960,
  height = 640,
  scale = 2,
  browserPath = "",
  timeoutMs = 30000,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
  existsImpl = existsSync,
  spawnImpl = spawnSync,
} = {}) {
  if (!htmlPath) throw new Error("Input HTML path is required");
  if (!outPath) throw new Error("Output PNG path (--out) is required");
  if (!Number.isInteger(width) || width < 120 || width > 4096) {
    throw new Error(`Invalid width "${width}" (expected integer 120..4096)`);
  }
  if (!Number.isInteger(height) || height < 120 || height > 4096) {
    throw new Error(`Invalid height "${height}" (expected integer 120..4096)`);
  }
  if (!Number.isInteger(scale) || scale < 1 || scale > 4) {
    throw new Error(`Invalid scale "${scale}" (expected integer 1..4)`);
  }

  const absHtml = resolve(htmlPath);
  const absOut = resolve(outPath);
  if (!existsSync(absHtml)) {
    throw new Error(`Visual HTML file not found: ${absHtml}`);
  }
  if (isSensitivePath(absHtml, { homeDir })) {
    throw new Error(`Refusing to render sensitive path: ${absHtml}`);
  }
  if (isSensitivePath(absOut, { homeDir })) {
    throw new Error(`Refusing to write to sensitive path: ${absOut}`);
  }

  const html = readFileSync(absHtml, "utf8");
  const check = validateStandaloneVisualHtml(html, dirname(absHtml));
  if (!check.ok) {
    throw new Error(check.reason);
  }

  const browser = findHeadlessBrowser({ explicitPath: browserPath, env, platform, homeDir, existsImpl });
  if (!browser) {
    return {
      ok: false,
      exitCode: 1,
      code: "browser_not_found",
      error: "No headless Chromium/Chrome/Edge/Brave binary found. Set CHROME_PATH or use standalone .svg visuals.",
    };
  }

  mkdirSync(dirname(absOut), { recursive: true });
  const profileDir = mkdtempSync(join(tmpdir(), "ark-chrome-"));
  try {
    const fileUrl = pathToFileURL(absHtml).href;
    const isLinuxRoot =
      platform === "linux" && typeof process.getuid === "function" && process.getuid() === 0;
    const buildArgs = (noSandbox) => [
      "--headless=new",
      "--disable-gpu",
      ...(noSandbox ? ["--no-sandbox"] : []),
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-sync",
      "--mute-audio",
      "--hide-scrollbars",
      `--user-data-dir=${profileDir}`,
      `--force-device-scale-factor=${scale}`,
      `--window-size=${width},${height}`,
      `--screenshot=${absOut}`,
      fileUrl,
    ];

    let res = spawnImpl(browser, buildArgs(isLinuxRoot), {
      encoding: "utf8",
      timeout: timeoutMs,
      env,
    });

    if (
      platform === "linux" &&
      !isLinuxRoot &&
      (res.status !== 0 || !existsSync(absOut)) &&
      /sandbox/i.test(String(res.stderr || ""))
    ) {
      res = spawnImpl(browser, buildArgs(true), {
        encoding: "utf8",
        timeout: timeoutMs,
        env,
      });
    }

    if (res.error) {
      throw new Error(`Failed to run headless browser "${browser}": ${res.error.message}`);
    }
    if (!existsSync(absOut)) {
      const detail = String(res.stderr || res.stdout || "").trim().slice(0, 400);
      throw new Error(
        `Headless browser exited with status ${res.status} without creating PNG${detail ? `: ${detail}` : ""}`,
      );
    }

    const buf = readFileSync(absOut);
    const info = inspectImageBuffer(buf);
    if (!info || info.format !== "png") {
      throw new Error(`Rendered output is not a valid PNG file: ${absOut}`);
    }

    return {
      ok: true,
      htmlPath: absHtml,
      outPath: absOut,
      width,
      height,
      scale,
      pixelWidth: info.width,
      pixelHeight: info.height,
      bytes: buf.length,
      browser,
    };
  } finally {
    rmSync(profileDir, { recursive: true, force: true });
  }
}

function buildImagePart(filePath, referenceType, { homeDir = homedir() } = {}) {
  const abs = resolve(filePath);
  if (!existsSync(abs)) {
    throw new Error(`Input image file not found: ${abs}`);
  }
  if (isSensitivePath(abs, { homeDir }) && !isAllowedBrainRaster(abs, { homeDir })) {
    throw new Error(`Refusing to read sensitive path as image input: ${abs}`);
  }
  const st = statSync(abs);
  if (st.size <= 0 || st.size > MAX_VISUAL_BYTES) {
    throw new Error(`Image input size out of bounds (1..${MAX_VISUAL_BYTES} bytes): ${abs}`);
  }
  const ext = extname(abs).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime || ext === ".svg") {
    throw new Error(`Unsupported raster input extension "${ext}" (expected .png, .jpg, .jpeg, .webp, .gif)`);
  }
  const buf = readFileSync(abs);
  const info = inspectImageBuffer(buf);
  if (!info) {
    throw new Error(`File is not a valid binary raster image: ${abs}`);
  }
  const part = {
    type: "image",
    mime_type: info.mimeType,
    data: buf.toString("base64"),
  };
  if (referenceType) {
    part.annotations = [{ type: "image_metadata", reference_type: referenceType }];
  }
  return part;
}

function writeAtomicFile(destPath, content) {
  mkdirSync(dirname(destPath), { recursive: true });
  const tmp = `${destPath}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`;
  writeFileSync(tmp, content);
  renameSync(tmp, destPath);
}

function withSuffixPath(outPath, newExt) {
  const dir = dirname(outPath);
  const base = basename(outPath, extname(outPath));
  return join(dir, `${base}${newExt}`);
}

function withIndexedPath(outPath, index) {
  const dir = dirname(outPath);
  const ext = extname(outPath) || ".png";
  const base = basename(outPath, extname(outPath));
  return join(dir, `${base}_${index}${ext}`);
}

async function postJsonTransport(urlStr, { headers, body, timeoutMs, env, fetchImpl, lookupImpl }) {
  const signal = AbortSignal.timeout(timeoutMs);
  if (fetchImpl) {
    const resp = await fetchImpl(urlStr, { method: "POST", headers, body, signal });
    const text = await resp.text();
    const retryAfter = resp.headers?.get ? resp.headers.get("retry-after") : null;
    return { status: resp.status, text, retryAfter };
  }

  const { url, addresses } = await assertSafeUrl(urlStr, { lookupImpl });
  const proxyUrl = resolveProxyForUrl(url, env);
  const resp = proxyUrl
    ? await proxiedHttpFetch(url, proxyUrl, { method: "POST", headers, body, signal })
    : await pinnedHttpFetch(url, { method: "POST", headers, body, addresses, signal });
  const text = await resp.text();
  const retryAfter = resp.headers?.get ? resp.headers.get("retry-after") : null;
  return { status: resp.status, text, retryAfter };
}

export async function callNanoBanana3({
  mode,
  prompt = "",
  inputPath = "",
  maskPath = "",
  outPath,
  ratio = "3:2",
  size = "2K",
  thinking = "",
  previousInteractionId = "",
  timeoutMs = 300000,
  apiUrl = NB3_API_URL,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
  existsImpl = existsSync,
  fetchImpl = null,
  lookupImpl = null,
  spawnImpl = spawnSync,
  sleepImpl = defaultSleep,
} = {}) {
  if (!VALID_NB3_MODES.has(mode)) {
    throw new Error(`Unsupported nb3 mode "${mode}". Valid: ${[...VALID_NB3_MODES].join(", ")}`);
  }
  if (!outPath) throw new Error("Output path (--out) is required");
  if (!VALID_NB3_RATIOS.has(ratio)) {
    throw new Error(`Unsupported aspect ratio "${ratio}". Valid: ${[...VALID_NB3_RATIOS].join(", ")}`);
  }
  if (!VALID_NB3_SIZES.has(size)) {
    throw new Error(`Unsupported size "${size}". Valid: ${[...VALID_NB3_SIZES].join(", ")}`);
  }
  if (thinking && !VALID_NB3_THINKING.has(thinking)) {
    throw new Error(`Unsupported thinking level "${thinking}". Valid: minimal, medium, high`);
  }
  if ((mode === "restyle" || mode === "upscale") && !inputPath && !previousInteractionId) {
    throw new Error(`--input (or --previous-interaction-id) is required for mode "${mode}"`);
  }
  if (maskPath && !inputPath) {
    throw new Error("--input is required when passing --mask");
  }
  if (maskPath && extname(maskPath).toLowerCase() !== ".png") {
    throw new Error("--mask must be a PNG file");
  }
  if (mode === "upscale" && size === "1K") {
    throw new Error("upscale requires --size 2K, 4K, or 8K");
  }
  if (mode === "upscale" && prompt) {
    throw new Error("upscale takes image-only input; omit --prompt");
  }
  if (!prompt && !inputPath && !previousInteractionId) {
    throw new Error("Provide --prompt and/or --input");
  }

  const absOut = resolve(outPath);
  if (isSensitivePath(absOut, { homeDir })) {
    throw new Error(`Refusing to write to sensitive path: ${absOut}`);
  }

  const resolvedThinking =
    thinking ||
    (mode === "restyle" || mode === "transparent" || (mode === "generate" && size !== "1K")
      ? "high"
      : "medium");

  const apiKey = String(env?.GEMINI_API_KEY || "").trim();

  if (apiKey) {
    const inputs = [];
    if (maskPath) {
      inputs.push(buildImagePart(inputPath, "base_image", { homeDir }));
      inputs.push(buildImagePart(maskPath, "mask", { homeDir }));
      if (prompt) inputs.push({ type: "text", text: prompt });
    } else {
      if (prompt) inputs.push({ type: "text", text: prompt });
      if (inputPath) inputs.push(buildImagePart(inputPath, null, { homeDir }));
    }

    const responseFormat = { type: "image", image_size: size };
    if (mode !== "upscale" && !maskPath) {
      responseFormat.aspect_ratio = ratio;
    }
    if (mode === "transparent") {
      responseFormat.background = "transparent";
      responseFormat.mime_type = "image/png";
    } else if (mode !== "svg") {
      responseFormat.mime_type = "image/png";
    }

    const generationConfig = {};
    if (mode !== "upscale") {
      generationConfig.thinking_level = resolvedThinking;
    }
    if (mode === "svg") {
      generationConfig.image_config = { task: "svg_layering" };
    } else if (mode === "upscale") {
      generationConfig.image_config = { task: "upscale" };
    }

    const payload = {
      model: NB3_MODEL,
      input: inputs,
      response_format: responseFormat,
    };
    if (previousInteractionId) {
      payload.previous_interaction_id = previousInteractionId;
    }
    if (mode === "svg" || maskPath) {
      payload.response_modalities = ["text", "image"];
    }
    if (Object.keys(generationConfig).length > 0) {
      payload.generation_config = generationConfig;
    }

    const body = JSON.stringify(payload);
    const headers = {
      "x-goog-api-key": apiKey,
      "content-type": "application/json",
      "api-revision": NB3_API_REVISION,
      "user-agent": DEFAULT_USER_AGENT,
    };

    let data = null;
    for (let attempt = 0; attempt <= MAX_NB3_RETRIES; attempt++) {
      try {
        const res = await postJsonTransport(apiUrl, { headers, body, timeoutMs, env, fetchImpl, lookupImpl });
        if (res.status >= 200 && res.status < 300) {
          data = JSON.parse(res.text);
          break;
        }
        if (RETRYABLE_HTTP.has(res.status) && attempt < MAX_NB3_RETRIES) {
          const waitMs = parseRetryAfterMs(res.retryAfter, 15000) ?? 2000 * 2 ** attempt;
          await sleepImpl(waitMs);
          continue;
        }
        throw new Error(`Nano Banana 3 HTTP ${res.status}: ${res.text.slice(0, 500)}`);
      } catch (err) {
        if (isTransientNetworkError(err) && attempt < MAX_NB3_RETRIES) {
          await sleepImpl(2000 * 2 ** attempt);
          continue;
        }
        throw new Error(formatNetworkError(err));
      }
    }

    const wrote = [];
    for (const step of data?.steps || []) {
      if (!step || typeof step !== "object" || step.type !== "model_output") continue;
      for (const item of step.content || []) {
        if (!item || typeof item !== "object" || item.type !== "image" || !item.data) continue;
        const mime = String(item.mime_type || "image/png").toLowerCase();
        const raw = Buffer.from(item.data, "base64");
        let dest;
        if (mode === "svg") {
          dest = mime.includes("svg") ? withSuffixPath(absOut, ".svg") : withSuffixPath(absOut, "_preview.png");
        } else {
          dest = wrote.length === 0 ? absOut : withIndexedPath(absOut, wrote.length + 1);
        }
        writeAtomicFile(dest, raw);
        wrote.push(dest);
      }
    }

    if (wrote.length === 0) {
      throw new Error("Nano Banana 3 response contained no image blocks");
    }

    return {
      ok: true,
      backend: "interactions-api",
      mode,
      model: NB3_MODEL,
      interactionId: typeof data?.id === "string" ? data.id : null,
      primaryFile: wrote[0],
      files: wrote,
    };
  }

  const geminiBin = findExecutableOnPath(["gemini-api"], { env, platform, existsImpl });
  if (geminiBin) {
    if (inputPath) buildImagePart(inputPath, null, { homeDir });
    if (maskPath) buildImagePart(maskPath, "mask", { homeDir });
    mkdirSync(dirname(absOut), { recursive: true });

    const cliArgs = ["image"];
    if (prompt) cliArgs.push(prompt);
    cliArgs.push("-m", NB3_MODEL, "--image-size", size);
    if (mode !== "upscale" && !maskPath) {
      cliArgs.push("--aspect-ratio", ratio);
    }
    if (mode === "transparent") {
      cliArgs.push("--background", "transparent", "--output-mime-type", "image/png");
    } else if (mode === "svg") {
      cliArgs.push("--task", "svg_layering");
    } else if (mode === "upscale") {
      cliArgs.push("--task", "upscale", "--output-mime-type", "image/png");
    } else {
      cliArgs.push("--output-mime-type", "image/png");
    }
    if (mode !== "upscale") {
      cliArgs.push("--thinking-level", resolvedThinking);
    }
    if (inputPath) cliArgs.push("-i", resolve(inputPath));
    if (maskPath) cliArgs.push("--mask", resolve(maskPath));
    if (previousInteractionId) cliArgs.push("--previous-interaction-id", previousInteractionId);
    cliArgs.push("--out", absOut, "-o", "json");

    const res = spawnImpl(geminiBin, cliArgs, {
      encoding: "utf8",
      timeout: timeoutMs,
      env,
    });
    if (res.error) {
      throw new Error(`Failed to run gemini-api CLI: ${res.error.message}`);
    }
    if (res.status !== 0) {
      const stderr = String(res.stderr || res.stdout || "").trim();
      if (res.status === 3 || /auth|api.?key|login|configure/i.test(stderr)) {
        return {
          ok: false,
          exitCode: 3,
          code: "missing_api_key",
          error: `gemini-api authentication required (${stderr.slice(0, 240)}). Use Antigravity generate_image + copy-visual or HTML/SVG render-html.`,
        };
      }
      throw new Error(`gemini-api exited ${res.status}: ${stderr.slice(0, 500)}`);
    }

    let parsed = null;
    try {
      parsed = JSON.parse(String(res.stdout || "{}"));
    } catch {
      parsed = null;
    }
    const files = Array.isArray(parsed?.paths) && parsed.paths.length > 0
      ? parsed.paths.map((p) => resolve(String(p)))
      : parsed?.path
        ? [resolve(String(parsed.path))]
        : existsSync(absOut)
          ? [absOut]
          : [];
    if (files.length === 0 || !files.every((f) => existsSync(f))) {
      throw new Error("gemini-api completed without producing an output image file");
    }

    return {
      ok: true,
      backend: "gemini-api-cli",
      mode,
      model: NB3_MODEL,
      interactionId: typeof parsed?.response_id === "string" ? parsed.response_id : null,
      primaryFile: files[0],
      files,
    };
  }

  return {
    ok: false,
    exitCode: 3,
    code: "missing_api_key",
    error:
      "GEMINI_API_KEY is not set and gemini-api CLI was not found. Use Antigravity generate_image + copy-visual or HTML/SVG render-html.",
  };
}

export function copyVisualAsset({ srcPath, outPath, homeDir = homedir() } = {}) {
  if (!srcPath) throw new Error("Source image path is required");
  if (!outPath) throw new Error("Destination path (--out) is required");
  const absSrc = resolve(srcPath);
  const absOut = resolve(outPath);

  if (!existsSync(absSrc)) {
    throw new Error(`Source image not found: ${absSrc}`);
  }
  if (isSensitivePath(absSrc, { homeDir }) && !isAllowedBrainRaster(absSrc, { homeDir })) {
    throw new Error(`Refusing to copy from sensitive path: ${absSrc}`);
  }
  if (isSensitivePath(absOut, { homeDir })) {
    throw new Error(`Refusing to write to sensitive path: ${absOut}`);
  }

  const st = statSync(absSrc);
  if (!st.isFile() || st.size <= 0 || st.size > MAX_VISUAL_BYTES) {
    throw new Error(`Source image must be a non-empty file <= ${MAX_VISUAL_BYTES} bytes: ${absSrc}`);
  }

  const buf = readFileSync(absSrc);
  const info = inspectImageBuffer(buf);
  if (!info) {
    throw new Error(`Source file is not a valid raster image (PNG/JPEG/WEBP/GIF): ${absSrc}`);
  }

  writeAtomicFile(absOut, buf);
  return {
    ok: true,
    srcPath: absSrc,
    outPath: absOut,
    format: info.format,
    mimeType: info.mimeType,
    width: info.width,
    height: info.height,
    bytes: buf.length,
  };
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function makeHeadingId(text, seenIds) {
  const base =
    String(text || "")
      .normalize("NFC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]+/gu, "")
      .trim()
      .replace(/\s+/g, "-") || "section";
  const count = seenIds.get(base) || 0;
  seenIds.set(base, count + 1);
  return count === 0 ? base : `${base}-${count + 1}`;
}

function resolveInlineImageDataUri(rawSrc, reportDir, state) {
  const src = String(rawSrc || "").trim();
  if (!src) throw new Error("Empty image source in report Markdown");
  if (/^data:image\//i.test(src)) return src;
  if (/^https?:\/\//i.test(src)) return src;
  if (/^(?:javascript|vbscript|file|data):/i.test(src)) {
    throw new Error(`Unsafe image scheme in report Markdown: ${src}`);
  }

  const cleanRel = safeDecodeUri(src.split(/[?#]/)[0]);
  const absImg = resolve(reportDir, cleanRel);
  if (!isPathInside(absImg, reportDir)) {
    throw new Error(`Refusing to inline image outside report directory: ${src}`);
  }
  if (!existsSync(absImg) || !statSync(absImg).isFile()) {
    throw new Error(`Referenced visual asset not found: ${src}`);
  }
  const st = statSync(absImg);
  if (st.size <= 0 || st.size > MAX_VISUAL_BYTES) {
    throw new Error(`Referenced visual asset has invalid size (${st.size} bytes): ${src}`);
  }

  const ext = extname(absImg).toLowerCase();
  const buf = readFileSync(absImg);
  if (ext === ".svg") {
    const svgText = buf.toString("utf8");
    if (!/<svg\b/i.test(svgText) || /<script\b/i.test(svgText)) {
      throw new Error(`Invalid or unsafe SVG asset: ${src}`);
    }
    state.inlinedImages++;
    return `data:image/svg+xml;base64,${buf.toString("base64")}`;
  }

  const info = inspectImageBuffer(buf);
  if (!info) {
    throw new Error(`Referenced visual asset is not a valid raster image: ${src}`);
  }
  state.inlinedImages++;
  return `data:${info.mimeType};base64,${buf.toString("base64")}`;
}

function parseStandaloneImageLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("![")) return null;
  let pos = 2;
  let bDepth = 1;
  while (pos < trimmed.length && bDepth > 0) {
    const ch = trimmed[pos];
    if (ch === "\\") {
      pos += 2;
      continue;
    }
    if (ch === "[") bDepth++;
    else if (ch === "]") bDepth--;
    if (bDepth > 0) pos++;
  }
  if (bDepth !== 0 || trimmed[pos + 1] !== "(") return null;
  const alt = trimmed.slice(2, pos).trim();
  let urlPos = pos + 2;
  let pDepth = 1;
  while (urlPos < trimmed.length && pDepth > 0) {
    const ch = trimmed[urlPos];
    if (ch === "\\") {
      urlPos += 2;
      continue;
    }
    if (ch === "(") pDepth++;
    else if (ch === ")") pDepth--;
    if (pDepth > 0) urlPos++;
  }
  if (pDepth !== 0 || urlPos !== trimmed.length - 1) return null;
  let dest = trimmed.slice(pos + 2, urlPos).trim();
  if (dest.startsWith("<") && dest.includes(">")) {
    dest = dest.slice(1, dest.indexOf(">")).trim();
  } else {
    const sp = dest.search(/\s/);
    if (sp !== -1) dest = dest.slice(0, sp);
  }
  return { alt, src: dest };
}

function renderInlineMarkdown(text, { reportDir, state }) {
  const tokenPrefix = `@@ARK_${randomBytes(6).toString("hex")}_`;
  const tokens = [];
  const stash = (html) => {
    const key = `${tokenPrefix}${tokens.length}@@`;
    tokens.push(html);
    return key;
  };

  let out = "";
  let i = 0;
  const raw = String(text || "");
  while (i < raw.length) {
    if (raw[i] === "`") {
      let tickLen = 0;
      while (i + tickLen < raw.length && raw[i + tickLen] === "`") tickLen++;
      let closePos = -1;
      let j = i + tickLen;
      while (j < raw.length) {
        if (raw[j] !== "`") {
          j++;
          continue;
        }
        let run = 0;
        while (j + run < raw.length && raw[j + run] === "`") run++;
        if (run === tickLen) {
          closePos = j;
          break;
        }
        j += run;
      }
      if (closePos !== -1) {
        const inner = raw.slice(i + tickLen, closePos).trim();
        out += stash(`<code>${escapeHtml(inner)}</code>`);
        i = closePos + tickLen;
        continue;
      }
      out += raw.slice(i, i + tickLen);
      i += tickLen;
      continue;
    }
    out += raw[i++];
  }

  let linked = "";
  let k = 0;
  while (k < out.length) {
    const isImg = out[k] === "!" && out[k + 1] === "[";
    if (isImg || out[k] === "[") {
      const openIdx = isImg ? k + 1 : k;
      let pos = openIdx + 1;
      let bDepth = 1;
      while (pos < out.length && bDepth > 0) {
        const ch = out[pos];
        if (ch === "\\") {
          pos += 2;
          continue;
        }
        if (ch === "[") bDepth++;
        else if (ch === "]") bDepth--;
        if (bDepth > 0) pos++;
      }
      if (bDepth === 0 && out[pos + 1] === "(") {
        const label = out.slice(openIdx + 1, pos);
        let urlPos = pos + 2;
        let pDepth = 1;
        while (urlPos < out.length && pDepth > 0) {
          const ch = out[urlPos];
          if (ch === "\\") {
            urlPos += 2;
            continue;
          }
          if (ch === "(") pDepth++;
          else if (ch === ")") pDepth--;
          if (pDepth > 0) urlPos++;
        }
        if (pDepth === 0) {
          let dest = out.slice(pos + 2, urlPos).trim();
          if (dest.startsWith("<") && dest.includes(">")) {
            dest = dest.slice(1, dest.indexOf(">")).trim();
          } else {
            const sp = dest.search(/\s/);
            if (sp !== -1) dest = dest.slice(0, sp);
          }
          if (isImg) {
            const dataUri = resolveInlineImageDataUri(dest, reportDir, state);
            linked += stash(`<img src="${escapeHtml(dataUri)}" alt="${escapeHtml(label.trim())}" />`);
            k = urlPos + 1;
            continue;
          }
          if (/^(?:https?:\/\/|mailto:|#)/i.test(dest)) {
            const renderedLabel = formatEmphasis(escapeHtml(label));
            const relAttrs = /^https?:\/\//i.test(dest)
              ? ' target="_blank" rel="noopener noreferrer"'
              : "";
            linked += stash(`<a href="${escapeHtml(dest)}"${relAttrs}>${renderedLabel}</a>`);
            k = urlPos + 1;
            continue;
          }
        }
      }
    }
    linked += out[k++];
  }

  linked = linked.replace(/<(https?:\/\/[^\s<>]+)>/gi, (_m, url) =>
    stash(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`),
  );

  let html = formatEmphasis(escapeHtml(linked));
  for (let idx = tokens.length - 1; idx >= 0; idx--) {
    html = html.split(`${tokenPrefix}${idx}@@`).join(tokens[idx]);
  }
  return html;
}

function formatEmphasis(escapedText) {
  return escapedText
    .replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/~~([^~]+?)~~/g, "<del>$1</del>")
    .replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
      continue;
    }
    if (trimmed[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += trimmed[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableAlignments(line) {
  if (!/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)) return null;
  return splitTableRow(line).map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
}

function isSourceCaptionLine(line) {
  return /^\*(?:Sources?|Источники?)\s*:[^*\n].*\*\s*$/i.test(line.trim());
}

const REPORT_HTML_CSS = `
:root {
  color-scheme: light;
  --bg: #ffffff;
  --ink: #111111;
  --muted: #575b5f;
  --hairline: #d8dce0;
  --code-bg: #f5f5f7;
  --accent: #1d4ed8;
}
* { box-sizing: border-box; }
html { background: var(--bg); color: var(--ink); }
body {
  margin: 0;
  padding: 48px 24px 72px;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 16px;
  line-height: 1.65;
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
}
main { max-width: 780px; margin: 0 auto; }
h1, h2, h3, h4, h5, h6 {
  color: var(--ink);
  letter-spacing: -0.015em;
  line-height: 1.25;
  margin-top: 2.1em;
  margin-bottom: 0.6em;
}
h1 { font-size: 2rem; margin-top: 0; padding-bottom: 0.5em; border-bottom: 1px solid var(--hairline); }
h2 { font-size: 1.38rem; }
h3 { font-size: 1.12rem; }
p { margin: 0 0 1.05em; }
a { color: var(--accent); text-decoration: none; border-bottom: 1px solid rgba(29, 78, 216, 0.28); }
a:hover { border-bottom-color: var(--accent); }
hr { border: 0; border-top: 1px solid var(--hairline); margin: 2.2em 0; }
blockquote {
  margin: 1.4em 0;
  padding: 0.1em 0 0.1em 1.1em;
  border-left: 2px solid var(--hairline);
  color: var(--muted);
}
ul, ol { margin: 0 0 1.2em; padding-left: 1.5em; }
li { margin: 0.35em 0; }
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.88em;
  background: var(--code-bg);
  padding: 0.12em 0.36em;
  border-radius: 3px;
}
pre {
  background: var(--code-bg);
  padding: 16px 18px;
  overflow-x: auto;
  border-radius: 4px;
  margin: 1.3em 0;
}
pre code { background: none; padding: 0; font-size: 0.85em; }
table {
  width: 100%;
  border-collapse: collapse;
  margin: 1.6em 0;
  font-size: 0.92rem;
  font-variant-numeric: tabular-nums;
}
th, td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--hairline);
  vertical-align: top;
}
thead th {
  font-weight: 600;
  color: var(--ink);
  border-bottom: 1.5px solid var(--ink);
}
figure.report-figure {
  margin: 2.2em calc(50% - min(480px, 50vw - 24px));
  max-width: 960px;
  text-align: center;
}
figure.report-figure img {
  display: block;
  width: 100%;
  height: auto;
  margin: 0 auto;
  background: var(--bg);
}
figure.report-figure figcaption {
  margin-top: 10px;
  font-size: 0.85rem;
  color: var(--muted);
  text-align: left;
}
img { max-width: 100%; height: auto; }
@media print {
  body { padding: 0; font-size: 11pt; }
  main { max-width: none; }
  figure.report-figure { margin: 1.4em 0; max-width: none; break-inside: avoid; }
  table, pre, blockquote { break-inside: avoid; }
  a { color: var(--ink); border-bottom: none; }
}
`.trim();

export function exportReportHtml({ reportPath, outPath = "" } = {}) {
  if (!reportPath) throw new Error("Report Markdown path is required");
  const absReport = resolve(reportPath);
  if (!existsSync(absReport) || !statSync(absReport).isFile()) {
    throw new Error(`Report file not found: ${absReport}`);
  }
  const absOut = outPath ? resolve(outPath) : `${absReport.replace(/\.md$/i, "")}.html`;
  const reportDir = dirname(absReport);
  const rawMd = readFileSync(absReport, "utf8");
  const lines = rawMd.split(/\r?\n/);

  const state = { inlinedImages: 0 };
  const seenIds = new Map();
  let docTitle = basename(absReport, extname(absReport));
  let titleCaptured = false;
  const blocks = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    const fenceMatch = line.trimStart().match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceMatch && !(fenceMatch[1][0] === "`" && fenceMatch[2].includes("`"))) {
      const fChar = fenceMatch[1][0];
      const fLen = fenceMatch[1].length;
      const lang = fenceMatch[2].trim().split(/\s+/)[0] || "";
      const codeLines = [];
      i++;
      const closeRe = new RegExp(`^${fChar}{${fLen},}\\s*$`);
      while (i < lines.length && !closeRe.test(lines[i].trimStart())) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : "";
      blocks.push(`<pre><code${cls}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      if (level === 1 && !titleCaptured) {
        docTitle = headingText;
        titleCaptured = true;
      }
      const id = makeHeadingId(headingText, seenIds);
      blocks.push(`<h${level} id="${escapeHtml(id)}">${renderInlineMarkdown(headingText, { reportDir, state })}</h${level}>`);
      i++;
      continue;
    }

    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      blocks.push("<hr />");
      i++;
      continue;
    }

    const standaloneImg = parseStandaloneImageLine(line);
    if (standaloneImg) {
      const dataUri = resolveInlineImageDataUri(standaloneImg.src, reportDir, state);
      let captionHtml = "";
      let nextIdx = i + 1;
      if (nextIdx < lines.length && !lines[nextIdx].trim()) nextIdx++;
      if (nextIdx < lines.length && isSourceCaptionLine(lines[nextIdx])) {
        const capRaw = lines[nextIdx].trim().slice(1, -1).trim();
        captionHtml = `<figcaption>${renderInlineMarkdown(capRaw, { reportDir, state })}</figcaption>`;
        i = nextIdx + 1;
      } else {
        i++;
      }
      blocks.push(
        `<figure class="report-figure"><img src="${escapeHtml(dataUri)}" alt="${escapeHtml(standaloneImg.alt)}" />${captionHtml}</figure>`,
      );
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length) {
      const aligns = parseTableAlignments(lines[i + 1]);
      if (aligns) {
        const headers = splitTableRow(line);
        i += 2;
        const bodyRows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
          bodyRows.push(splitTableRow(lines[i]));
          i++;
        }
        const ths = headers
          .map((cell, idx) => {
            const align = aligns[idx] || "left";
            return `<th style="text-align:${align}">${renderInlineMarkdown(cell, { reportDir, state })}</th>`;
          })
          .join("");
        const trs = bodyRows
          .map((row) => {
            const tds = headers
              .map((_, idx) => {
                const align = aligns[idx] || "left";
                return `<td style="text-align:${align}">${renderInlineMarkdown(row[idx] ?? "", { reportDir, state })}</td>`;
              })
              .join("");
            return `<tr>${tds}</tr>`;
          })
          .join("");
        blocks.push(`<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
        continue;
      }
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      blocks.push(
        `<blockquote><p>${renderInlineMarkdown(quoteLines.join(" ").trim(), { reportDir, state })}</p></blockquote>`,
      );
      continue;
    }

    const ulMatch = line.match(/^(\s*)[-*+]\s+(.+)$/);
    const olMatch = line.match(/^(\s*)\d+\.\s+(.+)$/);
    if (ulMatch || olMatch) {
      const tag = ulMatch ? "ul" : "ol";
      const itemRe = ulMatch ? /^(\s*)[-*+]\s+(.+)$/ : /^(\s*)\d+\.\s+(.+)$/;
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(itemRe);
        if (!m) break;
        items.push(`<li>${renderInlineMarkdown(m[2].trim(), { reportDir, state })}</li>`);
        i++;
      }
      blocks.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }

    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (!curTrim) break;
      if (
        /^(#{1,6})\s+/.test(cur) ||
        /^(`{3,}|~{3,})/.test(cur.trimStart()) ||
        /^(?:[-*_]\s*){3,}$/.test(curTrim) ||
        /^\s*>\s?/.test(cur) ||
        /^(\s*)(?:[-*+]|\d+\.)\s+/.test(cur) ||
        parseStandaloneImageLine(cur) ||
        (cur.includes("|") && i + 1 < lines.length && parseTableAlignments(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(curTrim);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push(`<p>${renderInlineMarkdown(paraLines.join(" "), { reportDir, state })}</p>`);
    } else {
      i++;
    }
  }

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(docTitle)}</title>
<style>
${REPORT_HTML_CSS}
</style>
</head>
<body>
<main>
${blocks.join("\n")}
</main>
</body>
</html>
`;

  writeAtomicFile(absOut, html);
  return {
    ok: true,
    reportPath: absReport,
    htmlPath: absOut,
    title: docTitle,
    inlinedImages: state.inlinedImages,
    bytes: Buffer.byteLength(html, "utf8"),
  };
}
