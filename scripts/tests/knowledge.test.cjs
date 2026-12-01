const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { KnowledgeStore, tokenize, chunkText, canonicalUrl, formatKnowledgeContext, extractRememberRequest } = require("../knowledge/store.cjs");
const { ResearchManager, parseQueries } = require("../knowledge/research.cjs");
const { learnableFromUrl } = require("../knowledge/learn-url.cjs");

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "studio-knowledge-test-"));
test.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
let n = 0;
const freshStore = () => new KnowledgeStore(path.join(tmpRoot, `kb-${n++}`));

const PARIS = "Paris is the capital of France. The Eiffel Tower was completed in 1889 for the World's Fair and is 330 metres tall.";
const PYTHON = "Python 3.13 added an experimental free-threaded build without the global interpreter lock (GIL) and a new interactive REPL.";
const BREAD = "Sourdough bread uses a fermented starter of flour and water. Bulk fermentation usually takes 4 to 8 hours at room temperature.";

test("text is split into overlapping chunks that cover all of it", () => {
  const words = Array.from({ length: 2000 }, (_, i) => `word${i}`);
  const text = words.join(" ");
  const chunks = chunkText(text, 1200, 150);
  assert.ok(chunks.length > 5);
  for (const c of chunks) assert.ok(c.length <= 1200, `chunk of ${c.length}`);
  const joined = new Set(chunks.join(" ").split(" "));
  for (const w of words) assert.ok(joined.has(w), `missing ${w}`);
  assert.deepEqual(chunkText("short"), ["short"]);
  assert.deepEqual(chunkText("   "), []);
});

test("tokenizer drops stopwords and merges simple word forms", () => {
  assert.deepEqual(tokenize("The models are running"), tokenize("model run"));
  assert.deepEqual(tokenize("Café STUDIES"), ["cafe", "study"]);
  assert.ok(tokenize("version 3 of it").includes("3"));
});

test("documents are searchable, persisted, de-duplicated by URL and removable", () => {
  const store = freshStore();
  const a = store.addDocument({ kind: "url", title: "Paris facts", url: "https://example.com/paris?utm_source=x#top", text: PARIS });
  store.addDocument({ kind: "note", title: "Python news", text: PYTHON });
  store.addDocument({ kind: "file", title: "bread.txt", text: BREAD });

  const hits = store.search("How tall is the Eiffel Tower?");
  assert.equal(hits[0].docId, a.doc.id);
  assert.equal(hits[0].url, "https://example.com/paris");
  assert.equal(store.search("free-threaded python GIL")[0].title, "Python news");
  assert.deepEqual(store.search("quantum chromodynamics lattice"), [], "unrelated questions find nothing");
  store.addDocument({ kind: "file", title: "manual.md", text: "Install the app and it will live in your Applications folder. Run it once to finish setup. ".repeat(5) });
  assert.deepEqual(store.search("In one sentence: how hot does it get where I live in summer?"), [], "one shared word is not a match");
  assert.deepEqual(store.search("What city do I live in?"), [], "both words of a two-word question must match");
  assert.deepEqual(store.search("Tell me about the Eiffel Tower height").map((r) => r.title), ["Paris facts"], "weaker partial matches are dropped");

  // Same URL replaces instead of duplicating
  const again = store.addDocument({ kind: "url", title: "Paris facts v2", url: "https://example.com/paris", text: `${PARIS} It has 3 levels open to visitors.` });
  assert.equal(again.replaced, true);
  assert.equal(again.doc.id, a.doc.id);
  assert.equal(store.listDocuments().length, 4);
  // Identical text is also not stored twice
  assert.equal(store.addDocument({ kind: "note", text: PYTHON }).replaced, true);

  // Survives a restart
  const reopened = new KnowledgeStore(store.dir);
  assert.equal(reopened.listDocuments().length, 4);
  assert.equal(reopened.search("Eiffel levels visitors")[0].title, "Paris facts v2");

  assert.equal(reopened.remove(a.doc.id), true);
  assert.deepEqual(reopened.search("Eiffel Tower"), []);
  assert.equal(reopened.stats().documents, 3);
  assert.throws(() => reopened.addDocument({ text: "tiny" }), /not enough text/);
});

