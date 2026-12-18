// SSRF-safe HTTP fetcher, Google grounding redirect unwrapper, and page extractor.
import { assertSafeUrl, isGroundingRedirect, normalizeUrl } from "./ssrf.mjs";
import { extractHtmlDocument } from "./html.mjs";

export const DEFAULT_USER_AGENT =
  "antigravity-research-kit/0.1.1 (+https://github.com/sipki-tech/antigravity-research-kit)";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const TRANSIENT_RETRY_STATUSES = new Set([429, 502, 503, 504]);
const TRANSIENT_FINAL_STATUSES = new Set([502, 503, 504]);
const SENSITIVE_REDIRECT_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);
const NON_TRANSIENT_ERR_RE =
  /Blocked (?:protocol|local|private|URL)|ENOTFOUND|EAI_NONAME|ERR_INVALID_URL|Exceeded maximum redirects|Unexpected redirect loop/i;
const TRANSIENT_ERR_RE =
  /timed out|timeout|aborted|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|EPIPE|UND_ERR/i;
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

export function isTransientNetworkError(err) {
  if (!err) return false;
  const msg = String(err.message || "");
  const code = String(err.code || err.cause?.code || "");
  if (code === "ENOTFOUND" || code === "EAI_NONAME" || NON_TRANSIENT_ERR_RE.test(msg)) {
    return false;
  }
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  if (TRANSIENT_ERR_CODES.has(code)) return true;
  return TRANSIENT_ERR_RE.test(msg);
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

// Note: assertSafeUrl validates DNS before fetchImpl; globalThis.fetch performs its own resolution
// (standard fetch limitation against rapid DNS-rebinding TOCTOU). Every redirect hop is re-validated.
export async function safeFetchWithRedirects(
  rawUrl,
  {
    method = "GET",
    headers = {},
    maxRedirects = 10,
    timeoutMs = 15000,
    fetchImpl = globalThis.fetch,
    lookupImpl,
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

    const { url: parsedCurrent } = await assertSafeUrl(currentUrl, { lookupImpl });
    const reqHeaders = {
      "user-agent": DEFAULT_USER_AGENT,
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,application/json;q=0.8,*/*;q=0.5",
      ...currentHeaders,
    };

    const res = await fetchImpl(currentUrl, {
      method,
      headers: reqHeaders,
      redirect: "manual",
      signal: AbortSignal.timeout(remainingMs),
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
      headers: { range: "bytes=0-1023", ...(opts.headers || {}) },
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

      return {
        ok: finalStatus >= 200 && finalStatus < 400,
        inputUrl,
        finalUrl: result.finalUrl,
        canonicalUrl: normalizeUrl(result.finalUrl),
        status: finalStatus,
        hops: result.hops,
        redirected: result.finalUrl !== inputUrl,
        isGroundingInput,
        attempts: attempt + 1,
        transient: TRANSIENT_FINAL_STATUSES.has(finalStatus),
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
        error: err.message,
      };
    }
  }
}

export async function readBodyLimited(response, maxBytes = 2_000_000) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      return { text: text.slice(0, maxBytes), truncatedBytes: true };
    }
    return { text, truncatedBytes: false };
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

  return { text: Buffer.concat(chunks).toString("utf8"), truncatedBytes };
}

function classifyContentType(rawHeader) {
  const ct = String(rawHeader || "").split(";")[0].trim().toLowerCase();
  if (!ct || ct === "text/html" || ct === "application/xhtml+xml") return "html";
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
  { maxChars = 12000, maxBytes = 2_000_000, timeoutMs = 15000, fetchImpl = globalThis.fetch, lookupImpl } = {},
) {
  const inputUrl = String(rawUrl || "").trim();
  try {
    const { response, finalUrl, hops } = await safeFetchWithRedirects(inputUrl, {
      method: "GET",
      timeoutMs,
      fetchImpl,
      lookupImpl,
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

    const { text: rawBody } = await readBodyLimited(response, maxBytes);

    if (kind === "html") {
      const doc = extractHtmlDocument(rawBody, finalUrl, { status: response.status, maxChars });
      const bestCanonical = doc.canonicalUrl ? normalizeUrl(doc.canonicalUrl) : normalizeUrl(finalUrl);
      return {
        ...doc,
        ok: response.status >= 200 && response.status < 400 && !doc.blocked,
        inputUrl,
        finalUrl,
        canonicalUrl: bestCanonical,
        status: response.status,
        hops,
        contentType,
      };
    }

    const totalChars = rawBody.length;
    const truncated = totalChars > maxChars;
    const text = truncated ? `${rawBody.slice(0, maxChars)}\n\n[truncated: total ${totalChars} chars]` : rawBody;
    return {
      ok: response.status >= 200 && response.status < 400,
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
      error: err.message,
    };
  }
}
