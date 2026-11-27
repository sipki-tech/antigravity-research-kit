// Deterministic citation, redirect, hallucinated-URL, and link-liveness auditor for research reports.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { resolveUrl } from "./fetch.mjs";
import { isGroundingRedirect, normalizeUrl } from "./ssrf.mjs";

const PLACEHOLDER_URL_RE =
  /^(?:url|link|todo|tbd|https?:\/\/(?:www\.)?(?:example\.(?:com|org|net)|placeholder\b)(?:\/.*)?)$/i;
const UNRESOLVED_MARKER_RE = /(?:\[(?:TODO|TBD|PLACEHOLDER|INSERT[^\]]*)\]|\{\{[^}]+\}\})/g;

function stripCodeBlocksAndInlineCode(markdown) {
  const lines = String(markdown || "").split(/\r?\n/);
  const kept = [];
  let fence = null;
  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!fence) {
      const open = trimmed.match(/^(`{3,}|~{3,})/);
      if (open) {
        fence = open[1][0];
        kept.push("");
        continue;
      }
      kept.push(line.replace(/`[^`]*`/g, ""));
    } else {
      const close = new RegExp(`^${fence}{3,}\\s*$`);
      if (close.test(trimmed)) fence = null;
      kept.push("");
    }
  }
  return kept.join("\n");
}

// Parses inline Markdown links [label](destination) supporting nested brackets (e.g. [[T1] Src](url))
// and balanced parentheses inside URLs (e.g. Wikipedia links).
export function extractMarkdownLinks(markdown) {
  const cleaned = stripCodeBlocksAndInlineCode(markdown);
  const links = [];
  let i = 0;

  while (i < cleaned.length) {
    const openBracket = cleaned.indexOf("[", i);
    if (openBracket === -1) break;
    // Skip images ![alt](src)
    if (openBracket > 0 && cleaned[openBracket - 1] === "!") {
      i = openBracket + 1;
      continue;
    }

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

    links.push({ label: label.trim(), url: rawDest, kind: "inline" });
    i = urlPos + 1;
  }

  return links;
}

