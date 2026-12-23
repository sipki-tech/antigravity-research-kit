import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_USER_AGENT } from "../plugins/antigravity-research-kit/scripts/lib/fetch.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_DIR = join(REPO_ROOT, "plugins", "antigravity-research-kit");

test("plugin.json is strict flat JSON with required Marketplace metadata and no TODOs", () => {
  const raw = readFileSync(join(PLUGIN_DIR, "plugin.json"), "utf8");
  assert.doesNotMatch(raw, /\bTODO\b/i);
  const manifest = JSON.parse(raw);

  assert.equal(manifest.name, "antigravity-research-kit");
  assert.equal(manifest.displayName, "Research Kit");
  assert.ok(!/^antigravity\b/i.test(manifest.displayName));
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  assert.equal(manifest.logo, "assets/logo.svg");
  assert.ok(existsSync(join(PLUGIN_DIR, manifest.logo)));
  assert.ok(Array.isArray(manifest.suggestedPrompts) && manifest.suggestedPrompts.length <= 3);

  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
  assert.equal(manifest.version, pkg.version, "plugin.json and package.json versions must stay in sync");
  assert.ok(
    DEFAULT_USER_AGENT.includes(`antigravity-research-kit/${manifest.version}`),
    `DEFAULT_USER_AGENT (${DEFAULT_USER_AGENT}) must stay in sync with plugin.json version (${manifest.version})`,
  );

  for (const forbidden of ["interface", "rules", "hooks", "agents", "mcpServers"]) {
    assert.equal(manifest[forbidden], undefined, `plugin.json must not contain "${forbidden}"`);
  }
});

test("agy plugin validate --strict --json reports zero findings and exact component counts", (t) => {
  const probe = spawnSync("agy", ["--version"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    t.skip("agy CLI not installed in this environment");
    return;
  }

  const res = spawnSync("agy", ["plugin", "validate", "--strict", "--json", PLUGIN_DIR], {
    encoding: "utf8",
    timeout: 15000,
  });
  assert.equal(res.status, 0, `agy plugin validate failed:\n${res.stdout}\n${res.stderr}`);
  const payload = JSON.parse(res.stdout);
  assert.deepEqual(payload.findings, []);
  const expected = {
    agents: 4,
    hooks: 1,
    mcpServers: 0,
    rules: 0,
    sidecars: 0,
    skills: 4,
  };
  for (const [key, count] of Object.entries(expected)) {
    assert.equal(payload.components[key], count, `component "${key}" count mismatch`);
  }
  for (const [key, count] of Object.entries(payload.components)) {
    if (!(key in expected)) {
      assert.equal(count, 0, `unexpected non-zero component "${key}": ${count}`);
    }
  }
});

test("README.md and README.ru.md stay in strict section-for-section heading and link parity", () => {
  const en = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
  const ru = readFileSync(join(REPO_ROOT, "README.ru.md"), "utf8");

  const extractHeadingLevels = (md) => {
    const levels = [];
    let inFence = false;
    for (const line of md.split("\n")) {
      if (/^```/.test(line.trim())) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = line.match(/^(#{1,6})\s+\S/);
      if (m) levels.push(m[1].length);
    }
    return levels;
  };

  assert.deepEqual(
    extractHeadingLevels(ru),
    extractHeadingLevels(en),
    "README.ru.md must match README.md heading hierarchy 1:1",
  );
  assert.ok(en.includes("README.ru.md"), "README.md must link to README.ru.md");
  assert.ok(ru.includes("README.md"), "README.ru.md must link back to README.md");
  assert.doesNotMatch(ru, /сабагент/i, "Use 'субагент' instead of 'сабагент' in Russian docs");
});
