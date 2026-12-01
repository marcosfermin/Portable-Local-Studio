#!/usr/bin/env node
// Portable AI Studio command-line interface.
// Talks to the running studio server (the same API the web UI uses), so models,
// settings and outputs are shared with the browser. Run `studio help` for usage.
"use strict";

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { pathToFileURL } = require("url");
const { spawnSync } = require("child_process");
const { ingestPath, formatBytes } = require("./ingest.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const VERSION = "1.0.0";

// ── Output helpers ───────────────────────────────────────────────────────────
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const dim = paint("2");
const bold = paint("1");
const red = paint("31");
const green = paint("32");
const yellow = paint("33");
const cyan = paint("36");

const out = (...a) => process.stdout.write(a.join(" ") + "\n");
const info = (...a) => process.stderr.write(dim(a.join(" ")) + "\n");
const warn = (...a) => process.stderr.write(yellow(a.join(" ")) + "\n");

class CliError extends Error {}
const fail = (message) => { throw new CliError(message); };

// ── Argument parsing ─────────────────────────────────────────────────────────
// Flags: --name value, --name=value, boolean --flag / --no-flag, short -f/-o/-m.
const SHORT = { f: "file", o: "output", m: "model", s: "system", h: "help", l: "language", v: "voice" };
const BOOLEAN = new Set(["help", "web", "think", "json", "translate", "play", "no-save", "show-thinking", "raw", "version", "cpu", "no-knowledge"]);
const REPEATABLE = new Set(["file"]);

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") { positional.push(...argv.slice(i + 1)); break; }
    let name = null;
    let value;
    if (arg.startsWith("--")) {
      [name, value] = arg.slice(2).split(/=(.*)/s, 2);
    } else if (/^-[a-zA-Z]$/.test(arg)) {
      name = SHORT[arg[1]];
      if (!name) fail(`Unknown option ${arg}. Run \`studio help\`.`);
    } else {
      positional.push(arg);
      continue;
    }
    if (BOOLEAN.has(name)) {
      flags[name] = value === undefined ? true : !/^(0|false|no)$/i.test(value);
      continue;
    }
    if (value === undefined) {
      if (i + 1 >= argv.length) fail(`--${name} needs a value.`);
      value = argv[++i];
    }
    if (REPEATABLE.has(name)) (flags[name] = flags[name] || []).push(value);
    else flags[name] = value;
  }
  return { positional, flags };
}

const num = (v, name) => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`--${name} must be a number.`);
  return n;
};

// ── HTTP client ──────────────────────────────────────────────────────────────
const BASE_URL = (process.env.STUDIO_URL || `http://127.0.0.1:${process.env.PORT || process.env.FRONTEND_PORT || 1420}`).replace(/\/$/, "");

