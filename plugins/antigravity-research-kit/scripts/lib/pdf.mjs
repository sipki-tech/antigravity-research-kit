// Zero-dependency PDF text & metadata extractor (pure Node.js + node:zlib).
// Supports standard text PDFs (uncompressed and FlateDecode streams, ToUnicode CMaps,
// WinAnsi/PDFDocEncoding, UTF-16BE). Encrypted or image-only PDFs fail honestly without fabrication.
import { inflateRawSync, inflateSync } from "node:zlib";

const MAX_STREAMS = 400;

const WINANSI_HIGH = {
  0x80: "\u20AC", 0x82: "\u201A", 0x83: "\u0192", 0x84: "\u201E", 0x85: "\u2026",
  0x86: "\u2020", 0x87: "\u2021", 0x88: "\u02C6", 0x89: "\u2030", 0x8A: "\u0160",
  0x8B: "\u2039", 0x8C: "\u0152", 0x8E: "\u017D", 0x91: "\u2018", 0x92: "\u2019",
  0x93: "\u201C", 0x94: "\u201D", 0x95: "\u2022", 0x96: "\u2013", 0x97: "\u2014",
  0x98: "\u02DC", 0x99: "\u2122", 0x9A: "\u0161", 0x9B: "\u203A", 0x9C: "\u0153",
  0x9E: "\u017E", 0x9F: "\u0178",
};

function decodeLatinBytes(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b >= 0x80 && b <= 0x9f && WINANSI_HIGH[b]) {
      out += WINANSI_HIGH[b];
    } else if (b === 0x09 || b === 0x0a || b === 0x0d || b >= 0x20) {
      out += String.fromCharCode(b);
    }
  }
  return out;
}

