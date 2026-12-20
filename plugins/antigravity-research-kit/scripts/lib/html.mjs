// Zero-dependency HTML metadata extractor, anti-bot detector, and HTML-to-Markdown converter.
import { randomBytes } from "node:crypto";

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

function isValidIsoDate(iso) {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso;
}

export function normalizeDateString(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length < 6 || /^\d+$/.test(trimmed)) return null;
  const isoMatch = trimmed.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) {
    return isValidIsoDate(isoMatch[1]) ? isoMatch[1] : null;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    const dt = new Date(parsed);
    const year = dt.getUTCFullYear();
    if (year >= 1900 && year <= 2100) {
      return dt.toISOString().slice(0, 10);
    }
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

  const withoutComments = String(html || "").replace(/<!--[\s\S]*?-->/g, "");

  // JSON-LD extraction (supports optional `; charset=...` parameters)
  const ldRe = /<script\b[^>]*type=["']application\/ld\+json(?:\s*;[^"']*)?["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = ldRe.exec(withoutComments)) !== null) {
    try {
      const parsed = JSON.parse(m[1].trim());
      walkJsonLd(parsed, meta);
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  }

  // <title> (ignore comments and <svg>/<template>/<noscript> subtrees)
  const cleanForTitle = withoutComments.replace(/<(svg|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  const titleMatch = cleanForTitle.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) {
    const t = decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim());
    if (t) meta.title = t;
  }

  // <link rel="canonical"> — strictly http/https only
  const linkRe = /<link\b[^>]*>/gi;
  while ((m = linkRe.exec(withoutComments)) !== null) {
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
  while ((m = metaRe.exec(withoutComments)) !== null) {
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
    const timeMatch = withoutComments.match(/<time\b[^>]*datetime=["']([^"']+)["'][^>]*>/i);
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

  if (status >= 200 && status < 300 && extractedText.length < 200) {
    const scriptCount = (sample.match(/<script\b/g) || []).length;
    const spaSignals = [
      'id="root"',
      "id='root'",
      'id="app"',
      "id='app'",
      'id="__next"',
      "id='__next'",
      'id="__nuxt"',
      "id='__nuxt'",
      "data-reactroot",
      "you need to enable javascript",
      "please enable javascript",
      "javascript is required",
    ];
    if (scriptCount >= 2 && spaSignals.some((sig) => sample.includes(sig))) {
      return "js_rendered_spa";
    }
  }

  return null;
}

const HIDDEN_STYLE_RE =
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?|font-size\s*:\s*0(?:px|em|rem|%)?)\s*(?:!important)?\s*(?:;|$)/i;
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

function isHiddenOpenTag(rawAttrs) {
  if (!rawAttrs) return false;
  if (/(?:^|\s)hidden(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)|(?=\s|$))/i.test(rawAttrs)) {
    return true;
  }
  const attrs = parseAttributes(rawAttrs);
  if (attrs["aria-hidden"] && attrs["aria-hidden"].trim().toLowerCase() === "true") {
    return true;
  }
  if (attrs.style && HIDDEN_STYLE_RE.test(attrs.style)) {
    return true;
  }
  return false;
}

// O(N) nesting-aware removal of visually hidden DOM subtrees (defense-in-depth against hidden CSS prompt injection).
function stripHiddenElements(html) {
  const tagRe = /<(\/)?([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*)?>/g;
  let out = "";
  let cursor = 0;
  let m;

  while ((m = tagRe.exec(html)) !== null) {
    const isClose = Boolean(m[1]);
    const tag = m[2].toLowerCase();
    const rawAttrs = m[3] || "";
    if (isClose || !isHiddenOpenTag(rawAttrs)) continue;

    out += html.slice(cursor, m.index);
    const selfClosing = rawAttrs.trimEnd().endsWith("/") || VOID_TAGS.has(tag);
    if (selfClosing) {
      cursor = tagRe.lastIndex;
      continue;
    }

    let depth = 1;
    let inner;
    while (depth > 0 && (inner = tagRe.exec(html)) !== null) {
      if (inner[2].toLowerCase() !== tag) continue;
      if (inner[1]) depth--;
      else if (!(inner[3] || "").trimEnd().endsWith("/")) depth++;
    }
    out += "\n";
    cursor = depth === 0 ? tagRe.lastIndex : html.length;
  }

  if (cursor < html.length) out += html.slice(cursor);
  return out;
}

function stripNonVisual(html) {
  const noComments = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|template|svg|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, "\n");
  return stripHiddenElements(noComments);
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

  // Preserve <pre> and inline <code> with per-invocation random sentinel tokens so webpage text
  // (e.g. literal `@@TOKEN_0@@`) can never collide, and restore <pre> AFTER whitespace normalization
  // so code indentation and ASCII tables stay intact.
  const nonce = randomBytes(6).toString("hex");
  const preTokens = [];
  const inlineTokens = [];
  const stashPre = (value) => {
    const idx = preTokens.push(value) - 1;
    return `\u0000PRE_${nonce}_${idx}\u0000`;
  };
  const stashInline = (value) => {
    const idx = inlineTokens.push(value) - 1;
    return `\u0000CODE_${nonce}_${idx}\u0000`;
  };

  region = region.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
    const stripped = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ""))
      .replace(/\r\n/g, "\n")
      .replace(/^\n+|\n+$/g, "");
    return `\n\n${stashPre(`\`\`\`\n${stripped}\n\`\`\``)}\n\n`;
  });

  region = region.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
    const text = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).trim();
    return text ? stashInline(`\`${text}\``) : "";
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

  const inlineRe = new RegExp(`\\u0000CODE_${nonce}_(\\d+)\\u0000`, "g");
  const preRe = new RegExp(`\\u0000PRE_${nonce}_(\\d+)\\u0000`, "g");

  // Restore inline code tokens before prose whitespace cleanup
  region = region.replace(inlineRe, (_, idx) => inlineTokens[Number(idx)] ?? "");

  region = region
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // Restore <pre> fenced blocks AFTER whitespace normalization so indentation stays intact
  region = region.replace(preRe, (_, idx) => preTokens[Number(idx)] ?? "");

  return region;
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
