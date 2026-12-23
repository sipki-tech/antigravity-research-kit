// SSRF-safe HTTP fetcher (pinned node:http/https + optional proxy transport), redirect unwrapper, HTML/PDF extractor.
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { dirname, join } from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import {
  assertSafeUrl,
  isGroundingRedirect,
  isSafeCanonicalCandidate,
  normalizeUrl,
} from "./ssrf.mjs";
import { extractHtmlDocument } from "./html.mjs";
import { extractPdfDocument } from "./pdf.mjs";

function readPluginVersion() {
  try {
    const manifestPath = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "plugin.json");
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (typeof parsed.version === "string" && parsed.version.trim()) return parsed.version.trim();
  } catch {
    // Fall back to default version
  }
  return "0.2.0";
}

export const DEFAULT_USER_AGENT =
  `antigravity-research-kit/${readPluginVersion()} (+https://github.com/sipki-tech/antigravity-research-kit)`;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const TRANSIENT_RETRY_STATUSES = new Set([429, 502, 503, 504]);
const TRANSIENT_FINAL_STATUSES = new Set([502, 503, 504]);
const SENSITIVE_REDIRECT_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);
const MAX_RAW_WIRE_BYTES = 16_000_000;

const NON_TRANSIENT_ERR_RE =
  /Blocked (?:protocol|local|private|URL)|ENOTFOUND|EAI_NONAME|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ERR_INVALID_URL|CERT_|ERR_TLS_|ERR_SSL_|SELF_SIGNED|DEPTH_ZERO|UNABLE_TO_VERIFY|Exceeded maximum redirects|Unexpected redirect loop/i;
const TRANSIENT_ERR_RE =
  /timed out|timeout|aborted|ECONNRESET|ETIMEDOUT|EAI_AGAIN|EPIPE|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|UND_ERR_SOCKET/i;

const NON_TRANSIENT_ERR_CODES = new Set([
  "ENOTFOUND",
  "EAI_NONAME",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "ERR_INVALID_URL",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_REVOKED",
  "CERT_UNTRUSTED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "ERR_TLS_CERT_SIGNATURE_ALGORITHM_UNSUPPORTED",
  "ERR_SSL_WRONG_VERSION_NUMBER",
]);

const TRANSIENT_ERR_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseRetryAfterMs(rawHeader, maxMs = 5000) {
  if (rawHeader === null || rawHeader === undefined) return null;
  const s = String(rawHeader).trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return Math.min(Math.max(0, Math.round(Number(s) * 1000)), maxMs);
  }
  const ts = Date.parse(s);
  if (Number.isFinite(ts)) {
    const delta = ts - Date.now();
    return delta > 0 ? Math.min(delta, maxMs) : 0;
  }
  return null;
}

function collectErrorChain(err) {
  const chain = [];
  let cur = err;
  for (let i = 0; i < 4 && cur && typeof cur === "object"; i++) {
    chain.push(cur);
    cur = cur.cause;
  }
  return chain;
}

export function formatNetworkError(err) {
  if (!err) return "Unknown network error";
  const msg = String(err.message || err);
  const cause = err.cause && typeof err.cause === "object" ? err.cause : null;
  const code = String(err.code || cause?.code || "");
  const causeMsg = cause?.message ? String(cause.message) : "";
  if (code && !msg.includes(code)) {
    return causeMsg && causeMsg !== msg ? `${msg} (${code}: ${causeMsg})` : `${msg} (${code})`;
  }
  if (causeMsg && causeMsg !== msg && !msg.includes(causeMsg)) {
    return `${msg} (${causeMsg})`;
  }
  return msg;
}

