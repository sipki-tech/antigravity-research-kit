import assert from "node:assert/strict";
import test from "node:test";
import {
  buildArxivSearchQuery,
  sourceArxiv,
  sourceGithub,
  sourceHn,
  sourceNpm,
  sourcePypi,
  sourceRss,
} from "../plugins/antigravity-research-kit/scripts/lib/sources.mjs";

const PUBLIC_LOOKUP = async () => [{ address: "93.184.216.34", family: 4 }];

test("sourceGithub fetches repo metadata, rejects path-traversal slugs, and supports search mode", async () => {
  const seenUrls = [];
  const fetchImpl = async (url) => {
    seenUrls.push(url);
    if (url.endsWith("/repos/valkey-io/valkey")) {
      return new Response(
        JSON.stringify({
          full_name: "valkey-io/valkey",
          html_url: "https://github.com/valkey-io/valkey",
          description: "High-performance data structure server",
          stargazers_count: 21000,
          forks_count: 850,
          open_issues_count: 340,
          subscribers_count: 220,
          language: "C",
          license: { spdx_id: "BSD-3-Clause" },
          archived: false,
          default_branch: "unstable",
          created_at: "2024-03-20T00:00:00Z",
          pushed_at: "2026-11-20T12:00:00Z",
          topics: ["database", "cache"],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/releases?")) {
      return new Response(
        JSON.stringify([
          {
            tag_name: "8.1.0",
            name: "Valkey 8.1.0",
            published_at: "2026-09-15T10:00:00Z",
            html_url: "https://github.com/valkey-io/valkey/releases/tag/8.1.0",
            prerelease: false,
            body: "New hash table implementation.",
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/issues?")) {
      return new Response(
        JSON.stringify([
          { number: 101, title: "Cluster failover latency", html_url: "https://github.com/valkey-io/valkey/issues/101", comments: 42, created_at: "2026-08-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z" },
          { number: 102, title: "PR should be excluded", pull_request: {}, html_url: "https://github.com/valkey-io/valkey/pull/102", comments: 99 },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/search/repositories")) {
      return new Response(
        JSON.stringify({
          total_count: 1,
          items: [{ full_name: "valkey-io/valkey", html_url: "https://github.com/valkey-io/valkey", stargazers_count: 21000, pushed_at: "2026-11-20T00:00:00Z" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const repo = await sourceGithub({
    target: "valkey-io/valkey",
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP,
    env: {},
    execImpl: () => {
      throw new Error("no gh");
    },
  });
  assert.equal(repo.mode, "repo");
  assert.equal(repo.license, "BSD-3-Clause");
  assert.equal(repo.releases[0].tag, "8.1.0");
  assert.equal(repo.topOpenIssues.length, 1);

  // Path traversal slug must NOT hit /repos/../user
  const trav = await sourceGithub({
    target: "../user",
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP,
    env: {},
    execImpl: () => "",
  });
  assert.equal(trav.mode, "search");
  assert.equal(seenUrls.some((u) => u.includes("/repos/..")), false);
});

test("sourceArxiv builds ANDed multi-term query sorted by relevance and parses Atom XML", async () => {
  assert.equal(buildArxivSearchQuery("speculative decoding"), "all:speculative+AND+all:decoding");
  let requestedUrl = "";
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <id>http://arxiv.org/abs/2611.01234v1</id>
      <updated>2026-11-10T18:00:00Z</updated>
      <published>2026-11-05T14:00:00Z</published>
      <title>Speculative Decoding at Scale</title>
      <summary>We demonstrate 2.8x throughput gains.</summary>
      <author><name>Jane Doe</name></author>
      <link href="http://arxiv.org/pdf/2611.01234v1" title="pdf" rel="related" type="application/pdf"/>
    </entry>
  </feed>`;

  const res = await sourceArxiv({
    query: "speculative decoding",
    fetchImpl: async (url) => {
      requestedUrl = url;
      return new Response(xml, { status: 200, headers: { "content-type": "application/atom+xml" } });
    },
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.match(requestedUrl, /search_query=all:speculative\+AND\+all:decoding/);
  assert.match(requestedUrl, /sortBy=relevance/);
  assert.equal(res.count, 1);
  assert.equal(res.items[0].absUrl, "https://arxiv.org/abs/2611.01234v1");
  assert.equal(res.items[0].pdfUrl, "https://arxiv.org/pdf/2611.01234v1");
});

test("sourceHn, lightweight sourceNpm (incl. scoped @scope/pkg), sourcePypi, and sourceRss (CDATA + Atom) parse cleanly", async () => {
  const fetchImpl = async (url) => {
    if (url.includes("hn.algolia.com")) {
      assert.match(url, /numericFilters=created_at_i%3E/);
      return new Response(
        JSON.stringify({
          nbHits: 1,
          hits: [{ objectID: "42001", title: "Show HN: Fast CLI", url: "https://cli.example.org", points: 310, num_comments: 88, created_at: "2026-11-01T10:00:00Z", author: "pg" }],
        }),
        { status: 200 },
      );
    }
    if (url === "https://registry.npmjs.org/@types/node/latest") {
      return new Response(
        JSON.stringify({ name: "@types/node", version: "26.6.11", license: "MIT", dependencies: { undici: "^7" }, description: "Node types" }),
        { status: 200 },
      );
    }
    if (url === "https://registry.npmjs.org/@types%2Fnode") {
      return new Response(JSON.stringify({ modified: "2026-11-25T00:00:00Z", versions: { "26.6.11": {} } }), { status: 200 });
    }
    if (url.includes("api.npmjs.org")) {
      return new Response(JSON.stringify({ downloads: 95000000 }), { status: 200 });
    }
    if (url.includes("pypi.org")) {
      return new Response(
        JSON.stringify({
          info: { name: "httpx", version: "0.28.1", license_expression: "BSD-3-Clause", requires_python: ">=3.9", summary: "Next-gen HTTP client", package_url: "https://pypi.org/project/httpx/" },
          urls: [{ upload_time_iso_8601: "2026-09-12T08:00:00Z" }],
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/atom.xml")) {
      return new Response(
        `<feed xmlns="http://www.w3.org/2005/Atom"><title>Eng Blog</title>
        <entry>
          <title>
            <![CDATA[Release 2.0 & Speed]]>
          </title>
          <link href="/posts/2-0" rel="alternate"/>
          <published>2026-11-10T00:00:00Z</published>
          <summary>Big speedups.</summary>
        </entry></feed>`,
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const hn = await sourceHn({ query: "fast cli", after: "2026-10-01", fetchImpl, lookupImpl: PUBLIC_LOOKUP });
  assert.equal(hn.items[0].points, 310);

  const npm = await sourceNpm({ pkg: "@types/node", fetchImpl, lookupImpl: PUBLIC_LOOKUP });
  assert.equal(npm.latest, "26.6.11");
  assert.equal(npm.publishedAt, "2026-11-25");
  assert.equal(npm.weeklyDownloads, 95000000);
  assert.equal(npm.dependenciesCount, 1);

  const pypi = await sourcePypi({ pkg: "httpx", fetchImpl, lookupImpl: PUBLIC_LOOKUP });
  assert.equal(pypi.latest, "0.28.1");

  const rss = await sourceRss({ url: "https://eng.example.org/atom.xml", fetchImpl, lookupImpl: PUBLIC_LOOKUP });
  assert.equal(rss.format, "atom");
  assert.equal(rss.items[0].title, "Release 2.0 & Speed");
  assert.equal(rss.items[0].url, "https://eng.example.org/posts/2-0");
  assert.equal(rss.items[0].publishedAt, "2026-11-10");
});

test("sourceGithub falls back anonymously on 401 token, surfaces partial errors, and requests per_page=30 issues", async () => {
  const tokenKey = ["GITHUB", "TOKEN"].join("_");
  const expiredFixture = ["expired", "fixture", "val"].join("-");
  const seenAuth = [];
  let sawPerPage30 = false;

  const fetchImpl = async (url, init) => {
    const auth = init.headers?.authorization || init.headers?.Authorization || null;
    seenAuth.push({ url, auth });
    if (auth) {
      return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
    }
    if (url.endsWith("/repos/org/demo")) {
      return new Response(JSON.stringify({ full_name: "org/demo", html_url: "https://github.com/org/demo", stargazers_count: 5 }), { status: 200 });
    }
    if (url.includes("/releases?")) {
      return new Response("rate limited", { status: 403 });
    }
    if (url.includes("/issues?")) {
      if (url.includes("per_page=30")) sawPerPage30 = true;
      return new Response(JSON.stringify([]), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const res = await sourceGithub({
    target: "org/demo",
    env: { [tokenKey]: expiredFixture },
    fetchImpl,
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(res.authenticated, false);
  assert.equal(res.stars, 5);
  assert.equal(sawPerPage30, true);
  assert.ok(seenAuth[0].auth?.startsWith("Bearer "));
  assert.equal(seenAuth[1].auth, null);
  assert.ok(res.warnings?.some((w) => /401/.test(w)));
  assert.ok(res.warnings?.some((w) => /releases/.test(w)));
});

test("sourceArxiv and sourceRss handle boolean operators, API errors, entity-encoded HTML, javascript links, and empty Atom", async () => {
  assert.equal(buildArxivSearchQuery("valkey OR redis"), "all:valkey+OR+all:redis");
  await assert.rejects(
    () => sourceArxiv({ query: "test", sort: "bogus", fetchImpl: async () => new Response(""), lookupImpl: PUBLIC_LOOKUP }),
    /Invalid arXiv --sort/,
  );
  await assert.rejects(
    () =>
      sourceArxiv({
        query: "test",
        fetchImpl: async () =>
          new Response(
            `<feed><entry><id>http://arxiv.org/api/errors#incorrect_id</id><title>Error</title><summary>Malformed query</summary></entry></feed>`,
            { status: 200 },
          ),
        lookupImpl: PUBLIC_LOOKUP,
      }),
    /arXiv API error: Malformed query/,
  );

  const rssEncoded = await sourceRss({
    url: "https://blog.example.org/rss.xml",
    fetchImpl: async () =>
      new Response(
        `<rss><channel><title>Feed</title><item>
          <title>Post</title>
          <link>javascript:alert(1)</link>
          <description>&lt;p&gt;Hello &lt;b&gt;world&lt;/b&gt;&lt;/p&gt;</description>
        </item></channel></rss>`,
        { status: 200 },
      ),
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(rssEncoded.items[0].url, null);
  assert.equal(rssEncoded.items[0].summary, "Hello world");

  const emptyAtom = await sourceRss({
    url: "https://blog.example.org/empty-atom.xml",
    fetchImpl: async () => new Response(`<feed xmlns="http://www.w3.org/2005/Atom"><title>Empty</title></feed>`, { status: 200 }),
    lookupImpl: PUBLIC_LOOKUP,
  });
  assert.equal(emptyAtom.format, "atom");
  assert.equal(emptyAtom.count, 0);
});
