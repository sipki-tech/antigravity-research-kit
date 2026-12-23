import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { auditReport } from "../plugins/antigravity-research-kit/scripts/lib/audit.mjs";
import { initDossier, listDossiers, slugifyVisualDir } from "../plugins/antigravity-research-kit/scripts/lib/dossier.mjs";
import {
  canonicalizePath,
  extractAssignedWriteScope,
  handleGuardEvent,
  validateResearchCommand,
} from "../plugins/antigravity-research-kit/scripts/lib/guard.mjs";
import {
  callNanoBanana3,
  copyVisualAsset,
  exportReportHtml,
  findHeadlessBrowser,
  inspectImageBuffer,
  renderVisualHtml,
  validateStandaloneVisualHtml,
} from "../plugins/antigravity-research-kit/scripts/lib/visuals.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_ROOT = join(REPO_ROOT, "plugins", "antigravity-research-kit");
const CLI_PATH = join(PLUGIN_ROOT, "scripts", "research-cli.mjs");
const SYNTHETIC_KEY_ENV = Object.fromEntries([[["GEMINI", "API", "KEY"].join("_"), "synthetic-fixture"]]);

function makePngBuffer(width = 16, height = 12) {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeJpegBuffer(width = 32, height = 24) {
  const buf = Buffer.alloc(15);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xc0;
  buf.writeUInt16BE(11, 4);
  buf[6] = 8;
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3;
  return buf;
}

function makeWebpVp8xBuffer(width = 40, height = 30) {
  const buf = Buffer.alloc(30);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(22, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8X", 12, "ascii");
  buf.writeUInt32LE(10, 16);
  const w = width - 1;
  const h = height - 1;
  buf[24] = w & 0xff;
  buf[25] = (w >> 8) & 0xff;
  buf[26] = (w >> 16) & 0xff;
  buf[27] = h & 0xff;
  buf[28] = (h >> 8) & 0xff;
  buf[29] = (h >> 16) & 0xff;
  return buf;
}

function makeGifBuffer(width = 20, height = 10) {
  const buf = Buffer.alloc(10);
  buf.write("GIF89a", 0, "ascii");
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

test("slugifyVisualDir and initDossier derive safe Unicode visual paths and detect HTML reports", () => {
  assert.equal(slugifyVisualDir("Valkey vs Redis 2026"), "valkey-vs-redis-2026");
  assert.equal(slugifyVisualDir("Квартальный отчёт Q4 2026"), "квартальный-отчёт-q4-2026");
  const longSlug = slugifyVisualDir("A".repeat(70));
  assert.ok(longSlug.length <= 48 && /-[0-9a-f]{6}$/.test(longSlug));

  const tmp = mkdtempSync(join(tmpdir(), "ark-vis-dossier-"));
  try {
    const res = initDossier(tmp, "Квартальный отчёт Q4 2026");
    assert.equal(res.visualSlug, "квартальный-отчёт-q4-2026");
    assert.equal(res.visualsRelDir, "visuals/квартальный-отчёт-q4-2026");
    assert.equal(res.visualsDir, join(res.reportsDir, "visuals", "квартальный-отчёт-q4-2026"));
    assert.equal(res.htmlReportPath, join(res.reportsDir, "Квартальный отчёт Q4 2026.html"));

    writeFileSync(res.reportPath, "# Report\n");
    writeFileSync(res.htmlReportPath, "<!doctype html><html></html>");
    const listed = listDossiers(tmp);
    assert.equal(listed.dossiers[0].hasHtmlReport, true);
    assert.equal(listed.dossiers[0].htmlReportPath, res.htmlReportPath);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("inspectImageBuffer validates PNG, JPEG, WEBP, and GIF headers and rejects disguised text", () => {
  assert.deepEqual(inspectImageBuffer(makePngBuffer(1920, 1280)), {
    format: "png",
    mimeType: "image/png",
    width: 1920,
    height: 1280,
  });
  assert.deepEqual(inspectImageBuffer(makeJpegBuffer(640, 480)), {
    format: "jpeg",
    mimeType: "image/jpeg",
    width: 640,
    height: 480,
  });
  assert.deepEqual(inspectImageBuffer(makeWebpVp8xBuffer(800, 600)), {
    format: "webp",
    mimeType: "image/webp",
    width: 800,
    height: 600,
  });
  assert.deepEqual(inspectImageBuffer(makeGifBuffer(100, 50)), {
    format: "gif",
    mimeType: "image/gif",
    width: 100,
    height: 50,
  });
  assert.equal(inspectImageBuffer(Buffer.from("SECRET_KEY=1234567890")), null);
  assert.equal(inspectImageBuffer(Buffer.from("{\"not\":\"an image\"}")), null);
});

test("validateStandaloneVisualHtml allows offline SVG/data/local cutouts and blocks network URLs and traversal", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ark-vis-html-"));
  try {
    const validHtml = `<!doctype html><html><head><style>body{background:#fff;}</style></head>
      <body>
        <img src="01_cutout.png" alt="cutout" />
        <img src="data:image/png;base64,iVBORw0KGgo=" alt="inline" />
        <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 960 640">
          <defs><marker id="arrow"></marker></defs>
          <use xlink:href="#arrow" />
        </svg>
      </body></html>`;
    assert.equal(validateStandaloneVisualHtml(validHtml, tmp).ok, true);

    for (const bad of [
      `<script src="https://cdn.example.org/chart.js"></script>`,
      `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter" />`,
      `<img src="https://evil.example.org/track.png" />`,
      `<style>@import url("https://evil.example.org/x.css");</style>`,
      `<iframe src="about:blank"></iframe>`,
      `<script>fetch("/secret")</script>`,
      `<img src="../../.ssh/id_ed25519" />`,
      `<img src="file:///etc/passwd" />`,
    ]) {
      assert.equal(validateStandaloneVisualHtml(bad, tmp).ok, false, `must reject: ${bad}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("renderVisualHtml validates HTML, invokes headless browser with isolated profile, and supports live Chrome smoke", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ark-vis-render-"));
  try {
    const htmlPath = join(tmp, "01_chart.html");
    const outPath = join(tmp, "01_chart.png");
    writeFileSync(
      htmlPath,
      `<!doctype html><html><body style="margin:0;background:#fff;width:960px;height:640px;"><svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="960" height="640" fill="#FFFFFF"/><rect x="80" y="200" width="420" height="48" fill="#1D4ED8"/></svg></body></html>`,
    );

    let capturedArgs = null;
    const mockRes = renderVisualHtml({
      htmlPath,
      outPath,
      width: 960,
      height: 640,
      scale: 2,
      browserPath: "/mock/chrome",
      existsImpl: (p) => p === "/mock/chrome",
      spawnImpl: (_bin, args) => {
        capturedArgs = args;
        const shotFlag = args.find((a) => a.startsWith("--screenshot="));
        writeFileSync(shotFlag.slice("--screenshot=".length), makePngBuffer(1920, 1280));
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    assert.equal(mockRes.ok, true);
    assert.equal(mockRes.pixelWidth, 1920);
    assert.equal(mockRes.pixelHeight, 1280);
    assert.ok(capturedArgs.some((a) => a.startsWith("--user-data-dir=")));
    assert.ok(capturedArgs.includes("--force-device-scale-factor=2"));

    const missingBrowser = renderVisualHtml({
      htmlPath,
      outPath: join(tmp, "none.png"),
      env: { PATH: "" },
      existsImpl: () => false,
    });
    assert.equal(missingBrowser.ok, false);
    assert.equal(missingBrowser.code, "browser_not_found");

    const realChrome = findHeadlessBrowser();
    if (realChrome) {
      const liveOut = join(tmp, "01_live.png");
      const liveRes = renderVisualHtml({
        htmlPath,
        outPath: liveOut,
        width: 480,
        height: 320,
        scale: 2,
      });
      assert.equal(liveRes.ok, true);
      assert.equal(liveRes.pixelWidth, 960);
      assert.equal(liveRes.pixelHeight, 640);
      assert.ok(liveRes.bytes > 100);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("callNanoBanana3 covers Interactions API modes, mask annotations, retries, gemini-api fallback, and missing key", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "ark-vis-nb3-"));
  const fakeHome = join(tmp, "home");
  mkdirSync(join(fakeHome, ".ssh"), { recursive: true });
  writeFileSync(join(fakeHome, ".ssh", "id_ed25519"), makePngBuffer(8, 8));
  const draftPng = join(tmp, "01_draft.png");
  const maskPng = join(tmp, "01_mask.png");
  writeFileSync(draftPng, makePngBuffer(512, 512));
  writeFileSync(maskPng, makePngBuffer(512, 512));

  try {
    const seenRequests = [];
    let attempts = 0;
    const pngB64 = makePngBuffer(1024, 682).toString("base64");
    const svgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString("base64");

    const fetchImpl = async (_url, opts) => {
      attempts++;
      const parsed = JSON.parse(opts.body);
      seenRequests.push({ headers: opts.headers, payload: parsed });
      if (attempts === 1) {
        return {
          status: 503,
          headers: new Headers({ "retry-after": "0" }),
          text: async () => "overloaded",
        };
      }
      const isSvg = parsed.generation_config?.image_config?.task === "svg_layering";
      return {
        status: 200,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            id: "v1_test_interaction",
            steps: [
              {
                type: "model_output",
                content: isSvg
                  ? [
                      { type: "image", mime_type: "image/svg+xml", data: svgB64 },
                      { type: "image", mime_type: "image/png", data: pngB64 },
                    ]
                  : [{ type: "image", mime_type: "image/png", data: pngB64 }],
              },
            ],
          }),
      };
    };

    const genRes = await callNanoBanana3({
      mode: "transparent",
      prompt: "Isolated turbine cutaway, zero text",
      outPath: join(tmp, "01_cutout.png"),
      env: SYNTHETIC_KEY_ENV,
      fetchImpl,
      sleepImpl: async () => {},
    });
    assert.equal(genRes.ok, true);
    assert.equal(genRes.backend, "interactions-api");
    assert.equal(genRes.interactionId, "v1_test_interaction");
    assert.equal(attempts, 2);
    assert.equal(seenRequests[0].headers["api-revision"], "2026-05-20");
    assert.equal(seenRequests[0].payload.response_format.background, "transparent");
    assert.equal(seenRequests[0].payload.generation_config.thinking_level, "high");

    const restyleRes = await callNanoBanana3({
      mode: "restyle",
      prompt: "Refine diagram cleanly",
      inputPath: draftPng,
      maskPath: maskPng,
      previousInteractionId: "v1_prev_id",
      outPath: join(tmp, "02_refined.png"),
      env: SYNTHETIC_KEY_ENV,
      fetchImpl,
      sleepImpl: async () => {},
    });
    assert.equal(restyleRes.ok, true);
    const maskReq = seenRequests[seenRequests.length - 1].payload;
    assert.equal(maskReq.previous_interaction_id, "v1_prev_id");
    assert.equal(maskReq.response_format.aspect_ratio, undefined);
    assert.deepEqual(maskReq.response_modalities, ["text", "image"]);
    assert.equal(maskReq.input[0].annotations[0].reference_type, "base_image");
    assert.equal(maskReq.input[1].annotations[0].reference_type, "mask");

    const svgRes = await callNanoBanana3({
      mode: "svg",
      prompt: "Clean layered diagram",
      outPath: join(tmp, "03_layers.svg"),
      env: SYNTHETIC_KEY_ENV,
      fetchImpl,
      sleepImpl: async () => {},
    });
    assert.equal(svgRes.ok, true);
    assert.equal(svgRes.files.length, 2);
    assert.ok(svgRes.files.some((f) => f.endsWith(".svg")));
    assert.ok(svgRes.files.some((f) => f.endsWith("_preview.png")));

    await assert.rejects(
      () =>
        callNanoBanana3({
          mode: "upscale",
          inputPath: draftPng,
          size: "1K",
          outPath: join(tmp, "bad.png"),
          env: SYNTHETIC_KEY_ENV,
        }),
      /upscale requires --size/,
    );

    await assert.rejects(
      () =>
        callNanoBanana3({
          mode: "restyle",
          inputPath: join(fakeHome, ".ssh", "id_ed25519"),
          prompt: "x",
          outPath: join(tmp, "sec.png"),
          env: SYNTHETIC_KEY_ENV,
          homeDir: fakeHome,
        }),
      /sensitive path/,
    );

    const cliOut = join(tmp, "04_cli.png");
    const cliFallback = await callNanoBanana3({
      mode: "generate",
      prompt: "Map of fiber routes",
      outPath: cliOut,
      env: { PATH: "/fake-bin" },
      existsImpl: (p) => p === "/fake-bin/gemini-api",
      spawnImpl: (_bin, args) => {
        assert.ok(args.includes("gemini-nano-banana-3"));
        assert.ok(args.includes("--output-mime-type"));
        writeFileSync(cliOut, makePngBuffer(640, 426));
        return {
          status: 0,
          stdout: JSON.stringify({ path: cliOut, response_id: "v1_cli_123" }),
          stderr: "",
        };
      },
    });
    assert.equal(cliFallback.ok, true);
    assert.equal(cliFallback.backend, "gemini-api-cli");
    assert.equal(cliFallback.interactionId, "v1_cli_123");

    const unconfigured = await callNanoBanana3({
      mode: "generate",
      prompt: "Test",
      outPath: join(tmp, "05_none.png"),
      env: { PATH: "" },
      existsImpl: () => false,
    });
    assert.equal(unconfigured.ok, false);
    assert.equal(unconfigured.exitCode, 3);
    assert.equal(unconfigured.code, "missing_api_key");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("copyVisualAsset allows valid brain rasters and rejects disguised text or system transcripts", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ark-vis-copy-"));
  const fakeHome = join(tmp, "home");
  const brainDir = join(fakeHome, ".gemini", "antigravity-cli", "brain", "cid-12345678");
  const sysDir = join(brainDir, ".system_generated", "logs");
  mkdirSync(sysDir, { recursive: true });
  mkdirSync(join(fakeHome, ".ssh"), { recursive: true });

  const realImg = join(brainDir, "generated.png");
  const fakeImg = join(brainDir, "fake.png");
  const transcriptImg = join(sysDir, "transcript.png");
  const sshFile = join(fakeHome, ".ssh", "id_ed25519");
  writeFileSync(realImg, makePngBuffer(800, 533));
  writeFileSync(fakeImg, "not a real png secret token");
  writeFileSync(transcriptImg, makePngBuffer(10, 10));
  writeFileSync(sshFile, makePngBuffer(10, 10));

  try {
    const dest = join(tmp, "out", "01_map.png");
    const res = copyVisualAsset({ srcPath: realImg, outPath: dest, homeDir: fakeHome });
    assert.equal(res.ok, true);
    assert.equal(res.width, 800);
    assert.equal(res.height, 533);

    assert.throws(
      () => copyVisualAsset({ srcPath: fakeImg, outPath: join(tmp, "bad1.png"), homeDir: fakeHome }),
      /not a valid raster image/,
    );
    assert.throws(
      () => copyVisualAsset({ srcPath: transcriptImg, outPath: join(tmp, "bad2.png"), homeDir: fakeHome }),
      /sensitive path/,
    );
    assert.throws(
      () => copyVisualAsset({ srcPath: sshFile, outPath: join(tmp, "bad3.png"), homeDir: fakeHome }),
      /sensitive path/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("exportReportHtml inlines local PNG/SVG figures, escapes XSS, blocks traversal, and runs via CLI", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ark-vis-export-"));
  try {
    const d = initDossier(tmp, "Q4 2026 Report");
    mkdirSync(d.visualsDir, { recursive: true });
    writeFileSync(join(d.visualsDir, "01_growth.png"), makePngBuffer(960, 640));
    writeFileSync(
      join(d.visualsDir, "02_flow.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="#fff"/></svg>',
    );

    const md = [
      "# Q4 2026 growth accelerates",
      "",
      "Revenue rose **42%** YoY (<script>alert(1)</script>) per ([Annual Filing](https://sec.real-site.test/q4)).",
      "",
      `![Revenue grew 42% in Q4](${d.visualsRelDir}/01_growth.png)`,
      "*Sources: [Annual Filing](https://sec.real-site.test/q4).*",
      "",
      "| Metric | Q3 | Q4 |",
      "| --- | ---: | ---: |",
      "| ARR | $10M | $14.2M |",
      "",
      `![Request pipeline](${d.visualsRelDir}/02_flow.svg)`,
      "",
      "```js",
      "const x = `<tag>`;",
      "```",
    ].join("\n");
    writeFileSync(d.reportPath, md);

    const cliRes = spawnSync(
      process.execPath,
      [CLI_PATH, "export-html", d.reportPath, "--out", d.htmlReportPath, "--json"],
      { encoding: "utf8" },
    );
    assert.equal(cliRes.status, 0, cliRes.stderr);
    const parsed = JSON.parse(cliRes.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.inlinedImages, 2);

    const html = readFileSync(d.htmlReportPath, "utf8");
    assert.ok(html.includes("data:image/png;base64,"));
    assert.ok(html.includes("data:image/svg+xml;base64,"));
    assert.ok(html.includes("<figure class=\"report-figure\">"));
    assert.ok(html.includes("<figcaption>Sources:"));
    assert.ok(html.includes("<table><thead>"));
    assert.ok(!html.includes("<script>alert(1)</script>"));
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));

    const outsidePng = join(tmp, "outside.png");
    writeFileSync(outsidePng, makePngBuffer(10, 10));
    const traversalReport = join(d.reportsDir, "Traversal.md");
    writeFileSync(traversalReport, "# Bad\n\n![Leak](../outside.png)\n");
    assert.throws(() => exportReportHtml({ reportPath: traversalReport }), /outside report directory/);

    const symlinkLeak = join(d.visualsDir, "leak.png");
    symlinkSync(outsidePng, symlinkLeak);
    const symlinkReport = join(d.reportsDir, "Symlink.md");
    writeFileSync(symlinkReport, `# Bad\n\n![Leak](${d.visualsRelDir}/leak.png)\n`);
    assert.throws(() => exportReportHtml({ reportPath: symlinkReport }), /outside report directory/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("auditReport validates local visual assets and catches missing, empty, or traversing images", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "ark-vis-audit-"));
  try {
    const d = initDossier(tmp, "Visual Audit");
    mkdirSync(d.visualsDir, { recursive: true });
    writeFileSync(join(d.visualsDir, "01_chart.png"), makePngBuffer(960, 640));
    writeFileSync(join(d.visualsDir, "02_empty.png"), "");
    writeFileSync(join(d.notesDir, "scout.md"), "https://docs.real-site.test/metrics\n");

    writeFileSync(
      d.reportPath,
      [
        "# Visual Audit Pass",
        `![Throughput chart](${d.visualsRelDir}/01_chart.png)`,
        "*Sources: [Metrics](https://docs.real-site.test/metrics).*",
      ].join("\n"),
    );

    const passRes = await auditReport({ reportPath: d.reportPath, notesDir: d.notesDir });
    assert.equal(passRes.ok, true);
    assert.equal(passRes.stats.visualAssets, 1);
    assert.equal(passRes.stats.missingVisualAssets, 0);

    const badReport = join(d.reportsDir, "BadVisuals.md");
    writeFileSync(
      badReport,
      [
        "# Visual Audit Fail",
        `![Missing](${d.visualsRelDir}/99_missing.png)`,
        `![Empty](${d.visualsRelDir}/02_empty.png)`,
        "![Escape](../../etc/passwd)",
        "*Sources: [Metrics](https://docs.real-site.test/metrics).*",
      ].join("\n"),
    );

    const failRes = await auditReport({ reportPath: badReport, notesDir: d.notesDir });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.stats.missingVisualAssets, 3);
    assert.equal(
      failRes.errors.filter((e) => e.code === "missing_visual_asset").length,
      3,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("guard.mjs enforces strict command, write, and brain-image read boundaries for research-visualizer", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ark-vis-guard-"));
  const dataDir = join(tmp, "plugin-data");
  const ws = join(tmp, "ws");
  const fakeHome = join(tmp, "home");
  const reportPath = join(ws, "reports", "Квартальный отчёт Q4.md");
  const htmlReportPath = join(ws, "reports", "Квартальный отчёт Q4.html");
  const visualsDir = join(ws, "reports", "visuals", "квартальный-отчёт-q4");
  const brainPng = join(fakeHome, ".gemini", "antigravity-cli", "brain", "cid-11111111", "gen.png");
  const brainLog = join(fakeHome, ".gemini", "antigravity-cli", "brain", "cid-11111111", ".system_generated", "logs", "transcript.jsonl");
  mkdirSync(visualsDir, { recursive: true });
  mkdirSync(dirname(brainLog), { recursive: true });
  mkdirSync(join(fakeHome, ".ssh"), { recursive: true });
  writeFileSync(brainPng, makePngBuffer(16, 16));
  writeFileSync(brainLog, "{}\n");

  try {
    const rootCid = "11111111-1111-4111-8111-111111111111";
    const visCid = "44444444-4444-4444-8444-444444444444";

    const scope = extractAssignedWriteScope(
      [
        `Report path: \`${reportPath}\``,
        `Visuals directory: \`${visualsDir}\``,
        `Read notes from \`${join(ws, "research_notes", "Квартальный отчёт Q4", "a.md")}\``,
      ].join("\n"),
      { typeName: "research-visualizer", cwd: ws, pluginRoot: PLUGIN_ROOT, homeDir: fakeHome },
    );
    assert.ok(scope.allowedFiles.includes(canonicalizePath(reportPath)));
    assert.ok(scope.allowedFiles.includes(canonicalizePath(htmlReportPath)));
    assert.ok(!scope.allowedFiles.some((f) => f.includes("research_notes")));
    assert.ok(scope.allowedDirs.includes(canonicalizePath(visualsDir)));

    handleGuardEvent(
      {
        hookEventName: "PostToolUse",
        conversationId: rootCid,
        rootConversationId: rootCid,
        cwd: ws,
        workspacePaths: [ws],
        toolCall: {
          name: "invoke_subagent",
          args: {
            TypeName: "research-visualizer",
            Role: "Report Visual Designer",
            Prompt: `Report path: "${reportPath}"\nVisuals directory: "${visualsDir}"\nCLI: "${CLI_PATH}"`,
          },
        },
        result: `{"conversationId":"${visCid}"}`,
      },
      { pluginRoot: PLUGIN_ROOT, pluginDataDir: dataDir, homeDir: fakeHome },
    );

    assert.equal(
      validateResearchCommand(`node "${CLI_PATH}" render-html "${join(visualsDir, "01.html")}" --out "${join(visualsDir, "01.png")}"`, {
        pluginRoot: PLUGIN_ROOT,
        typeName: "research-visualizer",
      }).ok,
      true,
    );
    assert.equal(
      validateResearchCommand(`node "${CLI_PATH}" fetch https://example.org`, {
        pluginRoot: PLUGIN_ROOT,
        typeName: "research-visualizer",
      }).ok,
      false,
    );

    const allowRender = handleGuardEvent(
      {
        hookEventName: "PreToolUse",
        conversationId: visCid,
        rootConversationId: rootCid,
        cwd: ws,
        toolCall: {
          name: "run_command",
          args: { CommandLine: `node "${CLI_PATH}" export-html "${reportPath}" --out "${htmlReportPath}" --json` },
        },
      },
      { pluginRoot: PLUGIN_ROOT, pluginDataDir: dataDir, homeDir: fakeHome },
    );
    assert.deepEqual(allowRender, {});

    const denyFetch = handleGuardEvent(
      {
        hookEventName: "PreToolUse",
        conversationId: visCid,
        rootConversationId: rootCid,
        cwd: ws,
        toolCall: {
          name: "run_command",
          args: { CommandLine: `node "${CLI_PATH}" fetch https://evil.test` },
        },
      },
      { pluginRoot: PLUGIN_ROOT, pluginDataDir: dataDir, homeDir: fakeHome },
    );
    assert.equal(denyFetch.decision, "deny");

    const allowHtmlWrite = handleGuardEvent(
      {
        hookEventName: "PreToolUse",
        conversationId: visCid,
        rootConversationId: rootCid,
        cwd: ws,
        toolCall: { name: "write_file", args: { Path: join(visualsDir, "01_chart.html") } },
      },
      { pluginRoot: PLUGIN_ROOT, pluginDataDir: dataDir, homeDir: fakeHome },
    );
    assert.deepEqual(allowHtmlWrite, {});

    const allowReportEdit = handleGuardEvent(
      {
        hookEventName: "PreToolUse",
        conversationId: visCid,
        rootConversationId: rootCid,
        cwd: ws,
        toolCall: { name: "edit_file", args: { Path: reportPath } },
      },
      { pluginRoot: PLUGIN_ROOT, pluginDataDir: dataDir, homeDir: fakeHome },
    );
    assert.deepEqual(allowReportEdit, {});

    const denyJsWrite = handleGuardEvent(
      {
        hookEventName: "PreToolUse",
        conversationId: visCid,
        rootConversationId: rootCid,
        cwd: ws,
        toolCall: { name: "write_file", args: { Path: join(visualsDir, "evil.mjs") } },
      },
      { pluginRoot: PLUGIN_ROOT, pluginDataDir: dataDir, homeDir: fakeHome },
    );
    assert.equal(denyJsWrite.decision, "deny");

    const denyOtherReport = handleGuardEvent(
      {
        hookEventName: "PreToolUse",
        conversationId: visCid,
        rootConversationId: rootCid,
        cwd: ws,
        toolCall: { name: "write_file", args: { Path: join(ws, "reports", "Other.md") } },
      },
      { pluginRoot: PLUGIN_ROOT, pluginDataDir: dataDir, homeDir: fakeHome },
    );
    assert.equal(denyOtherReport.decision, "deny");

    const allowBrainPngRead = handleGuardEvent(
      {
        hookEventName: "PreToolUse",
        conversationId: visCid,
        rootConversationId: rootCid,
        cwd: ws,
        toolCall: { name: "read_file", args: { Path: brainPng } },
      },
      { pluginRoot: PLUGIN_ROOT, pluginDataDir: dataDir, homeDir: fakeHome },
    );
    assert.deepEqual(allowBrainPngRead, {});

    const denyBrainTranscript = handleGuardEvent(
      {
        hookEventName: "PreToolUse",
        conversationId: visCid,
        rootConversationId: rootCid,
        cwd: ws,
        toolCall: { name: "read_file", args: { Path: brainLog } },
      },
      { pluginRoot: PLUGIN_ROOT, pluginDataDir: dataDir, homeDir: fakeHome },
    );
    assert.equal(denyBrainTranscript.decision, "deny");

    const denySshRead = handleGuardEvent(
      {
        hookEventName: "PreToolUse",
        conversationId: visCid,
        rootConversationId: rootCid,
        cwd: ws,
        toolCall: { name: "read_file", args: { Path: join(fakeHome, ".ssh", "id_ed25519") } },
      },
      { pluginRoot: PLUGIN_ROOT, pluginDataDir: dataDir, homeDir: fakeHome },
    );
    assert.equal(denySshRead.decision, "deny");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