export function isTransientNetworkError(err) {
  if (!err) return false;
  const chain = collectErrorChain(err);
  for (const node of chain) {
    const code = String(node.code || "");
    const msg = String(node.message || "");
    if (
      NON_TRANSIENT_ERR_CODES.has(code) ||
      /^(?:CERT_|ERR_TLS_|ERR_SSL_|UNABLE_TO_VERIFY|SELF_SIGNED|DEPTH_ZERO)/.test(code) ||
      NON_TRANSIENT_ERR_RE.test(msg)
    ) {
      return false;
    }
  }
  for (const node of chain) {
    if (node.name === "TimeoutError" || node.name === "AbortError") return true;
    const code = String(node.code || "");
    if (TRANSIENT_ERR_CODES.has(code)) return true;
    if (TRANSIENT_ERR_RE.test(String(node.message || ""))) return true;
  }
  return false;
}

function stripSensitiveHeaders(headersObj) {
  const clean = {};
  for (const [k, v] of Object.entries(headersObj || {})) {
    if (!SENSITIVE_REDIRECT_HEADERS.has(k.toLowerCase())) {
      clean[k] = v;
    }
  }
  return clean;
}

function mergeHeaders(defaults, overrides) {
  const out = {};
  const lowerToKey = new Map();
  for (const [k, v] of Object.entries(defaults || {})) {
    if (v === undefined) continue;
    const lk = k.toLowerCase();
    out[k] = v;
    lowerToKey.set(lk, k);
  }
  for (const [k, v] of Object.entries(overrides || {})) {
    const lk = k.toLowerCase();
    const prev = lowerToKey.get(lk);
    if (prev !== undefined && prev !== k) delete out[prev];
    if (v === undefined) {
      delete out[k];
      lowerToKey.delete(lk);
    } else {
      out[k] = v;
      lowerToKey.set(lk, k);
    }
  }
  return out;
}

// Custom DNS lookup pinned strictly to the pre-validated IP addresses returned by assertSafeUrl,
// eliminating DNS-rebinding TOCTOU windows between validation and socket connect.
export function createPinnedLookup(addresses) {
  const records = (addresses || [])
    .map((address) => ({ address: String(address), family: isIP(String(address)) }))
    .filter((r) => r.family === 4 || r.family === 6);

  return (_hostname, options, cb) => {
    const callback = typeof options === "function" ? options : cb;
    const opts = typeof options === "object" && options !== null ? options : {};
    const wanted =
      opts.family === 4 || opts.family === 6
        ? records.filter((r) => r.family === opts.family)
        : records;

    if (wanted.length === 0) {
      const err = new Error(`No validated IPv${opts.family || ""} address available`);
      err.code = "ENOTFOUND";
      queueMicrotask(() => callback(err));
      return;
    }

    if (opts.all) {
      queueMicrotask(() => callback(null, wanted.map((r) => ({ ...r }))));
    } else {
      queueMicrotask(() => callback(null, wanted[0].address, wanted[0].family));
    }
  };
}

function buildWebHeaders(rawHeaders) {
  const headers = new Headers();
  if (Array.isArray(rawHeaders)) {
    for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
      try {
        headers.append(rawHeaders[i], rawHeaders[i + 1]);
      } catch {
        // Skip malformed response headers
      }
    }
  }
  return headers;
}

function matchesNoProxy(parsedUrl, noProxyRaw) {
  if (!noProxyRaw) return false;
  const targetHost = parsedUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const targetPort = parsedUrl.port || (parsedUrl.protocol === "https:" ? "443" : "80");

  for (const rawRule of String(noProxyRaw).split(",")) {
    const rule = rawRule.trim().toLowerCase();
    if (!rule) continue;
    if (rule === "*") return true;

    let ruleHost = rule;
    let rulePort = null;
    if (!rule.startsWith("[")) {
      const colonIdx = rule.lastIndexOf(":");
      if (colonIdx !== -1 && /^\d+$/.test(rule.slice(colonIdx + 1))) {
        ruleHost = rule.slice(0, colonIdx);
        rulePort = rule.slice(colonIdx + 1);
      }
    }
    if (rulePort && rulePort !== targetPort) continue;

    const bare = ruleHost.startsWith(".") ? ruleHost.slice(1) : ruleHost;
    if (!bare) continue;
    if (targetHost === bare || targetHost.endsWith(`.${bare}`)) {
      return true;
    }
  }
  return false;
}