async function request(pathname, { method = "GET", body, headers = {}, raw = false, signal } = {}) {
  let res;
  const isJsonBody = body !== undefined && !(body instanceof Uint8Array) && !Buffer.isBuffer(body);
  try {
    res = await fetch(`${BASE_URL}${pathname}`, {
      method,
      headers: { ...(isJsonBody ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body === undefined ? undefined : isJsonBody ? JSON.stringify(body) : body,
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    fail(`Can't reach the studio at ${BASE_URL}. Start it first with ./mac.sh, ./linux.sh or windows.bat (or set STUDIO_URL).`);
  }
  if (raw) return res;
  const text = await res.text();
  let data;
  try { data = JSON.parse(text || "{}"); } catch (_) { fail(`The studio returned an unexpected response from ${pathname} (HTTP ${res.status}).`); }
  if (!res.ok || data.ok === false) {
    if (data.error === "Unknown API endpoint") fail("The running studio is older than this CLI. Restart it so it loads the latest server.");
    fail(data.error || `Request to ${pathname} failed (HTTP ${res.status}).`);
  }
  return data;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Model helpers ────────────────────────────────────────────────────────────
const KINDS = ["text", "image", "speech", "tts"];

async function listModels(kind) {
  if (kind === "text") return (await request("/api/llm/models")).models || [];
  if (kind === "image") return (await request("/api/models")).models || [];
  if (kind === "speech") return (await request("/api/speech/models")).models || [];
  if (kind === "tts") return (await request("/api/tts/models")).models || [];
  fail(`Unknown model kind "${kind}". Use one of: ${KINDS.join(", ")}.`);
}

const modelName = (m) => m.filename || m.id || m.name || "";
// Catalog entries that aren't downloaded carry installed: false; vision projectors aren't loadable on their own
const isLoadable = (m) => m.installed !== false && !m.isProjector;

async function installedModels(kind) {
  return (await listModels(kind)).filter(isLoadable);
}

// Accepts an exact filename, or a unique case-insensitive fragment of one
async function resolveModel(kind, query) {
  const models = await installedModels(kind);
  const names = models.map(modelName).filter(Boolean);
  if (!query) fail(`Name a ${kind} model. Installed: ${names.join(", ") || "none (download one with `studio download`)"}`);
  const exact = names.find((n) => n === query);
  if (exact) return exact;
  const q = query.toLowerCase();
  const matches = names.filter((n) => n.toLowerCase().includes(q));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) fail(`"${query}" matches several ${kind} models:\n  ${matches.join("\n  ")}`);
  fail(`No installed ${kind} model matches "${query}". Installed: ${names.join(", ") || "none"}`);
}

async function loadModel(kind, query, flags = {}) {
  const model = await resolveModel(kind, query);
  info(`Loading ${kind} model ${model}…`);
  if (kind === "text") {
    const result = await request("/api/llm/start", {
      method: "POST",
      body: {
        model,
        contextSize: num(flags.ctx ?? flags["context-size"], "ctx") ?? 0,
        gpuLayers: num(flags["gpu-layers"], "gpu-layers") ?? -1,
        threads: num(flags.threads, "threads"),
        enableThinking: flags.think === true,
      },
    });
    const s = result.settings || {};
    out(green(`Loaded ${model}`) + dim(` (context ${s.contextSize || "auto"} tokens${s.supportsVision ? ", vision" : ""}${s.supportsThinking ? ", thinking" : ""})`));
    return result;
  }
  if (kind === "image") {
    await request("/api/restart-backend", {
      method: "POST",
      body: {
        model,
        steps: num(flags.steps, "steps") || 20,
        cfgScale: num(flags.cfg, "cfg") || 7,
        sampler: flags.sampler || "euler_a",
        threads: num(flags.threads, "threads") || 8,
        use_gpu: flags.cpu !== true,
        backend_type: flags.backend || "auto",
        width: num(flags.width, "width") || 512,
        height: num(flags.height, "height") || 512,
      },
    });
    for (let i = 0; i < 600; i += 1) {
      const status = await request("/api/backend-status");
      if (status.ready) { out(green(`Loaded ${model}`)); return status; }
      if (status.error && !status.running) fail(status.error);
      await sleep(1000);
    }
    fail("The image model is taking too long to load. Check the studio's terminal for errors.");
  }
  if (kind === "speech") {
    const result = await request("/api/speech/start", { method: "POST", body: { model, language: flags.language || "auto", threads: num(flags.threads, "threads") } });
    out(green(`Loaded ${model}`));
    return result;
  }
  if (kind === "tts") {
    const result = await request("/api/tts/start", { method: "POST", body: { model, voice: flags.voice, speed: num(flags.speed, "speed") } });
    out(green(`Loaded ${model}`));
    return result;
  }
  fail(`Unknown model kind "${kind}".`);
}

async function unloadModel(kind) {
  const routes = { text: "/api/llm/stop", image: "/api/stop-backend", speech: "/api/speech/stop", tts: "/api/tts/stop" };
  const targets = kind === "all" ? KINDS : [kind];
  for (const k of targets) {
    if (!routes[k]) fail(`Unknown model kind "${k}". Use one of: ${KINDS.join(", ")}, all.`);
    await request(routes[k], { method: "POST" }).catch((err) => { if (kind !== "all") throw err; });
    out(`Unloaded ${k} model`);
  }
}

async function getLlmStatus() {
  return request("/api/llm/status");
}

async function ensureTextModel(flags) {
  let status = await getLlmStatus();
  if (flags.model && status.settings?.model !== (await resolveModel("text", flags.model))) {
    await loadModel("text", flags.model, flags);
    status = await getLlmStatus();
  }
  if (!status.ready) {
    fail("No text model is loaded. Load one with `studio load text <model>` or pass --model <name>.\nInstalled: "
      + ((await installedModels("text")).map(modelName).join(", ") || "none (download one with `studio download text <url>`)"));
  }
  return status;
}

// ── Audio ────────────────────────────────────────────────────────────────────
// whisper.cpp needs 16 kHz mono 16-bit WAV. Other formats are converted with ffmpeg.
function isWhisperReadyWav(buf) {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return false;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "fmt ") {
      return buf.readUInt16LE(offset + 8) === 1 && buf.readUInt16LE(offset + 10) === 1
        && buf.readUInt32LE(offset + 12) === 16000 && buf.readUInt16LE(offset + 22) === 16;
    }
    offset += 8 + size + (size % 2);
  }
  return false;
}

// Converts any PCM/float WAV (any rate, any channel count) to 16 kHz mono 16-bit without ffmpeg.
// Returns null for WAV encodings it doesn't handle (e.g. ADPCM).
function convertWavTo16k(buf) {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
  let fmt = null;
  let data = null;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ") {
      let format = buf.readUInt16LE(body);
      if (format === 0xfffe && size >= 26) format = buf.readUInt16LE(body + 24); // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    } else if (id === "data") {
      data = buf.subarray(body, Math.min(buf.length, body + size));
    }
    offset = body + size + (size % 2);
  }
  if (!fmt || !data || !fmt.channels || !fmt.rate) return null;
  const { format, channels, rate, bits } = fmt;
  const bytes = bits / 8;
  let read;
  if (format === 1 && bits === 8) read = (o) => (data[o] - 128) / 128;
  else if (format === 1 && bits === 16) read = (o) => data.readInt16LE(o) / 32768;
  else if (format === 1 && bits === 24) read = (o) => data.readIntLE(o, 3) / 8388608;
  else if (format === 1 && bits === 32) read = (o) => data.readInt32LE(o) / 2147483648;
  else if (format === 3 && bits === 32) read = (o) => data.readFloatLE(o);
  else if (format === 3 && bits === 64) read = (o) => data.readDoubleLE(o);
  else return null;
  const frames = Math.floor(data.length / (bytes * channels));
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) sum += read((i * channels + c) * bytes);
    mono[i] = sum / channels;
  }
  const outFrames = Math.max(1, Math.round(frames * 16000 / rate));
  const pcm = Buffer.alloc(44 + outFrames * 2);
  const ratio = rate / 16000;
  for (let i = 0; i < outFrames; i += 1) {
    const src = i * ratio;
    const left = Math.min(frames - 1, Math.floor(src));
    const right = Math.min(frames - 1, left + 1);
    const w = src - left;
    const s = Math.max(-1, Math.min(1, mono[left] * (1 - w) + mono[right] * w));
    pcm.writeInt16LE(Math.round(s < 0 ? s * 32768 : s * 32767), 44 + i * 2);
  }
  pcm.write("RIFF", 0, "ascii"); pcm.writeUInt32LE(36 + outFrames * 2, 4); pcm.write("WAVE", 8, "ascii");
  pcm.write("fmt ", 12, "ascii"); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(16000, 24); pcm.writeUInt32LE(32000, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34);
  pcm.write("data", 36, "ascii"); pcm.writeUInt32LE(outFrames * 2, 40);
  return pcm;
}