test("memories are de-duplicated, removable and always included while there are few", () => {
  const store = freshStore();
  const { memory } = store.addMemory("My name is Ana and I live in Lisbon.");
  assert.equal(store.addMemory("my name is ana, and I live in lisbon").duplicate, true);
  store.addMemory("I prefer metric units");
  assert.equal(store.relevantMemories("what's the weather?").length, 2);
  for (let i = 0; i < 20; i += 1) store.addMemory(`Project ${i} uses the codename falcon-${i}`);
  const relevant = store.relevantMemories("Where does Ana live?").map((m) => m.text);
  assert.ok(relevant.includes("My name is Ana and I live in Lisbon."));
  assert.ok(relevant.length <= 8);
  assert.equal(store.remove(memory.id), true);
  assert.equal(new KnowledgeStore(store.dir).memories.length, 21);
});

test("settings default to learning on and can be changed", () => {
  const store = freshStore();
  assert.deepEqual(store.getSettings(), { autoLearnWeb: true, autoRemember: true });
  store.updateSettings({ autoLearnWeb: false, bogus: 1 });
  assert.deepEqual(new KnowledgeStore(store.dir).getSettings(), { autoLearnWeb: false, autoRemember: true });
});

test("knowledge context is labelled for citation and stays inside its budget", () => {
  const results = [1, 2, 3].map((i) => ({ docId: `d${i}`, title: `Doc ${i}`, url: `https://e.com/${i}`, kind: "web", text: "x".repeat(3000) }));
  const ctx = formatKnowledgeContext({ memories: [{ id: "m", text: "User is vegetarian" }], results }, 3000);
  assert.ok(ctx.text.length <= 3200, `context is ${ctx.text.length} chars`);
  assert.match(ctx.text, /User is vegetarian/);
  assert.match(ctx.text, /\[K1\] Doc 1 \(https:\/\/e\.com\/1\)/);
  assert.equal(ctx.sources[0].label, "K1");
  assert.equal(formatKnowledgeContext({ memories: [], results: [] }).text, "");
  // Two passages from one document share a label
  const sameDoc = formatKnowledgeContext({ results: [
    { docId: "a", chunk: 4, title: "A", url: "", kind: "web", text: "second part" },
    { docId: "b", chunk: 0, title: "B", url: "", kind: "web", text: "other doc" },
    { docId: "a", chunk: 1, title: "A", url: "", kind: "web", text: "first part" },
  ] });
  assert.deepEqual(sameDoc.sources.map((s) => s.label + s.title), ["K1A", "K2B"]);
  assert.match(sameDoc.text, /\[K1\] A\nfirst part\n…\nsecond part/);
});

test("explicit 'remember' requests are recognized, ordinary questions are not", () => {
  assert.equal(extractRememberRequest("Remember that my dog is called Rex."), "My dog is called Rex");
  assert.equal(extractRememberRequest("please remember: I use Fedora Linux"), "I use Fedora Linux");
  assert.equal(extractRememberRequest("From now on, answer in Spanish"), "Answer in Spanish");
  assert.equal(extractRememberRequest("Do you remember that movie?"), null);
  assert.equal(extractRememberRequest("remember when we talked about it"), null);
  assert.equal(extractRememberRequest("What is the capital of France?"), null);
});

test("URLs are normalized for de-duplication", () => {
  assert.equal(canonicalUrl("https://a.com/x/?utm_medium=y&id=2#frag"), "https://a.com/x/?id=2");
  assert.equal(canonicalUrl("https://a.com/x/"), "https://a.com/x");
});

test("search queries are parsed from model output", () => {
  const raw = "<think>hmm</think>\nHere are queries:\n1. sourdough starter ratio\n- \"bulk fermentation time\"\nsourdough starter ratio\n";
  assert.deepEqual(parseQueries(raw, "sourdough", 4), ["sourdough", "sourdough starter ratio", "bulk fermentation time"]);
});