export function resolveProxyForUrl(parsedUrl, env = process.env) {
  if (!env || typeof env !== "object") return null;
  const url = parsedUrl instanceof URL ? parsedUrl : new URL(String(parsedUrl));
  const noProxy = env.NO_PROXY || env.no_proxy || "";
  if (matchesNoProxy(url, noProxy)) return null;

  const rawProxy =
    url.protocol === "https:"
      ? env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || ""
      : env.HTTP_PROXY || env.http_proxy || "";
  const trimmed = String(rawProxy).trim();
  if (!trimmed) return null;

  let proxyUrl;
  try {
    proxyUrl = new URL(trimmed);
  } catch {
    return null;
  }
  if (proxyUrl.protocol !== "http:" && proxyUrl.protocol !== "https:") {
    return null;
  }
  return proxyUrl;
}

function buildProxyAuthHeader(proxyUrl) {
  if (!proxyUrl.username && !proxyUrl.password) return null;
  const user = decodeURIComponent(proxyUrl.username || "");
  const pass = decodeURIComponent(proxyUrl.password || "");
  return `Basic ${Buffer.from(`${user}:${pass}`, "utf8").toString("base64")}`;
}

function wrapIncomingResponse(req, res, { method, signal, onBodyFail }) {
  const status = res.statusCode ?? 0;
  const webHeaders = buildWebHeaders(res.rawHeaders);
  const upperMethod = String(method || "GET").toUpperCase();
  const noBody =
    upperMethod === "HEAD" ||
    status === 204 ||
    status === 304 ||
    REDIRECT_STATUSES.has(status);

  const encoding = noBody ? "" : (webHeaders.get("content-encoding") || "").split(",")[0].trim().toLowerCase();
  let stream = res;
  if (encoding === "gzip" || encoding === "x-gzip") {
    stream = res.pipe(createGunzip());
  } else if (encoding === "deflate") {
    stream = res.pipe(createInflate());
  } else if (encoding === "br") {
    stream = res.pipe(createBrotliDecompress());
  }

  const destroyAll = () => {
    if (stream !== res && !stream.destroyed) stream.destroy();
    if (!res.destroyed) res.destroy();
    if (!req.destroyed) req.destroy();
  };

  let rawBytes = 0;
  const webBody = new ReadableStream({
    start(controller) {
      let closed = false;
      const finish = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // Already closed
        }
      };
      const fail = (err) => {
        if (closed) return;
        closed = true;
        destroyAll();
        try {
          controller.error(err);
        } catch {
          // Already errored/closed
        }
      };
      onBodyFail?.(fail);

      if (signal) {
        const onAbort = () =>
          fail(signal.reason || Object.assign(new Error("Request aborted"), { name: "AbortError" }));
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
        stream.once("close", () => signal.removeEventListener("abort", onAbort));
      }

      if (!noBody) {
        res.on("data", (chunk) => {
          rawBytes += chunk.length;
          if (rawBytes > MAX_RAW_WIRE_BYTES) {
            fail(new Error(`Response wire size exceeded ${MAX_RAW_WIRE_BYTES} bytes`));
          }
        });
      }
      res.on("aborted", () => {
        if (!res.complete) {
          fail(Object.assign(new Error("Response stream aborted"), { code: "ECONNRESET" }));
        }
      });
      stream.on("data", (chunk) => {
        if (!closed) controller.enqueue(chunk);
      });
      stream.on("end", finish);
      stream.on("error", fail);
      if (stream !== res) res.on("error", fail);
    },
    cancel() {
      destroyAll();
    },
  });

  return {
    status,
    headers: webHeaders,
    body: webBody,
    async text() {
      const { text } = await readBodyLimited({ body: webBody, headers: webHeaders }, MAX_RAW_WIRE_BYTES);
      return text;
    },
  };
}