function audioTo16kWav(filePath) {
  const buf = fs.readFileSync(filePath);
  if (isWhisperReadyWav(buf)) return buf;
  const converted = convertWavTo16k(buf);
  if (converted) return converted;

  const name = path.basename(filePath);
  const ffmpeg = spawnSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-i", filePath, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav", "-"], {
    maxBuffer: 2 * 1024 * 1024 * 1024,
  });
  if (!ffmpeg.error && ffmpeg.status === 0) return ffmpeg.stdout;
  if (!ffmpeg.error) fail(`ffmpeg could not read ${name}: ${String(ffmpeg.stderr || "").trim()}`);

  // macOS ships afconvert, which reads M4A, MP3, AAC, AIFF, CAF and more
  if (process.platform === "darwin") {
    const tmp = path.join(require("os").tmpdir(), `studio-${process.pid}-${Date.now()}.wav`);
    try {
      const r = spawnSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", filePath, tmp]);
      if (r.status === 0 && fs.existsSync(tmp)) return fs.readFileSync(tmp);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  fail(`${name} needs converting to 16 kHz WAV, which requires ffmpeg. Install ffmpeg (brew install ffmpeg, apt install ffmpeg, or winget install ffmpeg), or use the Transcribe tab in the web UI.`);
}

async function transcribeFile(filePath, flags = {}) {
  const status = await request("/api/speech/status").catch(() => ({}));
  let model = flags.model ? await resolveModel("speech", flags.model) : status.settings?.model;
  if (!model) model = modelName((await installedModels("speech"))[0] || {});
  if (!model) fail("No speech model is installed. Download one with `studio download speech base.en` (or another Whisper model).");
  const wav = audioTo16kWav(filePath);
  const params = new URLSearchParams({ model, filename: path.basename(filePath).replace(/\.[^.]+$/, "") + ".wav" });
  if (flags.language) params.set("language", flags.language);
  if (flags.translate) params.set("translate", "true");
  if (flags.save === false) params.set("save", "false");
  const data = await request(`/api/speech/transcribe?${params}`, { method: "POST", body: wav, headers: { "Content-Type": "audio/wav" } });
  return data.transcription || {};
}

// ── Chat ─────────────────────────────────────────────────────────────────────
let contextFitModule;
async function fitMessages(messages, opts) {
  contextFitModule = contextFitModule || await import(pathToFileURL(path.join(ROOT, "app", "frontend", "src", "utils", "contextFit.js")).href);
  return contextFitModule.fitMessagesToContext(messages, opts);
}

async function ingestForChat(filePath, supportsVision) {
  const resolved = path.resolve(filePath.replace(/^~(?=$|[\\/])/, require("os").homedir()));
  if (!fs.existsSync(resolved)) fail(`File not found: ${filePath}`);
  return ingestPath(resolved, {
    supportsVision,
    transcribe: async (p) => {
      info(`Transcribing ${path.basename(p)}…`);
      return String((await transcribeFile(p, { save: false })).text || "").trim();
    },
  });
}

function describeAttachment(att) {
  const extra = att.type === "image" ? "image" : `${att.kind}, ${att.content.length.toLocaleString()} chars${att.truncated ? ", truncated" : ""}`;
  return `${att.name} ${dim(`(${formatBytes(att.size)} · ${extra})`)}`;
}

// Ctrl-C stops the reply in progress. In interactive mode readline owns Ctrl-C and
// calls this; in one-shot mode a process SIGINT handler does.
let abortCurrentReply = null;

// Streams one assistant reply. Returns the reply text.
async function streamReply(requestMessages, opts, { showThinking, raw }) {
  const controller = new AbortController();
  const onSigint = () => controller.abort();
  abortCurrentReply = onSigint;
  process.once("SIGINT", onSigint);
  const res = await request("/api/llm/chat", {
    method: "POST",
    raw: true,
    signal: controller.signal,
    body: {
      messages: requestMessages,
      stream: true,
      temperature: opts.temperature,
      max_tokens: opts.maxTokens,
      useWeb: opts.web === true,
      useKnowledge: opts.knowledge !== false,
      timeFilter: opts.timeFilter || "any",
    },
  });
  if (!res.ok) {
    let message = `Chat request failed (HTTP ${res.status}).`;
    try { message = (await res.json()).error || message; } catch (_) {}
    process.removeListener("SIGINT", onSigint);
    abortCurrentReply = null;
    fail(message);
  }

  let content = "";
  let inThinking = false;
  let buffer = "";
  let sources = [];
  let knowledge = null;
  const decoder = new TextDecoder();
  const write = (s) => process.stdout.write(s);

  const handleEvent = (eventText) => {
    const data = eventText.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n").trim();
    if (!data) return false;
    if (data === "[DONE]") return true;
    const eventName = (eventText.split(/\r?\n/).find((l) => l.startsWith("event:")) || "").slice(6).trim();
    let parsed;
    try { parsed = JSON.parse(data); } catch (_) { return false; }
    if (parsed.error) fail(typeof parsed.error === "string" ? parsed.error : parsed.error.message || "The model returned an error.");
    if (eventName === "web_sources") { sources = parsed.sources || []; return false; }
    if (eventName === "knowledge") { knowledge = parsed; return false; }
    const delta = parsed.choices?.[0]?.delta || parsed.choices?.[0]?.message || {};
    const reasoning = delta.reasoning_content ?? delta.reasoning ?? delta.thinking ?? "";
    const token = delta.content ?? parsed.content ?? "";
    if (reasoning && showThinking) {
      if (!inThinking) { write(dim("Thinking: ")); inThinking = true; }
      write(dim(reasoning));
    }
    if (token) {
      if (inThinking) { write("\n\n"); inThinking = false; }
      content += token;
      if (raw) write(token);
    }
    return false;
  };

  // Inline <think> blocks are hidden unless --show-thinking; printed incrementally otherwise
  let printed = 0;
  const flushVisible = (final = false) => {
    if (raw) return;
    let visible = content;
    if (!showThinking) {
      visible = visible.replace(/<think>[\s\S]*?<\/think>\s*/g, "");
      const open = visible.indexOf("<think>");
      if (open !== -1) visible = visible.slice(0, open);
    }
    // Hold back a partial "<think" tag at the end until it's complete
    if (!final) {
      const partial = visible.lastIndexOf("<");
      if (partial !== -1 && partial > visible.length - 8 && "<think>".startsWith(visible.slice(partial))) visible = visible.slice(0, partial);
    }
    if (visible.length > printed) { write(visible.slice(printed)); printed = visible.length; }
  };

  try {
    const reader = res.body.getReader();
    let done = false;
    while (!done) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value || new Uint8Array(), { stream: !chunk.done });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || "";
      for (const ev of events) if (handleEvent(ev)) { done = true; break; }
      flushVisible();
      if (chunk.done) break;
    }
    if (buffer.trim()) handleEvent(buffer);
    flushVisible(true);
  } catch (err) {
    if (err.name === "AbortError" || controller.signal.aborted) {
      write(dim("\n[stopped]"));
    } else {
      throw err;
    }
  } finally {
    process.removeListener("SIGINT", onSigint);
    abortCurrentReply = null;
  }
  write("\n");
  if (sources.length) {
    out(dim("\nSources:"));
    sources.forEach((s, i) => out(dim(`  [${i + 1}] ${s.title || ""} ${s.url || ""}`)));
  }
  if (knowledge?.sources?.length) {
    out(dim(`\nFrom your knowledge${knowledge.memories?.length ? ` (+${knowledge.memories.length} memor${knowledge.memories.length === 1 ? "y" : "ies"})` : ""}:`));
    knowledge.sources.forEach((s) => out(dim(`  [${s.label}] ${s.title || ""} ${s.url || ""}`)));
  }
  if (knowledge?.savedMemory) {
    out(dim(`${knowledge.savedMemory.duplicate ? "Already remembered" : "Remembered"}: ${knowledge.savedMemory.text}`));
  }
  return content.replace(/<think>[\s\S]*?<\/think>\s*/g, "").trim();
}

function buildUserMessage(text, attachments) {
  let documentContext = "";
  attachments.filter((a) => a.type === "document").forEach((a) => { documentContext += `\n[Attached File: ${a.name}]\n${a.content}\n`; });
  const images = attachments.filter((a) => a.type === "image");
  const question = text || (images.length ? "Describe what is visible in the image." : "");
  const combined = [question, documentContext].filter(Boolean).join("\n\n").trim();
  const content = images.length
    ? [{ type: "text", text: combined }, ...images.map((img) => ({ type: "image_url", image_url: { url: img.dataUrl } }))]
    : combined;
  return { message: { role: "user", content }, documentContext };
}

