// Deterministic citation, redirect, hallucinated-URL, and link-liveness auditor for research reports.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { resolveUrl } from "./fetch.mjs";
import { isPathInside } from "./guard.mjs";
import { isGroundingRedirect, normalizeUrl } from "./ssrf.mjs";

const PLACEHOLDER_URL_RE =
  /^(?:url|link|todo|tbd|https?:\/\/(?:www\.)?(?:example\.(?:com|org|net)|placeholder\b)(?:\/.*)?)$/i;
const UNRESOLVED_MARKER_RE = /(?:\[(?:TODO|TBD|PLACEHOLDER|INSERT[^\]]*)\]|\{\{[^}]+\}\})/g;
const UNSAFE_SCHEME_RE = /^(?:javascript|data|vbscript):/i;
const MALFORMED_URL_RE = /^(?:(?:htps?|ttps?):\/\/|https?:\/(?!\/)|www\.[a-z0-9.-]+\.[a-z]{2,})/i;

// CommonMark-aware inline code span stripper (matches exact n-backtick opener to n-backtick closer).
function stripInlineCodeSpans(line) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      out += line[i++];
      continue;
    }
    let tickLen = 0;
    while (i + tickLen < line.length && line[i + tickLen] === "`") tickLen++;
    let closePos = -1;
    let j = i + tickLen;
    while (j < line.length) {
      if (line[j] !== "`") {
        j++;
        continue;
      }
      let run = 0;
      while (j + run < line.length && line[j + run] === "`") run++;
      if (run === tickLen) {
        closePos = j + run;
        break;
      }
      j += run;
    }
    if (closePos !== -1) {
      out += " ".repeat(closePos - i);
      i = closePos;
    } else {
      out += line.slice(i, i + tickLen);
      i += tickLen;
    }
  }
  return out;
}

