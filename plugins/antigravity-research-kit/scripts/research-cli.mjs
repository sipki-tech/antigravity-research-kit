#!/usr/bin/env node
// Zero-dependency CLI for antigravity-research-kit (Node >= 20).
import { realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { auditReport, runHostThrottledPool } from "./lib/audit.mjs";
import { initDossier, listDossiers } from "./lib/dossier.mjs";
import { fetchPage, resolveUrl } from "./lib/fetch.mjs";
import {
  sourceArxiv,
  sourceGithub,
  sourceHn,
  sourceNpm,
  sourcePypi,
  sourceRss,
} from "./lib/sources.mjs";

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

  resolve <url...> [--concurrency <n>] [--per-host <n>] [--retries <n>] [--host-delay <ms>] [--timeout <ms>] [--json]
      Unwrap Google grounding redirects and resolve canonical URLs (SSRF-safe).

  fetch <url> [--max-chars <n>] [--timeout <ms>] [--json]
      SSRF-safe full-page fetch -> clean Markdown + title, canonical URL, and dates.

  source <github|arxiv|hn|npm|pypi|rss> <target> [--search] [--limit <n>] [--sort relevance|submitted] [--after YYYY-MM-DD]
      Fetch structured primary-source JSON with zero API keys.

  audit <report.md> [--notes <dir>]... [--prior <file-or-dir>]... [--check-urls] [--concurrency <n>] [--per-host <n>] [--retries <n>] [--host-delay <ms>] [--strict] [--json]
      Deterministic citation gate: detects grounding redirects, fabricated URLs, and dead links.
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
  if (res.title) lines.push(`title: ${res.title}`);
  if (res.publishedAt) lines.push(`published: ${res.publishedAt}`);
  if (res.modifiedAt) lines.push(`modified: ${res.modifiedAt}`);
  if (res.author) lines.push(`author: ${res.author}`);
  if (res.blocked) lines.push(`blocked: true (${res.reason})`);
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
          `title: ${res.title}\nnotesDir: ${res.notesDir}\nreportPath: ${res.reportPath}\nexistingDossiers: ${res.existingDossiers.length}\n`,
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
          "usage: research-cli resolve <url...> [--concurrency <n>] [--per-host <n>] [--retries <n>] [--host-delay <ms>] [--timeout <ms>] [--json]\n",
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
        (u) => resolveUrl(u, { timeoutMs, retries }),
      );
      if (values.json) printJson(results.length === 1 ? results[0] : results);
      else {
        for (const r of results) {
          const tag = r.ok ? `OK ${r.status}` : `ERR ${r.status}`;
          process.stdout.write(`${tag}  ${r.finalUrl}${r.error ? `  (${r.error})` : ""}\n`);
        }
      }
      return results.every((r) => r.ok) ? 0 : 1;
    }

    if (cmd === "fetch") {
      const url = positionals[0];
      if (!url) {
        process.stderr.write("usage: research-cli fetch <url> [--max-chars <n>] [--timeout <ms>] [--json]\n");
        return 2;
      }
      const res = await fetchPage(url, {
        maxChars: asInt(values["max-chars"], 12000),
        timeoutMs: asInt(values.timeout, 15000),
      });
      if (values.json) printJson(res);
      else process.stdout.write(formatFetchText(res));
      return res.ok ? 0 : 1;
    }

    if (cmd === "source") {
      const [provider, ...targetParts] = positionals;
      const target = targetParts.join(" ").trim();
      if (!provider || !target) {
        process.stderr.write(
          "usage: research-cli source <github|arxiv|hn|npm|pypi|rss> <target> [--search] [--limit <n>] [--sort relevance|submitted] [--after YYYY-MM-DD]\n",
        );
        return 2;
      }
      const limit = asInt(values.limit, 8);
      const timeoutMs = asInt(values.timeout, 15000);
      let res;
      if (provider === "github") res = await sourceGithub({ target, search: values.search, limit, timeoutMs });
      else if (provider === "arxiv") res = await sourceArxiv({ query: target, limit, sort: values.sort || "relevance", timeoutMs });
      else if (provider === "hn") res = await sourceHn({ query: target, limit, after: values.after, timeoutMs });
      else if (provider === "npm") res = await sourceNpm({ pkg: target, timeoutMs });
      else if (provider === "pypi") res = await sourcePypi({ pkg: target, timeoutMs });
      else if (provider === "rss") res = await sourceRss({ url: target, limit, timeoutMs });
      else {
        process.stderr.write(`Unknown source provider "${provider}". Expected: github, arxiv, hn, npm, pypi, rss\n`);
        return 2;
      }
      printJson(res);
      return 0;
    }

    if (cmd === "audit") {
      const reportPath = positionals[0];
      if (!reportPath) {
        process.stderr.write(
          "usage: research-cli audit <report.md> [--notes <dir>]... [--prior <file-or-dir>]... [--check-urls] [--strict] [--json]\n",
        );
        return 2;
      }
      const res = await auditReport({
        reportPath,
        notesDir: values.notes || null,
        priorPaths: values.prior || [],
        checkUrls: values["check-urls"],
        strict: values.strict,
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