// Extracts reference-style definitions (`[1]: https://...`), autolinks (`<https://...>`),
// and bare `https?://...` URLs outside code blocks.
export function extractAllLinkEntries(markdown) {
  const cleaned = stripCodeBlocksAndInlineCode(markdown);
  const inline = extractMarkdownLinks(markdown);
  const entries = [...inline];
  const seenRaw = new Set(inline.map((l) => l.url));

  // Reference definitions: [id]: https://... "optional title"
  const refRe = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*<?(\S+?)>?(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/gm;
  let m;
  while ((m = refRe.exec(cleaned)) !== null) {
    const url = m[2].trim();
    if (!seenRaw.has(url)) {
      seenRaw.add(url);
      entries.push({ label: m[1].trim(), url, kind: "reference" });
    }
  }

  // Autolinks: <https://...>
  const autoRe = /<(https?:\/\/[^\s<>]+)>/gi;
  while ((m = autoRe.exec(cleaned)) !== null) {
    const url = m[1].trim();
    if (!seenRaw.has(url)) {
      seenRaw.add(url);
      entries.push({ label: url, url, kind: "autolink" });
    }
  }

  // Bare URLs (not already captured via inline/reference/autolink)
  const bareRe = /https?:\/\/[^\s<>\]"']+/gi;
  while ((m = bareRe.exec(cleaned)) !== null) {
    let url = m[0];
    // Trim unmatched trailing punctuation while preserving balanced Wikipedia parens
    while (/[.,;:!?]$/.test(url)) url = url.slice(0, -1);
    while (url.endsWith(")")) {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) url = url.slice(0, -1);
      else break;
    }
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

function collectMarkdownFiles(targetPath) {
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
    for (const name of readdirSync(abs)) {
      const full = join(abs, name);
      try {
        const child = statSync(full);
        if (child.isDirectory()) out.push(...collectMarkdownFiles(full));
        else if (child.isFile() && name.endsWith(".md")) out.push(full);
      } catch {
        // Skip unreadable entries
      }
    }
  }
  return out;
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await fn(items[current], current);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

export async function auditReport({
  reportPath,
  notesDir = null,
  priorPaths = [],
  priorReportPath = null,
  checkUrls = false,
  strict = false,
  concurrency = 5,
  timeoutMs = 12000,
  fetchImpl,
  lookupImpl,
} = {}) {
  const absReport = resolve(reportPath);
  if (!existsSync(absReport)) {
    throw new Error(`Report file not found: ${absReport}`);
  }
  const raw = readFileSync(absReport, "utf8");
  const cleaned = stripCodeBlocksAndInlineCode(raw);
  const links = extractAllLinkEntries(raw);

  const errors = [];
  const warnings = [];
  const uniqueExternal = new Set();
  const groundingRedirects = [];
  const malformedLinks = [];

  for (const link of links) {
    const u = link.url;
    if (!u || PLACEHOLDER_URL_RE.test(u)) {
      malformedLinks.push(link);
      errors.push({ code: "placeholder_link", message: `Malformed/placeholder link [${link.label}](${u})` });
      continue;
    }
    if (u.startsWith("#") || u.startsWith("mailto:") || u.startsWith("file://")) {
      continue;
    }
    if (!/^https?:\/\//i.test(u)) {
      continue;
    }
    if (isGroundingRedirect(u)) {
      groundingRedirects.push(u);
      errors.push({ code: "grounding_redirect", url: u, message: `Unresolved Google grounding redirect: ${u}` });
      continue;
    }
    if (u.startsWith("http://")) {
      warnings.push({ code: "insecure_http", url: u, message: `Non-HTTPS citation URL: ${u}` });
    }
    uniqueExternal.add(normalizeUrl(u));
  }

  // Unresolved template placeholders
  const markerMatches = [...cleaned.matchAll(UNRESOLVED_MARKER_RE)].map((m) => m[0]);
  for (const marker of markerMatches) {
    errors.push({ code: "unresolved_marker", message: `Unresolved placeholder marker in report: ${marker}` });
  }

  // Structure sanity warnings
  if (!/^#\s+\S+/m.test(cleaned)) {
    warnings.push({ code: "missing_h1", message: "Report is missing a top-level '# Title' heading" });
  }
  if (uniqueExternal.size === 0 && groundingRedirects.length === 0) {
    warnings.push({ code: "zero_citations", message: "Report contains zero external HTTP(S) citations" });
  }

  // Cross-check report URLs against research notes (+ optional prior reports/dirs)
  let uncitedInNotes = 0;
  let noteFilesChecked = 0;
  const noteInputs = Array.isArray(notesDir) ? notesDir.filter(Boolean) : notesDir ? [notesDir] : [];
  const priorInputs = [
    ...(Array.isArray(priorPaths) ? priorPaths : priorPaths ? [priorPaths] : []),
    ...(priorReportPath ? [priorReportPath] : []),
  ].filter(Boolean);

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
  let liveDead = 0;
  const urlChecks = [];

  if (checkUrls && uniqueExternal.size > 0) {
    const list = [...uniqueExternal];
    const results = await runPool(list, concurrency, (u) =>
      resolveUrl(u, { timeoutMs, fetchImpl, lookupImpl }),
    );
    for (const r of results) {
      urlChecks.push(r);
      if (r.ok) {
        liveOk++;
      } else if (r.status === 403 || r.status === 429 || r.status === 401) {
        liveBlocked++;
        warnings.push({
          code: "url_check_blocked",
          url: r.inputUrl,
          status: r.status,
          message: `URL returned HTTP ${r.status} (likely anti-bot/auth gate; verify manually): ${r.inputUrl}`,
        });
      } else {
        liveDead++;
        errors.push({
          code: "dead_link",
          url: r.inputUrl,
          status: r.status,
          message: `Dead or unreachable citation URL (status ${r.status}${r.error ? `: ${r.error}` : ""}): ${r.inputUrl}`,
        });
      }
    }
  }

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
      noteFilesChecked,
      uncitedInNotes,
      liveChecked: checkUrls ? uniqueExternal.size : 0,
      liveOk,
      liveBlocked,
      liveDead,
      errorCount: errors.length,
      warningCount: warnings.length,
    },
    errors,
    warnings,
    ...(checkUrls ? { urlChecks } : {}),
  };
}
