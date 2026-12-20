import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { gzipSync } from "node:zlib";
import {
  createPinnedLookup,
  fetchPage,
  formatNetworkError,
  isTransientNetworkError,
  parseRetryAfterMs,
  pinnedHttpFetch,
  proxiedHttpFetch,
  readBodyLimited,
  resolveProxyForUrl,
  resolveUrl,
  safeFetchWithRedirects,
} from "../plugins/antigravity-research-kit/scripts/lib/fetch.mjs";
import {
  assertSafeUrl,
  isGroundingRedirect,
  isPrivateIp,
  isSafeCanonicalCandidate,
  normalizeUrl,
} from "../plugins/antigravity-research-kit/scripts/lib/ssrf.mjs";

const PUBLIC_LOOKUP = async () => [{ address: "93.184.216.34", family: 4 }];

test("isPrivateIp blocks IPv4 and 128-bit IPv6 private, loopback, embedded-IPv4, NAT64, 6to4, and metadata ranges", () => {
  for (const blocked of [
    "127.0.0.1",
    "10.0.0.1",
    "172.16.5.1",
    "192.168.1.10",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "::",
    "0:0:0:0:0:0:0:1",
    "::7f00:1",
    "::127.0.0.1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:a9fe:a9fe",
    "::ffff:0:7f00:1",
    "64:ff9b::7f00:1",
    "64:ff9b:1::1",
    "2002:7f00:1::",
    "2001:db8::1",
    "2001:10::1",
    "2001:20::1",
    "3fff::1",
    "192.88.99.1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
  ]) {
    assert.equal(isPrivateIp(blocked), true, `expected ${blocked} to be private`);
  }
  for (const pub of [
    "93.184.216.34",
    "1.1.1.1",
    "8.8.8.8",
    "2606:2800:220:1:248:1893:25c8:1946",
    "2002:0101:0101::1",
  ]) {
    assert.equal(isPrivateIp(pub), false, `expected ${pub} to be public`);
  }
});

test("assertSafeUrl blocks local hostnames, non-http protocols, credentials, and private DNS answers", async () => {
  await assert.rejects(() => assertSafeUrl("file:///etc/passwd", { lookupImpl: PUBLIC_LOOKUP }), /Blocked protocol/);
  await assert.rejects(() => assertSafeUrl("http://localhost:8080/", { lookupImpl: PUBLIC_LOOKUP }), /Blocked local/);
  await assert.rejects(() => assertSafeUrl("http://metadata.google.internal/", { lookupImpl: PUBLIC_LOOKUP }), /Blocked local/);
  await assert.rejects(() => assertSafeUrl("https://user:pass@example.com/", { lookupImpl: PUBLIC_LOOKUP }), /credentials/);
  await assert.rejects(() => assertSafeUrl("http://169.254.169.254/latest/meta-data/", { lookupImpl: PUBLIC_LOOKUP }), /private/);
  await assert.rejects(() => assertSafeUrl("http://[::127.0.0.1]/", { lookupImpl: PUBLIC_LOOKUP }), /private/);
  await assert.rejects(
    () => assertSafeUrl("https://evil.test/", { lookupImpl: async () => [{ address: "127.0.0.1", family: 4 }] }),
    /private\/reserved IP/,
  );

  const ok = await assertSafeUrl("https://example.org/docs", { lookupImpl: PUBLIC_LOOKUP });
  assert.equal(ok.hostname, "example.org");
});

test("safeFetchWithRedirects strips Authorization and Cookie on cross-origin redirects", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, headers: init.headers });
    if (url.startsWith("https://api.example.org/start")) {
      return new Response(null, { status: 302, headers: { location: "https://api.example.org/same-origin" } });
    }
    if (url.startsWith("https://api.example.org/same-origin")) {
      return new Response(null, { status: 302, headers: { location: "https://cdn.other.org/final" } });
    }
    return new Response("ok", { status: 200 });
  };

  await safeFetchWithRedirects("https://api.example.org/start", {
    headers: { Authorization: "Bearer secret-token", Cookie: "sid=123", "X-Custom": "keep" },
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP,
  });

  assert.equal(seen.length, 3);
  assert.equal(seen[1].headers.Authorization, "Bearer secret-token");
  assert.equal(seen[2].headers.Authorization, undefined);
  assert.equal(seen[2].headers.Cookie, undefined);
  assert.equal(seen[2].headers["X-Custom"], "keep");
});

