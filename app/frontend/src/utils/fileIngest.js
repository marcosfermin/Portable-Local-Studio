// Turns any file the user attaches into something a local chat model can use.
// Images become vision inputs; everything else becomes text: documents are parsed,
// audio/video is transcribed when a speech model is available, and files with no
// readable text are described (type, size, and any embedded strings) so nothing is refused.
import { unzipSync, strFromU8 } from "fflate";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { convertAudioFileTo16kWav } from "./audio";
import { getSpeechStatus, listSpeechModels, transcribeSpeech, formatBytes } from "../services/api";

// Keeps one attachment from overflowing a local model's context window.
export const MAX_ATTACHMENT_CHARS = 200000;

const TEXT_EXTENSIONS = new Set([
  "txt", "text", "md", "markdown", "mdx", "rst", "adoc", "org", "tex", "bib", "log", "csv", "tsv", "psv",
  "json", "jsonl", "ndjson", "json5", "geojson", "xml", "xsd", "xsl", "svg", "html", "htm", "xhtml", "css", "scss", "sass", "less",
  "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "vue", "svelte", "astro",
  "py", "pyi", "ipynb", "rb", "php", "pl", "pm", "lua", "r", "jl", "dart", "swift", "kt", "kts", "scala", "groovy", "gradle",
  "java", "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "m", "mm", "cs", "fs", "vb", "go", "rs", "zig", "nim", "hs", "ml", "ex", "exs", "erl", "clj", "lisp", "el", "scm",
  "sh", "bash", "zsh", "fish", "ps1", "psm1", "bat", "cmd", "asm", "s",
  "sql", "graphql", "gql", "proto", "prisma", "tf", "hcl", "nix",
  "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "properties", "editorconfig", "gitignore", "gitattributes", "dockerfile", "makefile", "cmake",
  "srt", "vtt", "ass", "sub", "eml", "ics", "vcf", "patch", "diff", "lock",
]);

const BROWSER_IMAGE = /^image\/(png|jpe?g|webp|gif|bmp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon)$/i;
const IMAGE_EXT = /\.(png|jpe?g|jfif|webp|gif|bmp|avif|ico|svg)$/i;

const extOf = (name) => {
  const base = String(name || "").toLowerCase().split(/[\\/]/).pop();
  if (!base.includes(".")) return base; // "Makefile", "Dockerfile"
  return base.slice(base.lastIndexOf(".") + 1);
};

const newId = () => Math.random().toString(36).slice(2, 10);

function clip(text) {
  const value = String(text || "");
  if (value.length <= MAX_ATTACHMENT_CHARS) return { text: value, truncated: false };
  return {
    text: `${value.slice(0, MAX_ATTACHMENT_CHARS)}\n\n[... truncated: showing the first ${MAX_ATTACHMENT_CHARS.toLocaleString()} of ${value.length.toLocaleString()} characters ...]`,
    truncated: true,
  };
}

function documentAttachment(file, content, kind) {
  const { text, truncated } = clip(content);
  return { id: newId(), file, type: "document", kind, name: file.name, size: file.size, content: text, truncated };
}

// ── Text detection ───────────────────────────────────────────────────────────
// A file is text if its first 64 KB has no NUL bytes and decodes as UTF-8 (or UTF-16 with a BOM).
function decodeIfText(bytes) {
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    try { return new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes); } catch (_) { return null; }
  }
  const sample = bytes.subarray(0, 65536);
  if (sample.includes(0)) return null;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(sample.length < bytes.length ? trimPartialUtf8(sample) : sample);
  } catch (_) {
    return null;
  }
  return new TextDecoder("utf-8").decode(bytes);
}

// The 64 KB sample can end mid-character; drop the incomplete tail before strict decoding.
function trimPartialUtf8(bytes) {
  let end = bytes.length;
  for (let i = 1; i <= 3 && end - i >= 0; i += 1) {
    const b = bytes[end - i];
    if ((b & 0xc0) === 0x80) continue; // continuation byte
    const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
    if (need > i) end -= i;
    break;
  }
  return bytes.subarray(0, end);
}

// Like the Unix `strings` tool: printable runs of 6+ characters from a binary file.
function extractPrintableStrings(bytes, limitChars = 20000) {
  const out = [];
  let run = "";
  let total = 0;
  for (let i = 0; i < bytes.length && total < limitChars; i += 1) {
    const b = bytes[i];
    if (b >= 0x20 && b < 0x7f) {
      run += String.fromCharCode(b);
    } else {
      if (run.length >= 6) { out.push(run); total += run.length + 1; }
      run = "";
    }
  }
  if (run.length >= 6 && total < limitChars) out.push(run);
  return out.join("\n");
}

