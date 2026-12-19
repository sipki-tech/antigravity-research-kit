// SSRF guard (full IPv4 + 128-bit IPv6), URL normalization, and Google grounding redirect detection.
import { lookup as defaultLookup } from "node:dns/promises";
import { isIP } from "node:net";

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
]);

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
]);

const BLOCKED_SUFFIXES = [
  ".localhost",
  ".local",
  ".localdomain",
  ".internal",
  ".home.arpa",
];

function ipv4ToInt(ip) {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function twoHextetsToIpv4(hi, lo) {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isPrivateIpv4(ip) {
  const n = ipv4ToInt(ip);
  if (n === null) return true;
  const first = (n >>> 24) & 0xff;
  const second = (n >>> 16) & 0xff;
  const third = (n >>> 8) & 0xff;
  if (first === 0) return true; // 0.0.0.0/8
  if (first === 10) return true; // 10.0.0.0/8
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 CGNAT
  if (first === 127) return true; // 127.0.0.0/8 loopback
  if (first === 169 && second === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12
  if (first === 192 && second === 0 && third === 0) return true; // 192.0.0.0/24
  if (first === 192 && second === 0 && third === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (first === 192 && second === 88 && third === 99) return true; // 192.88.99.0/24 6to4 relay anycast (RFC 7526)
  if (first === 192 && second === 168) return true; // 192.168.0.0/16
  if (first === 198 && (second === 18 || second === 19)) return true; // 198.18.0.0/15
  if (first === 198 && second === 51 && third === 100) return true; // TEST-NET-2
  if (first === 203 && second === 0 && third === 113) return true; // TEST-NET-3
  if (first >= 224) return true; // multicast & reserved (224.0.0.0/4 + 240.0.0.0/4)
  return false;
}

// Expands any valid IPv6 string (including :: compression and embedded dotted IPv4) to eight 16-bit ints.
export function expandIpv6(rawIp) {
  let ip = String(rawIp || "").trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (!ip) return null;

  // Replace trailing dotted IPv4 (e.g., ::ffff:127.0.0.1 or ::127.0.0.1) with two hex groups
  const v4Tail = ip.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Tail) {
    const n = ipv4ToInt(v4Tail[2]);
    if (n === null) return null;
    const hi = ((n >>> 16) & 0xffff).toString(16);
    const lo = (n & 0xffff).toString(16);
    ip = `${v4Tail[1]}${hi}:${lo}`;
  }

  const halves = ip.split("::");
  if (halves.length > 2) return null;

  const parseGroups = (part) => {
    if (!part) return [];
    const tokens = part.split(":");
    const nums = [];
    for (const tok of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
      nums.push(parseInt(tok, 16));
    }
    return nums;
  };

  if (halves.length === 1) {
    const groups = parseGroups(halves[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseGroups(halves[0]);
  const right = parseGroups(halves[1]);
  if (!left || !right || left.length + right.length >= 8) return null;
  const missing = 8 - left.length - right.length;
  return [...left, ...new Array(missing).fill(0), ...right];
}

export function isPrivateIpv6(rawIp) {
  const g = expandIpv6(rawIp);
  if (!g) return true;

  // ::/96 — includes :: (unspecified), ::1 (loopback), and deprecated IPv4-compatible (::7f00:1)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    return true;
  }
  // ::ffff:0:0/96 — IPv4-mapped IPv6
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    return isPrivateIpv4(twoHextetsToIpv4(g[6], g[7]));
  }
  // ::ffff:0:0:0/96 — IPv4-translated IPv6 (RFC 2765)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) {
    return isPrivateIpv4(twoHextetsToIpv4(g[6], g[7]));
  }
  // 64:ff9b::/96 (NAT64 well-known) and 64:ff9b:1::/48 (NAT64 local-use)
  if (g[0] === 0x0064 && g[1] === 0xff9b) {
    if (g[2] === 0x0001) return true;
    if (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return isPrivateIpv4(twoHextetsToIpv4(g[6], g[7]));
    }
  }
  // 100::/64 — discard-only prefix (RFC 6666)
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  // 2001::/32 (Teredo), 2001:2::/48 (benchmarking), 2001:10::/28 & 2001:20::/28 (ORCHID), 2001:db8::/32 (doc)
  if (g[0] === 0x2001) {
    if (g[1] === 0x0000 || g[1] === 0x0db8) return true;
    if (g[1] === 0x0002 && g[2] === 0x0000) return true;
    if ((g[1] & 0xfff0) === 0x0010 || (g[1] & 0xfff0) === 0x0020) return true;
  }
  // 2002::/16 — 6to4 (embeds IPv4 in g[1], g[2])
  if (g[0] === 0x2002) {
    return isPrivateIpv4(twoHextetsToIpv4(g[1], g[2]));
  }
  // 3fff::/20 — documentation (RFC 9637)
  if (g[0] === 0x3fff && g[1] < 0x1000) return true;
  // fc00::/7 — unique local addresses
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 — link-local; fec0::/10 — deprecated site-local
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 — multicast
  if ((g[0] & 0xff00) === 0xff00) return true;

  return false;
}

export function isPrivateIp(rawIp) {
  const clean = String(rawIp || "").trim().replace(/^\[|\]$/g, "").split("%")[0];
  const family = isIP(clean);
  if (family === 4) return isPrivateIpv4(clean);
  if (family === 6) return isPrivateIpv6(clean);
  return true;
}

export function isBlockedHostname(hostname) {
  const h = String(hostname || "").trim().toLowerCase().replace(/\.+$/, "");
  if (!h) return true;
  if (BLOCKED_HOSTNAMES.has(h)) return true;
  for (const suffix of BLOCKED_SUFFIXES) {
    if (h.endsWith(suffix)) return true;
  }
  return false;
}

export async function assertSafeUrl(rawUrl, { lookupImpl = defaultLookup } = {}) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Blocked protocol "${url.protocol}" (only http/https allowed)`);
  }
  if (url.username || url.password) {
    throw new Error("Blocked URL containing embedded credentials");
  }

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isBlockedHostname(host)) {
    throw new Error(`Blocked local/internal host: ${host}`);
  }

  const ipFamily = isIP(host);
  if (ipFamily) {
    if (isPrivateIp(host)) {
      throw new Error(`Blocked private/reserved IP: ${host}`);
    }
    return { url, hostname: host, addresses: [host] };
  }

  let records;
  try {
    records = await lookupImpl(host, { all: true });
  } catch (err) {
    throw new Error(`DNS lookup failed for ${host}: ${err.message}`);
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`DNS lookup returned no addresses for ${host}`);
  }

  const addresses = [];
  for (const rec of records) {
    const addr = typeof rec === "string" ? rec : rec?.address;
    if (!addr || isPrivateIp(addr)) {
      throw new Error(`Blocked host ${host} resolving to private/reserved IP (${addr})`);
    }
    addresses.push(addr);
  }
  return { url, hostname: host, addresses };
}

export function isGroundingRedirect(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (
      u.hostname.toLowerCase() === "vertexaisearch.cloud.google.com" &&
      u.pathname.startsWith("/grounding-api-redirect")
    );
  } catch {
    return false;
  }
}

export function isSafeCanonicalCandidate(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (isGroundingRedirect(rawUrl)) return false;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isBlockedHostname(host)) return false;
  if (isIP(host) && isPrivateIp(host)) return false;
  return true;
}

const GOOGLE_LOCALE_HOSTS = new Set([
  "docs.cloud.google.com",
  "cloud.google.com",
  "developers.google.com",
  "support.google.com",
  "firebase.google.com",
  "ai.google.dev",
]);

export function normalizeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase();
    if ((u.protocol === "http:" && u.port === "80") || (u.protocol === "https:" && u.port === "443")) {
      u.port = "";
    }
    const keys = [...u.searchParams.keys()];
    for (const k of keys) {
      const lower = k.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
        u.searchParams.delete(k);
      } else if (lower === "hl" && GOOGLE_LOCALE_HOSTS.has(u.hostname)) {
        u.searchParams.delete(k);
      }
    }
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch {
    return String(rawUrl || "").trim();
  }
}
