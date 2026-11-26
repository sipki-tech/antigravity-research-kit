import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeHtmlEntities,
  detectBlockReason,
  extractHtmlDocument,
} from "../plugins/antigravity-deep-research/scripts/lib/html.mjs";

test("decodeHtmlEntities decodes named, decimal, and hex entities safely", () => {
  assert.equal(decodeHtmlEntities("AT&amp;T &mdash; &#x201C;hello&#8221; &lt;ok&gt;"), "AT&T — “hello” <ok>");
});

test("extractHtmlDocument preserves code angle brackets, generics, JSON-LD dates, tables, and multi-article bodies", () => {
  const html = `<!doctype html>
  <html>
    <head>
      <title>Valkey vs Redis &amp; Benchmarks</title>
      <link rel="canonical" href="/posts/valkey-bench">
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Article","datePublished":"2026-09-01T12:00:00Z","dateModified":"2026-10-02","author":{"name":"Ada Lovelace"}}
      </script>
    </head>
    <body>
      <header>Site Header</header>
      <article>
        <h1>Valkey vs Redis</h1>
        <p>Render <code>&lt;div&gt;</code> with <code>Array&lt;string&gt;</code> and plain Promise&lt;number&gt;. See <a href="/details">full benchmark methodology</a>. ${"Additional rigorous benchmark context across 8 nodes. ".repeat(4)}</p>
        <table><tr><th>Engine</th><th>Ops/sec</th></tr><tr><td>Valkey 8.1</td><td>1.2M</td></tr></table>
        <pre><code>valkey-benchmark -t get,set -n 100000</code></pre>
      </article>
      <footer>Copyright footer</footer>
    </body>
  </html>`;

  const doc = extractHtmlDocument(html, "https://bench.example.org/raw", { maxChars: 2000 });
  assert.equal(doc.title, "Valkey vs Redis & Benchmarks");
  assert.equal(doc.canonicalUrl, "https://bench.example.org/posts/valkey-bench");
  assert.equal(doc.publishedAt, "2026-09-01");
  assert.equal(doc.modifiedAt, "2026-10-02");
  assert.equal(doc.author, "Ada Lovelace");
  assert.equal(doc.blocked, false);
  assert.match(doc.text, /`<div>`/);
  assert.match(doc.text, /`Array<string>`/);
  assert.match(doc.text, /Promise<number>/);
  assert.match(doc.text, /\[full benchmark methodology\]\(https:\/\/bench\.example\.org\/details\)/);
  assert.match(doc.text, /\| Valkey 8\.1 \| 1\.2M \|/);
  assert.doesNotMatch(doc.text, /Copyright footer/);

  // Multi-article changelog page should retain all articles
  const multi = `<html><body><article><h2>v2.0</h2><p>${"First release notes details. ".repeat(10)}</p></article><article><h2>v1.9</h2><p>${"Second release notes details. ".repeat(10)}</p></article></body></html>`;
  const multiDoc = extractHtmlDocument(multi, "https://changelog.example.org/");
  assert.match(multiDoc.text, /v2\.0/);
  assert.match(multiDoc.text, /v1\.9/);
});

test("detectBlockReason flags interstitials/paywalls without false-positiving on HTTP 200 pages with footer widgets", () => {
  assert.equal(detectBlockReason(429, "<html>Too Many Requests</html>", ""), "rate_limited");
  assert.equal(
    detectBlockReason(403, "<html><title>Just a moment...</title><div class='cf-turnstile'></div></html>", ""),
    "anti_bot_challenge",
  );
  assert.equal(detectBlockReason(403, "<html>Forbidden</html>", ""), "http_403");
  assert.equal(
    detectBlockReason(200, "<html><body><article>Real article content here...</article><div class='cf-turnstile'></div></body></html>", "A".repeat(350)),
    null,
  );
  assert.equal(
    detectBlockReason(200, "<html><body><p>Subscribe to continue reading this article.</p></body></html>", "Subscribe to continue reading"),
    "paywall_suspected",
  );
});
