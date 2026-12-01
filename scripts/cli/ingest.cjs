// Turns a file on disk into chat input for the CLI: the Node counterpart of
// app/frontend/src/utils/fileIngest.js. Images become vision input; everything else
// becomes text. Unknown binary files are described instead of rejected.
"use strict";

const fs = require("fs");
const path = require("path");
const { createRequire } = require("module");
const { pathToFileURL } = require("url");

const ROOT = path.resolve(__dirname, "..", "..");
const frontendRequire = createRequire(path.join(ROOT, "app", "frontend", "package.json"));

const MAX_ATTACHMENT_CHARS = 200000;

const TEXT_EXTENSIONS = new Set([
  "txt", "text", "md", "markdown", "mdx", "rst", "adoc", "org", "tex", "bib", "log", "csv", "tsv", "psv",
  "json", "jsonl", "ndjson", "json5", "geojson", "xml", "xsd", "xsl", "svg", "html", "htm", "xhtml", "css", "scss", "sass", "less",
  "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "vue", "svelte", "astro",
  "py", "pyi", "rb", "php", "pl", "pm", "lua", "r", "jl", "dart", "swift", "kt", "kts", "scala", "groovy", "gradle",
  "java", "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "m", "mm", "cs", "fs", "vb", "go", "rs", "zig", "nim", "hs", "ml", "ex", "exs", "erl", "clj", "lisp", "el", "scm",
  "sh", "bash", "zsh", "fish", "ps1", "psm1", "bat", "cmd", "asm", "s",
  "sql", "graphql", "gql", "proto", "prisma", "tf", "hcl", "nix",
  "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "properties",
  "srt", "vtt", "ass", "sub", "eml", "ics", "vcf", "patch", "diff", "lock",
]);
const IMAGE_MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", jfif: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp" };
const MEDIA_EXT = /^(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba|webm|mp4|m4v|mov|mkv|avi|wma|aiff?|caf|3gp)$/;

const extOf = (name) => {
  const base = path.basename(String(name || "")).toLowerCase();
  return base.includes(".") ? base.slice(base.lastIndexOf(".") + 1) : base;
};

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / (1024 ** idx)).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function clip(text) {
  const value = String(text || "");
  if (value.length <= MAX_ATTACHMENT_CHARS) return { text: value, truncated: false };
  return {
    text: `${value.slice(0, MAX_ATTACHMENT_CHARS)}\n\n[... truncated: showing the first ${MAX_ATTACHMENT_CHARS.toLocaleString()} of ${value.length.toLocaleString()} characters ...]`,
    truncated: true,
  };
}

function doc(name, size, content, kind) {
  const { text, truncated } = clip(content);
  return { type: "document", kind, name, size, content: text, truncated };
}

// ── Text detection ───────────────────────────────────────────────────────────
function decodeIfText(bytes) {
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    try { return new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes); } catch (_) { return null; }
  }
  let sample = bytes.subarray(0, 65536);
  if (sample.includes(0)) return null;
  if (sample.length < bytes.length) sample = trimPartialUtf8(sample);
  try { new TextDecoder("utf-8", { fatal: true }).decode(sample); } catch (_) { return null; }
  return new TextDecoder("utf-8").decode(bytes);
}

function trimPartialUtf8(bytes) {
  let end = bytes.length;
  for (let i = 1; i <= 3 && end - i >= 0; i += 1) {
    const b = bytes[end - i];
    if ((b & 0xc0) === 0x80) continue;
    const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
    if (need > i) end -= i;
    break;
  }
  return bytes.subarray(0, end);
}

function extractPrintableStrings(bytes, limitChars = 20000) {
  const out = [];
  let run = "";
  let total = 0;
  for (let i = 0; i < bytes.length && total < limitChars; i += 1) {
    const b = bytes[i];
    if (b >= 0x20 && b < 0x7f) run += String.fromCharCode(b);
    else {
      if (run.length >= 6) { out.push(run); total += run.length + 1; }
      run = "";
    }
  }
  if (run.length >= 6 && total < limitChars) out.push(run);
  return out.join("\n");
}