function unescapePdfLiteralToBytes(raw) {
  const bytes = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      bytes.push(raw.charCodeAt(i) & 0xff);
      continue;
    }
    i++;
    if (i >= raw.length) break;
    const esc = raw[i];
    if (esc === "\r") {
      if (raw[i + 1] === "\n") i++;
      continue;
    }
    if (esc === "\n") continue;
    if (esc === "n") bytes.push(0x0a);
    else if (esc === "r") bytes.push(0x0d);
    else if (esc === "t") bytes.push(0x09);
    else if (esc === "b") bytes.push(0x08);
    else if (esc === "f") bytes.push(0x0c);
    else if (esc >= "0" && esc <= "7") {
      let oct = esc;
      for (let k = 0; k < 2 && i + 1 < raw.length && raw[i + 1] >= "0" && raw[i + 1] <= "7"; k++) {
        i++;
        oct += raw[i];
      }
      bytes.push(parseInt(oct, 8) & 0xff);
    } else {
      bytes.push(esc.charCodeAt(0) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

function hexToBytes(hex) {
  const cleaned = hex.replace(/\s+/g, "");
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function decodeUtf16BeHex(hex) {
  const cleaned = hex.replace(/\s+/g, "");
  if (cleaned.length % 4 === 0 && cleaned.length >= 4) {
    let out = "";
    for (let i = 0; i < cleaned.length; i += 4) {
      const code = parseInt(cleaned.slice(i, i + 4), 16);
      if (Number.isFinite(code) && code > 0) out += String.fromCharCode(code);
    }
    return out;
  }
  return decodeLatinBytes(hexToBytes(cleaned));
}

function parsePdfDate(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/^(?:D:)?(\d{4})(\d{2})?(\d{2})?/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2] || "01");
  const day = Number(m[3] || "01");
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function extractPdfInfoMetadata(latinText) {
  const meta = { title: null, author: null, publishedAt: null };
  const readField = (key) => {
    const litRe = new RegExp(`/${key}\\s*\\(((?:\\\\.|[^\\\\()])*)\\)`);
    const lit = latinText.match(litRe);
    if (lit) {
      const val = decodeLatinBytes(unescapePdfLiteralToBytes(lit[1])).replace(/\s+/g, " ").trim();
      if (val) return val;
    }
    const hexRe = new RegExp(`/${key}\\s*<([0-9A-Fa-f\\s]+)>`);
    const hex = latinText.match(hexRe);
    if (hex) {
      const val = decodeLatinBytes(hexToBytes(hex[1])).replace(/\s+/g, " ").trim();
      if (val) return val;
    }
    return null;
  };

  meta.title = readField("Title");
  meta.author = readField("Author");
  const created = readField("CreationDate") || readField("ModDate");
  if (created) meta.publishedAt = parsePdfDate(created);
  return meta;
}

function parseToUnicodeCMap(cmapText) {
  const map = new Map();
  let maxKeyHexLen = 2;

  for (const m of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of m[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const src = pair[1].toUpperCase();
      maxKeyHexLen = Math.max(maxKeyHexLen, src.length);
      map.set(src, decodeUtf16BeHex(pair[2]));
    }
  }

  for (const m of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = m[1];
    // Range with array destination: <start> <end> [<u1> <u2> ...]
    for (const arr of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([^\]]+)\]/g)) {
      const start = parseInt(arr[1], 16);
      const end = parseInt(arr[2], 16);
      const width = arr[1].length;
      maxKeyHexLen = Math.max(maxKeyHexLen, width);
      const dsts = [...arr[3].matchAll(/<([0-9A-Fa-f]+)>/g)].map((d) => decodeUtf16BeHex(d[1]));
      const span = Math.min(end - start + 1, dsts.length, 4096);
      for (let i = 0; i < span; i++) {
        const key = (start + i).toString(16).toUpperCase().padStart(width, "0");
        map.set(key, dsts[i]);
      }
    }
    // Range with incremental destination: <start> <end> <dstStart>
    for (const rng of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const start = parseInt(rng[1], 16);
      const end = parseInt(rng[2], 16);
      const width = rng[1].length;
      maxKeyHexLen = Math.max(maxKeyHexLen, width);
      const dstBase = parseInt(rng[3], 16);
      const dstWidth = rng[3].length;
      const span = Math.min(end - start + 1, 4096);
      for (let i = 0; i < span; i++) {
        const key = (start + i).toString(16).toUpperCase().padStart(width, "0");
        const dstHex = (dstBase + i).toString(16).toUpperCase().padStart(dstWidth, "0");
        map.set(key, decodeUtf16BeHex(dstHex));
      }
    }
  }

  return map.size > 0 ? { map, keyHexLen: maxKeyHexLen } : null;
}

function decodeBytesWithCMap(bytes, cmap) {
  if (!cmap || cmap.map.size === 0) return decodeLatinBytes(bytes);
  const step = Math.max(1, Math.floor(cmap.keyHexLen / 2));
  let out = "";
  let matched = 0;
  let total = 0;

  for (let i = 0; i < bytes.length; ) {
    let found = null;
    if (step >= 2 && i + 1 < bytes.length) {
      const k2 = ((bytes[i] << 8) | bytes[i + 1]).toString(16).toUpperCase().padStart(4, "0");
      if (cmap.map.has(k2)) {
        found = cmap.map.get(k2);
        i += 2;
      }
    }
    if (found === null) {
      const k1 = bytes[i].toString(16).toUpperCase().padStart(2, "0");
      if (cmap.map.has(k1)) {
        found = cmap.map.get(k1);
      } else if (bytes[i] >= 0x20 && bytes[i] <= 0x7e) {
        found = String.fromCharCode(bytes[i]);
      } else {
        found = WINANSI_HIGH[bytes[i]] || "";
      }
      i += 1;
    } else {
      matched++;
    }
    total++;
    out += found;
  }

  if (total > 0 && matched === 0 && step >= 2) {
    return decodeLatinBytes(bytes);
  }
  return out;
}

