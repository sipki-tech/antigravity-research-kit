// Zero-dependency HTML metadata extractor, anti-bot detector, and HTML-to-Markdown converter.

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  copy: "©",
  reg: "®",
  trade: "™",
  middot: "·",
  bull: "•",
  laquo: "«",
  raquo: "»",
};

export function decodeHtmlEntities(input) {
  if (!input) return "";
  return String(input).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, ent) => {
    const lower = ent.toLowerCase();
    if (lower.startsWith("#x")) {
      const cp = parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    if (lower.startsWith("#")) {
      const cp = parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : match;
  });
}

export function parseAttributes(tagStr) {
  const attrs = Object.create(null);
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m;
  while ((m = re.exec(tagStr)) !== null) {
    attrs[m[1].toLowerCase()] = decodeHtmlEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

export function normalizeDateString(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isoMatch = trimmed.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

function walkJsonLd(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkJsonLd(item, out);
    return;
  }
  if (!out.publishedAt && typeof node.datePublished === "string") {
    out.publishedAt = normalizeDateString(node.datePublished);
  }
  if (!out.modifiedAt && typeof node.dateModified === "string") {
    out.modifiedAt = normalizeDateString(node.dateModified);
  }
  if (!out.title && typeof node.headline === "string") {
    out.title = node.headline.trim();
  }
  if (!out.author && node.author) {
    if (typeof node.author === "string") out.author = node.author.trim();
    else if (Array.isArray(node.author) && node.author[0]?.name) out.author = String(node.author[0].name).trim();
    else if (typeof node.author.name === "string") out.author = node.author.name.trim();
  }
  if (Array.isArray(node["@graph"])) {
    walkJsonLd(node["@graph"], out);
  }
}

export function extractMetadata(html, pageUrl) {
  const meta = {
    title: null,
    canonicalUrl: null,
    publishedAt: null,
    modifiedAt: null,
    author: null,
  };

  // JSON-LD extraction (before stripping scripts)
  const ldRe = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = ldRe.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1].trim());
      walkJsonLd(parsed, meta);
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  }

  // <title>
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) {
    const t = decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim());
    if (t) meta.title = t;
  }

  // <link rel="canonical"> — strictly http/https only
  const linkRe = /<link\b[^>]*>/gi;
  while ((m = linkRe.exec(html)) !== null) {
    const attrs = parseAttributes(m[0]);
    if (attrs.rel && attrs.rel.toLowerCase().split(/\s+/).includes("canonical") && attrs.href) {
      try {
        const resolved = new URL(attrs.href, pageUrl);
        if (resolved.protocol === "http:" || resolved.protocol === "https:") {
          meta.canonicalUrl = resolved.toString();
        }
      } catch {
        // Ignore invalid canonical URL
      }
      break;
    }
  }

  // <meta> tags
  const pubKeys = new Set([
    "article:published_time",
    "og:published_time",
    "date",
    "pubdate",
    "publishdate",
    "publish_date",
    "dc.date",
    "dc.date.issued",
    "parsely-pub-date",
    "sailthru.date",
    "citation_publication_date",
    "citation_date",
  ]);
  const modKeys = new Set([
    "article:modified_time",
    "og:updated_time",
    "last-modified",
    "dc.date.modified",
  ]);

  const metaRe = /<meta\b[^>]*>/gi;
  while ((m = metaRe.exec(html)) !== null) {
    const attrs = parseAttributes(m[0]);
    const key = (attrs.property || attrs.name || attrs.itemprop || "").toLowerCase();
    const content = attrs.content ? attrs.content.trim() : "";
    if (!key || !content) continue;
    if ((key === "og:title" || key === "twitter:title") && !meta.title) {
      meta.title = content;
    }
    if (!meta.publishedAt && pubKeys.has(key)) {
      meta.publishedAt = normalizeDateString(content);
    }
    if (!meta.modifiedAt && modKeys.has(key)) {
      meta.modifiedAt = normalizeDateString(content);
    }
    if (!meta.author && (key === "author" || key === "article:author" || key === "citation_author")) {
      meta.author = content;
    }
  }

  // Fallback: first <time datetime="...">
  if (!meta.publishedAt) {
    const timeMatch = html.match(/<time\b[^>]*datetime=["']([^"']+)["'][^>]*>/i);
    if (timeMatch) {
      meta.publishedAt = normalizeDateString(timeMatch[1]);
    }
  }

  return meta;
}

export function detectBlockReason(status, html, extractedText = "") {
  if (status === 429) return "rate_limited";
  if (status === 402) return "paywall";

  const sample = String(html || "").slice(0, 40000).toLowerCase();
  const strongInterstitialSignals = [
    "cf-challenge",
    "challenge-platform",
    "attention required! | cloudflare",
    "<title>just a moment...</title>",
    "verify you are human",
    "enable javascript and cookies to continue",
    "ddos-guard",
  ];
  const widgetChallengeSignals = [
    "cf-turnstile",
    "g-recaptcha",
    "h-captcha",
    "hcaptcha.com/1/api.js",
  ];

  const hasStrongInterstitial = strongInterstitialSignals.some((sig) => sample.includes(sig));
  const hasWidgetSignal = widgetChallengeSignals.some((sig) => sample.includes(sig));

  if (status >= 400 && (hasStrongInterstitial || hasWidgetSignal)) {
    return "anti_bot_challenge";
  }
  if (status < 400 && ((hasStrongInterstitial && extractedText.length < 1000) || (hasWidgetSignal && extractedText.length < 200))) {
    return "anti_bot_challenge";
  }

  if (status === 401 || status === 403) {
    return `http_${status}`;
  }

  const paywallSignals = [
    "subscribe to continue reading",
    "this article is for subscribers only",
    "already a subscriber? sign in",
    "create a free account to continue reading",
  ];
  if (extractedText.length < 500 && paywallSignals.some((sig) => sample.includes(sig))) {
    return "paywall_suspected";
  }

  return null;
}