export function pinnedHttpFetch(
  parsedUrl,
  { method = "GET", headers = {}, body = null, addresses = [], signal } = {},
) {
  const url = parsedUrl instanceof URL ? parsedUrl : new URL(String(parsedUrl));
  const isHttps = url.protocol === "https:";
  const transport = isHttps ? https : http;
  const cleanHost = url.hostname.replace(/^\[|\]$/g, "");
  const port = url.port ? Number(url.port) : undefined;
  const bodyBuf =
    body === null || body === undefined
      ? null
      : Buffer.isBuffer(body)
        ? body
        : Buffer.from(body);
  const reqHeaders = mergeHeaders({ "accept-encoding": "gzip, deflate, br" }, headers);
  if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === "host")) {
    reqHeaders.host = url.host;
  }
  if (bodyBuf && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === "content-length")) {
    reqHeaders["content-length"] = String(bodyBuf.length);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let bodyFail = null;

    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: cleanHost,
        port,
        path: `${url.pathname}${url.search}`,
        method,
        headers: reqHeaders,
        agent: false,
        lookup: createPinnedLookup(addresses),
        signal,
        ...(isHttps && !isIP(cleanHost) ? { servername: cleanHost } : {}),
      },
      (res) => {
        if (settled) return;
        settled = true;
        resolve(
          wrapIncomingResponse(req, res, {
            method,
            signal,
            onBodyFail: (fn) => {
              bodyFail = fn;
            },
          }),
        );
      },
    );

    req.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      } else if (bodyFail) {
        bodyFail(err);
      }
    });

    if (bodyBuf && bodyBuf.length > 0) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

