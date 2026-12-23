// Deterministic PreToolUse/PostToolUse security guard scoped strictly to research-scout and research-verifier subagents.
import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

export const GUARDED_SUBAGENT_TYPES = new Set([
  "research-scout",
  "research-verifier",
  "research-visualizer",
]);
export const ALLOWED_CLI_SUBCOMMANDS = new Set([
  "fetch",
  "resolve",
  "source",
  "audit",
  "list",
  "--help",
  "-h",
]);
export const ALLOWED_VISUALIZER_CLI_SUBCOMMANDS = new Set([
  "render-html",
  "nb3",
  "export-html",
  "copy-visual",
  "audit",
  "--help",
  "-h",
]);

const SAFE_CID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const SESSION_TTL_MS = 24 * 3600 * 1000;
const MAX_TRANSCRIPT_BYTES = 50 * 1024 * 1024;
const UNQUOTED_SHELL_META_RE = /[;&|`><()\n\r$#\\]/;
const DOUBLE_QUOTED_DANGEROUS_RE = /[`\n\r]|\$\(|\$\{/;
const SAFE_ENV_EXEMPTION_RE = /^\.env\.(?:example|sample|template)$/i;

function normalizeForCompare(p) {
  const resolved = resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function canonicalizePath(targetPath, depth = 0) {
  const abs = resolve(String(targetPath || ""));
  if (depth > 20) return abs;

  // Resolve dangling symlinks explicitly before falling back to parent directories
  try {
    const lst = lstatSync(abs);
    if (lst.isSymbolicLink()) {
      const linkTarget = readlinkSync(abs);
      const next = isAbsolute(linkTarget) ? linkTarget : resolve(dirname(abs), linkTarget);
      return canonicalizePath(next, depth + 1);
    }
    return realpathSync(abs);
  } catch {
    // Path itself does not exist yet — walk up to deepest existing ancestor (resolving symlinks there too)
  }

  const tail = [];
  let cur = abs;
  while (true) {
    const parent = dirname(cur);
    if (parent === cur) return abs;
    tail.push(basename(cur));
    cur = parent;
    try {
      const lst = lstatSync(cur);
      const base = lst.isSymbolicLink() ? canonicalizePath(cur, depth + 1) : realpathSync(cur);
      return join(base, ...tail.reverse());
    } catch {
      // Continue walking up
    }
  }
}

export function isPathInside(targetPath, parentDir) {
  if (!targetPath || !parentDir) return false;
  const t = normalizeForCompare(canonicalizePath(targetPath));
  const p = normalizeForCompare(canonicalizePath(parentDir));
  if (t === p) return true;
  const prefix = p.endsWith(sep) ? p : p + sep;
  return t.startsWith(prefix);
}

export function isSensitivePath(targetPath, { homeDir = homedir() } = {}) {
  if (!targetPath) return false;
  const canon = canonicalizePath(targetPath);
  const name = basename(canon);

  if (
    /^\.env(?:\..+)?$/i.test(name) &&
    !SAFE_ENV_EXEMPTION_RE.test(name)
  ) {
    return true;
  }
  if (/^(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)(?:\.pub)?$/i.test(name) || /\.(?:pem|key|p12|pfx)$/i.test(name)) {
    return true;
  }

  const normalized = canon.replace(/\\/g, "/");
  if (/^\/etc\/(?:passwd|shadow|master\.passwd|sudoers)$/i.test(normalized)) {
    return true;
  }

  const sensitiveHomeDirs = [
    ".ssh",
    ".aws",
    ".gnupg",
    ".kube",
    ".docker",
    join(".config", "gh"),
    join(".gemini", "antigravity-cli"),
  ];
  for (const rel of sensitiveHomeDirs) {
    if (isPathInside(canon, join(homeDir, rel))) return true;
  }

  const sensitiveHomeFiles = [
    ".netrc",
    ".npmrc",
    ".pypirc",
    ".git-credentials",
    ".claude.json",
    join(".claude", "settings.json"),
    join(".gemini", "config", "mcp_config.json"),
  ];
  for (const rel of sensitiveHomeFiles) {
    if (normalizeForCompare(canon) === normalizeForCompare(canonicalizePath(join(homeDir, rel)))) {
      return true;
    }
  }

  return false;
}

export function tokenizeSafeShellCommand(rawCmd) {
  const cmd = String(rawCmd || "").trim();
  if (!cmd) return { ok: false, reason: "Empty command" };
  if (/[\n\r]/.test(cmd)) {
    return { ok: false, reason: "Multiline shell commands are not permitted in research subagents" };
  }

  const tokens = [];
  let cur = "";
  let inToken = false;
  let i = 0;

  while (i < cmd.length) {
    const ch = cmd[i];
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(cur);
        cur = "";
        inToken = false;
      }
      i++;
      continue;
    }

    if (ch === "'") {
      inToken = true;
      const close = cmd.indexOf("'", i + 1);
      if (close === -1) return { ok: false, reason: "Unclosed single quote in command" };
      cur += cmd.slice(i + 1, close);
      i = close + 1;
      continue;
    }

    if (ch === '"') {
      inToken = true;
      let j = i + 1;
      let segment = "";
      while (j < cmd.length && cmd[j] !== '"') {
        if (cmd[j] === "\\") {
          const next = cmd[j + 1];
          if (next === '"' || next === "\\") {
            segment += next;
            j += 2;
            continue;
          }
          return { ok: false, reason: "Unsupported backslash escape inside double quotes" };
        }
        segment += cmd[j];
        j++;
      }
      if (j >= cmd.length) return { ok: false, reason: "Unclosed double quote in command" };
      if (DOUBLE_QUOTED_DANGEROUS_RE.test(segment)) {
        return { ok: false, reason: "Command substitution or variable expansion inside quotes is blocked" };
      }
      if (/\$/.test(segment) && !/^\$HOME(?:\/|\\)/.test(segment)) {
        return { ok: false, reason: "Shell variable expansion inside double quotes is blocked" };
      }
      cur += segment;
      i = j + 1;
      continue;
    }

    if (UNQUOTED_SHELL_META_RE.test(ch)) {
      return { ok: false, reason: `Shell operator or metacharacter "${ch}" is blocked in research subagents` };
    }

    inToken = true;
    cur += ch;
    i++;
  }

  if (inToken) tokens.push(cur);
  if (tokens.length === 0) return { ok: false, reason: "Empty command" };
  return { ok: true, tokens };
}

function isAllowedNodeExecutable(bin) {
  const b = basename(String(bin || "")).toLowerCase();
  if (b === "node" || b === "node.exe") return true;
  try {
    return normalizeForCompare(canonicalizePath(bin)) === normalizeForCompare(canonicalizePath(process.execPath));
  } catch {
    return false;
  }
}

export function validateResearchCommand(
  commandLine,
  { pluginRoot, homeDir = homedir(), typeName = "research-scout" } = {},
) {
  const parsed = tokenizeSafeShellCommand(commandLine);
  if (!parsed.ok) return parsed;
  const [bin, rawScript, subcmd] = parsed.tokens;

  if (!isAllowedNodeExecutable(bin)) {
    return {
      ok: false,
      reason: `research-guard: only "node <research-cli.mjs> ..." is allowed (blocked executable "${bin}")`,
    };
  }
  if (!rawScript || rawScript.startsWith("-")) {
    return {
      ok: false,
      reason: "research-guard: node flags and inline evaluation are blocked; invoke research-cli.mjs directly",
    };
  }

  const expandedScript = rawScript.startsWith("$HOME/") || rawScript.startsWith("$HOME\\")
    ? join(homeDir, rawScript.slice(6))
    : rawScript;
  const expectedCli = canonicalizePath(join(pluginRoot, "scripts", "research-cli.mjs"));
  const actualCli = canonicalizePath(expandedScript);

  if (normalizeForCompare(actualCli) !== normalizeForCompare(expectedCli)) {
    return {
      ok: false,
      reason: `research-guard: only bundled research-cli.mjs may be executed (blocked "${rawScript}")`,
    };
  }

  const allowedSubcmds =
    typeName === "research-visualizer" ? ALLOWED_VISUALIZER_CLI_SUBCOMMANDS : ALLOWED_CLI_SUBCOMMANDS;
  if (!subcmd || !allowedSubcmds.has(subcmd)) {
    return {
      ok: false,
      reason: `research-guard: subcommand "${subcmd || ""}" is not allowed for ${typeName}`,
    };
  }

  return { ok: true, tokens: parsed.tokens };
}

function resolveCandidatePath(raw, cwd, workspacePaths) {
  const trimmed = String(raw || "").trim().replace(/[),.;:]+$/, "");
  if (!trimmed || /^https?:\/\//i.test(trimmed) || /^file:\/\//i.test(trimmed)) return null;
  if (isAbsolute(trimmed)) return canonicalizePath(trimmed);
  const base = cwd || (Array.isArray(workspacePaths) && workspacePaths[0]) || process.cwd();
  return canonicalizePath(resolve(base, trimmed));
}

export function extractAssignedWriteScope(
  prompt,
  { typeName = "research-scout", cwd = "", workspacePaths = [], pluginRoot = "", homeDir = homedir() } = {},
) {
  const text = String(prompt || "");
  const allowedFiles = new Set();
  const allowedDirs = new Set();

  if (typeName === "research-visualizer") {
    const recordVisualizerFile = (raw, explicit = false) => {
      const abs = resolveCandidatePath(raw, cwd, workspacePaths);
      if (!abs || !/\.(?:md|html)$/i.test(abs)) return;
      if (isSensitivePath(abs, { homeDir })) return;
      if (pluginRoot && isPathInside(abs, pluginRoot)) return;
      const normSlash = abs.replace(/\\/g, "/");
      if (/(?:^|\/)research_notes\//i.test(normSlash)) return;
      const inReports = /(?:^|\/)reports\/[^/]+\.(?:md|html)$/i.test(normSlash);
      if (inReports || explicit) {
        allowedFiles.add(abs);
        if (/\.md$/i.test(abs)) {
          allowedFiles.add(abs.replace(/\.md$/i, ".html"));
        }
      }
    };

    const recordVisualizerDir = (raw) => {
      const cleaned = String(raw || "").trim();
      if (!cleaned || /\.(?:md|html|png|svg)$/i.test(cleaned)) return;
      const abs = resolveCandidatePath(cleaned, cwd, workspacePaths);
      if (!abs || isSensitivePath(abs, { homeDir })) return;
      if (pluginRoot && isPathInside(abs, pluginRoot)) return;
      allowedDirs.add(abs);
    };

    const visFileLabelRe =
      /(?:report(?:\s+file)?\s+path|reportPath|html(?:\s+report)?\s+path|htmlReportPath|output(?:\s+file)?\s+path|target\s+file)\s*:\s*`?([^`"\n]+?\.(?:md|html))`?(?=\s|$|[),.])/gi;
    for (const m of text.matchAll(visFileLabelRe)) {
      recordVisualizerFile(m[1], true);
    }

    const visQuotedFileRe = /[`"']([^`"'\n]+?\.(?:md|html))[`"']/gi;
    for (const m of text.matchAll(visQuotedFileRe)) {
      recordVisualizerFile(m[1], false);
    }

    const visDirLabelRe =
      /(?:visuals\s*dir(?:ectory)?|visualsDir)\s*:\s*`?([^`"\n]+?)`?(?=\s*$)/gim;
    for (const m of text.matchAll(visDirLabelRe)) {
      recordVisualizerDir(m[1]);
    }

    const visQuotedDirRe =
      /[`"']((?:\/|[A-Za-z]:[\\/])?[^`"'\n]*?(?:^|[\\/])visuals(?:[\\/][^\\/\n`"']+)?)[`"']/gi;
    for (const m of text.matchAll(visQuotedDirRe)) {
      recordVisualizerDir(m[1]);
    }

    return {
      allowedFiles: [...allowedFiles],
      allowedDirs: [...allowedDirs],
    };
  }

  const recordCandidate = (raw, explicitOutput = false) => {
    const abs = resolveCandidatePath(raw, cwd, workspacePaths);
    if (!abs || !/\.md$/i.test(abs)) return;
    if (isSensitivePath(abs, { homeDir })) return;
    if (pluginRoot && isPathInside(abs, pluginRoot)) return;
    const normSlash = abs.replace(/\\/g, "/");
    const inResearchNotes = /(?:^|\/)research_notes\/[^/]+\/.+\.md$/i.test(normSlash);
    const isVerificationFile = /_verification\.md$/i.test(basename(abs));
    const inReports = /(?:^|\/)reports\/[^/]+\.md$/i.test(normSlash);

    if (typeName === "research-verifier" && inReports && !isVerificationFile) {
      return;
    }

    if (inResearchNotes || isVerificationFile || explicitOutput) {
      allowedFiles.add(abs);
      if (inResearchNotes) {
        allowedDirs.add(dirname(abs));
      }
    }
  };

  // 1. Explicit label lines (supports spaces and Unicode inside dossier titles)
  const labelRe =
    /(?:output(?:\s+file)?\s+path|save(?:\s+notes)?\s+to|write(?:\s+to)?|target\s+file)\s*:\s*`?([^`"\n]+?\.md)`?(?=\s|$|[),.])/gi;
  for (const m of text.matchAll(labelRe)) {
    recordCandidate(m[1], true);
  }

  // 2. Quoted markdown paths (backticks, double quotes, single quotes)
  const quotedRe = /[`"']([^`"'\n]+?\.md)[`"']/gi;
  for (const m of text.matchAll(quotedRe)) {
    recordCandidate(m[1], false);
  }

  // 3. Unquoted research_notes/<title>/<file>.md paths (tolerating spaces inside <title> and <file>)
  const notesRe =
    /(?:^|[\s(`"':])((?:\/|[A-Za-z]:[\\/])?(?:[^\s`"':()<>|]+[\\/])*research_notes[\\/][^\\/\n`"']+[\\/][^\\/\n`"']+?\.md)/gi;
  for (const m of text.matchAll(notesRe)) {
    recordCandidate(m[1], false);
  }

  // 4. Explicit quoted or labeled notesDir paths without a specific .md file
  const quotedDirRe = /[`"']((?:\/|[A-Za-z]:[\\/])?[^`"'\n]*?research_notes[\\/][^\\/\n`"']+)[`"']/gi;
  for (const m of text.matchAll(quotedDirRe)) {
    const raw = m[1].trim();
    if (/\.md$/i.test(raw)) continue;
    const abs = resolveCandidatePath(raw, cwd, workspacePaths);
    if (!abs || isSensitivePath(abs, { homeDir })) continue;
    if (pluginRoot && isPathInside(abs, pluginRoot)) continue;
    allowedDirs.add(abs);
  }
  const labeledDirRe =
    /(?:notes\s*dir(?:ectory)?|notesDir)\s*:\s*`?((?:\/|[A-Za-z]:[\\/])?[^`"\n]*?research_notes[\\/][^\\/\n`"]+?)`?(?=\s*$)/gim;
  for (const m of text.matchAll(labeledDirRe)) {
    const raw = m[1].trim();
    if (/\.md$/i.test(raw)) continue;
    const abs = resolveCandidatePath(raw, cwd, workspacePaths);
    if (!abs || isSensitivePath(abs, { homeDir })) continue;
    if (pluginRoot && isPathInside(abs, pluginRoot)) continue;
    allowedDirs.add(abs);
  }

  return {
    allowedFiles: [...allowedFiles],
    allowedDirs: [...allowedDirs],
  };
}

export function getSessionDir({ pluginDataDir } = {}) {
  if (pluginDataDir && String(pluginDataDir).trim()) {
    return join(String(pluginDataDir).trim(), "guard-sessions");
  }
  return join(tmpdir(), "antigravity-research-kit-guard-sessions");
}

function sessionFilePath(sessionDir, cid) {
  if (!cid || !SAFE_CID_RE.test(cid)) return null;
  return join(sessionDir, `${cid}.json`);
}

function pruneExpiredSessions(sessionDir, now = Date.now()) {
  try {
    if (!existsSync(sessionDir)) return;
    for (const name of readdirSync(sessionDir)) {
      if (!name.endsWith(".json")) continue;
      const full = join(sessionDir, name);
      try {
        const st = statSync(full);
        if (now - st.mtimeMs > SESSION_TTL_MS) {
          unlinkSync(full);
        }
      } catch {
        // Ignore concurrent cleanup
      }
    }
  } catch {
    // Non-fatal
  }
}

export function writeGuardSession(sessionDir, cid, record) {
  const target = sessionFilePath(sessionDir, cid);
  if (!target) return false;
  mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
  const tmp = `${target}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`;
  writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
  renameSync(tmp, target);
  pruneExpiredSessions(sessionDir);
  return true;
}

export function readGuardSession(sessionDir, cid, now = Date.now()) {
  const target = sessionFilePath(sessionDir, cid);
  if (!target || !existsSync(target)) return null;
  try {
    const parsed = JSON.parse(readFileSync(target, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.createdAt === "number" && now - parsed.createdAt > SESSION_TTL_MS) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractSpawnedConversationId(result) {
  if (!result) return null;
  if (typeof result === "object" && typeof result.conversationId === "string") {
    return SAFE_CID_RE.test(result.conversationId) ? result.conversationId : null;
  }
  const text = String(result);
  const m = text.match(/"conversationId"\s*:\s*"([A-Za-z0-9_-]{8,128})"/);
  return m ? m[1] : null;
}

function recoverSessionFromParentTranscript(input, { pluginRoot, homeDir = homedir(), sessionDir }) {
  const cid = String(input?.conversationId || "");
  const rcid = String(input?.rootConversationId || "");
  const tp = String(input?.transcriptPath || "");
  if (!cid || !rcid || cid === rcid || !tp || !SAFE_CID_RE.test(cid) || !SAFE_CID_RE.test(rcid)) {
    return null;
  }

  const parentTranscript = tp
    .replace(new RegExp(cid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), rcid)
    .replace(/transcript_full\.jsonl$/, "transcript.jsonl");
  if (parentTranscript === tp || !existsSync(parentTranscript)) return null;

  try {
    const st = statSync(parentTranscript);
    if (st.size > MAX_TRANSCRIPT_BYTES) return null;
    const raw = readFileSync(parentTranscript, "utf8");
    const lines = raw.split("\n");
    for (let idx = lines.length - 1; idx >= 0; idx--) {
      const line = lines[idx];
      if (!line.includes(cid)) continue;
      // Search backward a few steps for the invoke_subagent tool call that created this child cid
      for (let back = idx; back >= Math.max(0, idx - 6); back--) {
        const candidate = lines[back];
        if (!candidate.includes("invoke_subagent")) continue;
        const typeMatch = candidate.match(
          /\\?"TypeName\\?"\s*:\s*\\?"(research-scout|research-verifier|research-visualizer)\\?"/,
        );
        if (!typeMatch) continue;
        const typeName = typeMatch[1];
        let prompt = "";
        try {
          const parsedLine = JSON.parse(candidate);
          const calls = Array.isArray(parsedLine.tool_calls) ? parsedLine.tool_calls : [];
          const matchCall = calls.find((c) => c?.name === "invoke_subagent");
          if (matchCall?.args?.Prompt) {
            prompt = String(matchCall.args.Prompt);
            if (prompt.startsWith('"') && prompt.endsWith('"')) {
              try {
                prompt = JSON.parse(prompt);
              } catch {
                // Keep raw
              }
            }
          }
        } catch {
          // Use empty prompt fallback
        }
        const scope = extractAssignedWriteScope(prompt, {
          typeName,
          cwd: input.cwd,
          workspacePaths: input.workspacePaths,
          pluginRoot,
          homeDir,
        });
        const record = {
          typeName,
          rootConversationId: rcid,
          allowedFiles: scope.allowedFiles,
          allowedDirs: scope.allowedDirs,
          createdAt: Date.now(),
        };
        try {
          writeGuardSession(sessionDir, cid, record);
        } catch {
          // Non-fatal
        }
        return record;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function validateWriteTarget(targetPath, session, { input, homeDir = homedir(), env = process.env } = {}) {
  const cwd = input?.cwd || "";
  const workspacePaths = Array.isArray(input?.workspacePaths) ? input.workspacePaths : [];
  const raw = String(targetPath || "").trim();
  if (!raw) {
    return { ok: false, reason: "research-guard: write target path is empty" };
  }

  const base = cwd || workspacePaths[0] || process.cwd();
  const abs = isAbsolute(raw) ? raw : resolve(base, raw);
  const canon = canonicalizePath(abs);

  if (isSensitivePath(canon, { homeDir })) {
    return { ok: false, reason: `research-guard: writing to sensitive path "${raw}" is blocked` };
  }

  const allowedFiles = Array.isArray(session?.allowedFiles) ? session.allowedFiles : [];
  const allowedDirs = Array.isArray(session?.allowedDirs) ? session.allowedDirs : [];

  if (session?.typeName === "research-visualizer") {
    if (
      /\.(?:md|html)$/i.test(canon) &&
      allowedFiles.some((f) => normalizeForCompare(canonicalizePath(f)) === normalizeForCompare(canon))
    ) {
      return { ok: true };
    }
    if (/\.(?:html|svg)$/i.test(canon)) {
      if (allowedDirs.some((d) => isPathInside(canon, d))) {
        return { ok: true };
      }
      if (allowedDirs.length === 0) {
        const roots = [cwd, ...workspacePaths, env?.DEEP_RESEARCH_DIR].filter(Boolean);
        for (const r of roots) {
          if (isPathInside(canon, join(r, "reports", "visuals"))) {
            return { ok: true };
          }
        }
      }
    }
    return {
      ok: false,
      reason: `research-guard: "${raw}" is outside the assigned report/visuals scope for research-visualizer`,
    };
  }

  if (!/\.md$/i.test(canon)) {
    return { ok: false, reason: `research-guard: research subagents may only write Markdown (.md) note files (blocked "${raw}")` };
  }

  if (allowedFiles.some((f) => normalizeForCompare(canonicalizePath(f)) === normalizeForCompare(canon))) {
    return { ok: true };
  }
  if (allowedDirs.some((d) => isPathInside(canon, d))) {
    return { ok: true };
  }

  // Fallback when coordinator prompt omitted explicit absolute paths: restrict strictly to research_notes/
  if (allowedFiles.length === 0 && allowedDirs.length === 0) {
    const roots = [cwd, ...workspacePaths, env?.DEEP_RESEARCH_DIR].filter(Boolean);
    for (const r of roots) {
      if (isPathInside(canon, join(r, "research_notes"))) {
        return { ok: true };
      }
    }
  }

  return {
    ok: false,
    reason: `research-guard: "${raw}" is outside the assigned research notes scope for ${session?.typeName || "research subagent"}`,
  };
}

export function handleGuardEvent(
  input,
  { pluginRoot, pluginDataDir, sessionDir, homeDir = homedir(), env = process.env } = {},
) {
  if (!input || typeof input !== "object") return {};
  const eventName = String(input.hookEventName || "");
  const toolName = String(input.toolCall?.name || "");
  const args = input.toolCall?.args && typeof input.toolCall.args === "object" ? input.toolCall.args : {};
  const resolvedSessionDir = sessionDir || getSessionDir({ pluginDataDir });

  // 1. Register research-scout / research-verifier child sessions on PostToolUse(invoke_subagent)
  if (eventName === "PostToolUse" && toolName === "invoke_subagent") {
    const typeName = String(args.TypeName || args.typeName || "").trim();
    if (!GUARDED_SUBAGENT_TYPES.has(typeName)) return {};
    const childCid = extractSpawnedConversationId(input.result);
    if (!childCid) return {};

    const prompt = String(args.Prompt || args.prompt || "");
    const scope = extractAssignedWriteScope(prompt, {
      typeName,
      cwd: input.cwd,
      workspacePaths: input.workspacePaths,
      pluginRoot,
      homeDir,
    });
    writeGuardSession(resolvedSessionDir, childCid, {
      typeName,
      rootConversationId: String(input.rootConversationId || input.conversationId || ""),
      allowedFiles: scope.allowedFiles,
      allowedDirs: scope.allowedDirs,
      createdAt: Date.now(),
    });
    return {};
  }

  // 2. PreToolUse enforcement — zero-I/O fast path for main sessions
  if (eventName !== "PreToolUse") return {};
  const cid = String(input.conversationId || "");
  const rcid = String(input.rootConversationId || "");
  if (!cid || !rcid || cid === rcid) {
    return {};
  }

  let session = readGuardSession(resolvedSessionDir, cid);
  if (!session) {
    session = recoverSessionFromParentTranscript(input, {
      pluginRoot,
      homeDir,
      sessionDir: resolvedSessionDir,
    });
  }
  if (!session || !GUARDED_SUBAGENT_TYPES.has(session.typeName)) {
    return {};
  }

  if (toolName === "run_command") {
    const cmdLine = String(args.CommandLine || args.command || "");
    const check = validateResearchCommand(cmdLine, {
      pluginRoot,
      homeDir,
      typeName: session.typeName,
    });
    if (!check.ok) {
      return { decision: "deny", reason: check.reason };
    }
    return {};
  }

  if (toolName === "write_file" || toolName === "edit_file") {
    const targetPath = args.Path || args.path || args.TargetFile || "";
    const check = validateWriteTarget(targetPath, session, { input, homeDir, env });
    if (!check.ok) {
      return { decision: "deny", reason: check.reason };
    }
    return {};
  }

  if (toolName === "read_file") {
    const targetPath = String(args.Path || args.path || "").trim();
    if (targetPath) {
      const base = input.cwd || (Array.isArray(input.workspacePaths) && input.workspacePaths[0]) || process.cwd();
      const abs = isAbsolute(targetPath) ? targetPath : resolve(base, targetPath);
      if (isSensitivePath(abs, { homeDir })) {
        const canon = canonicalizePath(abs);
        const norm = canon.replace(/\\/g, "/");
        const allowedVisualizerBrainImg =
          session.typeName === "research-visualizer" &&
          isPathInside(canon, join(homeDir, ".gemini", "antigravity-cli", "brain")) &&
          !/\/\.system_generated(?:\/|$)/i.test(norm) &&
          /\.(?:png|jpe?g|webp|gif)$/i.test(canon);
        if (!allowedVisualizerBrainImg) {
          return {
            decision: "deny",
            reason: `research-guard: reading sensitive/credential path "${targetPath}" is blocked in ${session.typeName}`,
          };
        }
      }
    }
    return {};
  }

  return {};
}
