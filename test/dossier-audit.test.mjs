import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { auditReport, extractMarkdownLinks } from "../plugins/antigravity-deep-research/scripts/lib/audit.mjs";
import { initDossier, listDossiers, sanitizeTitle } from "../plugins/antigravity-deep-research/scripts/lib/dossier.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI_PATH = join(REPO_ROOT, "plugins", "antigravity-deep-research", "scripts", "research-cli.mjs");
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