export function proxiedHttpFetch(
  parsedUrl,
  proxyUrl,
  { method = "GET", headers = {}, body = null, signal } = {},
) {
  const url = parsedUrl instanceof URL ? parsedUrl : new URL(String(parsedUrl));
  const proxy = proxyUrl instanceof URL ? proxyUrl : new URL(String(proxyUrl));
  const proxyIsHttps = proxy.protocol === "https:";
  const proxyTransport = proxyIsHttps ? https : http;
  const proxyHost = proxy.hostname.replace(/^\[|\]$/g, "");
  const proxyPort = proxy.port ? Number(proxy.port) : proxyIsHttps ? 443 : 80;
  const proxyAuth = buildProxyAuthHeader(proxy);
  const bodyBuf =
    body === null || body === undefined
      ? null
      : Buffer.isBuffer(body)
        ? body
        : Buffer.from(body);
  const reqHeaders = mergeHeaders({ "accept-encoding": "gzip, deflate, br" }, headers);
  if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === "host")) {
    reqHeaders.host = url.host;
  }
  if (bodyBuf && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === "content-length")) {
    reqHeaders["content-length"] = String(bodyBuf.length);
  }

  // Plain HTTP over HTTP(S) proxy uses absolute-form request target
  if (url.protocol === "http:") {
    const forwardHeaders = proxyAuth
      ? mergeHeaders({ "proxy-authorization": proxyAuth }, reqHeaders)
      : reqHeaders;
    return new Promise((resolve, reject) => {
      let settled = false;
      let bodyFail = null;
      const req = proxyTransport.request(
        {
          protocol: proxy.protocol,
          hostname: proxyHost,
          port: proxyPort,
          path: url.toString(),
          method,
          headers: forwardHeaders,
          agent: false,
          signal,
          ...(proxyIsHttps && !isIP(proxyHost) ? { servername: proxyHost } : {}),
        },
        (res) => {
          if (settled) return;
          settled = true;
          resolve(
            wrapIncomingResponse(req, res, {
              method,
              signal,
              onBodyFail: (fn) => {
                bodyFail = fn;
              },
            }),
          );
        },
      );
      req.on("error", (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        } else if (bodyFail) {
          bodyFail(err);
        }
      });
      if (bodyBuf && bodyBuf.length > 0) {
        req.write(bodyBuf);
      }
      req.end();
    });
  }

  // HTTPS over HTTP(S) proxy uses CONNECT tunnel + TLS upgrade with target SNI
  const targetHost = url.hostname.replace(/^\[|\]$/g, "");
  const targetPort = url.port ? Number(url.port) : 443;
  const authority = `${targetHost.includes(":") ? `[${targetHost}]` : targetHost}:${targetPort}`;
  const connectHeaders = {
    host: authority,
    ...(proxyAuth ? { "proxy-authorization": proxyAuth } : {}),
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    let bodyFail = null;

    const connectReq = proxyTransport.request({
      protocol: proxy.protocol,
      hostname: proxyHost,
      port: proxyPort,
      method: "CONNECT",
      path: authority,
      headers: connectHeaders,
      agent: false,
      signal,
      ...(proxyIsHttps && !isIP(proxyHost) ? { servername: proxyHost } : {}),
    });

    connectReq.on("connect", (proxyRes, socket) => {
      if (proxyRes.statusCode !== 200) {
        socket.destroy();
        if (!settled) {
          settled = true;
          reject(new Error(`Proxy CONNECT to ${authority} failed with HTTP ${proxyRes.statusCode}`));
        }
        return;
      }

      const req = https.request(
        {
          protocol: "https:",
          hostname: targetHost,
          port: targetPort,
          path: `${url.pathname}${url.search}`,
          method,
          headers: reqHeaders,
          agent: false,
          signal,
          createConnection: () =>
            tls.connect({
              socket,
              servername: isIP(targetHost) ? undefined : targetHost,
            }),
        },
        (res) => {
          if (settled) return;
          settled = true;
          resolve(
            wrapIncomingResponse(req, res, {
              method,
              signal,
              onBodyFail: (fn) => {
                bodyFail = fn;
              },
            }),
          );
        },
      );

      req.on("error", (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        } else if (bodyFail) {
          bodyFail(err);
        }
      });
      if (bodyBuf && bodyBuf.length > 0) {
        req.write(bodyBuf);
      }
      req.end();
    });

    connectReq.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    connectReq.end();
  });
}

