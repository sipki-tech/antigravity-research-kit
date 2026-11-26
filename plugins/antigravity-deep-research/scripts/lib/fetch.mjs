// SSRF-safe HTTP fetcher, Google grounding redirect unwrapper, and page extractor.
import { assertSafeUrl, isGroundingRedirect, normalizeUrl } from "./ssrf.mjs";
import { extractHtmlDocument } from "./html.mjs";

export const DEFAULT_USER_AGENT =
  "antigravity-deep-research/0.1.0 (+https://github.com/sipki-tech/antigravity-deep-research)";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_REDIRECT_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);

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

export async function resolveUrl(rawUrl, opts = {}) {
  const inputUrl = String(rawUrl || "").trim();
  const isGroundingInput = isGroundingRedirect(inputUrl);
  try {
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

    const finalStatus = result.response.status;
    return {
      ok: finalStatus >= 200 && finalStatus < 400,
      inputUrl,
      finalUrl: result.finalUrl,
      canonicalUrl: normalizeUrl(result.finalUrl),
      status: finalStatus,
      hops: result.hops,
      redirected: result.finalUrl !== inputUrl,
      isGroundingInput,
    };
  } catch (err) {
    return {
      ok: false,
      inputUrl,
      finalUrl: inputUrl,
      canonicalUrl: normalizeUrl(inputUrl),
      status: 0,
      hops: 0,
      redirected: false,
      isGroundingInput,
      error: err.message,
    };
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
