// Zero-API-key primary-source collectors: GitHub, arXiv, Hacker News, npm, PyPI, RSS/Atom.
import { DEFAULT_USER_AGENT, readBodyLimited, safeFetchWithRedirects } from "./fetch.mjs";
import { decodeHtmlEntities, normalizeDateString, parseAttributes } from "./html.mjs";

const GITHUB_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const NPM_PKG_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const ARXIV_BOOL_OPS = new Set(["AND", "OR", "ANDNOT"]);

function trimText(str, maxLen = 400) {
  const clean = String(str || "").replace(/\s+/g, " ").trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

// Reads ONLY explicit user-supplied GITHUB_TOKEN / GH_TOKEN environment variables
// (never invokes ambient `gh auth token` credentials).
export function getGithubToken(env = process.env) {
  const direct = env?.GITHUB_TOKEN || env?.GH_TOKEN;
  return direct && direct.trim() ? direct.trim() : null;
}

async function fetchJson(
  url,
  { headers = {}, timeoutMs = 15000, maxBytes = 4_000_000, fetchImpl, lookupImpl } = {},
) {
  const { response, finalUrl } = await safeFetchWithRedirects(url, {
    method: "GET",
    headers: { accept: "application/json", "user-agent": DEFAULT_USER_AGENT, ...headers },
    timeoutMs,
    fetchImpl,
    lookupImpl,
  });
  const { text, truncatedBytes } = await readBodyLimited(response, maxBytes);
  if (response.status < 200 || response.status >= 300) {
    const err = new Error(`HTTP ${response.status} from ${finalUrl}: ${trimText(text, 200)}`);
    err.status = response.status;
    throw err;
  }
  if (truncatedBytes) {
    throw new Error(`JSON response from ${finalUrl} exceeded ${maxBytes} bytes limit`);
  }
  return JSON.parse(text);
}

function isValidGithubSlug(raw) {
  const parts = raw.split("/");
  if (parts.length !== 2) return false;
  const [owner, repo] = parts;
  if (!owner || !repo || owner === "." || owner === ".." || repo === "." || repo === "..") return false;
  return GITHUB_SEGMENT_RE.test(owner) && GITHUB_SEGMENT_RE.test(repo);
}

export async function sourceGithub({
  target,
  search = false,
  limit = 8,
  timeoutMs = 15000,
  fetchImpl,
  lookupImpl,
  env = process.env,
} = {}) {
  const clean = String(target || "").trim();
  if (!clean) throw new Error("github source requires <owner/repo> or --search <query>");

  let activeToken = getGithubToken(env);
  let fallbackWarned = false;
  const warnings = [];

  const makeHeaders = () => ({
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    ...(activeToken ? { authorization: `Bearer ${activeToken}` } : {}),
  });

  const requestGithub = async (url) => {
    const usedToken = Boolean(activeToken);
    try {
      return await fetchJson(url, { headers: makeHeaders(), timeoutMs, fetchImpl, lookupImpl });
    } catch (err) {
      if (err?.status === 401 && usedToken) {
        activeToken = null;
        if (!fallbackWarned) {
          fallbackWarned = true;
          warnings.push("Provided GITHUB_TOKEN/GH_TOKEN returned HTTP 401; retried unauthenticated");
        }
        return await fetchJson(url, { headers: makeHeaders(), timeoutMs, fetchImpl, lookupImpl });
      }
      throw err;
    }
  };

  const isRepoSlug = !search && isValidGithubSlug(clean);
  if (!isRepoSlug) {
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(clean)}&sort=stars&order=desc&per_page=${Math.min(limit, 20)}`;
    const data = await requestGithub(url);
    return {
      source: "github",
      mode: "search",
      query: clean,
      authenticated: Boolean(activeToken),
      totalCount: data.total_count ?? 0,
      items: (data.items || []).map((r) => ({
        fullName: r.full_name,
        url: r.html_url,
        description: trimText(r.description, 220),
        stars: r.stargazers_count,
        forks: r.forks_count,
        openIssues: r.open_issues_count,
        language: r.language || null,
        license: r.license?.spdx_id || null,
        archived: Boolean(r.archived),
        pushedAt: normalizeDateString(r.pushed_at),
      })),
      ...(warnings.length ? { warnings } : {}),
    };
  }

  const [owner, repoName] = clean.split("/");
  const slugPath = `${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`;

  // Fetch repo first when authenticated so an expired token triggers fallback before secondary calls.
  const repo = await requestGithub(`https://api.github.com/repos/${slugPath}`);
  const [releases, issues] = await Promise.all([
    requestGithub(`https://api.github.com/repos/${slugPath}/releases?per_page=5`).catch((err) => {
      warnings.push(`Failed to fetch releases: ${err.message}`);
      return [];
    }),
    requestGithub(
      `https://api.github.com/repos/${slugPath}/issues?state=open&sort=comments&direction=desc&per_page=30`,
    ).catch((err) => {
      warnings.push(`Failed to fetch open issues: ${err.message}`);
      return [];
    }),
  ]);

  return {
    source: "github",
    mode: "repo",
    authenticated: Boolean(activeToken),
    fullName: repo.full_name,
    url: repo.html_url,
    homepage: repo.homepage || null,
    description: repo.description || null,
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    openIssues: repo.open_issues_count,
    watchers: repo.subscribers_count ?? repo.watchers_count,
    language: repo.language || null,
    license: repo.license?.spdx_id || null,
    archived: Boolean(repo.archived),
    defaultBranch: repo.default_branch,
    createdAt: normalizeDateString(repo.created_at),
    pushedAt: normalizeDateString(repo.pushed_at),
    topics: repo.topics || [],
    releases: (Array.isArray(releases) ? releases : []).map((rel) => ({
      tag: rel.tag_name,
      name: rel.name || rel.tag_name,
      publishedAt: normalizeDateString(rel.published_at || rel.created_at),
      url: rel.html_url,
      prerelease: Boolean(rel.prerelease),
      notes: trimText(rel.body, 240),
    })),
    topOpenIssues: (Array.isArray(issues) ? issues : [])
      .filter((it) => !it.pull_request)
      .slice(0, 5)
      .map((it) => ({
        number: it.number,
        title: it.title,
        url: it.html_url,
        comments: it.comments,
        createdAt: normalizeDateString(it.created_at),
        updatedAt: normalizeDateString(it.updated_at),
      })),
    ...(warnings.length ? { warnings } : {}),
  };
}

function xmlRawInner(xml, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = xml.match(re);
  if (!m) return null;
  return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

function xmlTagText(xml, tag) {
  const unwrapped = xmlRawInner(xml, tag);
  if (unwrapped === null) return null;
  return decodeHtmlEntities(unwrapped.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

// For HTML-bearing feed fields (<description>, <summary>, <content>): decode entity-encoded HTML
// BEFORE stripping tags so `&lt;p&gt;Hello&lt;/p&gt;` does not leak raw HTML markup.
function xmlHtmlText(xml, tag) {
  const unwrapped = xmlRawInner(xml, tag);
  if (unwrapped === null) return null;
  const decodedOnce = decodeHtmlEntities(unwrapped);
  return decodeHtmlEntities(decodedOnce.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

function upgradeArxivHttps(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return rawUrl;
  return rawUrl.replace(/^http:\/\/arxiv\.org\//i, "https://arxiv.org/");
}

export function buildArxivSearchQuery(raw) {
  const clean = String(raw || "").trim();
  // Preserve explicit arXiv field queries (e.g. ti:..., cat:..., all:...)
  if (/(?:^|\s)(?:all|ti|au|abs|cat|co|jr|rn):/.test(clean)) {
    return encodeURIComponent(clean);
  }
  const parts = [];
  const tokenRe = /"([^"]+)"|(\S+)/g;
  let m;
  let pendingOp = null;

  while ((m = tokenRe.exec(clean)) !== null) {
    if (m[1]) {
      if (parts.length > 0) parts.push(`+${pendingOp || "AND"}+`);
      parts.push(`all:${encodeURIComponent(`"${m[1]}"`)}`);
      pendingOp = null;
    } else if (m[2]) {
      if (ARXIV_BOOL_OPS.has(m[2])) {
        if (parts.length > 0) pendingOp = m[2];
        continue;
      }
      if (parts.length > 0) parts.push(`+${pendingOp || "AND"}+`);
      parts.push(`all:${encodeURIComponent(m[2])}`);
      pendingOp = null;
    }
  }
  return parts.join("");
}

export async function sourceArxiv({
  query,
  limit = 8,
  sort = "relevance",
  timeoutMs = 15000,
  fetchImpl,
  lookupImpl,
} = {}) {
  const clean = String(query || "").trim();
  if (!clean) throw new Error("arxiv source requires a search query");
  if (sort !== "relevance" && sort !== "submitted") {
    throw new Error(`Invalid arXiv --sort "${sort}". Expected: relevance, submitted`);
  }
  const sortBy = sort === "submitted" ? "submittedDate" : "relevance";
  const searchQuery = buildArxivSearchQuery(clean);
  const url = `https://export.arxiv.org/api/query?search_query=${searchQuery}&start=0&max_results=${Math.min(limit, 25)}&sortBy=${sortBy}&sortOrder=descending`;
  const { response } = await safeFetchWithRedirects(url, {
    method: "GET",
    headers: { accept: "application/atom+xml,application/xml;q=0.9,*/*;q=0.8" },
    timeoutMs,
    fetchImpl,
    lookupImpl,
  });
  const { text: xml } = await readBodyLimited(response, 4_000_000);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`HTTP ${response.status} from arXiv API`);
  }

  const entries = [];
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let m;
  while ((m = entryRe.exec(xml)) !== null) {
    const block = m[1];
    const rawId = xmlTagText(block, "id");
    const title = xmlTagText(block, "title");
    const summary = xmlTagText(block, "summary");

    // arXiv reports query syntax errors as HTTP 200 with a single <title>Error</title> entry.
    if (title === "Error" && rawId && /arxiv\.org\/api\/errors/i.test(rawId)) {
      throw new Error(`arXiv API error: ${trimText(summary || "invalid query", 240)}`);
    }

    const absUrl = upgradeArxivHttps(rawId);
    const authors = [];
    const authorRe = /<author\b[^>]*>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi;
    let am;
    while ((am = authorRe.exec(block)) !== null) {
      authors.push(decodeHtmlEntities(am[1].trim()));
    }
    let pdfUrl = null;
    for (const lm of block.matchAll(/<link\b[^>]*>/gi)) {
      const attrs = parseAttributes(lm[0]);
      if (attrs.title === "pdf" && attrs.href) {
        pdfUrl = upgradeArxivHttps(attrs.href);
        break;
      }
    }
    const idShort = absUrl ? absUrl.replace(/^https?:\/\/arxiv\.org\/abs\//i, "") : null;
    entries.push({
      id: idShort,
      title,
      authors: authors.slice(0, 8),
      publishedAt: normalizeDateString(xmlTagText(block, "published")),
      updatedAt: normalizeDateString(xmlTagText(block, "updated")),
      absUrl,
      pdfUrl,
      summary: trimText(summary, 450),
    });
  }

  return {
    source: "arxiv",
    query: clean,
    sort: sortBy,
    count: entries.length,
    items: entries,
  };
}

export async function sourceHn({
  query,
  limit = 10,
  after,
  timeoutMs = 15000,
  fetchImpl,
  lookupImpl,
} = {}) {
  const clean = String(query || "").trim();
  if (!clean) throw new Error("hn source requires a search query");

  const params = new URLSearchParams({
    query: clean,
    tags: "story",
    hitsPerPage: String(Math.min(limit, 25)),
  });
  if (after) {
    const ts = Date.parse(after);
    if (Number.isNaN(ts)) throw new Error(`Invalid --after date: ${after} (use YYYY-MM-DD)`);
    params.set("numericFilters", `created_at_i>${Math.floor(ts / 1000)}`);
  }

  const url = `https://hn.algolia.com/api/v1/search?${params.toString()}`;
  const data = await fetchJson(url, { timeoutMs, fetchImpl, lookupImpl });
  return {
    source: "hn",
    query: clean,
    after: after || null,
    totalHits: data.nbHits ?? 0,
    items: (data.hits || []).map((h) => ({
      title: h.title,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      hnUrl: `https://news.ycombinator.com/item?id=${h.objectID}`,
      points: h.points ?? 0,
      numComments: h.num_comments ?? 0,
      createdAt: normalizeDateString(h.created_at),
      author: h.author || null,
    })),
  };
}

export async function sourceNpm({ pkg, timeoutMs = 15000, fetchImpl, lookupImpl } = {}) {
  const clean = String(pkg || "").trim();
  if (!clean || !NPM_PKG_RE.test(clean) || clean.includes("..")) {
    throw new Error(`Invalid npm package name: "${clean}"`);
  }
  const scopedEncoded = clean.replace("/", "%2F");
  const warnings = [];

  // /<pkg>/latest works for both unscoped ("typescript") and scoped ("@types/node") and stays ~3-10 KB.
  const [latestObj, downloads, abbrev] = await Promise.all([
    fetchJson(`https://registry.npmjs.org/${clean}/latest`, { timeoutMs, fetchImpl, lookupImpl }),
    fetchJson(`https://api.npmjs.org/downloads/point/last-week/${clean}`, {
      timeoutMs,
      fetchImpl,
      lookupImpl,
    }).catch((err) => {
      warnings.push(`Failed to fetch weekly downloads: ${err.message}`);
      return null;
    }),
    fetchJson(`https://registry.npmjs.org/${scopedEncoded}`, {
      headers: { accept: "application/vnd.npm.install-v1+json" },
      maxBytes: 8_000_000,
      timeoutMs,
      fetchImpl,
      lookupImpl,
    }).catch((err) => {
      warnings.push(`Abbreviated packument unavailable (publishedAt/versionCount omitted): ${err.message}`);
      return null;
    }),
  ]);

  const repoRaw = latestObj?.repository?.url || null;
  const repoUrl = repoRaw ? repoRaw.replace(/^git\+/, "").replace(/\.git$/, "") : null;

  return {
    source: "npm",
    name: latestObj.name || clean,
    url: `https://www.npmjs.com/package/${latestObj.name || clean}`,
    latest: latestObj.version || abbrev?.["dist-tags"]?.latest || null,
    publishedAt: normalizeDateString(abbrev?.modified || null),
    license: typeof latestObj.license === "string" ? latestObj.license : latestObj.license?.type || null,
    deprecated: latestObj.deprecated || null,
    weeklyDownloads: downloads?.downloads ?? null,
    description: trimText(latestObj.description, 260),
    homepage: latestObj.homepage || null,
    repository: repoUrl,
    dependenciesCount: Object.keys(latestObj.dependencies || {}).length,
    versionCount: abbrev?.versions ? Object.keys(abbrev.versions).length : null,
    ...(warnings.length ? { warnings } : {}),
  };
}

export async function sourcePypi({ pkg, timeoutMs = 15000, fetchImpl, lookupImpl } = {}) {
  const clean = String(pkg || "").trim();
  if (!clean || clean.includes("/") || clean.includes("..")) {
    throw new Error(`Invalid PyPI package name: "${clean}"`);
  }
  const data = await fetchJson(`https://pypi.org/pypi/${encodeURIComponent(clean)}/json`, {
    maxBytes: 12_000_000,
    timeoutMs,
    fetchImpl,
    lookupImpl,
  });
  const info = data.info || {};
  const urls = Array.isArray(data.urls) ? data.urls : [];
  const latestUpload = urls.map((u) => u.upload_time_iso_8601 || u.upload_time).filter(Boolean).sort().pop();

  return {
    source: "pypi",
    name: info.name || clean,
    url: info.package_url || `https://pypi.org/project/${clean}/`,
    latest: info.version || null,
    publishedAt: normalizeDateString(latestUpload),
    license: info.license_expression || trimText(info.license, 80) || null,
    requiresPython: info.requires_python || null,
    summary: trimText(info.summary, 260),
    homepage: info.home_page || info.project_urls?.Homepage || null,
    projectUrls: info.project_urls || {},
    yanked: Boolean(info.yanked),
  };
}

export async function sourceRss({ url, limit = 10, timeoutMs = 15000, fetchImpl, lookupImpl } = {}) {
  const clean = String(url || "").trim();
  if (!clean) throw new Error("rss source requires a feed URL");
  const { response, finalUrl } = await safeFetchWithRedirects(clean, {
    method: "GET",
    headers: { accept: "application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,*/*;q=0.8" },
    timeoutMs,
    fetchImpl,
    lookupImpl,
  });
  const { text: xml } = await readBodyLimited(response, 4_000_000);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`HTTP ${response.status} from feed ${finalUrl}`);
  }

  const isAtom = /<feed\b/i.test(xml);
  const feedTitle = xmlTagText(xml.split(/<(?:item|entry)\b/i)[0] || "", "title");
  const itemRe = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  const items = [];
  let m;
  while ((m = itemRe.exec(xml)) !== null && items.length < Math.min(limit, 30)) {
    const block = m[1];
    let itemUrl = xmlTagText(block, "link");
    if (!itemUrl || isAtom) {
      let fallbackHref = null;
      for (const lm of block.matchAll(/<link\b[^>]*>/gi)) {
        const attrs = parseAttributes(lm[0]);
        if (!attrs.href) continue;
        if (!fallbackHref) fallbackHref = attrs.href;
        if (!attrs.rel || attrs.rel.toLowerCase() === "alternate") {
          itemUrl = attrs.href;
          break;
        }
      }
      if (!itemUrl && fallbackHref) itemUrl = fallbackHref;
    }
    if (itemUrl) {
      try {
        const resolved = new URL(itemUrl, finalUrl);
        itemUrl = resolved.protocol === "http:" || resolved.protocol === "https:" ? resolved.toString() : null;
      } catch {
        itemUrl = null;
      }
    }
    const pub =
      xmlTagText(block, "pubDate") ||
      xmlTagText(block, "published") ||
      xmlTagText(block, "updated") ||
      xmlTagText(block, "dc:date");
    const summary =
      xmlHtmlText(block, "description") ||
      xmlHtmlText(block, "summary") ||
      xmlHtmlText(block, "content");
    items.push({
      title: xmlTagText(block, "title"),
      url: itemUrl,
      publishedAt: normalizeDateString(pub),
      summary: trimText(summary, 320),
    });
  }

  return {
    source: "rss",
    format: isAtom ? "atom" : "rss",
    feedTitle,
    feedUrl: finalUrl,
    count: items.length,
    items,
  };
}