async function sendChatTurn(history, text, attachments, state) {
  const { message, documentContext } = buildUserMessage(text, attachments);
  const status = state.status;
  const contextSize = Number(status.settings?.contextSize || 4096);
  const thinking = status.settings?.enableThinking === true;
  const maxTokens = state.maxTokens || (thinking ? 1536 : 1024);
  const system = state.system || "You are a helpful local AI assistant.";
  const fitted = await fitMessages([{ role: "system", content: system }, ...history, message], {
    contextSize,
    // Room for the reply, web results and the memories/notes the studio adds
    reserveTokens: Math.min(maxTokens + (state.web ? 2500 : 0) + (state.knowledge !== false ? Math.min(1200, Math.floor(contextSize * 0.12)) : 0), Math.floor(contextSize / 2)),
    attachmentText: documentContext,
  });
  if (!fitted.fits) fail(`This message is too long for the model's ${contextSize.toLocaleString()}-token context. Shorten it, or reload with a larger context: studio load text <model> --ctx 32768`);
  if (fitted.droppedMessages) info(`(dropped ${fitted.droppedMessages} earlier messages to fit the ${contextSize.toLocaleString()}-token context)`);
  if (fitted.truncatedChars) info(`(cut ${fitted.truncatedChars.toLocaleString()} characters of attached text to fit the ${contextSize.toLocaleString()}-token context)`);
  const reply = await streamReply(fitted.messages, {
    temperature: state.temperature,
    maxTokens: Math.max(64, Math.min(maxTokens, contextSize - fitted.estimatedTokens - 64)),
    web: state.web,
    knowledge: state.knowledge,
  }, { showThinking: state.showThinking, raw: state.raw });
  history.push(message, { role: "assistant", content: reply });
  return reply;
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function cmdChat(positional, flags) {
  const status = await ensureTextModel(flags);
  const supportsVision = Boolean(status.settings?.supportsVision);
  const state = {
    status,
    system: flags.system,
    temperature: num(flags.temperature ?? flags.temp, "temperature"),
    maxTokens: num(flags["max-tokens"], "max-tokens"),
    web: flags.web === true,
    knowledge: flags["no-knowledge"] !== true,
    showThinking: flags["show-thinking"] === true,
    raw: flags.raw === true,
  };

  const attachments = [];
  for (const file of flags.file || []) {
    const att = await ingestForChat(file, supportsVision);
    attachments.push(att);
    info(`Attached ${describeAttachment(att)}`);
  }

  const piped = await readStdin();
  let message = positional.join(" ").trim();
  if (piped.trim()) {
    if (message) attachments.push({ type: "document", kind: "text", name: "stdin", size: Buffer.byteLength(piped), content: piped });
    else message = piped.trim();
  }

  const history = [];
  // One-shot: a message was given, or input was piped
  if (message || attachments.length && !process.stdin.isTTY) {
    await sendChatTurn(history, message, attachments, state);
    if (flags.output) fs.writeFileSync(flags.output, history.at(-1).content + "\n");
    return;
  }
  if (!process.stdin.isTTY) fail("Nothing to send. Pass a message, pipe text in, or run `studio chat` in a terminal for an interactive session.");

  await interactiveChat(history, attachments, state, supportsVision);
}

const CHAT_HELP = `
  /attach <path> [path…]  attach files (any type) to your next message
  /files                  list pending attachments     /detach  remove them
  /web on|off             toggle web search            /think   show/hide reasoning
  /memory on|off          use memories and the knowledge base (on by default)
  /remember <fact>        save a memory                /learn <url|file>  add to the knowledge base
  /system <prompt>        set the system prompt        /clear   start a new conversation
  /model [name]           show or switch the text model
  /save <file>            save the conversation as Markdown
  /exit                   quit (or Ctrl-D)
  Multi-line input: end a line with \\ to continue it. Ctrl-C stops a reply.`;

async function interactiveChat(history, attachments, state, supportsVision) {
  out(bold(`Chatting with ${state.status.settings?.model}`) + dim(`  (context ${state.status.settings?.contextSize || "?"} tokens${supportsVision ? ", vision" : ""}) — /help for commands`));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 200 });
  const ask = (prompt) => new Promise((resolve) => {
    let closed = false;
    const onClose = () => { closed = true; resolve(null); };
    rl.once("close", onClose);
    rl.question(prompt, (answer) => { rl.removeListener("close", onClose); if (!closed) resolve(answer); });
  });
  rl.on("SIGINT", () => {
    if (abortCurrentReply) { abortCurrentReply(); return; }
    rl.write(null, { ctrl: true, name: "u" });
    out(dim("\n(Ctrl-D or /exit to quit)"));
    rl.prompt();
  });

  for (;;) {
    const prompt = `${attachments.length ? dim(`[${attachments.length} file${attachments.length > 1 ? "s" : ""}] `) : ""}${cyan("you › ")}`;
    let line = await ask(prompt);
    if (line === null) break;
    while (line.endsWith("\\")) {
      const more = await ask(dim("    … "));
      if (more === null) break;
      line = `${line.slice(0, -1)}\n${more}`;
    }
    const text = line.trim();
    if (!text) continue;

    if (text.startsWith("/")) {
      const [cmd, ...rest] = text.slice(1).split(/\s+/);
      const arg = text.slice(cmd.length + 1).trim();
      try {
        if (cmd === "exit" || cmd === "quit") break;
        else if (cmd === "help") out(CHAT_HELP);
        else if (cmd === "attach") {
          if (!rest.length) { out("Usage: /attach <path> [path…]"); continue; }
          for (const p of splitPaths(arg)) {
            const att = await ingestForChat(p, supportsVision);
            attachments.push(att);
            out(`Attached ${describeAttachment(att)}`);
          }
        } else if (cmd === "files") out(attachments.length ? attachments.map((a) => `  ${describeAttachment(a)}`).join("\n") : "No pending attachments.");
        else if (cmd === "detach") { attachments.length = 0; out("Attachments removed."); }
        else if (cmd === "web") { state.web = arg ? /^(on|true|1|yes)$/i.test(arg) : !state.web; out(`Web search ${state.web ? "on" : "off"}.`); }
        else if (cmd === "memory" || cmd === "knowledge") { state.knowledge = arg ? /^(on|true|1|yes)$/i.test(arg) : state.knowledge === false; out(`Memory and knowledge ${state.knowledge ? "on" : "off"}.`); }
        else if (cmd === "remember") {
          if (!arg) { out("Usage: /remember <fact>"); continue; }
          const { memory, duplicate } = await request("/api/knowledge/memory", { method: "POST", body: { text: arg } });
          out(`${duplicate ? "Already remembered" : "Remembered"}: ${memory.text}`);
        } else if (cmd === "learn") {
          if (!arg) { out("Usage: /learn <url|file> […]"); continue; }
          for (const item of splitPaths(arg)) await learnOne(item, {});
        }
        else if (cmd === "think") { state.showThinking = !state.showThinking; out(`Reasoning ${state.showThinking ? "shown" : "hidden"}.`); }
        else if (cmd === "system") { state.system = arg || undefined; out(arg ? "System prompt set." : "System prompt reset."); }
        else if (cmd === "clear") { history.length = 0; out("New conversation."); }
        else if (cmd === "model") {
          if (arg) {
            await loadModel("text", arg, {});
            state.status = await getLlmStatus();
            supportsVision = Boolean(state.status.settings?.supportsVision);
          } else out(`${state.status.settings?.model} (context ${state.status.settings?.contextSize} tokens)`);
        } else if (cmd === "save") {
          if (!arg) { out("Usage: /save <file.md>"); continue; }
          const md = history.map((m) => `## ${m.role === "user" ? "You" : "Assistant"}\n\n${typeof m.content === "string" ? m.content : m.content.find((p) => p.type === "text")?.text || ""}`).join("\n\n");
          fs.writeFileSync(arg, md + "\n");
          out(`Saved ${history.length} messages to ${arg}`);
        } else out(`Unknown command /${cmd}. Type /help.`);
      } catch (err) {
        out(red(err.message || String(err)));
      }
      continue;
    }

    try {
      process.stdout.write(green("ai › "));
      await sendChatTurn(history, text, attachments.splice(0), state);
    } catch (err) {
      out(red(err.message || String(err)));
    }
  }
  rl.close();
}

