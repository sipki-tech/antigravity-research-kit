// Non-destructive Unicode research dossier manager (research_notes/<title>/ + reports/<title>.md).
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const FORBIDDEN_CHARS_RE = /[<>:"/\\|?*\x00-\x1f]/;

export function sanitizeTitle(raw) {
  const trimmed = String(raw || "").replace(/\s+/g, " ").trim();
  if (!trimmed) {
    throw new Error("Research title cannot be empty");
  }
  if (FORBIDDEN_CHARS_RE.test(trimmed)) {
    throw new Error(`Research title contains forbidden path characters: "${trimmed}"`);
  }
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) {
    throw new Error(`Research title cannot contain path traversal segments: "${trimmed}"`);
  }
  const cleaned = trimmed.replace(/^\.+|\.+$/g, "").trim();
  if (!cleaned) {
    throw new Error("Research title became empty after removing leading/trailing dots");
  }

  const warnings = [];
  if (cleaned.length > 60) {
    warnings.push(`Title is ${cleaned.length} chars (prefer concise titles <= 50-60 chars)`);
  }
  return { title: cleaned, warnings };
}

function isDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

export function resolveDefaultBaseDir(explicitDir, env = process.env) {
  if (explicitDir && String(explicitDir).trim()) return resolve(String(explicitDir).trim());
  const fromEnv = env?.DEEP_RESEARCH_DIR && String(env.DEEP_RESEARCH_DIR).trim();
  if (fromEnv) return resolve(fromEnv);
  return resolve(process.cwd());
}

export function listDossiers(baseDir, { env = process.env } = {}) {
  const root = resolveDefaultBaseDir(baseDir, env);
  const notesRoot = join(root, "research_notes");
  const reportsRoot = join(root, "reports");
  const byTitle = new Map();

  if (isDir(notesRoot)) {
    for (const name of readdirSync(notesRoot).sort()) {
      const full = join(notesRoot, name);
      if (!isDir(full)) continue;
      const notes = readdirSync(full)
        .filter((f) => f.endsWith(".md") && isFile(join(full, f)))
        .sort();
      byTitle.set(name, {
        title: name,
        notesDir: full,
        noteCount: notes.length,
        notes,
        reportPath: null,
        hasReport: false,
      });
    }
  }

  if (isDir(reportsRoot)) {
    for (const file of readdirSync(reportsRoot).sort()) {
      if (!file.endsWith(".md")) continue;
      const full = join(reportsRoot, file);
      if (!isFile(full)) continue;
      const title = file.slice(0, -3);
      const entry = byTitle.get(title) || {
        title,
        notesDir: null,
        noteCount: 0,
        notes: [],
        reportPath: null,
        hasReport: false,
      };
      entry.reportPath = full;
      entry.hasReport = true;
      byTitle.set(title, entry);
    }
  }

  return {
    baseDir: root,
    notesRoot,
    reportsRoot,
    dossiers: [...byTitle.values()].sort((a, b) => a.title.localeCompare(b.title)),
  };
}

export function initDossier(baseDir, rawTitle, { allowExisting = false, env = process.env } = {}) {
  const root = resolveDefaultBaseDir(baseDir, env);
  const { title, warnings } = sanitizeTitle(rawTitle);
  const existing = listDossiers(root, { env });

  const notesDir = join(root, "research_notes", title);
  const cacheDir = join(notesDir, "_cache");
  const reportsDir = join(root, "reports");
  const reportPath = join(reportsDir, `${title}.md`);

  if (!allowExisting && (existsSync(notesDir) || existsSync(reportPath))) {
    throw new Error(
      `Dossier "${title}" already exists. Choose a distinct title (e.g. "${title} 2" or a narrower subtitle) to avoid mixing research runs.`,
    );
  }

  mkdirSync(notesDir, { recursive: true });
  mkdirSync(reportsDir, { recursive: true });

  return {
    baseDir: root,
    title,
    notesDir,
    cacheDir,
    reportsDir,
    reportPath,
    warnings,
    existingDossiers: existing.dossiers,
  };
}