function fakeResearchDeps(store, overrides = {}) {
  const pages = {
    "https://a.test/1": { title: "Starter guide", text: `${BREAD} `.repeat(10) },
    "https://b.test/2": { title: "Unrelated", text: "Football scores and transfer rumours. ".repeat(20) },
    "https://c.test/3": { title: "Short", text: "too short" },
    "https://d.test/4": { title: "Hydration", text: "Dough hydration for sourdough is often 70 to 80 percent. ".repeat(10) },
  };
  return {
    store,
    isModelReady: () => true,
    contextSize: () => 4096,
    searchPauseMs: 0,
    complete: async (messages) => {
      const system = messages[0].content;
      const user = messages[1].content;
      if (system.includes("plan web research")) return "sourdough hydration\nsourdough starter";
      if (system.includes("take research notes")) {
        if (user.includes("Football")) return "NONE";
        return `- ${user.includes("Hydration") ? "Hydration is 70-80%" : "Bulk fermentation takes 4-8 hours"} for sourdough bread.`;
      }
      if (system.includes("research overviews")) return "## Sourdough\nFermentation takes 4-8 hours [1] and hydration is 70-80% [2].";
      throw new Error("unexpected prompt");
    },
    search: async (query) => (query === "sourdough"
      ? [{ title: "A", url: "https://a.test/1" }, { title: "B", url: "https://b.test/2" }, { title: "YT", url: "https://www.youtube.com/watch?v=1" }]
      : [{ title: "C", url: "https://c.test/3" }, { title: "D", url: "https://d.test/4" }, { title: "A again", url: "https://a.test/1#dup" }]),
    fetchPage: async (url) => {
      if (!pages[url]) throw new Error("404");
      return pages[url];
    },
    ...overrides,
  };
}

test("research plans searches, reads pages, keeps relevant notes and writes an overview", async () => {
  const store = freshStore();
  const manager = new ResearchManager(fakeResearchDeps(store));
  const started = manager.start({ topic: "sourdough", maxPages: 5 });
  assert.equal(started.status, "running");
  assert.throws(() => manager.start({ topic: "another topic" }), /already running/);
  await manager.jobs.get(started.id).promise;
  const job = manager.get(started.id);
  assert.equal(job.status, "done", JSON.stringify(job.log));
  assert.deepEqual(job.queries, ["sourdough", "sourdough hydration", "sourdough starter"]);
  assert.equal(job.pagesRead, 2, "the football page, the short page and YouTube are skipped");
  assert.equal(job.pagesSkipped, 2);
  assert.deepEqual(job.sources.map((s) => s.url), ["https://a.test/1", "https://d.test/4"]);
  const overview = store.getDocument(job.resultDocId);
  assert.equal(overview.title, "Research: sourdough");
  assert.match(overview.text, /\[1\] Starter guide — https:\/\/a\.test\/1/);
  assert.equal(store.listDocuments().filter((d) => d.kind === "research").length, 3);
  assert.equal(store.search("how long is bulk fermentation for sourdough")[0].kind, "research");
});

test("research can be stopped, and needs a loaded model", async () => {
  const store = freshStore();
  let manager;
  const deps = fakeResearchDeps(store, {
    search: async () => {
      manager.cancel([...manager.jobs.keys()][0]);
      return [{ title: "A", url: "https://a.test/1" }];
    },
  });
  manager = new ResearchManager(deps);
  const { id } = manager.start({ topic: "sourdough" });
  await manager.jobs.get(id).promise;
  assert.equal(manager.get(id).status, "cancelled");
  assert.equal(store.listDocuments().length, 0);

  const noModel = new ResearchManager({ ...deps, isModelReady: () => false });
  assert.throws(() => noModel.start({ topic: "sourdough" }), (err) => err.status === 409);
  assert.throws(() => noModel.start({ topic: "" }), (err) => err.status === 400);
});

test("research reports a clear error when the web finds nothing", async () => {
  const manager = new ResearchManager(fakeResearchDeps(freshStore(), { search: async () => [] }));
  const { id } = manager.start({ topic: "sourdough" });
  await manager.jobs.get(id).promise;
  const job = manager.get(id);
  assert.equal(job.status, "error");
  assert.match(job.error, /no usable pages/);
});