// ── XML helpers for Office / OpenDocument / EPUB ────────────────────────────
const parseXml = (text, type = "application/xml") => new DOMParser().parseFromString(text, type);

const byLocalName = (root, name) => Array.from(root.getElementsByTagName("*")).filter((el) => el.localName === name);

function zipText(entries, name) {
  const data = entries[name];
  return data ? strFromU8(data) : "";
}

function naturalSort(a, b) {
  return a.localeCompare(b, undefined, { numeric: true });
}

function docxToText(entries) {
  const parts = ["word/document.xml", ...Object.keys(entries).filter((n) => /^word\/(header|footer|footnotes|endnotes)\d*\.xml$/.test(n)).sort(naturalSort)];
  const sections = [];
  for (const part of parts) {
    const xml = zipText(entries, part);
    if (!xml) continue;
    const doc = parseXml(xml);
    const paragraphs = byLocalName(doc, "p").map((p) => {
      let line = "";
      for (const node of p.getElementsByTagName("*")) {
        if (node.localName === "t") line += node.textContent;
        else if (node.localName === "tab") line += "\t";
        else if (node.localName === "br" || node.localName === "cr") line += "\n";
      }
      return line;
    });
    const text = paragraphs.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text) sections.push(part === "word/document.xml" ? text : `[${part.replace(/^word\/|\.xml$/g, "")}]\n${text}`);
  }
  return sections.join("\n\n");
}

function colIndex(ref) {
  const letters = String(ref || "").replace(/[^A-Z]/gi, "").toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, n - 1);
}

function csvCell(value) {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function xlsxToText(entries) {
  const shared = [];
  const sstXml = zipText(entries, "xl/sharedStrings.xml");
  if (sstXml) {
    for (const si of byLocalName(parseXml(sstXml), "si")) {
      shared.push(byLocalName(si, "t").map((t) => t.textContent).join(""));
    }
  }
  // Sheet names in workbook order
  const names = [];
  const wbXml = zipText(entries, "xl/workbook.xml");
  if (wbXml) byLocalName(parseXml(wbXml), "sheet").forEach((s) => names.push(s.getAttribute("name")));

  const sheetFiles = Object.keys(entries).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort(naturalSort);
  return sheetFiles.map((file, index) => {
    const doc = parseXml(zipText(entries, file));
    const rows = byLocalName(doc, "row").map((row) => {
      const cells = [];
      for (const c of byLocalName(row, "c")) {
        const type = c.getAttribute("t");
        const v = byLocalName(c, "v")[0]?.textContent ?? "";
        let value = v;
        if (type === "s") value = shared[Number(v)] ?? "";
        else if (type === "inlineStr") value = byLocalName(c, "t").map((t) => t.textContent).join("");
        else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
        const ref = c.getAttribute("r");
        cells[ref ? colIndex(ref) : cells.length] = value;
      }
      return Array.from(cells, (v) => csvCell(v ?? "")).join(",");
    }).filter((line) => line.replace(/,/g, "").trim());
    return `[Sheet: ${names[index] || `Sheet${index + 1}`}]\n${rows.join("\n")}`;
  }).join("\n\n");
}

function pptxToText(entries) {
  const slides = Object.keys(entries).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(naturalSort);
  return slides.map((file, index) => {
    const doc = parseXml(zipText(entries, file));
    const paragraphs = byLocalName(doc, "p").map((p) => byLocalName(p, "t").map((t) => t.textContent).join("")).filter(Boolean);
    const notesFile = `ppt/notesSlides/notesSlide${file.match(/(\d+)\.xml$/)[1]}.xml`;
    let notes = "";
    if (entries[notesFile]) {
      notes = byLocalName(parseXml(zipText(entries, notesFile)), "t").map((t) => t.textContent).join(" ").trim();
    }
    return `[Slide ${index + 1}]\n${paragraphs.join("\n")}${notes ? `\n(Notes: ${notes})` : ""}`;
  }).join("\n\n");
}

function odfToText(entries) {
  const xml = zipText(entries, "content.xml");
  if (!xml) return "";
  const doc = parseXml(xml);
  const lines = [];
  // Spreadsheets: rows of cells. Text/presentations: paragraphs and headings.
  const rows = byLocalName(doc, "table-row");
  if (rows.length && byLocalName(doc, "spreadsheet").length) {
    for (const table of byLocalName(doc, "table")) {
      lines.push(`[Sheet: ${table.getAttribute("table:name") || "Sheet"}]`);
      for (const row of byLocalName(table, "table-row")) {
        const cells = byLocalName(row, "table-cell").map((cell) => csvCell(byLocalName(cell, "p").map((p) => p.textContent).join("\n")));
        const line = cells.join(",").replace(/,+$/, "");
        if (line.trim()) lines.push(line);
      }
      lines.push("");
    }
    return lines.join("\n").trim();
  }
  for (const el of doc.getElementsByTagName("*")) {
    if (el.localName === "h" || (el.localName === "p" && el.parentNode?.localName !== "p")) {
      const text = el.textContent.trim();
      if (text) lines.push(el.localName === "h" ? `## ${text}` : text);
    }
  }
  return lines.join("\n");
}

function htmlToText(html) {
  const doc = parseXml(html, "text/html");
  doc.querySelectorAll("script,style,noscript").forEach((el) => el.remove());
  return (doc.body?.innerText || doc.body?.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
}

function epubToText(entries) {
  const container = zipText(entries, "META-INF/container.xml");
  const opfPath = container ? byLocalName(parseXml(container), "rootfile")[0]?.getAttribute("full-path") : null;
  let order = [];
  if (opfPath && entries[opfPath]) {
    const opf = parseXml(zipText(entries, opfPath));
    const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
    const manifest = {};
    byLocalName(opf, "item").forEach((item) => { manifest[item.getAttribute("id")] = base + decodeURIComponent(item.getAttribute("href") || ""); });
    order = byLocalName(opf, "itemref").map((ref) => manifest[ref.getAttribute("idref")]).filter((p) => p && entries[p]);
  }
  if (!order.length) order = Object.keys(entries).filter((n) => /\.(x?html?)$/i.test(n)).sort(naturalSort);
  return order.map((p) => htmlToText(zipText(entries, p))).filter(Boolean).join("\n\n");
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
    return (nb.cells || []).map((cell, i) => {
      const src = Array.isArray(cell.source) ? cell.source.join("") : String(cell.source || "");
      return `[Cell ${i + 1}: ${cell.cell_type}]\n${src}`;
    }).join("\n\n");
  } catch (_) {
    return json;
  }
}

async function extractPdfText(file) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const text = textContent.items.map((item) => (item.str || "") + (item.hasEOL ? "\n" : " ")).join("").trim();
    if (text) pages.push(`[Page ${pageNumber}]\n${text}`);
  }
  await pdf.destroy();
  return pages.join("\n\n");
}