function describeBinary(name, stats, bytes, note = "") {
  const strings = bytes ? extractPrintableStrings(bytes) : "";
  return [
    `File name: ${name}`,
    `Type: .${extOf(name)}`,
    `Size: ${formatBytes(stats.size)} (${stats.size.toLocaleString()} bytes)`,
    `Last modified: ${stats.mtime.toISOString()}`,
    note,
    strings ? `\nReadable strings found in the file:\n${strings}` : "\nNo readable text was found in this file.",
  ].filter(Boolean).join("\n");
}

// ── XML text extraction (no DOM in Node) ─────────────────────────────────────
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
const textOfTags = (xml, tag) => {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g");
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push(decodeEntities(m[1].replace(/<[^>]+>/g, "")));
  return out;
};
const blocks = (xml, tag) => {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${tag}>)`, "g");
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push({ inner: m[1] || "", open: m[0].slice(0, m[0].indexOf(">") + 1) });
  return out;
};
const attr = (openTag, name) => {
  const m = openTag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decodeEntities(m[1]) : null;
};
const naturalSort = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const csvCell = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));

function docxToText(entries, strFromU8) {
  const parts = ["word/document.xml", ...Object.keys(entries).filter((n) => /^word\/(header|footer|footnotes|endnotes)\d*\.xml$/.test(n)).sort(naturalSort)];
  const sections = [];
  for (const part of parts) {
    if (!entries[part]) continue;
    const xml = strFromU8(entries[part]);
    // Walk each paragraph's runs in order: text, tabs and line breaks
    const paragraphs = blocks(xml, "w:p").map(({ inner }) => {
      let line = "";
      const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>/g;
      let m;
      while ((m = re.exec(inner))) {
        if (m[1] !== undefined) line += decodeEntities(m[1]);
        else if (m[0].startsWith("<w:tab")) line += "\t";
        else line += "\n";
      }
      return line;
    });
    const text = paragraphs.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text) sections.push(part === "word/document.xml" ? text : `[${part.replace(/^word\/|\.xml$/g, "")}]\n${text}`);
  }
  return sections.join("\n\n");
}

function colIndex(ref) {
  let n = 0;
  for (const ch of String(ref || "").replace(/[^A-Z]/gi, "").toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, n - 1);
}

function xlsxToText(entries, strFromU8) {
  const shared = entries["xl/sharedStrings.xml"]
    ? blocks(strFromU8(entries["xl/sharedStrings.xml"]), "si").map(({ inner }) => textOfTags(inner, "t").join(""))
    : [];
  const names = entries["xl/workbook.xml"]
    ? blocks(strFromU8(entries["xl/workbook.xml"]), "sheet").map(({ open }) => attr(open, "name"))
    : [];
  const sheets = Object.keys(entries).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort(naturalSort);
  return sheets.map((file, index) => {
    const rows = blocks(strFromU8(entries[file]), "row").map(({ inner }) => {
      const cells = [];
      for (const { inner: cInner, open } of blocks(inner, "c")) {
        const type = attr(open, "t");
        const ref = attr(open, "r");
        const v = textOfTags(cInner, "v")[0] ?? "";
        let value = v;
        if (type === "s") value = shared[Number(v)] ?? "";
        else if (type === "inlineStr") value = textOfTags(cInner, "t").join("");
        else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
        cells[ref ? colIndex(ref) : cells.length] = value;
      }
      return Array.from(cells, (v) => csvCell(v ?? "")).join(",");
    }).filter((line) => line.replace(/,/g, "").trim());
    return `[Sheet: ${names[index] || `Sheet${index + 1}`}]\n${rows.join("\n")}`;
  }).join("\n\n");
}

function pptxToText(entries, strFromU8) {
  const slides = Object.keys(entries).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(naturalSort);
  return slides.map((file, index) => {
    const paragraphs = blocks(strFromU8(entries[file]), "a:p").map(({ inner }) => textOfTags(inner, "a:t").join("")).filter(Boolean);
    const notesFile = `ppt/notesSlides/notesSlide${file.match(/(\d+)\.xml$/)[1]}.xml`;
    const notes = entries[notesFile] ? textOfTags(strFromU8(entries[notesFile]), "a:t").join(" ").trim() : "";
    return `[Slide ${index + 1}]\n${paragraphs.join("\n")}${notes ? `\n(Notes: ${notes})` : ""}`;
  }).join("\n\n");
}

function odfToText(entries, strFromU8) {
  if (!entries["content.xml"]) return "";
  const xml = strFromU8(entries["content.xml"]);
  if (/<office:spreadsheet/.test(xml)) {
    const lines = [];
    for (const { inner, open } of blocks(xml, "table:table")) {
      lines.push(`[Sheet: ${attr(open, "table:name") || "Sheet"}]`);
      for (const row of blocks(inner, "table:table-row")) {
        const cells = blocks(row.inner, "table:table-cell").map((c) => csvCell(textOfTags(c.inner, "text:p").join("\n")));
        const line = cells.join(",").replace(/,+$/, "");
        if (line.trim()) lines.push(line);
      }
      lines.push("");
    }
    return lines.join("\n").trim();
  }
  const out = [];
  const re = /<text:(h|p)(?:\s[^>]*)?>([\s\S]*?)<\/text:\1>/g;
  let m;
  while ((m = re.exec(xml))) {
    const text = decodeEntities(m[2].replace(/<text:tab\/>/g, "\t").replace(/<text:line-break\/>/g, "\n").replace(/<[^>]+>/g, "")).trim();
    if (text) out.push(m[1] === "h" ? `## ${text}` : text);
  }
  return out.join("\n");
}