test("isGroundingRedirect and normalizeUrl handle Google redirect URLs and tracking params", () => {
  const gUrl = "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ12345";
  assert.equal(isGroundingRedirect(gUrl), true);
  assert.equal(isGroundingRedirect("https://github.com/org/repo"), false);

  assert.equal(
    normalizeUrl("HTTPS://Example.ORG:443/docs/page/?utm_source=x&id=42&fbclid=abc#sec"),
    "https://example.org/docs/page?id=42",
  );
  assert.equal(
    normalizeUrl("https://docs.cloud.google.com/memorystore/docs/valkey/supported-versions?hl=ja"),
    "https://docs.cloud.google.com/memorystore/docs/valkey/supported-versions",
  );
  assert.equal(
    normalizeUrl("https://other.example.org/search?hl=en&q=valkey"),
    "https://other.example.org/search?hl=en&q=valkey",
  );
});

test("resolveUrl unwraps grounding redirects, recovers from HEAD 405 + Range 416, and blocks SSRF hops", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, range: init.headers?.range });
    if (url.includes("grounding-api-redirect")) {
      return new Response(null, {
        status: 302,
        headers: { location: "https://docs.example.org/guide/?utm_medium=search" },
      });
    }
    if (url.startsWith("https://docs.example.org") && init.method === "HEAD") {
      return new Response(null, { status: 405 });
    }
    if (url.startsWith("https://docs.example.org") && init.headers?.range) {
      return new Response(null, { status: 416 });
    }
    if (url.startsWith("https://docs.example.org") && init.method === "GET") {
      return new Response("ok", { status: 200 });
    }
    if (url.startsWith("https://ssrf-bounce.example.org")) {
      return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } });
    }
    return new Response(null, { status: 404 });
  };

  const unwrapped = await resolveUrl(
    "https://vertexaisearch.cloud.google.com/grounding-api-redirect/ABC123",
    { fetchImpl, lookupImpl: PUBLIC_LOOKUP },
  );
  assert.equal(unwrapped.ok, true);
  assert.equal(unwrapped.isGroundingInput, true);
  assert.equal(unwrapped.canonicalUrl, "https://docs.example.org/guide");
  assert.equal(calls.some((c) => c.method === "GET" && !c.range), true);

  const ssrfBlocked = await resolveUrl("https://ssrf-bounce.example.org/hop", {
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(ssrfBlocked.ok, false);
  assert.match(ssrfBlocked.error, /Blocked private\/reserved IP/);
});