// Splits "/attach a.pdf 'my file.docx'" respecting quotes
function splitPaths(s) {
  const parts = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(s))) parts.push((m[1] ?? m[2] ?? m[3]).replace(/\\ /g, " "));
  return parts;
}

// ── Images ───────────────────────────────────────────────────────────────────
async function cmdImage(positional, flags) {
  const prompt = positional.join(" ").trim() || (await readStdin()).trim();
  if (!prompt) fail("Give a prompt: studio image \"a lighthouse at dusk\"");
  if (flags.model) await loadModel("image", flags.model, flags);
  const status = await request("/api/backend-status");
  if (!status.ready) {
    const installed = (await installedModels("image")).map(modelName);
    fail(`No image model is loaded. Load one with \`studio load image <model>\` or pass --model.\nInstalled: ${installed.join(", ") || "none (download one with `studio download image <url>`)"}`);
  }
  const settings = status.settings || {};
  const width = num(flags.width, "width") || settings.width || 512;
  const height = num(flags.height, "height") || settings.height || 512;
  const seedFlag = num(flags.seed, "seed");
  const seed = seedFlag === undefined || seedFlag === -1 ? Math.floor(Math.random() * 1000000) : seedFlag;
  const base = {
    prompt,
    negative_prompt: flags.negative || "",
    width,
    height,
    steps: num(flags.steps, "steps") || settings.steps || 20,
    cfg_scale: num(flags.cfg, "cfg") || settings.cfgScale || 7,
    seed,
    sampler_name: flags.sampler || settings.sampler || "euler_a",
    batch_size: 1,
  };
  let endpoint = "/sdapi/v1/txt2img";
  let body = base;
  if (flags.init) {
    endpoint = "/sdapi/v1/img2img";
    body = { ...base, init_images: [fs.readFileSync(flags.init).toString("base64")], denoising_strength: num(flags.strength, "strength") ?? 0.7, sample_method: base.sampler_name, n_iter: 1, send_images: true, save_images: false };
  }
  const started = Date.now();
  info(`Generating ${width}×${height}, ${base.steps} steps, seed ${seed}…`);
  const spinner = startSpinner();
  let data;
  try {
    const res = await request(endpoint, { method: "POST", body, raw: true });
    const text = await res.text();
    try { data = JSON.parse(text); } catch (_) { fail(`Image generation failed (HTTP ${res.status}).`); }
    if (!res.ok) fail(data?.detail || data?.error?.message || data?.error || `Image generation failed (HTTP ${res.status}).`);
  } finally {
    spinner();
  }
  const b64 = String(data?.data?.[0]?.b64_json ?? data?.images?.[0] ?? "").replace(/^data:[^;]+;base64,/, "");
  if (!b64) fail("The image backend returned no image.");
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const outputs = [];
  if (flags["no-save"] !== true) {
    const saved = await request("/api/save-output", {
      method: "POST",
      body: { image: `data:image/png;base64,${b64}`, metadata: { prompt, negativePrompt: base.negative_prompt, width, height, steps: base.steps, cfgScale: base.cfg_scale, seed, sampler: base.sampler_name, model: settings.model, duration_sec: Number(seconds), source: "cli" } },
    }).catch((err) => { warn(`Couldn't add it to the gallery: ${err.message}`); return null; });
    if (saved?.output?.image) outputs.push(path.join(ROOT, "app", "outputs", saved.output.image));
  }
  if (flags.output) {
    fs.writeFileSync(flags.output, Buffer.from(b64, "base64"));
    outputs.unshift(path.resolve(flags.output));
  }
  out(green(`Done in ${seconds}s`) + dim(` (seed ${seed})`));
  outputs.forEach((p) => out(p));
}

function startSpinner() {
  if (!process.stderr.isTTY) return () => {};
  const frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
  let i = 0;
  const started = Date.now();
  const timer = setInterval(() => {
    process.stderr.write(`\r${dim(`${frames[i++ % frames.length]} ${((Date.now() - started) / 1000).toFixed(0)}s`)}`);
  }, 120);
  return () => { clearInterval(timer); process.stderr.write("\r\x1b[K"); };
}

// ── Speech ───────────────────────────────────────────────────────────────────
async function cmdTranscribe(positional, flags) {
  if (!positional.length) fail("Give an audio or video file: studio transcribe meeting.m4a");
  for (const file of positional) {
    if (!fs.existsSync(file)) fail(`File not found: ${file}`);
    info(`Transcribing ${path.basename(file)}…`);
    const stop = startSpinner();
    let result;
    try { result = await transcribeFile(file, flags); } finally { stop(); }
    const text = String(result.text || "").trim();
    if (flags.json) out(JSON.stringify(result, null, 2));
    else out(text);
    if (flags.output) {
      const target = positional.length > 1 ? path.join(flags.output, path.basename(file).replace(/\.[^.]+$/, "") + ".txt") : flags.output;
      if (positional.length > 1) fs.mkdirSync(flags.output, { recursive: true });
      fs.writeFileSync(target, text + "\n");
      info(`Saved ${target}`);
    }
  }
}

async function cmdSpeak(positional, flags) {
  let text = positional.join(" ").trim();
  if (!text || text === "-") text = (await readStdin()).trim();
  if (flags.file?.length) text = fs.readFileSync(flags.file[0], "utf8").trim();
  if (!text) fail("Give text to speak: studio speak \"Hello there\"  (or pipe text in)");
  const body = { text, voice: flags.voice, speed: num(flags.speed, "speed") };
  if (flags.model) body.model = await resolveModel("tts", flags.model);
  info("Synthesizing speech…");
  const stop = startSpinner();
  let data;
  try {
    data = await request("/api/tts/speak", { method: "POST", body });
  } catch (err) {
    if (/Model Manager/i.test(err.message)) fail(`${err.message}\nFrom the terminal: studio download tts kokoro-onnx-q8`);
    throw err;
  } finally {
    stop();
  }
  const output = data.output || {};
  if (!output.url) fail("The studio returned no audio.");
  let target = path.join(ROOT, "app", "tts-outputs", path.basename(decodeURIComponent(output.url)));
  if (flags.output) {
    const res = await request(output.url, { raw: true });
    if (!res.ok) fail("The studio made the audio but couldn't serve the file.");
    target = flags.output;
    fs.writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  }
  out(green("Done") + dim(output.voice ? ` (voice ${output.voice})` : ""));
  out(path.resolve(target));
  if (flags.play) playAudio(target);
}