// ── Images ───────────────────────────────────────────────────────────────────
function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

// Downscales for the vision projector and re-encodes as JPEG, so any format the browser
// can decode (GIF, BMP, AVIF, SVG, ICO...) reaches the model in a form llama.cpp accepts.
async function optimizeImageForVision(file, maxSide = 1024, quality = 0.92) {
  const originalDataUrl = await readAsDataUrl(file);
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onerror = () => reject(new Error(`Could not decode ${file.name}`));
    el.onload = () => resolve(el);
    el.src = originalDataUrl;
  });
  const naturalW = img.naturalWidth || img.width || 1024;
  const naturalH = img.naturalHeight || img.height || 1024;
  const scale = Math.min(1, maxSide / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; // transparent PNG/SVG areas would otherwise turn black in JPEG
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return {
    previewDataUrl: originalDataUrl,
    sendDataUrl: canvas.toDataURL("image/jpeg", quality),
    originalWidth: naturalW,
    originalHeight: naturalH,
    width,
    height,
  };
}

// ── Audio / video ────────────────────────────────────────────────────────────
async function transcribeMedia(file, signal) {
  const status = await getSpeechStatus();
  let model = status?.settings?.model;
  if (!model) {
    const models = await listSpeechModels().catch(() => []);
    model = models.find((m) => m.installed !== false)?.filename || models[0]?.filename;
  }
  if (!model) return null;
  const wav = await convertAudioFileTo16kWav(file);
  const result = await transcribeSpeech(wav, { model, filename: file.name, save: false, signal });
  return String(result?.text || "").trim();
}

function describeBinary(file, bytes, note = "") {
  const strings = bytes ? extractPrintableStrings(bytes) : "";
  return [
    `File name: ${file.name}`,
    `Type: ${file.type || "unknown"} (.${extOf(file.name)})`,
    `Size: ${formatBytes(file.size)} (${file.size.toLocaleString()} bytes)`,
    file.lastModified ? `Last modified: ${new Date(file.lastModified).toISOString()}` : "",
    note,
    strings ? `\nReadable strings found in the file:\n${strings}` : "\nNo readable text was found in this file.",
  ].filter(Boolean).join("\n");
}

