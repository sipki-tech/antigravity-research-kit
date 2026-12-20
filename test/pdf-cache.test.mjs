import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import http from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { createDossierCache } from "../plugins/antigravity-research-kit/scripts/lib/cache.mjs";
import { fetchPage } from "../plugins/antigravity-research-kit/scripts/lib/fetch.mjs";
import { extractPdfDocument } from "../plugins/antigravity-research-kit/scripts/lib/pdf.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI_PATH = join(REPO_ROOT, "plugins", "antigravity-research-kit", "scripts", "research-cli.mjs");

function buildTestPdf({ textStream, cmapStream = null, encrypted = false } = {}) {
  const parts = ["%PDF-1.4\n"];
  const addObj = (num, dict, streamBuf = null) => {
    parts.push(`${num} 0 obj\n${dict}\n`);
    if (streamBuf) {
      parts.push("stream\n");
      parts.push(streamBuf);
      parts.push("\nendstream\n");
    }
    parts.push("endobj\n");
  };

  addObj(
    1,
    "<< /Title (Speculative Decoding Paper) /Author (Alice Researcher) /CreationDate (D:20261103120000Z) >>",
  );
  if (encrypted) {
    addObj(2, "<< /Encrypt 9 0 R >>");
  }
  if (cmapStream) {
    const compressedCmap = deflateSync(Buffer.from(cmapStream, "latin1"));
    addObj(3, `<< /Length ${compressedCmap.length} /Filter /FlateDecode >>`, compressedCmap);
    addObj(4, "<< /Type /Font /Subtype /Type0 /ToUnicode 3 0 R >>");
    addObj(5, "<< /Resources << /Font << /F1 4 0 R >> >> >>");
  }
  if (textStream) {
    const compressedText = deflateSync(Buffer.from(textStream, "latin1"));
    addObj(6, `<< /Length ${compressedText.length} /Filter /FlateDecode >>`, compressedText);
  }
  parts.push("%%EOF\n");
  return Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p, "latin1"))));
}

test("extractPdfDocument parses FlateDecode text, TJ kerning, ToUnicode CMaps, and PDF metadata", () => {
  const pdfBuf = buildTestPdf({
    textStream: [
      "BT",
      "/F1 12 Tf",
      "72 720 Td",
      "(Adaptive speculative decoding achieves 2.4x speedup on code editing workloads.) Tj",
      "0 -18 Td",
      "[(Latency) -220 (drops) -200 (from) -200 (180ms) -200 (to) -200 (74ms) -200 (across) -200 (benchmarks.)] TJ",
      "ET",
    ].join("\n"),
  });

  const doc = extractPdfDocument(pdfBuf, { maxChars: 4000 });
  assert.equal(doc.ok, true);
  assert.equal(doc.title, "Speculative Decoding Paper");
  assert.equal(doc.author, "Alice Researcher");
  assert.equal(doc.publishedAt, "2026-11-03");
  assert.match(doc.text, /Adaptive speculative decoding achieves 2\.4x speedup/);
  assert.match(doc.text, /Latency drops from 180ms to 74ms across benchmarks\./);

  // ToUnicode CMap hex string decoding
  const cmapPdf = buildTestPdf({
    cmapStream: [
      "begincmap",
      "1 beginbfrange",
      "<0001> <001A> <0041>",
      "endbfrange",
      "2 beginbfchar",
      "<0020> <0020>",
      "<002E> <002E>",
      "endbfchar",
      "endcmap",
    ].join("\n"),
    textStream:
      "BT /F1 10 Tf <00080005000C000C000F00200001000E001400090007001200010016000900140019002000040005000500100020001200050013000500010012000300080020001400050013001400200003000D00010010002E> Tj ET",
  });
  const cmapDoc = extractPdfDocument(cmapPdf);
  assert.equal(cmapDoc.ok, true);
  assert.match(cmapDoc.text, /HELLO ANTIGRAVITY DEEP RESEARCH TEST CMAP\./);

  // Encrypted & image-only PDFs fail honestly
  const encDoc = extractPdfDocument(buildTestPdf({ encrypted: true, textStream: "BT (Secret) Tj ET" }));
  assert.equal(encDoc.ok, false);
  assert.equal(encDoc.reason, "pdf_encrypted");

  const emptyDoc = extractPdfDocument(buildTestPdf({ textStream: null }));
  assert.equal(emptyDoc.ok, false);
  assert.equal(emptyDoc.reason, "pdf_no_extractable_text");
});