function playAudio(file) {
  const players = process.platform === "darwin" ? [["afplay", [file]]]
    : process.platform === "win32" ? [["powershell", ["-NoProfile", "-Command", `(New-Object Media.SoundPlayer '${file.replace(/'/g, "''")}').PlaySync()`]]]
      : [["paplay", [file]], ["aplay", ["-q", file]], ["ffplay", ["-nodisp", "-autoexit", "-loglevel", "quiet", file]]];
  for (const [cmd, args] of players) {
    const r = spawnSync(cmd, args, { stdio: "inherit" });
    if (!r.error) return;
  }
  warn("No audio player found to play the file.");
}

// ── Downloads ────────────────────────────────────────────────────────────────
async function cmdDownload(positional, flags) {
  const [kind, source] = positional;
  if (!KINDS.includes(kind) || !source) fail("Usage: studio download <text|image|speech|tts> <url-or-catalog-id> [--filename name]");
  const isUrl = /^https?:\/\//i.test(source);
  if (kind === "text") {
    if (!isUrl) fail("Text models are downloaded from a direct .gguf URL (for example a Hugging Face \"resolve\" link).");
    await request("/api/llm/download-model", { method: "POST", body: { url: source, filename: flags.filename || null, projectorUrl: flags.mmproj || "", projectorFilename: "" } });
  } else if (kind === "image") {
    if (!isUrl) fail("Image models are downloaded from a direct .safetensors/.ckpt/.gguf URL.");
    await request("/api/download-model", { method: "POST", body: { url: source, filename: flags.filename || null } });
  } else if (kind === "speech") {
    await request("/api/speech/download-model", { method: "POST", body: { model: isUrl ? "" : source, url: isUrl ? source : "", filename: flags.filename || null } });
  } else {
    // Installs a manifest; kokoro-js fetches and caches the weights on first use
    const result = await request("/api/tts/download-model", { method: "POST", body: { model: source, filename: flags.filename || null } });
    out(green(`Installed ${result.filename || source}`) + dim(" (voice weights download on first use)"));
    return;
  }
  await followDownload();
}

async function followDownload() {
  let cancelled = false;
  const onSigint = async () => {
    if (cancelled) process.exit(130);
    cancelled = true;
    process.stderr.write("\n");
    warn("Cancelling download… (Ctrl-C again to leave it running in the studio)");
    await request("/api/cancel-download", { method: "POST" }).catch(() => {});
  };
  process.on("SIGINT", onSigint);
  try {
    let sawActive = false;
    for (let polls = 0; ; polls += 1) {
      const p = await request("/api/download-progress");
      if (p.active) sawActive = true;
      if (!sawActive && polls > 40) fail("The download didn't start. Check the studio's terminal for errors.");
      if (process.stderr.isTTY && p.active) {
        const pct = Number(p.progress);
        const bar = pct >= 0 ? `${"█".repeat(Math.round(pct / 4)).padEnd(25, "░")} ${String(pct).padStart(3)}%` : "downloading…";
        const size = p.totalBytes ? ` ${formatBytes(p.downloadedBytes)} / ${formatBytes(p.totalBytes)}` : "";
        process.stderr.write(`\r\x1b[K${p.filename || ""}  ${bar}${size}  ${p.speed || ""}`);
      }
      if (!p.active && (sawActive || p.error || p.progress === 100)) {
        if (process.stderr.isTTY) process.stderr.write("\r\x1b[K");
        if (p.error) fail(p.error);
        if (cancelled) { out("Download cancelled."); return; }
        out(green(`Downloaded ${p.filename || "model"}`));
        return;
      }
      await sleep(700);
    }
  } finally {
    process.removeListener("SIGINT", onSigint);
  }
}

// ── Status & models ──────────────────────────────────────────────────────────
async function cmdStatus(flags) {
  const [health, llm, image, speech, tts] = await Promise.all([
    request("/api/health"),
    request("/api/llm/status").catch(() => ({})),
    request("/api/backend-status").catch(() => ({})),
    request("/api/speech/status").catch(() => ({})),
    request("/api/tts/status").catch(() => ({})),
  ]);
  if (flags.json) { out(JSON.stringify({ url: BASE_URL, health, text: llm, image, speech, tts }, null, 2)); return; }
  const line = (label, ready, detail) => out(`${label.padEnd(8)} ${ready ? green("● loaded") : dim("○ idle  ")}  ${detail || ""}`);
  out(bold("Portable AI Studio") + dim(`  ${BASE_URL}`));
  line("Text", llm.ready, llm.ready ? `${llm.settings?.model} ${dim(`(context ${llm.settings?.contextSize}${llm.settings?.supportsVision ? ", vision" : ""})`)}` : llm.error ? red(llm.error) : "");
  line("Image", image.ready, image.ready ? image.settings?.model : image.error ? red(image.error) : "");
  line("Speech", speech.ready, speech.ready ? speech.settings?.model : "");
  line("Voice", tts.ready, tts.ready ? `${tts.settings?.model}${tts.settings?.voice ? dim(` (voice ${tts.settings.voice})`) : ""}` : "");
}

async function cmdModels(positional, flags) {
  const kinds = positional.length ? positional : KINDS;
  const result = {};
  for (const kind of kinds) result[kind] = await listModels(kind);
  if (flags.json) { out(JSON.stringify(result, null, 2)); return; }
  const [llm, image, speech, tts] = await Promise.all([
    request("/api/llm/status").catch(() => ({})), request("/api/backend-status").catch(() => ({})),
    request("/api/speech/status").catch(() => ({})), request("/api/tts/status").catch(() => ({})),
  ]);
  const loaded = { text: llm.ready && llm.settings?.model, image: image.ready && image.settings?.model, speech: speech.ready && speech.settings?.model, tts: tts.ready && tts.settings?.model };
  const titles = { text: "Text models", image: "Image models", speech: "Speech models", tts: "Voice (TTS) models" };
  for (const kind of kinds) {
    if (!titles[kind]) fail(`Unknown model kind "${kind}". Use one of: ${KINDS.join(", ")}.`);
    out(bold(titles[kind]));
    const installed = result[kind].filter(isLoadable);
    const projectors = result[kind].filter((m) => m.isProjector);
    const available = result[kind].filter((m) => m.installed === false);
    if (!installed.length) out(dim("  none installed"));
    for (const m of installed) {
      const name = modelName(m);
      const size = m.sizeBytes ? formatBytes(m.sizeBytes) : "";
      out(`  ${name === loaded[kind] ? green("●") : " "} ${name}${size ? dim(`  ${size}`) : ""}`);
    }
    if (projectors.length) out(dim(`  vision projectors: ${projectors.map(modelName).join(", ")}`));
    if (available.length) out(dim(`  available to download (studio download ${kind} <id>): ${available.map((m) => m.id || modelName(m)).join(", ")}`));
    if (kind === "tts" && tts.voices?.length) out(dim(`  voices: ${tts.voices.map((v) => v.id || v).join(", ")}`));
  }
}