// Re-validates DNS and pins the socket to the validated IP (or tunnels via explicit proxy) on every redirect hop.
export async function safeFetchWithRedirects(
  rawUrl,
  {
    method = "GET",
    headers = {},
    maxRedirects = 10,
    timeoutMs = 15000,
    fetchImpl,
    lookupImpl,
    env = process.env,
  } = {},
) {
  let currentUrl = String(rawUrl || "").trim();
  let currentHeaders = { ...headers };
  const chain = [currentUrl];
  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new Error(`Request timed out after ${timeoutMs}ms (at ${currentUrl})`);
    }

    let parsedPre;
    try {
      parsedPre = new URL(currentUrl);
    } catch {
      throw new Error(`Invalid URL: ${currentUrl}`);
    }
    const proxyUrl = typeof fetchImpl === "function" ? null : resolveProxyForUrl(parsedPre, env);

    let parsedCurrent;
    let addresses = [];
    if (proxyUrl) {
      try {
        const checked = await assertSafeUrl(currentUrl, { lookupImpl });
        parsedCurrent = checked.url;
        addresses = checked.addresses;
      } catch (err) {
        // Behind an air-gapped corporate proxy, local DNS may return ENOTFOUND for public hosts;
        // still enforce all synchronous SSRF/scheme/credential/private-IP guards.
        const code = String(err?.code || err?.cause?.code || "");
        if ((code === "ENOTFOUND" || code === "EAI_NONAME") && isSafeCanonicalCandidate(currentUrl)) {
          parsedCurrent = parsedPre;
        } else {
          throw err;
        }
      }
    } else {
      const checked = await assertSafeUrl(currentUrl, { lookupImpl });
      parsedCurrent = checked.url;
      addresses = checked.addresses;
    }

    const reqHeaders = mergeHeaders(
      {
        "user-agent": DEFAULT_USER_AGENT,
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf;q=0.8,text/plain;q=0.8,application/json;q=0.8,*/*;q=0.5",
      },
      currentHeaders,
    );
    const signal = AbortSignal.timeout(remainingMs);

    const res =
      typeof fetchImpl === "function"
        ? await fetchImpl(currentUrl, {
            method,
            headers: reqHeaders,
            redirect: "manual",
            signal,
          })
        : proxyUrl
          ? await proxiedHttpFetch(parsedCurrent, proxyUrl, {
              method,
              headers: reqHeaders,
              signal,
            })
          : await pinnedHttpFetch(parsedCurrent, {
              method,
              headers: reqHeaders,
              addresses,
              signal,
            });

    if (REDIRECT_STATUSES.has(res.status)) {
      const loc = res.headers?.get?.("location");
      await res.body?.cancel?.().catch(() => {});
      if (!loc) {
        return { response: res, finalUrl: currentUrl, hops: hop, chain };
      }
      if (hop === maxRedirects) {
        throw new Error(`Exceeded maximum redirects (${maxRedirects}) starting at ${rawUrl}`);
      }
      const nextUrlObj = new URL(loc, currentUrl);
      if (nextUrlObj.origin !== parsedCurrent.origin) {
        currentHeaders = stripSensitiveHeaders(currentHeaders);
      }
      currentUrl = nextUrlObj.toString();
      chain.push(currentUrl);
      continue;
    }

    return { response: res, finalUrl: currentUrl, hops: hop, chain };
  }

  throw new Error(`Unexpected redirect loop for ${rawUrl}`);
}

async function resolveUrlOnce(inputUrl, opts) {
  let result = await safeFetchWithRedirects(inputUrl, { ...opts, method: "HEAD" });
  const status = result.response.status;
  await result.response.body?.cancel?.().catch(() => {});

  // Some servers reject HEAD (405/501/403/400) even when GET succeeds.
  if (status === 405 || status === 501 || status === 403 || status === 400) {
    result = await safeFetchWithRedirects(inputUrl, {
      ...opts,
      method: "GET",
      headers: mergeHeaders({ range: "bytes=0-1023" }, opts.headers || {}),
    });
    await result.response.body?.cancel?.().catch(() => {});

    // Empty or strict servers may respond 416 to Range requests — retry plain GET without Range.
    if (result.response.status === 416) {
      result = await safeFetchWithRedirects(inputUrl, { ...opts, method: "GET" });
      await result.response.body?.cancel?.().catch(() => {});
    }
  }
  return result;
}

export async function resolveUrl(rawUrl, opts = {}) {
  const inputUrl = String(rawUrl || "").trim();
  const isGroundingInput = isGroundingRedirect(inputUrl);
  const retries = Math.max(0, Number.isFinite(opts.retries) ? Math.floor(opts.retries) : 2);
  const retryDelayMs = Math.max(0, Number.isFinite(opts.retryDelayMs) ? opts.retryDelayMs : 500);
  const maxRetryAfterMs = Math.max(0, Number.isFinite(opts.maxRetryAfterMs) ? opts.maxRetryAfterMs : 5000);
  const sleepImpl = typeof opts.sleepImpl === "function" ? opts.sleepImpl : defaultSleep;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const result = await resolveUrlOnce(inputUrl, opts);
      const finalStatus = result.response.status;

      if (TRANSIENT_RETRY_STATUSES.has(finalStatus) && attempt < retries) {
        const retryAfter = parseRetryAfterMs(
          result.response.headers?.get?.("retry-after"),
          maxRetryAfterMs,
        );
        const backoff = Math.min(maxRetryAfterMs, retryDelayMs * 2 ** attempt);
        await sleepImpl(retryAfter ?? backoff);
        continue;
      }

      const stuckGrounding = isGroundingRedirect(result.finalUrl);
      const headerlessRedirect = REDIRECT_STATUSES.has(finalStatus);
      const ok = finalStatus >= 200 && finalStatus < 300 && !stuckGrounding;
      const error = stuckGrounding
        ? "Unresolved Google grounding redirect (did not redirect to canonical URL)"
        : headerlessRedirect
          ? `HTTP ${finalStatus} redirect missing Location header`
          : undefined;

      return {
        ok,
        inputUrl,
        finalUrl: result.finalUrl,
        canonicalUrl: normalizeUrl(result.finalUrl),
        status: finalStatus,
        hops: result.hops,
        redirected: result.finalUrl !== inputUrl,
        isGroundingInput,
        attempts: attempt + 1,
        transient: TRANSIENT_FINAL_STATUSES.has(finalStatus),
        ...(error ? { error } : {}),
      };
    } catch (err) {
      const transient = isTransientNetworkError(err);
      if (transient && attempt < retries) {
        const backoff = Math.min(maxRetryAfterMs, retryDelayMs * 2 ** attempt);
        await sleepImpl(backoff);
        continue;
      }
      return {
        ok: false,
        inputUrl,
        finalUrl: inputUrl,
        canonicalUrl: normalizeUrl(inputUrl),
        status: 0,
        hops: 0,
        redirected: false,
        isGroundingInput,
        attempts: attempt + 1,
        transient,
        error: formatNetworkError(err),
      };
    }
  }
}

function extractCharset(contentType) {
  const m = String(contentType || "").match(/;\s*charset\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s;]+))/i);
  const raw = (m?.[1] || m?.[2] || m?.[3] || "").trim().toLowerCase();
  return raw || "utf-8";
}

function decodeBuffer(buf, contentType) {
  const charset = extractCharset(contentType);
  try {
    return new TextDecoder(charset, { fatal: false }).decode(buf);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(buf);
  }
}

export async function readBodyBufferLimited(response, maxBytes = 2_000_000) {
  if (!response.body || typeof response.body.getReader !== "function") {
    if (typeof response.arrayBuffer === "function") {
      const full = Buffer.from(await response.arrayBuffer());
      if (full.length > maxBytes) {
        return { buffer: full.subarray(0, maxBytes), truncatedBytes: true };
      }
      return { buffer: full, truncatedBytes: false };
    }
    const text = await response.text();
    const full = Buffer.from(text, "utf8");
    if (full.length > maxBytes) {
      return { buffer: full.subarray(0, maxBytes), truncatedBytes: true };
    }
    return { buffer: full, truncatedBytes: false };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let truncatedBytes = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      if (total + buf.length > maxBytes) {
        chunks.push(buf.subarray(0, Math.max(0, maxBytes - total)));
        truncatedBytes = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(buf);
      total += buf.length;
    }
  } finally {
    reader.releaseLock?.();
  }

  return { buffer: Buffer.concat(chunks), truncatedBytes };
}

export async function readBodyLimited(response, maxBytes = 2_000_000) {
  const contentType = response.headers?.get?.("content-type") || "";
  const { buffer, truncatedBytes } = await readBodyBufferLimited(response, maxBytes);
  return { text: decodeBuffer(buffer, contentType), truncatedBytes };
}

function classifyContentType(rawHeader) {
  const ct = String(rawHeader || "").split(";")[0].trim().toLowerCase();
  if (!ct || ct === "text/html" || ct === "application/xhtml+xml") return "html";
  if (ct === "application/pdf") return "pdf";
  if (
    ct === "text/plain" ||
    ct === "text/markdown" ||
    ct === "application/json" ||
    ct === "application/xml" ||
    ct === "text/xml" ||
    ct === "application/rss+xml" ||
    ct === "application/atom+xml" ||
    ct.endsWith("+json") ||
    ct.endsWith("+xml")
  ) {
    return "text";
  }
  return "binary";
}

export async function fetchPage(
  rawUrl,
  { maxChars = 12000, maxBytes = 2_000_000, maxPdfBytes = 5_000_000, timeoutMs = 15000, fetchImpl, lookupImpl, env = process.env } = {},
) {
  const inputUrl = String(rawUrl || "").trim();
  try {
    const { response, finalUrl, hops } = await safeFetchWithRedirects(inputUrl, {
      method: "GET",
      timeoutMs,
      fetchImpl,
      lookupImpl,
      env,
    });

    const contentType = response.headers?.get?.("content-type") || "text/html";
    const kind = classifyContentType(contentType);

    if (kind === "binary") {
      await response.body?.cancel?.().catch(() => {});
      return {
        ok: false,
        inputUrl,
        finalUrl,
        canonicalUrl: normalizeUrl(finalUrl),
        status: response.status,
        hops,
        contentType,
        unsupportedContentType: contentType,
        error: `Unsupported binary content-type: ${contentType}`,
      };
    }

    if (kind === "pdf") {
      if (response.status >= 400) {
        await response.body?.cancel?.().catch(() => {});
        return {
          ok: false,
          inputUrl,
          finalUrl,
          canonicalUrl: normalizeUrl(finalUrl),
          status: response.status,
          hops,
          contentType,
          blocked: response.status === 401 || response.status === 403 || response.status === 429,
          reason: response.status === 429 ? "rate_limited" : `http_${response.status}`,
          error: `HTTP ${response.status} fetching PDF`,
        };
      }
      const { buffer } = await readBodyBufferLimited(response, maxPdfBytes);
      const doc = extractPdfDocument(buffer, { maxChars });
      return {
        ...doc,
        ok: response.status >= 200 && response.status < 300 && doc.ok,
        inputUrl,
        finalUrl,
        canonicalUrl: normalizeUrl(finalUrl),
        status: response.status,
        hops,
        contentType,
        ...(doc.ok ? {} : { error: `PDF extraction failed (${doc.reason})` }),
      };
    }

    const { text: rawBody } = await readBodyLimited(response, maxBytes);

    if (kind === "html") {
      const doc = extractHtmlDocument(rawBody, finalUrl, { status: response.status, maxChars });
      const safeCanonical =
        doc.canonicalUrl && isSafeCanonicalCandidate(doc.canonicalUrl)
          ? normalizeUrl(doc.canonicalUrl)
          : normalizeUrl(finalUrl);
      return {
        ...doc,
        ok: response.status >= 200 && response.status < 300 && !doc.blocked,
        inputUrl,
        finalUrl,
        canonicalUrl: safeCanonical,
        status: response.status,
        hops,
        contentType,
      };
    }

    const totalChars = rawBody.length;
    const truncated = totalChars > maxChars;
    const text = truncated ? `${rawBody.slice(0, maxChars)}\n\n[truncated: total ${totalChars} chars]` : rawBody;
    return {
      ok: response.status >= 200 && response.status < 300,
      inputUrl,
      finalUrl,
      canonicalUrl: normalizeUrl(finalUrl),
      status: response.status,
      hops,
      contentType,
      title: null,
      publishedAt: null,
      modifiedAt: null,
      author: null,
      blocked: response.status === 401 || response.status === 403 || response.status === 429,
      reason: response.status === 429 ? "rate_limited" : response.status >= 400 ? `http_${response.status}` : null,
      truncated,
      totalChars,
      text,
    };
  } catch (err) {
    return {
      ok: false,
      inputUrl,
      finalUrl: inputUrl,
      canonicalUrl: normalizeUrl(inputUrl),
      status: 0,
      hops: 0,
      error: formatNetworkError(err),
    };
  }
}