const isImageFile = (file) => BROWSER_IMAGE.test(file.type) || IMAGE_EXT.test(file.name);
const isMediaFile = (file) => /^(audio|video)\//.test(file.type) ||
  /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba|webm|mp4|m4v|mov|mkv|avi|wma|aiff?|caf|3gp)$/i.test(file.name);

/**
 * Converts any File into a chat attachment.
 * Resolves to { type: "image", ... } or { type: "document", kind, content, ... }.
 * Never rejects for an unknown type: unreadable files are described instead.
 */
export async function ingestFile(file, { supportsVision = false, onStatus = () => {}, signal } = {}) {
  const ext = extOf(file.name);

  if (isImageFile(file) && ext !== "svg") {
    if (supportsVision) {
      const image = await optimizeImageForVision(file);
      return {
        id: newId(), file, type: "image", kind: "image", name: file.name, size: file.size,
        dataUrl: image.previewDataUrl, sendDataUrl: image.sendDataUrl,
        width: image.width, height: image.height, originalWidth: image.originalWidth, originalHeight: image.originalHeight,
      };
    }
    return documentAttachment(file, describeBinary(file, null,
      "Note: this is an image, but the loaded model has no vision support, so only its details are shared. Load a vision model (with an mmproj file) to let the model see it."), "image-info");
  }

  if (ext === "pdf" || file.type === "application/pdf") {
    onStatus("Reading PDF…");
    const text = await extractPdfText(file);
    if (text.trim()) return documentAttachment(file, text, "pdf");
    return documentAttachment(file, describeBinary(file, null,
      "Note: this PDF has no extractable text (it may be scanned). Export pages as images and attach them to a vision model to read it."), "pdf");
  }

  if (isMediaFile(file)) {
    onStatus("Transcribing…");
    try {
      const transcript = await transcribeMedia(file, signal);
      if (transcript) return documentAttachment(file, `Transcript of ${file.name}:\n${transcript}`, "transcript");
      return documentAttachment(file, describeBinary(file, null,
        "Note: this is an audio/video file. Download a speech model in Models to have it transcribed automatically."), "media");
    } catch (err) {
      return documentAttachment(file, describeBinary(file, null, `Note: transcription failed (${err.message || err}).`), "media");
    }
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);

  if (isZip) {
    onStatus("Unpacking…");
    let entries;
    try {
      entries = unzipSync(bytes);
    } catch (err) {
      return documentAttachment(file, describeBinary(file, bytes, `Note: could not unpack this archive (${err.message || err}).`), "binary");
    }
    const mimetype = entries.mimetype ? strFromU8(entries.mimetype).trim() : "";
    let text = "";
    let kind = "archive";
    if (entries["word/document.xml"]) { text = docxToText(entries); kind = "docx"; }
    else if (entries["xl/workbook.xml"]) { text = xlsxToText(entries); kind = "xlsx"; }
    else if (entries["ppt/presentation.xml"]) { text = pptxToText(entries); kind = "pptx"; }
    else if (mimetype === "application/epub+zip") { text = epubToText(entries); kind = "epub"; }
    else if (mimetype.startsWith("application/vnd.oasis.opendocument")) { text = odfToText(entries); kind = "odf"; }
    else { text = zipArchiveToText(entries, file.name); }
    return documentAttachment(file, text.trim() ? text : describeBinary(file, null, "Note: no text was found inside this document."), kind);
  }

  const text = decodeIfText(bytes);
  if (text != null) {
    if (ext === "rtf" || text.startsWith("{\\rtf")) return documentAttachment(file, rtfToText(text), "rtf");
    if (ext === "ipynb") return documentAttachment(file, notebookToText(text), "notebook");
    if (["html", "htm", "xhtml"].includes(ext)) return documentAttachment(file, text, "html");
    return documentAttachment(file, text, "text");
  }

  // Legacy encodings (Windows-1252 etc.) for files that are clearly named as text
  if (TEXT_EXTENSIONS.has(ext) && !bytes.subarray(0, 65536).includes(0)) {
    return documentAttachment(file, new TextDecoder("windows-1252").decode(bytes), "text");
  }

  return documentAttachment(file, describeBinary(file, bytes), "binary");
}
