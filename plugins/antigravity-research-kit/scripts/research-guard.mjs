#!/usr/bin/env node
// Fail-open PreToolUse / PostToolUse hook entrypoint for antigravity-research-kit.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handleGuardEvent } from "./lib/guard.mjs";

const PLUGIN_ROOT =
  process.env.PLUGIN_ROOT ||
  join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_DATA = process.env.PLUGIN_DATA || "";

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  try {
    const raw = (await readStdin()).trim();
    if (!raw) {
      process.stdout.write("{}");
      return;
    }
    const input = JSON.parse(raw);
    const output = handleGuardEvent(input, {
      pluginRoot: PLUGIN_ROOT,
      pluginDataDir: PLUGIN_DATA,
    });
    process.stdout.write(JSON.stringify(output && typeof output === "object" ? output : {}));
  } catch {
    // Always fail-open per Antigravity hook contract
    process.stdout.write("{}");
  }
}

main();