test("learning a URL handles web pages, plain text and documents", async () => {
  const responses = {
    "https://e.test/page": { buffer: Buffer.from("<html><head><title>T</title></head><body><p>Hello page</p></body></html>"), contentType: "text/html; charset=utf-8", filename: "page" },
    "https://e.test/a.txt": { buffer: Buffer.from("plain words"), contentType: "text/plain", filename: "a.txt" },
    "https://e.test/report": { buffer: Buffer.from("%PDF-1.4 fake"), contentType: "application/pdf", filename: "report" },
    "https://e.test/img.png": { buffer: Buffer.from([0x89, 0x50]), contentType: "image/png", filename: "img.png" },
  };
  const { stripHtml } = require("../search/content.js");
  const deps = {
    content: { stripHtml, fetchResource: async (url) => ({ url, ...responses[url] }) },
    ingest: { ingestPath: async (file) => (file.endsWith(".pdf") ? { kind: "pdf", content: `[Page 1]\nfrom ${path.basename(file)}` } : { kind: "image-info", content: "" }) },
  };
  assert.deepEqual(await learnableFromUrl("https://e.test/page", deps), { url: "https://e.test/page", title: "T", text: "Hello page", format: "html" });
  assert.equal((await learnableFromUrl("https://e.test/a.txt", deps)).text, "plain words");
  const pdf = await learnableFromUrl("https://e.test/report", deps);
  assert.equal(pdf.text, "[Page 1]\nfrom report.pdf", "a .pdf extension is added from the content type");
  await assert.rejects(learnableFromUrl("https://e.test/img.png", deps), /no text to learn/);
  await assert.rejects(learnableFromUrl("ftp://e.test/x", deps), /Only http and https/);
  await assert.rejects(learnableFromUrl("not a url", deps), /valid URL/);
});

test("the server only shares knowledge with the app itself", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server", "serve.cjs"), "utf8");
  const router = src.indexOf("const server = http.createServer");
  const knowledgeRoute = src.indexOf("return handleKnowledgeRequest(req, res);", router);
  const cors = src.indexOf("// CORS preflight", router);
  assert.ok(knowledgeRoute > router && knowledgeRoute < cors, "knowledge routes are handled before the CORS headers");
  assert.match(src, /async function handleKnowledgeRequest\(req, res\) \{\n\s+if \(!isTrustedLocalFileRequest\(req\)\)/);
  assert.match(src, /function applyKnowledgeToMessages[^]*?if \(!isTrustedLocalFileRequest\(req\)\) return none;/);
  assert.match(src, /function learnFromWebSources[^]*?!isTrustedLocalFileRequest\(req\)/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "..", ".gitignore"), "utf8"), /^app\/knowledge\/$/m);
});

test("web search falls back when DuckDuckGo blocks automated searches", async () => {
  const { webSearch, isBotChallenge, parseDuckDuckGoLiteHtml } = require("../search/providers.js");
  assert.equal(isBotChallenge('<div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div>'), true);
  assert.equal(isBotChallenge('<a class="result__a" href="https://x.test">x</a>'), false);
  const lite = `<a rel="nofollow" href="https://a.test/" class='result-link'>A &amp; B</a></td></tr><tr><td class='result-snippet'>About <b>a</b></td>
    <a rel="nofollow" href="https://b.test/" class='result-link'>B</a>`;
  assert.deepEqual(parseDuckDuckGoLiteHtml(lite, 5).map((r) => [r.title, r.url, r.snippet]), [["A & B", "https://a.test/", "About a"], ["B", "https://b.test/", ""]]);

  const blocked = async () => { throw Object.assign(new Error("blocked"), { rateLimited: true }); };
  const empty = async () => [];
  const works = async () => [{ title: "W", url: "https://w.test" }];
  assert.equal((await webSearch("q", { providers: [blocked, empty, works] }))[0].url, "https://w.test");
  await assert.rejects(webSearch("q", { providers: [blocked, blocked] }), /temporarily rate-limited/);
  assert.deepEqual(await webSearch("q", { providers: [empty, empty] }), []);
});

test("empty web searches are not cached", () => {
  const core = fs.readFileSync(path.join(__dirname, "..", "search", "core.js"), "utf8");
  assert.match(core, /if \(sources\.length\) writeCache\(/);
});

test("with Web on, every message searches except small talk, arithmetic and edits of the chat", () => {
  const { skipsWebSearch } = require("../search/needs-search.js");
  for (const text of ["hi there!", "Thanks so much", "ok", "What's 17 * 23?", "2+2", "Rewrite your last answer as a bulleted list.",
    "translate that into Spanish", "continue", "Good morning!"]) {
    assert.equal(skipsWebSearch(text), true, text);
  }
  for (const text of ["In one sentence: what is the current Node.js LTS version?", "Who won the most recent Champions League final?",
    "hi, what's the weather in Lisbon tomorrow?", "Summarize the latest news about solid-state batteries", "price of bitcoin", "Fix my bike chain"]) {
    assert.equal(skipsWebSearch(text), false, text);
  }
});