function stripCodeBlocksAndInlineCode(markdown) {
  const lines = String(markdown || "").split(/\r?\n/);
  const kept = [];
  let fence = null;
  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!fence) {
      const open = trimmed.match(/^(`{3,}|~{3,})/);
      if (open && !(open[1][0] === "`" && trimmed.slice(open[1].length).includes("`"))) {
        fence = { char: open[1][0], len: open[1].length };
        kept.push("");
        continue;
      }
      kept.push(stripInlineCodeSpans(line));
    } else {
      const close = new RegExp(`^${fence.char}{${fence.len},}\\s*$`);
      if (close.test(trimmed)) fence = null;
      kept.push("");
    }
  }
  return kept.join("\n");
}

const TRAILING_BARE_PUNCT_RE = /[.,;:!?*_~»›"'`\u201d\u2019]+$/;
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function maskRanges(text, spans) {
  if (!spans.length) return text;
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  let out = "";
  let cursor = 0;
  for (const [start, end] of sorted) {
    const s = Math.max(cursor, start);
    const e = Math.max(s, end);
    if (s > cursor) out += text.slice(cursor, s);
    out += " ".repeat(e - s);
    cursor = e;
  }
  if (cursor < text.length) out += text.slice(cursor);
  return out;
}

// Parses inline Markdown links [label](destination) supporting nested brackets (e.g. [[T1] Src](url))
// and balanced parentheses inside URLs (e.g. Wikipedia links). Also returns character spans (including
// images ![alt](src)) so bare-URL scanning never re-captures wrapped inline destinations.
function extractInlineLinksWithSpans(cleaned) {
  const links = [];
  const images = [];
  const spans = [];
  let i = 0;

  while (i < cleaned.length) {
    const openBracket = cleaned.indexOf("[", i);
    if (openBracket === -1) break;
    const isImage = openBracket > 0 && cleaned[openBracket - 1] === "!";

    // Track nested bracket depth inside [label]
    let pos = openBracket + 1;
    let bDepth = 1;
    while (pos < cleaned.length && bDepth > 0) {
      const ch = cleaned[pos];
      if (ch === "\\") {
        pos += 2;
        continue;
      }
      if (ch === "\n") break;
      if (ch === "[") bDepth++;
      else if (ch === "]") bDepth--;
      if (bDepth > 0) pos++;
    }
    if (bDepth !== 0) {
      i = openBracket + 1;
      continue;
    }

    const closeBracket = pos;
    if (cleaned[closeBracket + 1] !== "(") {
      i = openBracket + 1;
      continue;
    }

    const label = cleaned.slice(openBracket + 1, closeBracket);
    let urlPos = closeBracket + 2;
    let pDepth = 1;
    while (urlPos < cleaned.length && pDepth > 0) {
      const ch = cleaned[urlPos];
      if (ch === "\\") {
        urlPos += 2;
        continue;
      }
      if (ch === "\n") break;
      if (ch === "(") pDepth++;
      else if (ch === ")") pDepth--;
      if (pDepth > 0) urlPos++;
    }
    if (pDepth !== 0) {
      i = closeBracket + 2;
      continue;
    }

    let rawDest = cleaned.slice(closeBracket + 2, urlPos).trim();
    if (rawDest.startsWith("<") && rawDest.includes(">")) {
      rawDest = rawDest.slice(1, rawDest.indexOf(">")).trim();
    } else {
      const spaceIdx = rawDest.search(/\s/);
      if (spaceIdx !== -1) rawDest = rawDest.slice(0, spaceIdx);
    }

    spans.push([isImage ? openBracket - 1 : openBracket, urlPos + 1]);
    if (isImage) {
      images.push({ alt: label.trim(), url: rawDest });
    } else {
      links.push({ label: label.trim(), url: rawDest, kind: "inline" });
    }
    i = urlPos + 1;
  }

  return { links, images, spans };
}

export function extractMarkdownLinks(markdown) {
  return extractInlineLinksWithSpans(stripCodeBlocksAndInlineCode(markdown)).links;
}

function cleanBareUrl(raw) {
  let url = raw;
  let changed = true;
  while (changed && url.length > 0) {
    changed = false;
    const stripped = url.replace(TRAILING_BARE_PUNCT_RE, "");
    if (stripped !== url) {
      url = stripped;
      changed = true;
    }
    while (url.endsWith(")")) {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        changed = true;
      } else {
        break;
      }
    }
    while (url.endsWith("}")) {
      const opens = (url.match(/\{/g) || []).length;
      const closes = (url.match(/\}/g) || []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        changed = true;
      } else {
        break;
      }
    }
  }
  return url;
}

// Extracts reference-style definitions (`[1]: https://...`), autolinks (`<https://...>`),
// and bare `https?://...` URLs outside code blocks and already-parsed inline links.
export function extractAllLinkEntries(markdown) {
  const cleaned = stripCodeBlocksAndInlineCode(markdown);
  const { links: inline, spans: inlineSpans } = extractInlineLinksWithSpans(cleaned);
  const entries = [...inline];
  const seenRaw = new Set(inline.map((l) => l.url));
  const extraSpans = [];

  let bareScan = maskRanges(cleaned, inlineSpans);

  // Reference definitions: [id]: https://... "optional title"
  const refRe = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*<?(\S+?)>?(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/gm;
  let m;
  while ((m = refRe.exec(bareScan)) !== null) {
    extraSpans.push([m.index, m.index + m[0].length]);
    const url = m[2].trim();
    if (!seenRaw.has(url)) {
      seenRaw.add(url);
      entries.push({ label: m[1].trim(), url, kind: "reference" });
    }
  }
  bareScan = maskRanges(bareScan, extraSpans);
  extraSpans.length = 0;

  // Autolinks: <https://...>
  const autoRe = /<(https?:\/\/[^\s<>]+)>/gi;
  while ((m = autoRe.exec(bareScan)) !== null) {
    extraSpans.push([m.index, m.index + m[0].length]);
    const url = m[1].trim();
    if (!seenRaw.has(url)) {
      seenRaw.add(url);
      entries.push({ label: url, url, kind: "autolink" });
    }
  }
  bareScan = maskRanges(bareScan, extraSpans);

  // Bare URLs (not already captured via inline/reference/autolink; excludes Markdown table `|`)
  const bareRe = /https?:\/\/[^\s<>\]"'|]+/gi;
  while ((m = bareRe.exec(bareScan)) !== null) {
    const url = cleanBareUrl(m[0]);
    if (url && !seenRaw.has(url)) {
      seenRaw.add(url);
      entries.push({ label: url, url, kind: "bare" });
    }
  }

  return entries;
}

export function extractAllExternalUrls(markdown) {
  const urls = new Set();
  for (const entry of extractAllLinkEntries(markdown)) {
    if (/^https?:\/\//i.test(entry.url)) {
      urls.add(normalizeUrl(entry.url));
    }
  }
  return urls;
}

function collectMarkdownFiles(targetPath, visited = new Set()) {
  const out = [];
  if (!targetPath) return out;
  const abs = resolve(targetPath);
  if (!existsSync(abs)) {
    throw new Error(`Path not found: ${abs}`);
  }
  const st = statSync(abs);
  if (st.isFile()) {
    return [abs];
  }
  if (st.isDirectory()) {
    const realDir = realpathSync(abs);
    if (visited.has(realDir)) return out;
    visited.add(realDir);

    for (const name of readdirSync(abs)) {
      const full = join(abs, name);
      try {
        const child = statSync(full);
        if (child.isDirectory()) out.push(...collectMarkdownFiles(full, visited));
        else if (child.isFile() && name.endsWith(".md")) out.push(full);
      } catch {
        // Skip unreadable or broken-symlink entries
      }
    }
  }
  return out;
}

function hostKeyOf(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "__invalid__";
  }
}

export async function runHostThrottledPool(
  items,
  {
    concurrency = 5,
    perHostConcurrency = 2,
    hostDelayMs = 150,
    sleepImpl = defaultSleep,
    nowImpl = Date.now,
  } = {},
  fn,
) {
  const results = new Array(items.length);
  if (items.length === 0) return results;

  const maxTotal = Math.max(1, Math.floor(concurrency));
  const maxPerHost = Math.max(1, Math.floor(perHostConcurrency));
  const minDelay = Math.max(0, hostDelayMs);

  const queue = items.map((item, idx) => ({ item, idx, host: hostKeyOf(item) }));
  const activePerHost = new Map();
  const lastStartPerHost = new Map();
  let activeTotal = 0;

  return await new Promise((resolveDone, rejectDone) => {
    let settled = false;
    let timer = null;

    const schedule = () => {
      if (settled) return;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }

      if (queue.length === 0 && activeTotal === 0) {
        settled = true;
        resolveDone(results);
        return;
      }

      let earliestWaitMs = Infinity;
      while (activeTotal < maxTotal && queue.length > 0) {
        const now = nowImpl();
        let pickedIdx = -1;
        earliestWaitMs = Infinity;

        for (let i = 0; i < queue.length; i++) {
          const entry = queue[i];
          const hostActive = activePerHost.get(entry.host) || 0;
          if (hostActive >= maxPerHost) continue;
          const lastStart = lastStartPerHost.get(entry.host);
          const waitMs =
            minDelay > 0 && lastStart !== undefined ? lastStart + minDelay - now : 0;
          if (waitMs <= 0) {
            pickedIdx = i;
            break;
          }
          if (waitMs < earliestWaitMs) earliestWaitMs = waitMs;
        }

        if (pickedIdx === -1) break;

        const [entry] = queue.splice(pickedIdx, 1);
        activeTotal++;
        activePerHost.set(entry.host, (activePerHost.get(entry.host) || 0) + 1);
        lastStartPerHost.set(entry.host, nowImpl());

        Promise.resolve()
          .then(() => fn(entry.item, entry.idx))
          .then(
            (res) => {
              results[entry.idx] = res;
              activeTotal--;
              const rem = (activePerHost.get(entry.host) || 1) - 1;
              if (rem <= 0) activePerHost.delete(entry.host);
              else activePerHost.set(entry.host, rem);
              schedule();
            },
            (err) => {
              if (!settled) {
                settled = true;
                if (timer) clearTimeout(timer);
                rejectDone(err);
              }
            },
          );
      }

      if (!settled && queue.length > 0 && activeTotal < maxTotal && Number.isFinite(earliestWaitMs)) {
        const delay = Math.max(1, earliestWaitMs);
        if (sleepImpl === defaultSleep) {
          // Keep timer referenced so Node never exits prematurely when activeTotal === 0.
          timer = setTimeout(schedule, delay);
        } else {
          Promise.resolve(sleepImpl(delay)).then(schedule, (err) => {
            if (!settled) {
              settled = true;
              rejectDone(err);
            }
          });
        }
      }
    };

    schedule();
  });
}