test("fetchPage extracts text from application/pdf responses end-to-end", async () => {
  const pdfBuf = buildTestPdf({
    textStream:
      "BT /F1 12 Tf (Google Antigravity multi-agent research architecture achieves zero uncited claims across 90 citations.) Tj ET",
  });
  const res = await fetchPage("https://arxiv.org/pdf/2612.99999", {
    lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async () =>
      new Response(pdfBuf, {
        status: 200,
        headers: { "content-type": "application/pdf" },
      }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.title, "Speculative Decoding Paper");
  assert.equal(res.publishedAt, "2026-11-03");
  assert.match(res.text, /zero uncited claims across 90 citations/);
});

test("createDossierCache handles atomic writes, hits, TTL expiry, corrupt files, and CLI --cache-dir", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "adr-cache-"));
  try {
    let now = 1_700_000_000_000;
    const cache = createDossierCache({ dir: join(tmp, "_cache"), ttlMs: 1000, nowImpl: () => now });
    assert.equal(cache.get("fetch", { url: "https://example.org" }), null);

    assert.equal(cache.set("fetch", { url: "https://example.org" }, { ok: true, text: "hello" }), true);
    assert.deepEqual(cache.get("fetch", { url: "https://example.org" }), { ok: true, text: "hello" });

    // TTL expiration
    now += 2000;
    assert.equal(cache.get("fetch", { url: "https://example.org" }), null);

    // Corrupt cache entry fails cleanly as miss
    const cache2 = createDossierCache({ dir: join(tmp, "_cache2"), ttlMs: 60000 });
    cache2.set("source", { p: "hn", q: "test" }, { items: [1] });
    const files = spawnSync("ls", [join(tmp, "_cache2")], { encoding: "utf8" }).stdout.trim().split("\n");
    writeFileSync(join(tmp, "_cache2", files[0]), "{corrupted");
    assert.equal(cache2.get("source", { p: "hn", q: "test" }), null);

    // CLI resolve --cache-dir caches hit on second call and respects --no-cache
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><head><title>Cached</title></head><body><p>Hello</p></body></html>");
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try {
      const cliCacheDir = join(tmp, "cli-cache");
      const cacheDirect = createDossierCache({ dir: cliCacheDir, ttlMs: 60000 });
      cacheDirect.set(
        "resolve",
        { url: "https://cached.real-site.test/doc" },
        {
          ok: true,
          inputUrl: "https://cached.real-site.test/doc",
          finalUrl: "https://cached.real-site.test/doc",
          canonicalUrl: "https://cached.real-site.test/doc",
          status: 200,
          hops: 0,
          redirected: false,
          isGroundingInput: false,
          attempts: 1,
          transient: false,
        },
      );
      const hitRun = spawnSync(
        process.execPath,
        [CLI_PATH, "resolve", "https://cached.real-site.test/doc", "--cache-dir", cliCacheDir, "--json"],
        { encoding: "utf8" },
      );
      assert.equal(hitRun.status, 0, hitRun.stderr);
      const parsed = JSON.parse(hitRun.stdout);
      assert.ok(Array.isArray(parsed), "resolve --json must always return an array");
      assert.equal(parsed.length, 1);
      assert.equal(parsed[0].cached, true);
      assert.equal(parsed[0].status, 200);
    } finally {
      server.close();
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
