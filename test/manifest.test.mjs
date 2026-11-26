import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_DIR = join(REPO_ROOT, "plugins", "antigravity-deep-research");

test("plugin.json is strict flat JSON with required Marketplace metadata and no TODOs", () => {
  const raw = readFileSync(join(PLUGIN_DIR, "plugin.json"), "utf8");
  assert.doesNotMatch(raw, /\bTODO\b/i);
  const manifest = JSON.parse(raw);

  assert.equal(manifest.name, "antigravity-deep-research");
  assert.equal(manifest.displayName, "Deep Research");
  assert.ok(!/^antigravity\b/i.test(manifest.displayName));
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  assert.equal(manifest.logo, "assets/logo.svg");
  assert.ok(existsSync(join(PLUGIN_DIR, manifest.logo)));
  assert.ok(Array.isArray(manifest.suggestedPrompts) && manifest.suggestedPrompts.length <= 3);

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
  assert.deepEqual(payload.components, {
    agents: 3,
    hooks: 0,
    mcpServers: 0,
    rules: 0,
    sidecars: 0,
    skills: 3,
  });
});