export async function auditReport({
  reportPath,
  notesDir = null,
  priorPaths = [],
  priorReportPath = null,
  checkUrls = false,
  strict = false,
  allowZeroCitations = false,
  concurrency = 5,
  perHostConcurrency = 2,
  hostDelayMs = 150,
  retries = 2,
  retryDelayMs = 500,
  timeoutMs = 12000,
  fetchImpl,
  lookupImpl,
  sleepImpl,
  nowImpl,
} = {}) {
  const absReport = resolve(reportPath);
  if (!existsSync(absReport)) {
    throw new Error(`Report file not found: ${absReport}`);
  }
  const raw = readFileSync(absReport, "utf8");
  const cleaned = stripCodeBlocksAndInlineCode(raw);
  const { images } = extractInlineLinksWithSpans(cleaned);
  const links = extractAllLinkEntries(raw);

  const errors = [];
  const warnings = [];
  const uniqueExternal = new Set();
  const groundingRedirects = [];
  const malformedLinks = [];
  let missingVisualAssets = 0;

  const reportDir = dirname(absReport);
  for (const img of images) {
    const u = img.url;
    if (!u || PLACEHOLDER_URL_RE.test(u)) {
      malformedLinks.push({ label: img.alt, url: u, kind: "image" });
      errors.push({ code: "placeholder_link", message: `Malformed/placeholder image ![${img.alt}](${u})` });
      continue;
    }
    if (UNSAFE_SCHEME_RE.test(u) && !/^data:image\//i.test(u)) {
      malformedLinks.push({ label: img.alt, url: u, kind: "image" });
      errors.push({ code: "unsafe_link_scheme", url: u, message: `Unsafe image scheme ![${img.alt}](${u})` });
      continue;
    }
    if (/^data:image\//i.test(u) || u.startsWith("#") || /^mailto:/i.test(u)) {
      continue;
    }
    if (/^https?:\/\//i.test(u)) {
      if (isGroundingRedirect(u)) {
        groundingRedirects.push(u);
        errors.push({ code: "grounding_redirect", url: u, message: `Unresolved Google grounding redirect in image: ${u}` });
        continue;
      }
      if (/^http:\/\//i.test(u)) {
        warnings.push({ code: "insecure_http", url: u, message: `Non-HTTPS image URL: ${u}` });
      }
      uniqueExternal.add(normalizeUrl(u));
      continue;
    }
    if (/^file:\/\//i.test(u)) {
      missingVisualAssets++;
      errors.push({ code: "missing_visual_asset", url: u, message: `Non-portable file:// image path ![${img.alt}](${u})` });
      continue;
    }
    let decodedRel = u.split(/[?#]/)[0];
    try {
      decodedRel = decodeURIComponent(decodedRel);
    } catch {
    }
    const resolvedAsset = resolve(reportDir, decodedRel);
    let assetValid = false;
    if (isPathInside(resolvedAsset, reportDir) && existsSync(resolvedAsset)) {
      try {
        const st = statSync(resolvedAsset);
        assetValid = st.isFile() && st.size > 0;
      } catch {
        assetValid = false;
      }
    }
    if (!assetValid) {
      missingVisualAssets++;
      errors.push({
        code: "missing_visual_asset",
        url: u,
        message: `Missing, empty, or out-of-scope visual asset ![${img.alt}](${u})`,
      });
    }
  }

  for (const link of links) {
    const u = link.url;
    if (!u || PLACEHOLDER_URL_RE.test(u)) {
      malformedLinks.push(link);
      errors.push({ code: "placeholder_link", message: `Malformed/placeholder link [${link.label}](${u})` });
      continue;
    }
    if (u.startsWith("#") || /^mailto:/i.test(u) || /^file:\/\//i.test(u)) {
      continue;
    }
    if (!/^https?:\/\//i.test(u)) {
      if (UNSAFE_SCHEME_RE.test(u)) {
        malformedLinks.push(link);
        errors.push({ code: "unsafe_link_scheme", url: u, message: `Unsafe link scheme [${link.label}](${u})` });
      } else if (MALFORMED_URL_RE.test(u)) {
        malformedLinks.push(link);
        errors.push({ code: "malformed_url", url: u, message: `Malformed external URL (missing or misspelled scheme) [${link.label}](${u})` });
      }
      continue;
    }
    if (isGroundingRedirect(u)) {
      groundingRedirects.push(u);
      errors.push({ code: "grounding_redirect", url: u, message: `Unresolved Google grounding redirect: ${u}` });
      continue;
    }
    if (/^http:\/\//i.test(u)) {
      warnings.push({ code: "insecure_http", url: u, message: `Non-HTTPS citation URL: ${u}` });
    }
    uniqueExternal.add(normalizeUrl(u));
  }

  // Unresolved template placeholders
  const markerMatches = [...cleaned.matchAll(UNRESOLVED_MARKER_RE)].map((m) => m[0]);
  for (const marker of markerMatches) {
    errors.push({ code: "unresolved_marker", message: `Unresolved placeholder marker in report: ${marker}` });
  }

  // Structure sanity & citation presence
  if (!/^#\s+\S+/m.test(cleaned)) {
    warnings.push({ code: "missing_h1", message: "Report is missing a top-level '# Title' heading" });
  }
  if (uniqueExternal.size === 0 && groundingRedirects.length === 0) {
    const zeroFinding = { code: "zero_citations", message: "Report contains zero external HTTP(S) citations" };
    if (allowZeroCitations) warnings.push(zeroFinding);
    else errors.push(zeroFinding);
  }

  // Cross-check report URLs against research notes (+ optional prior reports/dirs)
  let uncitedInNotes = 0;
  let noteFilesChecked = 0;
  const noteInputs = Array.isArray(notesDir) ? notesDir.filter(Boolean) : notesDir ? [notesDir] : [];
  const priorInputs = [
    ...(Array.isArray(priorPaths) ? priorPaths : priorPaths ? [priorPaths] : []),
    ...(priorReportPath ? [priorReportPath] : []),
  ].filter(Boolean);

  if (noteInputs.length === 0 && priorInputs.length > 0) {
    warnings.push({
      code: "prior_without_notes",
      message: "--prior was supplied without --notes; cross-checking against notes was skipped",
    });
  }

  if (noteInputs.length > 0) {
    const allowedUrls = new Set();
    const allFiles = [];
    for (const p of [...noteInputs, ...priorInputs]) {
      allFiles.push(...collectMarkdownFiles(p));
    }
    noteFilesChecked = allFiles.length;
    for (const nf of allFiles) {
      for (const u of extractAllExternalUrls(readFileSync(nf, "utf8"))) {
        allowedUrls.add(u);
      }
    }
    for (const u of uniqueExternal) {
      if (!allowedUrls.has(u)) {
        uncitedInNotes++;
        errors.push({
          code: "url_not_in_notes",
          url: u,
          message: `Report cites URL absent from research notes: ${u}`,
        });
      }
    }
  }

  // Optional live URL liveness checks
  let liveOk = 0;
  let liveBlocked = 0;
  let liveTransient = 0;
  let liveDead = 0;
  const urlChecks = [];
  const hostBuckets = new Map();

  if (checkUrls && uniqueExternal.size > 0) {
    const list = [...uniqueExternal];
    const results = await runHostThrottledPool(
      list,
      { concurrency, perHostConcurrency, hostDelayMs, sleepImpl, nowImpl },
      (u) => resolveUrl(u, { timeoutMs, retries, retryDelayMs, fetchImpl, lookupImpl, sleepImpl }),
    );
    for (const r of results) {
      urlChecks.push(r);
      const host = hostKeyOf(r.inputUrl);
      const bucket = hostBuckets.get(host) || { host, total: 0, ok: 0, blocked: 0, transient: 0, dead: 0 };
      bucket.total++;
      if (r.ok) {
        liveOk++;
        bucket.ok++;
      } else if (r.status === 403 || r.status === 429 || r.status === 401) {
        liveBlocked++;
        bucket.blocked++;
        warnings.push({
          code: "url_check_blocked",
          url: r.inputUrl,
          status: r.status,
          message: `URL returned HTTP ${r.status} (likely anti-bot/auth gate; verify manually): ${r.inputUrl}`,
        });
      } else if (r.transient) {
        liveTransient++;
        bucket.transient++;
        warnings.push({
          code: "url_check_transient",
          url: r.inputUrl,
          status: r.status,
          attempts: r.attempts,
          message: `Transient check failure after ${r.attempts} attempt(s) (status ${r.status}${r.error ? `: ${r.error}` : ""}; verify manually): ${r.inputUrl}`,
        });
      } else {
        liveDead++;
        bucket.dead++;
        errors.push({
          code: "dead_link",
          url: r.inputUrl,
          status: r.status,
          message: `Dead or unreachable citation URL (status ${r.status}${r.error ? `: ${r.error}` : ""}): ${r.inputUrl}`,
        });
      }
      hostBuckets.set(host, bucket);
    }
  }

  const hostSummary = [...hostBuckets.values()].sort(
    (a, b) =>
      b.dead - a.dead ||
      b.transient - a.transient ||
      b.blocked - a.blocked ||
      b.total - a.total ||
      a.host.localeCompare(b.host),
  );

  const ok = errors.length === 0 && (!strict || warnings.length === 0);
  return {
    ok,
    reportPath: absReport,
    stats: {
      totalLinks: links.length,
      uniqueExternalUrls: uniqueExternal.size,
      groundingRedirects: groundingRedirects.length,
      malformedLinks: malformedLinks.length,
      unresolvedMarkers: markerMatches.length,
      visualAssets: images.length,
      missingVisualAssets,
      noteFilesChecked,
      uncitedInNotes,
      liveChecked: checkUrls ? uniqueExternal.size : 0,
      liveOk,
      liveBlocked,
      liveTransient,
      liveDead,
      uniqueHosts: hostSummary.length,
      errorCount: errors.length,
      warningCount: warnings.length,
    },
    errors,
    warnings,
    ...(checkUrls ? { hostSummary, urlChecks } : {}),
  };
}