function stripNonVisual(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|template|svg|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, "\n");
}

function pickMainRegion(cleanHtml) {
  const bodyMatch = cleanHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const body = bodyMatch ? bodyMatch[1] : cleanHtml;

  // Prefer <main> first — safe on multi-article changelogs/docs pages.
  const mainMatch = body.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (mainMatch) {
    const plainLen = mainMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
    if (plainLen >= 200) return mainMatch[1];
  }

  // Use <article> only when there is a single article (multi-article pages keep full body).
  const articles = [...body.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)];
  if (articles.length === 1) {
    const candidate = articles[0][1];
    const plainLen = candidate.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
    if (plainLen >= 200) return candidate;
  }

  return body;
}

export function htmlToMarkdown(html, baseUrl) {
  const cleaned = stripNonVisual(String(html || ""));
  let region = pickMainRegion(cleaned);

  // Strip navigation/chrome, but keep large <form> wrappers (e.g. legacy ASP.NET/gov pages).
  region = region
    .replace(/<(nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, "\n")
    .replace(/<form\b[^>]*>([\s\S]*?)<\/form>/gi, (full, inner) => {
      const plainLen = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
      return plainLen > 400 ? inner : "\n";
    });

  // Preserve <pre> and inline <code> via placeholders so tag-stripping never destroys `<T>` / `<div>`.
  const tokens = [];
  const stash = (value) => {
    const idx = tokens.push(value) - 1;
    return `@@TOKEN_${idx}@@`;
  };

  region = region.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
    const stripped = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).replace(/\r\n/g, "\n").trim();
    return `\n${stash(`\n\`\`\`\n${stripped}\n\`\`\`\n`)}\n`;
  });

  region = region.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
    const text = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).trim();
    return text ? stash(`\`${text}\``) : "";
  });

  // Headings (keep entities intact until the single post-strip decode pass)
  for (let level = 1; level <= 6; level++) {
    const re = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`, "gi");
    const hashes = "#".repeat(level);
    region = region.replace(re, (_, inner) => {
      const clean = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      return clean ? `\n\n${hashes} ${clean}\n\n` : "\n";
    });
  }

  // Links (keep label entities intact until post-strip decode)
  region = region.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_, rawAttrs, inner) => {
    const attrs = parseAttributes(rawAttrs);
    const label = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const href = (attrs.href || "").trim();
    if (!label) return "";
    if (!href || href.startsWith("#") || /^javascript:/i.test(href) || /^mailto:/i.test(href)) {
      return label;
    }
    try {
      const resolved = new URL(href, baseUrl);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return label;
      return `[${label}](${resolved.toString()})`;
    } catch {
      return label;
    }
  });

  // Tables (simple row formatting)
  region = region.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_, rowHtml) => {
    const cells = [];
    const cellRe = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
    let cm;
    while ((cm = cellRe.exec(rowHtml)) !== null) {
      cells.push(cm[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    }
    return cells.length ? `\n| ${cells.join(" | ")} |\n` : "\n";
  });

  // Lists & blockquotes
  region = region.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => {
    const text = inner.replace(/\s+/g, " ").trim();
    return text ? `\n- ${text}` : "";
  });
  region = region.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
    const text = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return text ? `\n\n> ${text}\n\n` : "";
  });

  // Formatting, structural breaks, and tag stripping BEFORE single entity decode
  region = region
    .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, "**$1**")
    .replace(/<hr\b[^>]*\/?>/gi, "\n\n---\n\n")
    .replace(/<br\b[^>]*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|section|header|table|ul|ol|dl|dt|dd|figure|figcaption)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "");

  // Single decode pass so &lt;string&gt; survives intact as <string>
  region = decodeHtmlEntities(region);

  // Restore pre-decoded code tokens (run twice in case a token sits inside another container)
  region = region.replace(/@@TOKEN_(\d+)@@/g, (_, idx) => tokens[Number(idx)] ?? "");

  return region
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractHtmlDocument(html, pageUrl, { status = 200, maxChars = 12000 } = {}) {
  const meta = extractMetadata(html, pageUrl);
  const fullMarkdown = htmlToMarkdown(html, pageUrl);
  const blockReason = detectBlockReason(status, html, fullMarkdown);
  const totalChars = fullMarkdown.length;
  const truncated = totalChars > maxChars;
  const text = truncated ? `${fullMarkdown.slice(0, maxChars)}\n\n[truncated: total ${totalChars} chars]` : fullMarkdown;

  return {
    title: meta.title,
    canonicalUrl: meta.canonicalUrl,
    publishedAt: meta.publishedAt,
    modifiedAt: meta.modifiedAt,
    author: meta.author,
    blocked: Boolean(blockReason),
    reason: blockReason,
    truncated,
    totalChars,
    text,
  };
}
