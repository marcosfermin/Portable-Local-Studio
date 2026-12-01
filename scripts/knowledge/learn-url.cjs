// Turns a URL into learnable text: web pages directly, documents (PDF, Word, Excel,
// PowerPoint, EPUB, OpenDocument…) through the same extraction the chat uses.
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const MIME_EXT = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/epub+zip": "epub",
  "application/vnd.oasis.opendocument.text": "odt",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
  "application/vnd.oasis.opendocument.presentation": "odp",
  "application/rtf": "rtf",
  "text/rtf": "rtf",
};
const UNLEARNABLE = new Set(["binary", "image-info", "media", "image"]);

function looksLikeHtml(buffer) {
  const head = buffer.subarray(0, 2048).toString("utf8").trimStart().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html") || /<(head|body|title)[\s>]/.test(head);
}

async function learnableFromUrl(rawUrl, deps = {}) {
  const content = deps.content || require("../search/content.js");
  const { ingestPath } = deps.ingest || require("../cli/ingest.cjs");
  let url;
  try {
    url = new URL(String(rawUrl || "").trim());
  } catch (_) {
    throw Object.assign(new Error("That isn't a valid URL."), { status: 400 });
  }
  if (!["http:", "https:"].includes(url.protocol)) throw Object.assign(new Error("Only http and https links can be learned."), { status: 400 });

  const res = await content.fetchResource(url.toString());
  const type = res.contentType.split(";")[0].trim();

  if (type.includes("html") || ((!type || type === "application/octet-stream") && looksLikeHtml(res.buffer))) {
    const { title, text } = content.stripHtml(res.buffer.toString("utf8"));
    return { url: res.url, title: title || res.url, text, format: "html" };
  }
  if (type.startsWith("text/") && type !== "text/rtf" || type === "application/json" || type.endsWith("+json") || type.endsWith("/xml")) {
    return { url: res.url, title: res.filename || res.url, text: res.buffer.toString("utf8"), format: "text" };
  }

  // Documents: save to a temporary file and run the normal file extraction on it.
  let name = path.basename(res.filename || "download").replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "download";
  if (!/\.[a-z0-9]{2,5}$/i.test(name) && MIME_EXT[type]) name = `${name}.${MIME_EXT[type]}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-learn-"));
  const file = path.join(dir, name);
  try {
    fs.writeFileSync(file, res.buffer);
    const doc = await ingestPath(file);
    if (UNLEARNABLE.has(doc.kind)) {
      throw Object.assign(new Error(`This link is a ${type || "binary"} file with no text to learn from.`), { status: 415 });
    }
    return { url: res.url, title: name, text: doc.content, format: doc.kind };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { learnableFromUrl };
