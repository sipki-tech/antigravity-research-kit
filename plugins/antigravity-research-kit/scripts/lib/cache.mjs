// Zero-dependency concurrency-safe filesystem cache for sharing fetch/resolve/source responses
// across parallel research-scout and research-verifier subagents within a dossier.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const DEFAULT_CACHE_TTL_MS = 6 * 3600 * 1000;

function sanitizeKind(kind) {
  return String(kind || "item")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 24) || "item";
}

export function cacheKeyHash(kind, keyObj) {
  return createHash("sha256")
    .update(JSON.stringify({ kind: sanitizeKind(kind), key: keyObj }))
    .digest("hex")
    .slice(0, 24);
}

export function createDossierCache({
  dir,
  ttlMs = DEFAULT_CACHE_TTL_MS,
  enabled = true,
  nowImpl = () => Date.now(),
} = {}) {
  const active = Boolean(enabled && dir && String(dir).trim() && ttlMs > 0);
  const absDir = active ? resolve(String(dir).trim()) : null;

  function filePathFor(kind, keyObj) {
    return join(absDir, `${sanitizeKind(kind)}-${cacheKeyHash(kind, keyObj)}.json`);
  }

  return {
    enabled: active,
    dir: absDir,
    ttlMs,

    get(kind, keyObj) {
      if (!active) return null;
      const target = filePathFor(kind, keyObj);
      if (!existsSync(target)) return null;
      try {
        const entry = JSON.parse(readFileSync(target, "utf8"));
        if (!entry || entry.version !== 1 || typeof entry.cachedAt !== "number") return null;
        const effectiveTtl = typeof entry.ttlMs === "number" ? Math.min(entry.ttlMs, ttlMs) : ttlMs;
        if (nowImpl() - entry.cachedAt > effectiveTtl) return null;
        return entry.value;
      } catch {
        // Treat corrupt or half-written cache entries cleanly as cache miss
        return null;
      }
    },

    set(kind, keyObj, value) {
      if (!active) return false;
      try {
        mkdirSync(absDir, { recursive: true });
        const target = filePathFor(kind, keyObj);
        const tmp = `${target}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`;
        const payload = {
          version: 1,
          kind: sanitizeKind(kind),
          cachedAt: nowImpl(),
          ttlMs,
          value,
        };
        writeFileSync(tmp, JSON.stringify(payload), "utf8");
        renameSync(tmp, target);
        return true;
      } catch {
        return false;
      }
    },
  };
}