test("fetchPage preserves fallback canonicalUrl, rejects non-HTTP canonical hrefs, and rejects binary PDFs", async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith("/no-canonical")) {
      return new Response(
        `<!doctype html><html><head><title>Plain Page</title>
        <link rel="canonical" href="javascript:alert(1)">
        </head><body><p>Hello verified content.</p></body></html>`,
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    if (url.endsWith("/article")) {
      return new Response(
        `<!doctype html><html><head><title>Bench Report</title>
        <meta property="article:published_time" content="2026-10-15T00:00:00Z">
        <link rel="canonical" href="https://blog.example.org/bench/?utm_source=feed">
        </head><body><nav>Nav Noise</nav><article><h1>Bench Report</h1>
        <p>${"Measured throughput reached 120,000 req/s in production clusters. ".repeat(5)}</p>
        </article></body></html>`,
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    if (url.endsWith("/paper.pdf")) {
      return new Response("%PDF-1.7 binary", { status: 200, headers: { "content-type": "application/pdf" } });
    }
    if (url.endsWith("/logo.png")) {
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    }
    return new Response("hello markdown", { status: 200, headers: { "content-type": "text/markdown" } });
  };

  const noCanon = await fetchPage("https://blog.example.org/no-canonical?utm_source=x", {
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(noCanon.ok, true);
  assert.equal(noCanon.canonicalUrl, "https://blog.example.org/no-canonical");

  const htmlRes = await fetchPage("https://blog.example.org/article", { fetchImpl, lookupImpl: PUBLIC_LOOKUP });
  assert.equal(htmlRes.ok, true);
  assert.equal(htmlRes.canonicalUrl, "https://blog.example.org/bench");
  assert.equal(htmlRes.publishedAt, "2026-10-15");
  assert.doesNotMatch(htmlRes.text, /Nav Noise/);

  const pdfRes = await fetchPage("https://blog.example.org/paper.pdf", { fetchImpl, lookupImpl: PUBLIC_LOOKUP });
  assert.equal(pdfRes.ok, false);
  assert.equal(pdfRes.reason, "pdf_no_extractable_text");

  const binRes = await fetchPage("https://blog.example.org/logo.png", { fetchImpl, lookupImpl: PUBLIC_LOOKUP });
  assert.equal(binRes.ok, false);
  assert.equal(binRes.unsupportedContentType, "image/png");
});

test("resolveUrl retries 503 honoring capped Retry-After and skips retries on 404 or SSRF blocks", async () => {
  assert.equal(parseRetryAfterMs("2", 5000), 2000);
  assert.equal(parseRetryAfterMs("120", 5000), 5000);
  assert.equal(parseRetryAfterMs("invalid", 5000), null);

  assert.equal(isTransientNetworkError(new Error("The operation was aborted due to timeout")), true);
  assert.equal(isTransientNetworkError(new Error("Blocked private/reserved IP 127.0.0.1")), false);
  assert.equal(isTransientNetworkError(Object.assign(new Error("fail"), { code: "ENOTFOUND" })), false);

  const sleeps = [];
  let calls503 = 0;
  let calls404 = 0;
  const fetchImpl = async (url) => {
    if (url.includes("/flaky")) {
      calls503++;
      if (calls503 === 1) {
        return new Response(null, { status: 503, headers: { "retry-after": "12" } });
      }
      return new Response(null, { status: 200 });
    }
    calls404++;
    return new Response(null, { status: 404 });
  };

  const recovered = await resolveUrl("https://docs.example.org/flaky", {
    retries: 2,
    retryDelayMs: 100,
    maxRetryAfterMs: 3000,
    sleepImpl: async (ms) => sleeps.push(ms),
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.attempts, 2);
  assert.equal(recovered.transient, false);
  assert.deepEqual(sleeps, [3000]);

  const notFound = await resolveUrl("https://docs.example.org/missing", {
    retries: 2,
    sleepImpl: async (ms) => sleeps.push(ms),
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(notFound.ok, false);
  assert.equal(notFound.attempts, 1);
  assert.equal(notFound.transient, false);
  assert.equal(calls404, 1);

  const ssrf = await resolveUrl("http://127.0.0.1/secret", {
    retries: 2,
    sleepImpl: async (ms) => sleeps.push(ms),
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(ssrf.ok, false);
  assert.equal(ssrf.attempts, 1);
  assert.equal(ssrf.transient, false);
});

test("pinnedHttpFetch connects strictly to validated IP addresses (no second DNS lookup) and handles gzip", async () => {
  // Unit-check createPinnedLookup for both all:true and single-address callbacks
  const lookup = createPinnedLookup(["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"]);
  const allRecs = await new Promise((res, rej) => lookup("ignored.invalid", { all: true }, (e, r) => (e ? rej(e) : res(r))));
  assert.equal(allRecs.length, 2);
  assert.equal(allRecs[0].address, "93.184.216.34");
  const v6Only = await new Promise((res, rej) => lookup("ignored.invalid", { family: 6 }, (e, a, f) => (e ? rej(e) : res({ a, f }))));
  assert.equal(v6Only.f, 6);

  // Spin up local HTTP server and connect via nonexistent.rebind.invalid pinned to 127.0.0.1
  const server = http.createServer((req, res) => {
    if (req.url === "/gzip") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "content-encoding": "gzip" });
      res.end(gzipSync(Buffer.from("pinned-gzip-ok")));
      return;
    }
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(`host=${req.headers.host}`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { port } = server.address();
    const res1 = await pinnedHttpFetch(new URL(`http://nonexistent.rebind.invalid:${port}/plain`), {
      addresses: ["127.0.0.1"],
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(res1.status, 200);
    assert.equal(await res1.text(), `host=nonexistent.rebind.invalid:${port}`);

    const res2 = await pinnedHttpFetch(new URL(`http://nonexistent.rebind.invalid:${port}/gzip`), {
      addresses: ["127.0.0.1"],
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(res2.status, 200);
    assert.equal(await res2.text(), "pinned-gzip-ok");
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("isTransientNetworkError rejects ECONNREFUSED/TLS errors, preserves cause, and validates canonical/grounding/charset", async () => {
  const connRefused = new TypeError("fetch failed", {
    cause: Object.assign(new Error("connect ECONNREFUSED 93.184.216.34:443"), { code: "ECONNREFUSED" }),
  });
  const certExpired = new TypeError("fetch failed", {
    cause: Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" }),
  });
  const altName = new TypeError("fetch failed", {
    cause: Object.assign(new Error("Hostname/IP does not match certificate"), { code: "ERR_TLS_CERT_ALTNAME_INVALID" }),
  });
  const connReset = new TypeError("fetch failed", {
    cause: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }),
  });

  assert.equal(isTransientNetworkError(connRefused), false);
  assert.equal(isTransientNetworkError(certExpired), false);
  assert.equal(isTransientNetworkError(altName), false);
  assert.equal(isTransientNetworkError(connReset), true);
  assert.match(formatNetworkError(certExpired), /CERT_HAS_EXPIRED/);

  // Stuck grounding redirect & headerless 302 must be ok: false
  const stuckGrounding = await resolveUrl("https://vertexaisearch.cloud.google.com/grounding-api-redirect/STUCK", {
    retries: 0,
    fetchImpl: async () => new Response("<html>interstitial</html>", { status: 200 }),
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(stuckGrounding.ok, false);
  assert.match(stuckGrounding.error, /grounding redirect/i);

  const headerless302 = await resolveUrl("https://docs.example.org/broken-redirect", {
    retries: 0,
    fetchImpl: async () => new Response(null, { status: 302 }),
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(headerless302.ok, false);
  assert.match(headerless302.error, /Location/);

  // Private/grounding <link rel="canonical"> must be rejected in favor of finalUrl
  assert.equal(isSafeCanonicalCandidate("http://127.0.0.1/secret"), false);
  assert.equal(isSafeCanonicalCandidate("https://vertexaisearch.cloud.google.com/grounding-api-redirect/X"), false);
  assert.equal(isSafeCanonicalCandidate("https://docs.example.org/real"), true);

  const canonPage = await fetchPage("https://docs.example.org/article", {
    fetchImpl: async () =>
      new Response(
        `<html><head><link rel="canonical" href="http://127.0.0.1/admin"></head><body><p>Valid page text.</p></body></html>`,
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
      ),
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(canonPage.canonicalUrl, "https://docs.example.org/article");

  // Non-UTF-8 charset decoding (windows-1251: "Привет" = CF F0 E8 E2 E5 F2)
  const win1251 = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
  const fakeResp = new Response(win1251, {
    status: 200,
    headers: { "content-type": "text/plain; charset=windows-1251" },
  });
  const decoded = await readBodyLimited(fakeResp, 1024);
  assert.equal(decoded.text, "Привет");

  // Case-insensitive header override (User-Agent replaces default user-agent without duplicate)
  let capturedHeaders = null;
  await safeFetchWithRedirects("https://docs.example.org/hdr", {
    headers: { "User-Agent": "CustomBot/1.0" },
    fetchImpl: async (_u, init) => {
      capturedHeaders = init.headers;
      return new Response("ok", { status: 200 });
    },
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(capturedHeaders["User-Agent"], "CustomBot/1.0");
  assert.equal(capturedHeaders["user-agent"], undefined);
});

test("resolveProxyForUrl honors HTTP_PROXY/HTTPS_PROXY/NO_PROXY and proxiedHttpFetch forwards HTTP + handles CONNECT", async () => {
  const env = {
    HTTP_PROXY: "http://proxy.corp.test:8080",
    HTTPS_PROXY: "http://secure-proxy.corp.test:8443",
    NO_PROXY: "localhost, .internal.corp, exact.skip.test:80",
  };
  assert.equal(resolveProxyForUrl("http://docs.example.org/a", env)?.href, "http://proxy.corp.test:8080/");
  assert.equal(resolveProxyForUrl("https://docs.example.org/a", env)?.href, "http://secure-proxy.corp.test:8443/");
  assert.equal(resolveProxyForUrl("https://api.internal.corp/v1", env), null);
  assert.equal(resolveProxyForUrl("http://exact.skip.test/x", env), null);
  assert.equal(resolveProxyForUrl("https://exact.skip.test/x", env)?.href, "http://secure-proxy.corp.test:8443/");

  let forwardedTarget = null;
  let seenConnectAuthority = null;
  const proxyServer = http.createServer((req, res) => {
    forwardedTarget = req.url;
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("via-local-proxy");
  });
  proxyServer.on("connect", (req, clientSocket) => {
    seenConnectAuthority = req.url;
    clientSocket.write("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
    clientSocket.end();
  });

  await new Promise((r) => proxyServer.listen(0, "127.0.0.1", r));
  try {
    const { port } = proxyServer.address();
    const proxyUrl = `http://127.0.0.1:${port}`;

    // Plain HTTP request routed through proxy via safeFetchWithRedirects while keeping SSRF checks
    const { response } = await safeFetchWithRedirects("http://public.real-site.test/page", {
      lookupImpl: PUBLIC_LOOKUP,
      env: { HTTP_PROXY: proxyUrl },
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "via-local-proxy");
    assert.equal(forwardedTarget, "http://public.real-site.test/page");

    // SSRF guard still blocks localhost/private targets even when proxy is set
    await assert.rejects(
      () => safeFetchWithRedirects("http://127.0.0.1/secret", { env: { HTTP_PROXY: proxyUrl } }),
      /Blocked/,
    );

    // HTTPS CONNECT tunnel attempt reaches proxy and surfaces non-200 status cleanly
    await assert.rejects(
      () => proxiedHttpFetch(new URL("https://public.real-site.test/tls"), new URL(proxyUrl)),
      /Proxy CONNECT.*407/,
    );
    assert.equal(seenConnectAuthority, "public.real-site.test:443");
  } finally {
    proxyServer.close();
  }
});