function htmlToText(html) {
  return decodeEntities(String(html)
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, ""))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function epubToText(entries, strFromU8) {
  const container = entries["META-INF/container.xml"] ? strFromU8(entries["META-INF/container.xml"]) : "";
  const opfPath = (container.match(/full-path="([^"]+)"/) || [])[1];
  let order = [];
  if (opfPath && entries[opfPath]) {
    const opf = strFromU8(entries[opfPath]);
    const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
    const manifest = {};
    for (const { open } of blocks(opf, "item")) manifest[attr(open, "id")] = base + decodeURIComponent(attr(open, "href") || "");
    order = blocks(opf, "itemref").map(({ open }) => manifest[attr(open, "idref")]).filter((p) => p && entries[p]);
  }
  if (!order.length) order = Object.keys(entries).filter((n) => /\.x?html?$/i.test(n)).sort(naturalSort);
  return order.map((p) => htmlToText(strFromU8(entries[p]))).filter(Boolean).join("\n\n");
}

function zipArchiveToText(entries, archiveName) {
  const names = Object.keys(entries).filter((n) => !n.endsWith("/") && !n.startsWith("__MACOSX/"));
  const listing = names.map((n) => `- ${n} (${formatBytes(entries[n].length)})`).join("\n");
  const included = [];
  let budget = MAX_ATTACHMENT_CHARS;
  for (const n of names.sort(naturalSort)) {
    if (budget <= 0) break;
    if (entries[n].length > 2 * 1024 * 1024) continue;
    const text = decodeIfText(entries[n]);
    if (text == null || !text.trim()) continue;
    const chunk = text.slice(0, Math.min(budget, 40000));
    included.push(`[${archiveName} › ${n}]\n${chunk}${chunk.length < text.length ? "\n[... truncated ...]" : ""}`);
    budget -= chunk.length;
  }
  return `Archive contents (${names.length} files):\n${listing}${included.length ? `\n\n${included.join("\n\n")}` : ""}`;
}