async function cmdExtract(positional, flags) {
  if (!positional.length) fail("Usage: studio extract <file> [file…]  (prints the text the model would receive)");
  for (const file of positional) {
    const att = await ingestForChat(file, false);
    if (positional.length > 1) out(bold(`== ${att.name}`) + dim(` (${att.kind})`));
    out(att.type === "image" ? `[image: ${att.name}]` : att.content);
  }
}

// ── Knowledge: memory, learning and research ────────────────────────────────
const KIND_LABELS = { web: "web search", url: "page", file: "file", note: "note", research: "research", chat: "chat" };
const shortDate = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");

async function learnOne(item, flags) {
  if (/^https?:\/\//i.test(item) || /^www\./i.test(item)) {
    const url = /^www\./i.test(item) ? `https://${item}` : item;
    info(`Learning ${url}…`);
    const { document: doc, replaced } = await request("/api/knowledge/learn", { method: "POST", body: { url, title: flags.title } });
    out(`${green(replaced ? "Updated" : "Learned")} ${doc.title} ${dim(`(${doc.chars.toLocaleString()} chars · ${doc.id})`)}`);
    return;
  }
  const att = await ingestForChat(item, false);
  if (att.type !== "document" || ["binary", "image-info", "media"].includes(att.kind) || !att.content.trim()) {
    fail(`${att.name} has no text to learn from.`);
  }
  const { document: doc, replaced } = await request("/api/knowledge/learn", {
    method: "POST",
    body: { title: flags.title || att.name, text: att.content, kind: "file", source: att.kind },
  });
  out(`${green(replaced ? "Updated" : "Learned")} ${doc.title} ${dim(`(${att.kind}, ${doc.chars.toLocaleString()} chars · ${doc.id})`)}`);
}

async function cmdLearn(positional, flags) {
  const piped = await readStdin();
  if (!positional.length && !piped.trim()) fail("Usage: studio learn <url|file>… [--title name]   (or pipe text in)");
  if (piped.trim()) {
    const { document: doc } = await request("/api/knowledge/learn", { method: "POST", body: { title: flags.title || "", text: piped, kind: "note", source: "stdin" } });
    out(`${green("Learned")} ${doc.title} ${dim(`(${doc.chars.toLocaleString()} chars · ${doc.id})`)}`);
  }
  let failed = 0;
  for (const item of positional) {
    try {
      await learnOne(item, positional.length === 1 ? flags : {});
    } catch (err) {
      failed += 1;
      process.stderr.write(red(`${item}: ${err.message || err}`) + "\n");
    }
  }
  if (failed) process.exitCode = 1;
}

async function cmdRemember(positional) {
  const text = positional.join(" ").trim() || (await readStdin()).trim();
  if (!text) fail('Usage: studio remember "fact to remember"');
  const { memory, duplicate } = await request("/api/knowledge/memory", { method: "POST", body: { text } });
  out(`${duplicate ? "Already remembered" : green("Remembered")}: ${memory.text} ${dim(`(${memory.id})`)}`);
}

async function cmdForget(positional) {
  if (!positional.length) fail("Usage: studio forget <id>…   (ids are shown by `studio knowledge` and `studio memories`)");
  const { removed } = await request("/api/knowledge/delete", { method: "POST", body: { ids: positional } });
  out(`Forgot ${removed} item${removed === 1 ? "" : "s"}.`);
}

async function cmdMemories(flags) {
  const data = await request("/api/knowledge");
  if (flags.json) { out(JSON.stringify(data.memories, null, 2)); return; }
  if (!data.memories.length) { out('No memories yet. Add one with: studio remember "…"'); return; }
  for (const m of data.memories) out(`${m.text} ${dim(`· ${shortDate(m.createdAt)} · ${m.id}`)}`);
}

async function cmdKnowledge(positional, flags) {
  const [sub = "list", ...rest] = positional;
  if (sub === "search") {
    const query = rest.join(" ").trim();
    if (!query) fail("Usage: studio knowledge search <question>");
    const { results, memories } = await request("/api/knowledge/search", { method: "POST", body: { query, limit: num(flags.limit, "limit") || 8 } });
    if (flags.json) { out(JSON.stringify({ results, memories }, null, 2)); return; }
    if (!results.length && !memories.length) { out("Nothing in the knowledge base matches."); return; }
    for (const m of memories) out(`${cyan("memory")} ${m.text}`);
    for (const r of results) {
      out(`${bold(r.title)} ${dim(`· ${KIND_LABELS[r.kind] || r.kind}${r.url ? ` · ${r.url}` : ""} · ${r.docId}`)}`);
      out(`  ${r.text.replace(/\s+/g, " ").slice(0, 300)}${r.text.length > 300 ? "…" : ""}`);
    }
    return;
  }
  if (sub === "show") {
    if (!rest[0]) fail("Usage: studio knowledge show <id>");
    const { document: doc } = await request(`/api/knowledge/doc?${new URLSearchParams({ id: rest[0] })}`);
    if (flags.json) { out(JSON.stringify(doc, null, 2)); return; }
    out(bold(doc.title));
    out(dim(`${KIND_LABELS[doc.kind] || doc.kind}${doc.url ? ` · ${doc.url}` : ""} · ${shortDate(doc.updatedAt)}`));
    out("");
    out(doc.text);
    return;
  }
  if (sub === "settings") {
    const patch = {};
    if (flags["learn-web"] !== undefined) patch.autoLearnWeb = !/^(0|false|no|off)$/i.test(flags["learn-web"]);
    if (flags["auto-remember"] !== undefined) patch.autoRemember = !/^(0|false|no|off)$/i.test(flags["auto-remember"]);
    const settings = Object.keys(patch).length
      ? (await request("/api/knowledge/settings", { method: "POST", body: patch })).settings
      : (await request("/api/knowledge")).settings;
    out(`Keep pages from web searches: ${settings.autoLearnWeb ? "on" : "off"}   (--learn-web on|off)`);
    out(`Remember "remember that…" in chat: ${settings.autoRemember ? "on" : "off"}   (--auto-remember on|off)`);
    return;
  }
  if (sub !== "list") fail(`Unknown subcommand "${sub}". Use: studio knowledge [list|search|show|settings]`);
  const data = await request("/api/knowledge");
  if (flags.json) { out(JSON.stringify(data, null, 2)); return; }
  const { stats } = data;
  out(bold(`${stats.documents} learned item${stats.documents === 1 ? "" : "s"}, ${stats.memories} memor${stats.memories === 1 ? "y" : "ies"}`) + dim(` · ${data.path}`));
  for (const doc of data.documents) {
    out(`${doc.title} ${dim(`· ${KIND_LABELS[doc.kind] || doc.kind}${doc.url ? ` · ${doc.url}` : ""} · ${doc.chars.toLocaleString()} chars · ${shortDate(doc.updatedAt)} · ${doc.id}`)}`);
  }
  if (data.memories.length) out(dim(`\nMemories: run \`studio memories\``));
}

