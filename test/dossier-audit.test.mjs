import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  auditReport,
  extractAllLinkEntries,
  extractMarkdownLinks,
  runHostThrottledPool,
} from "../plugins/antigravity-research-kit/scripts/lib/audit.mjs";
import { initDossier, listDossiers, sanitizeTitle } from "../plugins/antigravity-research-kit/scripts/lib/dossier.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI_PATH = join(REPO_ROOT, "plugins", "antigravity-research-kit", "scripts", "research-cli.mjs");
const PUBLIC_LOOKUP = async () => [{ address: "93.184.216.34", family: 4 }];

test("sanitizeTitle preserves Unicode titles and blocks path traversal", () => {
  assert.equal(sanitizeTitle("  Сравнение   Valkey и Redis  ").title, "Сравнение Valkey и Redis");
  assert.throws(() => sanitizeTitle("../escape"), /forbidden|traversal/i);
  assert.throws(() => sanitizeTitle("a/b"), /forbidden/i);
  assert.throws(() => sanitizeTitle("   "), /empty/i);
  assert.equal(sanitizeTitle("A".repeat(65)).warnings.length, 1);
});

test("initDossier creates Unicode dossier non-destructively and lists prior runs", () => {
  const tmp = mkdtempSync(join(tmpdir(), "adr-dossier-"));
  try {
    const first = initDossier(tmp, "Обзор рынка LLM 2026");
    assert.equal(first.existingDossiers.length, 0);
    assert.equal(first.cacheDir, join(first.notesDir, "_cache"));
    writeFileSync(join(first.notesDir, "angle1.md"), "# Angle 1\n");
    writeFileSync(first.reportPath, "# Report\n");

    assert.throws(() => initDossier(tmp, "Обзор рынка LLM 2026"), /already exists/);

    const second = initDossier(tmp, "Обзор рынка LLM 2026 цены");
    assert.equal(second.existingDossiers.length, 1);
    assert.equal(second.existingDossiers[0].hasReport, true);

    const listed = listDossiers(tmp);
    assert.equal(listed.dossiers.length, 2);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("extractMarkdownLinks ignores code blocks/inline code and supports nested brackets + balanced Wikipedia parens", () => {
  const md = [
    "```md",
    "[Ignored](https://ignored.example.org)",
    "```",
    "Inline `[also ignored](https://inline.example.org)` text.",
    "Real link: ([Rust Wikipedia](https://en.wikipedia.org/wiki/Rust_(programming_language))) and [[T1] Docs](https://docs.rs \"Rust Docs\").",
  ].join("\n");

  const links = extractMarkdownLinks(md);
  assert.deepEqual(links, [
    { label: "Rust Wikipedia", url: "https://en.wikipedia.org/wiki/Rust_(programming_language)", kind: "inline" },
    { label: "[T1] Docs", url: "https://docs.rs", kind: "inline" },
  ]);
});

test("auditReport checks inline, reference, autolink, and bare URLs, supports prior dirs, and fails on missing notesDir", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "adr-audit-"));
  try {
    const d1 = initDossier(tmp, "Prior Run");
    writeFileSync(join(d1.notesDir, "old.md"), "https://prior.real-site.test/doc\n");

    const d2 = initDossier(tmp, "Audit Test");
    writeFileSync(
      join(d2.notesDir, "scout.md"),
      "- [T1] Fact A — [Live](https://good.real-site.test/a/)\n- [T1] Fact B — [Blocked](https://cf.real-site.test/b)\n",
    );

    const goodReport = [
      "# Clean Research Report",
      "Verified ([Live](https://good.real-site.test/a?utm_source=x)), reused ([Prior](https://prior.real-site.test/doc)), and caveat ([Blocked](https://cf.real-site.test/b)).",
    ].join("\n");
    writeFileSync(d2.reportPath, goodReport);

    const fetchImpl = async (url) => {
      if (url.includes("good.real-site.test") || url.includes("prior.real-site.test")) {
        return new Response(null, { status: 200 });
      }
      if (url.includes("cf.real-site.test")) return new Response(null, { status: 403 });
      return new Response(null, { status: 404 });
    };

    const passRes = await auditReport({
      reportPath: d2.reportPath,
      notesDir: d2.notesDir,
      priorPaths: [d1.notesDir],
      checkUrls: true,
      fetchImpl,
      lookupImpl: PUBLIC_LOOKUP,
    });
    assert.equal(passRes.ok, true);
    assert.equal(passRes.stats.liveOk, 2);
    assert.equal(passRes.stats.liveBlocked, 1);

    // Missing notesDir must fail loudly instead of silently reporting 0 files
    await assert.rejects(
      () => auditReport({ reportPath: d2.reportPath, notesDir: join(tmp, "nonexistent") }),
      /Path not found/,
    );

    // Reference-style grounding redirect, bare fabricated URL, autolink placeholder
    const badReportPath = join(d2.reportsDir, "Bad.md");
    writeFileSync(
      badReportPath,
      [
        "# Bad Report",
        "Footnote leak [1] and bare link https://invented.real-site.test/404 plus <https://example.com/placeholder-path>.",
        "Marker: [TODO]",
        "",
        "[1]: https://vertexaisearch.cloud.google.com/grounding-api-redirect/XYZ",
      ].join("\n"),
    );

    const failRes = await auditReport({
      reportPath: badReportPath,
      notesDir: d2.notesDir,
      checkUrls: true,
      fetchImpl,
      lookupImpl: PUBLIC_LOOKUP,
    });
    assert.equal(failRes.ok, false);
    const codes = new Set(failRes.errors.map((e) => e.code));
    assert.ok(codes.has("grounding_redirect"));
    assert.ok(codes.has("url_not_in_notes"));
    assert.ok(codes.has("dead_link"));
    assert.ok(codes.has("placeholder_link"));
    assert.ok(codes.has("unresolved_marker"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("research-cli.mjs works end-to-end via spawnSync and via symlink", () => {
  const tmp = mkdtempSync(join(tmpdir(), "adr-cli-"));
  try {
    const linkPath = join(tmp, "research-cli-link.mjs");
    symlinkSync(CLI_PATH, linkPath);

    const help = spawnSync(process.execPath, [linkPath, "--help"], { encoding: "utf8" });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /usage: research-cli/);

    const bad = spawnSync(process.execPath, [linkPath, "init", "--bogus-flag"], { encoding: "utf8" });
    assert.equal(bad.status, 2);

    const init = spawnSync(process.execPath, [linkPath, "init", "CLI Smoke Test", "--dir", tmp, "--json"], {
      encoding: "utf8",
    });
    assert.equal(init.status, 0, init.stderr);
    const payload = JSON.parse(init.stdout);
    writeFileSync(join(payload.notesDir, "a.md"), "https://docs.real-site.test/verified\n");
    writeFileSync(payload.reportPath, "# Smoke\n\nSee [Doc](https://docs.real-site.test/verified).\n");

    const audit = spawnSync(
      process.execPath,
      [linkPath, "audit", payload.reportPath, "--notes", payload.notesDir, "--json"],
      { encoding: "utf8" },
    );
    assert.equal(audit.status, 0, audit.stdout + audit.stderr);
    assert.equal(JSON.parse(audit.stdout).ok, true);

    // DEEP_RESEARCH_DIR env var is honored when --dir is omitted
    const envVault = join(tmp, "vault");
    const envInit = spawnSync(process.execPath, [linkPath, "init", "Vault Test", "--json"], {
      encoding: "utf8",
      env: { ...process.env, DEEP_RESEARCH_DIR: envVault },
    });
    assert.equal(envInit.status, 0, envInit.stderr);
    assert.equal(JSON.parse(envInit.stdout).baseDir, envVault);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("extractAllLinkEntries never captures trailing bold/italic/paren wrappers on inline or bare URLs", () => {
  const md = [
    "**Longhorn ([longhorn/longhorn](https://github.com/longhorn/longhorn))**",
    "*Нет (предложение [#259](https://github.com/easyp-tech/easyp/issues/259))*",
    "~~([Strike](https://docs.real-site.test/strike))~~ и «([Quote](https://docs.real-site.test/quote))»",
    "Image ![Logo](https://cdn.real-site.test/logo.png) should not leak as a bare URL.",
    "Bare wrapped: **https://en.wikipedia.org/wiki/Rust_(programming_language)** and *(https://docs.real-site.test/bare))*.",
  ].join("\n");

  const urls = extractAllLinkEntries(md).map((e) => e.url);
  assert.deepEqual(urls, [
    "https://github.com/longhorn/longhorn",
    "https://github.com/easyp-tech/easyp/issues/259",
    "https://docs.real-site.test/strike",
    "https://docs.real-site.test/quote",
    "https://en.wikipedia.org/wiki/Rust_(programming_language)",
    "https://docs.real-site.test/bare",
  ]);
});

test("runHostThrottledPool enforces per-host concurrency while interleaving distinct hosts", async () => {
  const urls = [
    "https://github.com/org/a",
    "https://github.com/org/b",
    "https://github.com/org/c",
    "https://github.com/org/d",
    "https://docs.rs/crate-a",
    "https://docs.rs/crate-b",
  ];
  const activeByHost = new Map();
  const maxByHost = new Map();
  let activeTotal = 0;
  let maxTotal = 0;

  const out = await runHostThrottledPool(
    urls,
    { concurrency: 4, perHostConcurrency: 2, hostDelayMs: 0 },
    async (u) => {
      const host = new URL(u).hostname;
      activeTotal++;
      maxTotal = Math.max(maxTotal, activeTotal);
      const cur = (activeByHost.get(host) || 0) + 1;
      activeByHost.set(host, cur);
      maxByHost.set(host, Math.max(maxByHost.get(host) || 0, cur));
      await new Promise((r) => setTimeout(r, 10));
      activeByHost.set(host, activeByHost.get(host) - 1);
      activeTotal--;
      return u;
    },
  );

  assert.deepEqual(out, urls);
  assert.equal(maxByHost.get("github.com"), 2);
  assert.equal(maxByHost.get("docs.rs"), 2);
  assert.ok(maxTotal >= 3 && maxTotal <= 4, `expected interleaved concurrency 3..4, got ${maxTotal}`);
});

test("auditReport recovers transient 503 via retry, classifies exhausted 503/timeout as url_check_transient, and keeps 404/ENOTFOUND as dead_link", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "adr-audit-transient-"));
  try {
    const d = initDossier(tmp, "Transient Audit");
    writeFileSync(
      join(d.notesDir, "notes.md"),
      [
        "https://flaky.real-site.test/recover",
        "https://overloaded.real-site.test/503",
        "https://slow.real-site.test/timeout",
        "https://gone.real-site.test/404",
        "https://nxdomain.real-site.test/missing",
      ].join("\n") + "\n",
    );
    writeFileSync(
      d.reportPath,
      [
        "# Transient & Dead Link Test",
        "([Recover](https://flaky.real-site.test/recover)), ([503](https://overloaded.real-site.test/503)),",
        "([Timeout](https://slow.real-site.test/timeout)), ([404](https://gone.real-site.test/404)),",
        "([DNS](https://nxdomain.real-site.test/missing)).",
      ].join("\n"),
    );

    const hits = new Map();
    const fetchImpl = async (url) => {
      const n = (hits.get(url) || 0) + 1;
      hits.set(url, n);
      if (url.includes("flaky.real-site.test")) {
        return new Response(null, { status: n === 1 ? 503 : 200 });
      }
      if (url.includes("overloaded.real-site.test")) {
        return new Response(null, { status: 503 });
      }
      if (url.includes("slow.real-site.test")) {
        const err = new Error("The operation was aborted due to timeout");
        err.name = "TimeoutError";
        throw err;
      }
      if (url.includes("nxdomain.real-site.test")) {
        const err = new Error("getaddrinfo ENOTFOUND nxdomain.real-site.test");
        err.code = "ENOTFOUND";
        throw err;
      }
      return new Response(null, { status: 404 });
    };

    const res = await auditReport({
      reportPath: d.reportPath,
      notesDir: d.notesDir,
      checkUrls: true,
      retries: 2,
      retryDelayMs: 0,
      hostDelayMs: 0,
      sleepImpl: async () => {},
      fetchImpl,
      lookupImpl: PUBLIC_LOOKUP,
    });

    assert.equal(res.ok, false);
    assert.equal(res.stats.liveOk, 1);
    assert.equal(res.stats.liveTransient, 2);
    assert.equal(res.stats.liveDead, 2);
    assert.deepEqual(
      res.warnings.map((w) => w.code),
      ["url_check_transient", "url_check_transient"],
    );
    assert.deepEqual(
      res.errors.map((e) => e.code),
      ["dead_link", "dead_link"],
    );
    assert.equal(hits.get("https://gone.real-site.test/404"), 1, "404 must not be retried");
    assert.equal(hits.get("https://nxdomain.real-site.test/missing"), 1, "ENOTFOUND must not be retried");
    assert.equal(hits.get("https://overloaded.real-site.test/503"), 3, "503 must run initial + 2 retries");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("runHostThrottledPool keeps event loop alive across hostDelayMs in a real child Node process", () => {
  const auditModUrl = new URL("../plugins/antigravity-research-kit/scripts/lib/audit.mjs", import.meta.url).href;
  const script = `
    import { runHostThrottledPool } from ${JSON.stringify(auditModUrl)};
    const urls = ["https://github.com/a/1", "https://github.com/a/2", "https://github.com/a/3"];
    runHostThrottledPool(urls, { concurrency: 5, perHostConcurrency: 2, hostDelayMs: 60 }, async (u) => u)
      .then((out) => process.stdout.write(JSON.stringify(out)));
  `;
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(res.status, 0, `stderr: ${res.stderr}`);
  assert.deepEqual(JSON.parse(res.stdout), [
    "https://github.com/a/1",
    "https://github.com/a/2",
    "https://github.com/a/3",
  ]);
});

test("auditReport catches newline-unclosed links, multi-backtick code spans, 4-tick fences, table pipes, bad schemes, and symlink loops", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "adr-audit-edge-"));
  try {
    // Parser edge cases
    const parsed = extractAllLinkEntries([
      "````md",
      "```",
      "[InsideFourTickFence](https://ignored.real-site.test/fence)",
      "```",
      "````",
      "See [note](see below",
      "",
      "Claim ([Dead](https://fake.real-site.test/404)) and [Redirect](https://vertexaisearch.cloud.google.com/grounding-api-redirect/XYZ) )",
      "Compare ``a ` b`` with [BetweenTicks](https://ticks.real-site.test/ok) and `c`.",
      "|Metric|https://github.com/org/repo|",
      "Curly {https://docs.real-site.test/curly} and template https://api.real-site.test/v1/{id}",
    ].join("\n"));

    const urls = parsed.map((e) => e.url);
    assert.ok(!urls.includes("https://ignored.real-site.test/fence"));
    assert.ok(urls.includes("https://fake.real-site.test/404"));
    assert.ok(urls.includes("https://vertexaisearch.cloud.google.com/grounding-api-redirect/XYZ"));
    assert.ok(urls.includes("https://ticks.real-site.test/ok"));
    assert.ok(urls.includes("https://github.com/org/repo"));
    assert.ok(urls.includes("https://docs.real-site.test/curly"));
    assert.ok(urls.includes("https://api.real-site.test/v1/{id}"));

    // Scheme/malformed errors, case-insensitive HTTP://, prior_without_notes, symlink cycle
    const d = initDossier(tmp, "Edge Cases");
    symlinkSync(d.notesDir, join(d.notesDir, "loop-dir"));
    writeFileSync(join(d.notesDir, "note.md"), "HTTP://legacy.real-site.test/page\n");
    writeFileSync(
      d.reportPath,
      [
        "# Edge Report",
        "Bad scheme [XSS](javascript:alert(1)), typo [Typo](htps://broken.test/a), bare-www [W](www.example.org/x),",
        "and uppercase [HTTP](HTTP://legacy.real-site.test/page).",
      ].join("\n"),
    );

    const res = await auditReport({
      reportPath: d.reportPath,
      notesDir: d.notesDir,
    });
    assert.equal(res.ok, false);
    const errCodes = new Set(res.errors.map((e) => e.code));
    const warnCodes = new Set(res.warnings.map((w) => w.code));
    assert.ok(errCodes.has("unsafe_link_scheme"));
    assert.ok(errCodes.has("malformed_url"));
    assert.ok(warnCodes.has("insecure_http"));

    const priorOnly = await auditReport({
      reportPath: d.reportPath,
      priorPaths: [d.notesDir],
    });
    assert.ok(priorOnly.warnings.some((w) => w.code === "prior_without_notes"));

    // Strict integer CLI validation rejects malformed numbers
    const badLimit = spawnSync(process.execPath, [CLI_PATH, "source", "hn", "redis", "--limit", "5abc"], {
      encoding: "utf8",
    });
    assert.equal(badLimit.status, 2);

    // Zero citations fails by default and downgrades to warning with allowZeroCitations
    const zeroReport = join(d.reportsDir, "Zero.md");
    writeFileSync(zeroReport, "# Uncited Essay\n\nLots of claims without a single external URL.\n");
    const zeroFail = await auditReport({ reportPath: zeroReport });
    assert.equal(zeroFail.ok, false);
    assert.ok(zeroFail.errors.some((e) => e.code === "zero_citations"));

    const zeroAllowed = await auditReport({ reportPath: zeroReport, allowZeroCitations: true });
    assert.equal(zeroAllowed.ok, true);
    assert.ok(zeroAllowed.warnings.some((w) => w.code === "zero_citations"));

    // hostSummary aggregates live checks per host sorted by dead -> transient -> blocked -> total
    const multiReport = join(d.reportsDir, "Hosts.md");
    writeFileSync(
      multiReport,
      [
        "# Multi Host",
        "- [A](https://ok.real-site.test/1)",
        "- [B](https://ok.real-site.test/2)",
        "- [C](https://dead.real-site.test/404)",
      ].join("\n"),
    );
    const hostRes = await auditReport({
      reportPath: multiReport,
      checkUrls: true,
      hostDelayMs: 0,
      retries: 0,
      lookupImpl: PUBLIC_LOOKUP,
      fetchImpl: async (u) => new Response(null, { status: u.includes("dead.") ? 404 : 200 }),
    });
    assert.equal(hostRes.stats.uniqueHosts, 2);
    assert.deepEqual(hostRes.hostSummary[0], {
      host: "dead.real-site.test",
      total: 1,
      ok: 0,
      blocked: 0,
      transient: 0,
      dead: 1,
    });
    assert.deepEqual(hostRes.hostSummary[1], {
      host: "ok.real-site.test",
      total: 2,
      ok: 2,
      blocked: 0,
      transient: 0,
      dead: 0,
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