function inflateSafe(slice, maxOutputLength) {
  try {
    return inflateSync(slice, { maxOutputLength });
  } catch {
    try {
      return inflateRawSync(slice, { maxOutputLength });
    } catch {
      return null;
    }
  }
}

function extractTextFromContentStream(streamText, fontCmaps, fallbackCmap) {
  const chunks = [];
  let activeCmap = fallbackCmap;

  // Scan BT ... ET text object blocks
  const btRe = /\bBT\b([\s\S]*?)\bET\b/g;
  let bt;
  while ((bt = btRe.exec(streamText)) !== null) {
    const block = bt[1];
    const parts = [];
    let i = 0;
    const len = block.length;

    while (i < len) {
      const ch = block[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      // PDF comment inside stream
      if (ch === "%") {
        const nl = block.indexOf("\n", i);
        i = nl === -1 ? len : nl + 1;
        continue;
      }
      // Font selection: /F1 12 Tf
      if (ch === "/") {
        const nameMatch = block.slice(i).match(/^\/([A-Za-z0-9_+.-]+)\s+[-+]?\d*\.?\d+\s+Tf\b/);
        if (nameMatch) {
          const fname = nameMatch[1];
          activeCmap = fontCmaps.get(fname) || fallbackCmap;
          i += nameMatch[0].length;
          continue;
        }
        i++;
        while (i < len && !/[\s()<>\[\]{}/%]/.test(block[i])) i++;
        continue;
      }
      // Literal string (...) followed by Tj / ' / "
      if (ch === "(") {
        let j = i + 1;
        let depth = 1;
        while (j < len && depth > 0) {
          if (block[j] === "\\") {
            j += 2;
            continue;
          }
          if (block[j] === "(") depth++;
          else if (block[j] === ")") depth--;
          j++;
        }
        const inner = block.slice(i + 1, Math.max(i + 1, j - 1));
        const after = block.slice(j).match(/^\s*(Tj|'|"|TJ)\b/);
        if (after) {
          const bytes = unescapePdfLiteralToBytes(inner);
          const decoded = decodeBytesWithCMap(bytes, activeCmap);
          if (after[1] === "'" || after[1] === '"') parts.push("\n");
          parts.push(decoded);
          i = j + after[0].length;
          continue;
        }
        i = j;
        continue;
      }
      // Hex string <...> followed by Tj / ' / "
      if (ch === "<" && block[i + 1] !== "<") {
        const close = block.indexOf(">", i + 1);
        if (close === -1) break;
        const hex = block.slice(i + 1, close);
        const after = block.slice(close + 1).match(/^\s*(Tj|'|")\b/);
        if (after) {
          const bytes = hexToBytes(hex);
          const decoded = decodeBytesWithCMap(bytes, activeCmap);
          if (after[1] === "'" || after[1] === '"') parts.push("\n");
          parts.push(decoded);
          i = close + 1 + after[0].length;
          continue;
        }
        i = close + 1;
        continue;
      }
      // Array [...] TJ
      if (ch === "[") {
        let j = i + 1;
        let arrParts = [];
        while (j < len && block[j] !== "]") {
          const c = block[j];
          if (/\s/.test(c)) {
            j++;
            continue;
          }
          if (c === "(") {
            let k = j + 1;
            let depth = 1;
            while (k < len && depth > 0) {
              if (block[k] === "\\") {
                k += 2;
                continue;
              }
              if (block[k] === "(") depth++;
              else if (block[k] === ")") depth--;
              k++;
            }
            const inner = block.slice(j + 1, Math.max(j + 1, k - 1));
            arrParts.push(decodeBytesWithCMap(unescapePdfLiteralToBytes(inner), activeCmap));
            j = k;
            continue;
          }
          if (c === "<") {
            const close = block.indexOf(">", j + 1);
            if (close === -1) break;
            arrParts.push(decodeBytesWithCMap(hexToBytes(block.slice(j + 1, close)), activeCmap));
            j = close + 1;
            continue;
          }
          const numMatch = block.slice(j).match(/^[-+]?\d*\.?\d+/);
          if (numMatch) {
            const kerning = Number(numMatch[0]);
            if (Number.isFinite(kerning) && kerning <= -120) {
              arrParts.push(" ");
            }
            j += numMatch[0].length;
            continue;
          }
          j++;
        }
        if (j < len && block[j] === "]") j++;
        const after = block.slice(j).match(/^\s*TJ\b/);
        if (after) {
          parts.push(arrParts.join(""));
          i = j + after[0].length;
          continue;
        }
        i = j;
        continue;
      }
      // Line-break operators: T*, Td, TD, Tm
      const moveMatch = block.slice(i).match(/^(?:[-+]?\d*\.?\d+\s+){1,6}(?:Td|TD|Tm)\b|^T\*/);
      if (moveMatch) {
        if (moveMatch[0] === "T*") {
          parts.push("\n");
        } else {
          const nums = moveMatch[0].match(/[-+]?\d*\.?\d+/g) || [];
          const dy = Number(nums[nums.length - 1] || 0);
          if (Math.abs(dy) >= 2) parts.push("\n");
          else parts.push(" ");
        }
        i += moveMatch[0].length;
        continue;
      }
      i++;
    }

    const joined = parts.join("").trim();
    if (joined) chunks.push(joined);
  }

  return chunks.join("\n");
}

function cleanPdfText(raw) {
  return String(raw || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractPdfDocument(
  buffer,
  { maxChars = 12000, maxDecompressedBytes = 10_000_000 } = {},
) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || "");
  const headerSlice = buf.subarray(0, 1024).toString("latin1");
  if (!headerSlice.includes("%PDF-")) {
    return {
      ok: false,
      title: null,
      publishedAt: null,
      modifiedAt: null,
      author: null,
      blocked: false,
      reason: "pdf_invalid_header",
      truncated: false,
      totalChars: 0,
      text: "",
    };
  }

  const latin = buf.toString("latin1");
  const meta = extractPdfInfoMetadata(latin);

  if (/\/Encrypt\s+(?:\d+\s+\d+\s+R|<<)/.test(latin)) {
    return {
      ok: false,
      title: meta.title,
      publishedAt: meta.publishedAt,
      modifiedAt: null,
      author: meta.author,
      blocked: true,
      reason: "pdf_encrypted",
      truncated: false,
      totalChars: 0,
      text: "",
    };
  }

  // Build object map: objNum -> { dict, streamText, isCMap }
  const objStreamByNum = new Map();
  const fontObjToUnicodeNum = new Map();
  const fontNameToObjNum = new Map();
  const contentStreams = [];
  let totalDecompressed = 0;
  let streamCount = 0;

  // Map font names (/F1 12 0 R) across page resource dicts
  for (const fm of latin.matchAll(/\/(F[A-Za-z0-9_+.-]*|TT\d+|C\d+_\d+|T1_\d+)\s+(\d+)\s+\d+\s+R/g)) {
    if (!fontNameToObjNum.has(fm[1])) {
      fontNameToObjNum.set(fm[1], Number(fm[2]));
    }
  }

  const objRe = /(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj\b/g;
  let objMatch;
  while ((objMatch = objRe.exec(latin)) !== null && streamCount < MAX_STREAMS) {
    const objNum = Number(objMatch[1]);
    const body = objMatch[2];
    const objStart = objMatch.index + objMatch[0].indexOf(body);

    const toUni = body.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
    if (toUni) {
      fontObjToUnicodeNum.set(objNum, Number(toUni[1]));
    }

    const streamIdx = body.indexOf("stream");
    if (streamIdx === -1) continue;
    const endStreamIdx = body.lastIndexOf("endstream");
    if (endStreamIdx === -1 || endStreamIdx <= streamIdx) continue;

    const dictPart = body.slice(0, streamIdx);
    // Skip binary images/embedded fonts
    if (/\/Subtype\s*\/(?:Image|Type1C|CIDFontType0C|OpenType)\b/.test(dictPart)) continue;
    if (/\/Filter\s*(?:\[[^\]]*)?\/(?:DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)\b/.test(dictPart)) {
      continue;
    }

    let dataStart = streamIdx + 6;
    if (body[dataStart] === "\r" && body[dataStart + 1] === "\n") dataStart += 2;
    else if (body[dataStart] === "\n" || body[dataStart] === "\r") dataStart += 1;

    let dataEnd = endStreamIdx;
    while (dataEnd > dataStart && (body[dataEnd - 1] === "\n" || body[dataEnd - 1] === "\r")) {
      dataEnd--;
    }

    const rawSlice = buf.subarray(objStart + dataStart, objStart + dataEnd);
    if (rawSlice.length === 0) continue;

    streamCount++;
    let decodedBuf = rawSlice;
    const isFlate = /\/Filter\s*(?:\[[^\]]*)?\/FlateDecode\b/.test(dictPart);
    if (isFlate) {
      const budget = maxDecompressedBytes - totalDecompressed;
      if (budget <= 0) break;
      const inflated = inflateSafe(rawSlice, budget);
      if (!inflated) continue;
      totalDecompressed += inflated.length;
      decodedBuf = inflated;
    } else if (/\/Filter\s*\//.test(dictPart)) {
      // Unsupported stream compression filter
      continue;
    }

    const text = decodedBuf.toString("latin1");
    objStreamByNum.set(objNum, text);
    if (text.includes("begincmap") || text.includes("beginbfchar") || text.includes("beginbfrange")) {
      continue;
    }
    if (text.includes("BT") && text.includes("ET")) {
      contentStreams.push(text);
    }
  }

  // Parse all ToUnicode CMaps and bind them to font names
  const cmapByObjNum = new Map();
  let fallbackCmap = null;
  for (const [objNum, text] of objStreamByNum.entries()) {
    if (text.includes("beginbfchar") || text.includes("beginbfrange")) {
      const parsed = parseToUnicodeCMap(text);
      if (parsed) {
        cmapByObjNum.set(objNum, parsed);
        if (!fallbackCmap) fallbackCmap = parsed;
      }
    }
  }

  const fontCmaps = new Map();
  for (const [fontName, fontObjNum] of fontNameToObjNum.entries()) {
    const uniObj = fontObjToUnicodeNum.get(fontObjNum);
    if (uniObj && cmapByObjNum.has(uniObj)) {
      fontCmaps.set(fontName, cmapByObjNum.get(uniObj));
    }
  }

  const extractedParts = [];
  let charAccum = 0;
  for (const streamText of contentStreams) {
    const part = extractTextFromContentStream(streamText, fontCmaps, fallbackCmap);
    if (part) {
      extractedParts.push(part);
      charAccum += part.length;
      if (charAccum > maxChars * 3) break;
    }
  }

  const cleaned = cleanPdfText(extractedParts.join("\n\n"));
  const meaningful = cleaned.replace(/[\s\p{P}\p{S}]+/gu, "");
  if (meaningful.length < 20) {
    return {
      ok: false,
      title: meta.title,
      publishedAt: meta.publishedAt,
      modifiedAt: null,
      author: meta.author,
      blocked: false,
      reason: "pdf_no_extractable_text",
      truncated: false,
      totalChars: cleaned.length,
      text: "",
    };
  }

  const totalChars = cleaned.length;
  const truncated = totalChars > maxChars;
  const text = truncated
    ? `${cleaned.slice(0, maxChars)}\n\n[truncated: total ${totalChars} chars]`
    : cleaned;

  return {
    ok: true,
    title: meta.title,
    publishedAt: meta.publishedAt,
    modifiedAt: null,
    author: meta.author,
    blocked: false,
    reason: null,
    truncated,
    totalChars,
    text,
  };
}