async function cmdResearch(positional, flags) {
  const topic = positional.join(" ").trim();
  if (!topic) fail('Usage: studio research "topic" [--pages 6]');
  await ensureTextModel(flags);
  const { job: started } = await request("/api/knowledge/research", { method: "POST", body: { topic, maxPages: num(flags.pages, "pages") || 6 } });
  info(`Researching "${started.topic}" (up to ${started.maxPages} pages). Ctrl-C stops and keeps what was learned.`);
  let stopping = false;
  const onSigint = () => {
    if (stopping) process.exit(130);
    stopping = true;
    info("Stopping after the current step… (Ctrl-C again to quit now)");
    request(`/api/knowledge/research/${started.id}/cancel`, { method: "POST", body: {} }).catch(() => {});
  };
  process.on("SIGINT", onSigint);
  let shown = 0;
  let job = started;
  try {
    for (;;) {
      job = (await request(`/api/knowledge/research/${started.id}`)).job;
      // The server keeps the last 60 log lines; print only new ones.
      const log = job.log || [];
      const total = job.logTotal ?? null;
      for (const entry of log.slice(Math.max(0, log.length - Math.max(0, (total ?? log.length) - shown)))) {
        if (!flags.json) info(`  ${entry.message}`);
      }
      shown = total ?? log.length;
      if (job.status !== "running") break;
      await sleep(1500);
    }
  } finally {
    process.removeListener("SIGINT", onSigint);
  }
  if (flags.json) { out(JSON.stringify(job, null, 2)); return; }
  if (job.status === "error") fail(job.error || "The research failed.");
  if (job.summary) { out(""); out(job.summary); }
  if (job.sources?.length) {
    out(dim("\nSources (saved to your knowledge base):"));
    job.sources.forEach((s) => out(dim(`  [${s.index}] ${s.title} ${s.url}`)));
  }
  if (flags.output && job.resultDocId) {
    const { document: doc } = await request(`/api/knowledge/doc?${new URLSearchParams({ id: job.resultDocId })}`);
    fs.writeFileSync(flags.output, doc.text + "\n");
    info(`Saved the overview to ${flags.output}`);
  }
}

// ── Help ─────────────────────────────────────────────────────────────────────
const HELP = `${"Portable AI Studio CLI"} ${VERSION}

Usage: studio <command> [options]

The studio must be running (./mac.sh, ./linux.sh or windows.bat). The CLI uses the
same models, settings and output folders as the web UI.

Chat
  studio chat                                 interactive chat (type /help inside)
  studio chat "question" [-f file]…           one answer, then exit
  cat notes.md | studio chat "summarize this" piped text is attached as a file
  git diff | studio chat                      piped text alone becomes the message
      -f, --file <path>     attach any file (repeatable): PDF, Office, EPUB, ZIP, code,
                            images (vision models), audio/video (transcribed)…
      -m, --model <name>    load this text model first (name or unique part of it)
      -s, --system <text>   system prompt        --web          use web search
      --no-knowledge        answer without your memories and knowledge base
      --temperature <n>     sampling temperature --max-tokens <n>
      --show-thinking       print model reasoning
      --raw                 print the reply exactly as streamed
      -o, --output <file>   also save the reply to a file

Images
  studio image "prompt" [-o out.png]          generate with the loaded image model
      --negative <text>  --width <n>  --height <n>  --steps <n>  --cfg <n>
      --seed <n>  --sampler <name>  -m, --model <name>  --no-save
      --init <image> [--strength 0.7]         image-to-image

Speech
  studio transcribe <audio/video>… [-o out.txt]   speech to text (Whisper)
      -l, --language <code>  --translate (to English)  -m, --model <name>  --json
      Non-WAV input is converted with ffmpeg.
  studio speak "text" [-o out.wav] [--play]       text to speech (Kokoro)
      -v, --voice <id>  --speed <n>  -m, --model <name>  -f, --file <text file>

Models
  studio status [--json]                      what is loaded
  studio models [text|image|speech|tts] [--json]
  studio load <text|image|speech|tts> <name>  --ctx <tokens> --gpu-layers <n> --think (text)
  studio unload <text|image|speech|tts|all>
  studio download <text|image|speech|tts> <url-or-id> [--filename name] [--mmproj url]

Memory and learning (stored on this computer; chats use it automatically)
  studio research "topic" [--pages 6]         search the web, read pages, take notes and
                                              write an overview into the knowledge base
      -o, --output <file>   also save the overview   --json   print the job as JSON
  studio learn <url|file>… [--title name]     learn web pages, PDFs, documents or files
  cat notes.txt | studio learn --title Notes  learn piped text
  studio remember "fact"                      save a memory (chat also saves "remember that…")
  studio memories [--json]                    list memories
  studio knowledge [--json]                   list everything learned
  studio knowledge search <question>          see what the chat would find
  studio knowledge show <id>                  print a learned item
  studio knowledge settings [--learn-web on|off] [--auto-remember on|off]
  studio forget <id>…                         delete memories or learned items

Files
  studio extract <file>…                      show the text a file turns into

Environment
  STUDIO_URL   studio address (default http://127.0.0.1:1420)
  NO_COLOR     disable colors
`;

// ── Main ─────────────────────────────────────────────────────────────────────
async function main(argv) {
  const [command, ...rest] = argv;
  const { positional, flags } = parseArgs(rest);
  if (!command || command === "help" || command === "--help" || command === "-h" || flags.help) { out(HELP); return; }
  if (command === "--version" || command === "version") { out(VERSION); return; }
  switch (command) {
    case "chat": case "ask": return cmdChat(positional, flags);
    case "image": case "imagine": return cmdImage(positional, flags);
    case "transcribe": return cmdTranscribe(positional, flags);
    case "speak": case "say": return cmdSpeak(positional, flags);
    case "status": return cmdStatus(flags);
    case "models": return cmdModels(positional, flags);
    case "load": if (positional.length < 2) fail("Usage: studio load <text|image|speech|tts> <model>"); return loadModel(positional[0], positional.slice(1).join(" "), flags);
    case "unload": return unloadModel(positional[0] || "all");
    case "download": return cmdDownload(positional, flags);
    case "extract": return cmdExtract(positional, flags);
    case "learn": return cmdLearn(positional, flags);
    case "remember": return cmdRemember(positional);
    case "forget": return cmdForget(positional);
    case "memories": return cmdMemories(flags);
    case "knowledge": case "kb": return cmdKnowledge(positional, flags);
    case "research": return cmdResearch(positional, flags);
    default: fail(`Unknown command "${command}". Run \`studio help\`.`);
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    process.stderr.write(red(err instanceof CliError ? err.message : (err.stack || String(err))) + "\n");
    process.exit(1);
  });
}

module.exports = { parseArgs, splitPaths, buildUserMessage, isWhisperReadyWav, convertWavTo16k, main };
