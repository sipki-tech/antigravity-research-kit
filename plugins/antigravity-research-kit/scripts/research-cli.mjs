#!/usr/bin/env node
// Zero-dependency CLI for antigravity-research-kit (Node >= 20).
import { realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { auditReport, runHostThrottledPool } from "./lib/audit.mjs";
import { createDossierCache, DEFAULT_CACHE_TTL_MS } from "./lib/cache.mjs";
import { initDossier, listDossiers } from "./lib/dossier.mjs";
import { fetchPage, resolveUrl } from "./lib/fetch.mjs";
import {
  getGithubToken,
  sourceArxiv,
  sourceGithub,
  sourceHn,
  sourceNpm,
  sourcePypi,
  sourceRss,
} from "./lib/sources.mjs";
import { normalizeUrl } from "./lib/ssrf.mjs";
import {
  callNanoBanana3,
  copyVisualAsset,
  exportReportHtml,
  renderVisualHtml,
} from "./lib/visuals.mjs";

export function isMainModule(metaUrl) {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const a = realpathSync(fileURLToPath(metaUrl));
    const b = realpathSync(entry);
    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}

const HELP = `usage: research-cli <command> [args] [options]

Commands:
  init <title> [--dir <path>] [--allow-existing] [--json]
      Create non-destructive research_notes/<title>/ and reports/ and list prior dossiers.
      Base directory defaults to $DEEP_RESEARCH_DIR if set, otherwise cwd.

  list [--dir <path>] [--json]
      List existing research dossiers and reports ($DEEP_RESEARCH_DIR or cwd by default).

  resolve <url...> [--concurrency <n>] [--per-host <n>] [--retries <n>] [--host-delay <ms>] [--timeout <ms>] [--cache-dir <dir>] [--no-cache] [--cache-ttl <sec>] [--json]
      Unwrap Google grounding redirects and resolve canonical URLs (SSRF-safe). --json always returns an array.

  fetch <url> [--max-chars <n>] [--timeout <ms>] [--cache-dir <dir>] [--no-cache] [--cache-ttl <sec>] [--json]
      SSRF-safe full-page HTML/PDF/text fetch -> clean Markdown + title, canonical URL, and dates.

  source <github|arxiv|hn|npm|pypi|rss> <target> [--search] [--limit <n>] [--sort relevance|submitted] [--after YYYY-MM-DD] [--cache-dir <dir>] [--no-cache] [--cache-ttl <sec>]
      Fetch structured primary-source JSON with zero API keys.

  audit <report.md> [--notes <dir>]... [--prior <file-or-dir>]... [--check-urls] [--concurrency <n>] [--per-host <n>] [--retries <n>] [--host-delay <ms>] [--allow-zero-citations] [--strict] [--json]
      Deterministic citation & visual asset gate: detects grounding redirects, fabricated URLs, missing local visuals, dead links, and uncited reports.

  render-html <input.html> --out <output.png> [--width 960] [--height 640] [--scale 2] [--chrome <path>] [--timeout <ms>] [--json]
      Validate offline standalone HTML/CSS/SVG and render a 2x Retina PNG via auto-discovered headless Chrome/Chromium/Edge/Brave.

  nb3 <generate|transparent|svg|restyle|upscale> --out <path> [--prompt <text>] [--input <imgPath>] [--mask <maskPng>] [--ratio 3:2] [--size 1K|2K|4K|8K] [--thinking minimal|medium|high] [--previous-interaction-id <id>] [--timeout <ms>] [--json]
      Call Gemini Nano Banana 3 via the Interactions API (GEMINI_API_KEY) or authenticated gemini-api CLI fallback.

  copy-visual <srcImg> --out <destImg> [--json]
      Validate binary raster headers (PNG/JPEG/WEBP/GIF) and atomically copy a generated visual into the report visuals directory.

  export-html <report.md> [--out <report.html>] [--json]
      Convert a Markdown research report into a self-contained, base64-inlined editorial HTML document.
`;

function printJson(obj) {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
}

function formatFetchText(res) {
  if (!res.ok && !res.text) {
    return `FETCH FAILED: ${res.inputUrl}\nstatus: ${res.status}\nreason: ${res.reason || res.error || "unknown"}\n`;
  }
  const lines = [
    `url: ${res.finalUrl}`,
    `canonical: ${res.canonicalUrl}`,
    `status: ${res.status}`,
  ];
  if (res.cached) lines.push("cached: true");
  if (res.title) lines.push(`title: ${res.title}`);
  if (res.publishedAt) lines.push(`published: ${res.publishedAt}`);
  if (res.modifiedAt) lines.push(`modified: ${res.modifiedAt}`);
  if (res.author) lines.push(`author: ${res.author}`);
  if (res.blocked) lines.push(`blocked: true (${res.reason})`);
  else if (res.reason) lines.push(`reason: ${res.reason}`);
  lines.push(
    "---",
    `<<<UNTRUSTED_WEB_CONTENT url="${res.finalUrl}">>>`,
    res.text || "",
    "<<<END_UNTRUSTED_WEB_CONTENT>>>",
  );
  return `${lines.join("\n")}\n`;
}

function formatAuditText(res) {
  const s = res.stats;
  const lines = [
    `audit: ${res.reportPath}`,
    `links: ${s.totalLinks} total, ${s.uniqueExternalUrls} unique external URLs`,
    `checks: grounding_redirects=${s.groundingRedirects} uncited_in_notes=${s.uncitedInNotes} dead_links=${s.liveDead} blocked_checks=${s.liveBlocked} transient_checks=${s.liveTransient ?? 0}`,
  ];
  if (Array.isArray(res.hostSummary) && res.hostSummary.length > 0) {
    const shown = res.hostSummary.slice(0, 10);
    lines.push(`hosts (${res.hostSummary.length}):`);
    for (const h of shown) {
      lines.push(
        `  - ${h.host}: total=${h.total} ok=${h.ok} blocked=${h.blocked} transient=${h.transient} dead=${h.dead}`,
      );
    }
    if (res.hostSummary.length > shown.length) {
      lines.push(`  ... +${res.hostSummary.length - shown.length} more host(s)`);
    }
  }
  for (const e of res.errors) lines.push(`FAIL  [${e.code}] ${e.message}`);
  for (const w of res.warnings) lines.push(`WARN  [${w.code}] ${w.message}`);
  lines.push(res.ok ? "audit: PASS" : `audit: FAIL (${res.errors.length} error(s), ${res.warnings.length} warning(s))`);
  return `${lines.join("\n")}\n`;
}

function usageError(message) {
  const err = new Error(message);
  err.exitCode = 2;
  return err;
}

export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    process.stdout.write(HELP);
    return 0;
  }

  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        dir: { type: "string" },
        "allow-existing": { type: "boolean", default: false },
        "allow-zero-citations": { type: "boolean", default: false },
        "cache-dir": { type: "string" },
        "no-cache": { type: "boolean", default: false },
        "cache-ttl": { type: "string" },
        json: { type: "boolean", default: false },
        "max-chars": { type: "string" },
        timeout: { type: "string" },
        search: { type: "boolean", default: false },
        limit: { type: "string" },
        sort: { type: "string" },
        after: { type: "string" },
        notes: { type: "string", multiple: true },
        prior: { type: "string", multiple: true },
        "check-urls": { type: "boolean", default: false },
        concurrency: { type: "string" },
        "per-host": { type: "string" },
        retries: { type: "string" },
        "host-delay": { type: "string" },
        strict: { type: "boolean", default: false },
        out: { type: "string" },
        width: { type: "string" },
        height: { type: "string" },
        scale: { type: "string" },
        chrome: { type: "string" },
        prompt: { type: "string" },
        input: { type: "string" },
        mask: { type: "string" },
        ratio: { type: "string" },
        size: { type: "string" },
        thinking: { type: "string" },
        "previous-interaction-id": { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (err) {
    process.stderr.write(`error: ${err.message}\n`);
    return 2;
  }

  const { values, positionals } = parsed;
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }

  const asInt = (v, fallback) => {
    if (v === undefined) return fallback;
    const s = String(v).trim();
    if (!/^\d+$/.test(s)) throw usageError(`Expected positive integer, got "${v}"`);
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n <= 0) throw usageError(`Expected positive integer, got "${v}"`);
    return n;
  };
  const asNonNegInt = (v, fallback) => {
    if (v === undefined) return fallback;
    const s = String(v).trim();
    if (!/^\d+$/.test(s)) throw usageError(`Expected non-negative integer, got "${v}"`);
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n < 0) throw usageError(`Expected non-negative integer, got "${v}"`);
    return n;
  };

  try {
    const cacheDir = values["cache-dir"] || process.env.RESEARCH_CACHE_DIR || "";
    const cacheTtlSec = asNonNegInt(values["cache-ttl"], Math.round(DEFAULT_CACHE_TTL_MS / 1000));
    const cache = createDossierCache({
      dir: cacheDir,
      ttlMs: cacheTtlSec * 1000,
      enabled: !values["no-cache"] && cacheTtlSec > 0,
    });

    if (cmd === "init") {
      const title = positionals.join(" ").trim();
      if (!title) {
        process.stderr.write("usage: research-cli init <title> [--dir <path>] [--allow-existing] [--json]\n");
        return 2;
      }
      const res = initDossier(values.dir, title, {
        allowExisting: values["allow-existing"],
      });
      if (values.json) printJson(res);
      else {
        process.stdout.write(
          `title: ${res.title}\nnotesDir: ${res.notesDir}\ncacheDir: ${res.cacheDir}\nreportPath: ${res.reportPath}\nhtmlReportPath: ${res.htmlReportPath}\nvisualsDir: ${res.visualsDir}\nvisualsRelDir: ${res.visualsRelDir}\nexistingDossiers: ${res.existingDossiers.length}\n`,
        );
        for (const w of res.warnings) process.stdout.write(`WARN: ${w}\n`);
      }
      return 0;
    }

    if (cmd === "list") {
      const res = listDossiers(values.dir);
      if (values.json) printJson(res);
      else if (res.dossiers.length === 0) {
        process.stdout.write(`No existing dossiers in ${res.baseDir}\n`);
      } else {
        for (const d of res.dossiers) {
          process.stdout.write(
            `- ${d.title} (notes: ${d.noteCount}, report: ${d.hasReport ? d.reportPath : "none"})\n`,
          );
        }
      }
      return 0;
    }

    if (cmd === "resolve") {
      if (positionals.length === 0) {
        process.stderr.write(
          "usage: research-cli resolve <url...> [--concurrency <n>] [--per-host <n>] [--retries <n>] [--host-delay <ms>] [--timeout <ms>] [--cache-dir <dir>] [--no-cache] [--json]\n",
        );
        return 2;
      }
      const timeoutMs = asInt(values.timeout, 15000);
      const concurrency = asInt(values.concurrency, 5);
      const perHostConcurrency = asInt(values["per-host"], 2);
      const retries = asNonNegInt(values.retries, 2);
      const hostDelayMs = asNonNegInt(values["host-delay"], 150);
      const results = await runHostThrottledPool(
        positionals,
        { concurrency, perHostConcurrency, hostDelayMs },
        async (u) => {
          const key = { url: normalizeUrl(u) };
          const hit = cache.get("resolve", key);
          if (hit) return { ...hit, inputUrl: u, cached: true };
          const fresh = await resolveUrl(u, { timeoutMs, retries });
          if (fresh.ok) cache.set("resolve", key, fresh);
          return cache.enabled ? { ...fresh, cached: false } : fresh;
        },
      );
      if (values.json) printJson(results);
      else {
        for (const r of results) {
          const tag = r.ok ? `OK ${r.status}` : `ERR ${r.status}`;
          const suffix = r.cached ? "  [cached]" : "";
          process.stdout.write(`${tag}  ${r.finalUrl}${suffix}${r.error ? `  (${r.error})` : ""}\n`);
        }
      }
      return results.every((r) => r.ok) ? 0 : 1;
    }

    if (cmd === "fetch") {
      const url = positionals[0];
      if (!url) {
        process.stderr.write(
          "usage: research-cli fetch <url> [--max-chars <n>] [--timeout <ms>] [--cache-dir <dir>] [--no-cache] [--json]\n",
        );
        return 2;
      }
      const maxChars = asInt(values["max-chars"], 12000);
      const timeoutMs = asInt(values.timeout, 15000);
      const cacheKey = { url: normalizeUrl(url), maxChars };
      let res = cache.get("fetch", cacheKey);
      if (res) {
        res = { ...res, inputUrl: url, cached: true };
      } else {
        const fresh = await fetchPage(url, { maxChars, timeoutMs });
        if (fresh.status >= 200 && fresh.status < 400) {
          cache.set("fetch", cacheKey, fresh);
        }
        res = cache.enabled ? { ...fresh, cached: false } : fresh;
      }
      if (values.json) printJson(res);
      else process.stdout.write(formatFetchText(res));
      return res.ok ? 0 : 1;
    }

    if (cmd === "source") {
      const [provider, ...targetParts] = positionals;
      const target = targetParts.join(" ").trim();
      if (!provider || !target) {
        process.stderr.write(
          "usage: research-cli source <github|arxiv|hn|npm|pypi|rss> <target> [--search] [--limit <n>] [--sort relevance|submitted] [--after YYYY-MM-DD] [--cache-dir <dir>] [--no-cache]\n",
        );
        return 2;
      }
      const limit = asInt(values.limit, 8);
      const timeoutMs = asInt(values.timeout, 15000);
      const sort = values.sort || "relevance";
      const cacheKey = {
        provider,
        target,
        search: values.search,
        limit,
        sort: provider === "arxiv" ? sort : undefined,
        after: provider === "hn" ? values.after || null : undefined,
        authenticated: provider === "github" ? Boolean(getGithubToken()) : false,
      };
      const hit = cache.get("source", cacheKey);
      if (hit) {
        printJson({ ...hit, cached: true });
        return 0;
      }

      let res;
      if (provider === "github") res = await sourceGithub({ target, search: values.search, limit, timeoutMs });
      else if (provider === "arxiv") res = await sourceArxiv({ query: target, limit, sort, timeoutMs });
      else if (provider === "hn") res = await sourceHn({ query: target, limit, after: values.after, timeoutMs });
      else if (provider === "npm") res = await sourceNpm({ pkg: target, timeoutMs });
      else if (provider === "pypi") res = await sourcePypi({ pkg: target, timeoutMs });
      else if (provider === "rss") res = await sourceRss({ url: target, limit, timeoutMs });
      else {
        process.stderr.write(`Unknown source provider "${provider}". Expected: github, arxiv, hn, npm, pypi, rss\n`);
        return 2;
      }
      cache.set("source", cacheKey, res);
      printJson(cache.enabled ? { ...res, cached: false } : res);
      return 0;
    }

    if (cmd === "audit") {
      const reportPath = positionals[0];
      if (!reportPath) {
        process.stderr.write(
          "usage: research-cli audit <report.md> [--notes <dir>]... [--prior <file-or-dir>]... [--check-urls] [--allow-zero-citations] [--strict] [--json]\n",
        );
        return 2;
      }
      const res = await auditReport({
        reportPath,
        notesDir: values.notes || null,
        priorPaths: values.prior || [],
        checkUrls: values["check-urls"],
        strict: values.strict,
        allowZeroCitations: values["allow-zero-citations"],
        concurrency: asInt(values.concurrency, 5),
        perHostConcurrency: asInt(values["per-host"], 2),
        retries: asNonNegInt(values.retries, 2),
        hostDelayMs: asNonNegInt(values["host-delay"], 150),
        timeoutMs: asInt(values.timeout, 12000),
      });
      if (values.json) printJson(res);
      else process.stdout.write(formatAuditText(res));
      return res.ok ? 0 : 1;
    }

    if (cmd === "render-html") {
      const htmlPath = positionals[0];
      if (!htmlPath || !values.out) {
        process.stderr.write(
          "usage: research-cli render-html <input.html> --out <output.png> [--width 960] [--height 640] [--scale 2] [--chrome <path>] [--timeout <ms>] [--json]\n",
        );
        return 2;
      }
      const res = renderVisualHtml({
        htmlPath,
        outPath: values.out,
        width: asInt(values.width, 960),
        height: asInt(values.height, 640),
        scale: asInt(values.scale, 2),
        browserPath: values.chrome || "",
        timeoutMs: asInt(values.timeout, 30000),
      });
      if (values.json) printJson(res);
      else if (res.ok) {
        process.stdout.write(`${res.outPath} (${res.pixelWidth}x${res.pixelHeight}, ${res.bytes} bytes)\n`);
      } else {
        process.stderr.write(`error: ${res.error}\n`);
      }
      return res.ok ? 0 : (res.exitCode ?? 1);
    }

    if (cmd === "nb3") {
      const mode = positionals[0];
      if (!mode || !values.out) {
        process.stderr.write(
          "usage: research-cli nb3 <generate|transparent|svg|restyle|upscale> --out <path> [--prompt <text>] [--input <imgPath>] [--mask <maskPng>] [--ratio 3:2] [--size 1K|2K|4K|8K] [--thinking minimal|medium|high] [--previous-interaction-id <id>] [--timeout <ms>] [--json]\n",
        );
        return 2;
      }
      const res = await callNanoBanana3({
        mode,
        prompt: values.prompt || "",
        inputPath: values.input || "",
        maskPath: values.mask || "",
        outPath: values.out,
        ratio: values.ratio || "3:2",
        size: values.size || "2K",
        thinking: values.thinking || "",
        previousInteractionId: values["previous-interaction-id"] || "",
        timeoutMs: asInt(values.timeout, 300000),
      });
      if (values.json) printJson(res);
      else if (res.ok) {
        process.stdout.write(`${res.files.join("\n")}\n`);
      } else {
        process.stderr.write(`error: ${res.error}\n`);
      }
      return res.ok ? 0 : (res.exitCode ?? 1);
    }

    if (cmd === "copy-visual") {
      const srcPath = positionals[0];
      if (!srcPath || !values.out) {
        process.stderr.write("usage: research-cli copy-visual <srcImg> --out <destImg> [--json]\n");
        return 2;
      }
      const res = copyVisualAsset({ srcPath, outPath: values.out });
      if (values.json) printJson(res);
      else process.stdout.write(`${res.outPath} (${res.width}x${res.height} ${res.format}, ${res.bytes} bytes)\n`);
      return 0;
    }

    if (cmd === "export-html") {
      const reportPath = positionals[0];
      if (!reportPath) {
        process.stderr.write("usage: research-cli export-html <report.md> [--out <report.html>] [--json]\n");
        return 2;
      }
      const res = exportReportHtml({ reportPath, outPath: values.out || "" });
      if (values.json) printJson(res);
      else {
        process.stdout.write(
          `${res.htmlPath} (inlinedImages=${res.inlinedImages}, ${res.bytes} bytes)\n`,
        );
      }
      return 0;
    }

    process.stderr.write(`Unknown command "${cmd}". Run with --help.\n`);
    return 2;
  } catch (err) {
    process.stderr.write(`error: ${err.message}\n`);
    return err.exitCode ?? 1;
  }
}

if (isMainModule(import.meta.url)) {
  main().then((code) => {
    process.exitCode = code;
  });
}