function rtfToText(rtf) {
  return rtf
    .replace(/\\par[d]? ?/g, "\n")
    .replace(/\\'([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, code) => String.fromCharCode((Number(code) + 65536) % 65536))
    .replace(/\{\\\*[^{}]*\}/g, "")
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/[{}]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function notebookToText(json) {
  try {
    const nb = JSON.parse(json);
    return (nb.cells || []).map((cell, i) => `[Cell ${i + 1}: ${cell.cell_type}]\n${Array.isArray(cell.source) ? cell.source.join("") : String(cell.source || "")}`).join("\n\n");
  } catch (_) {
    return json;
  }
}

async function extractPdfText(bytes) {
  let pdfjs;
  try {
    pdfjs = await import(pathToFileURL(frontendRequire.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href);
  } catch (_) {
    throw new Error("PDF support needs the app's frontend packages. Run the studio launcher once so they are installed.");
  }
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const text = content.items.map((item) => (item.str || "") + (item.hasEOL ? "\n" : " ")).join("").trim();
    if (text) pages.push(`[Page ${n}]\n${text}`);
  }
  await pdf.destroy();
  return pages.join("\n\n");
}

function loadFflate() {
  try {
    return frontendRequire("fflate");
  } catch (_) {
    return null;
  }
}

/**
 * @param {string} filePath
 * @param {{ supportsVision?: boolean, transcribe?: (filePath) => Promise<string|null> }} options
 */
async function ingestPath(filePath, { supportsVision = false, transcribe } = {}) {
  const stats = fs.statSync(filePath);
  if (stats.isDirectory()) throw new Error(`${filePath} is a folder. Attach the files inside it instead.`);
  const name = path.basename(filePath);
  const ext = extOf(name);

  if (IMAGE_MIME[ext]) {
    if (supportsVision) {
      const bytes = fs.readFileSync(filePath);
      return { type: "image", kind: "image", name, size: stats.size, dataUrl: `data:${IMAGE_MIME[ext]};base64,${bytes.toString("base64")}` };
    }
    return doc(name, stats.size, describeBinary(name, stats, null,
      "Note: this is an image, but the loaded model has no vision support, so only its details are shared. Load a vision model (with an mmproj file) to let the model see it."), "image-info");
  }

  if (MEDIA_EXT.test(ext)) {
    if (transcribe) {
      try {
        const transcript = await transcribe(filePath);
        if (transcript) return doc(name, stats.size, `Transcript of ${name}:\n${transcript}`, "transcript");
      } catch (err) {
        return doc(name, stats.size, describeBinary(name, stats, null, `Note: transcription failed (${err.message || err}).`), "media");
      }
    }
    return doc(name, stats.size, describeBinary(name, stats, null, "Note: this is an audio/video file. Install a speech model to have it transcribed."), "media");
  }

  const bytes = new Uint8Array(fs.readFileSync(filePath));

  if (ext === "pdf" || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) {
    const text = await extractPdfText(bytes);
    return doc(name, stats.size, text.trim() ? text : describeBinary(name, stats, null,
      "Note: this PDF has no extractable text (it may be scanned)."), "pdf");
  }

  if (bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)) {
    const fflate = loadFflate();
    if (!fflate) return doc(name, stats.size, describeBinary(name, stats, bytes, "Note: ZIP-based files need the app's frontend packages to be unpacked."), "binary");
    let entries;
    try {
      entries = fflate.unzipSync(bytes);
    } catch (err) {
      return doc(name, stats.size, describeBinary(name, stats, bytes, `Note: could not unpack this archive (${err.message || err}).`), "binary");
    }
    const { strFromU8 } = fflate;
    const mimetype = entries.mimetype ? strFromU8(entries.mimetype).trim() : "";
    let text;
    let kind = "archive";
    if (entries["word/document.xml"]) { text = docxToText(entries, strFromU8); kind = "docx"; }
    else if (entries["xl/workbook.xml"]) { text = xlsxToText(entries, strFromU8); kind = "xlsx"; }
    else if (entries["ppt/presentation.xml"]) { text = pptxToText(entries, strFromU8); kind = "pptx"; }
    else if (mimetype === "application/epub+zip") { text = epubToText(entries, strFromU8); kind = "epub"; }
    else if (mimetype.startsWith("application/vnd.oasis.opendocument")) { text = odfToText(entries, strFromU8); kind = "odf"; }
    else text = zipArchiveToText(entries, name);
    return doc(name, stats.size, text.trim() ? text : describeBinary(name, stats, null, "Note: no text was found inside this document."), kind);
  }

  const text = decodeIfText(bytes);
  if (text != null) {
    if (ext === "rtf" || text.startsWith("{\\rtf")) return doc(name, stats.size, rtfToText(text), "rtf");
    if (ext === "ipynb") return doc(name, stats.size, notebookToText(text), "notebook");
    return doc(name, stats.size, text, "text");
  }
  if (TEXT_EXTENSIONS.has(ext) && !bytes.subarray(0, 65536).includes(0)) {
    return doc(name, stats.size, new TextDecoder("windows-1252").decode(bytes), "text");
  }
  return doc(name, stats.size, describeBinary(name, stats, bytes), "binary");
}

module.exports = { ingestPath, formatBytes, decodeIfText, MAX_ATTACHMENT_CHARS };
