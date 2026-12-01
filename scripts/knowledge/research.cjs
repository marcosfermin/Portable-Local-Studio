// Self-directed research: plan searches, read pages, take notes, write an overview, and keep
// everything in the knowledge base. Network and model access are passed in, so this runs the
// same in the server and in tests.
"use strict";

const crypto = require("crypto");
const { canonicalUrl } = require("./store.cjs");

const SKIP_HOSTS = /(^|\.)(youtube\.com|youtu\.be|facebook\.com|instagram\.com|tiktok\.com|x\.com|twitter\.com|pinterest\.[a-z.]+|linkedin\.com|reddit\.com\/media)$/i;
const MAX_JOBS_KEPT = 20;

function stripThinking(text) {
  return String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^[\s\S]*?<\/think>/i, "")
    .trim();
}

function parseQueries(raw, topic, max) {
  const lines = stripThinking(raw).split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)]|query\s*\d*\s*:)\s*/i, "").replace(/^["'`]+|["'`]+$/g, "").trim())
    .filter((line) => line.length > 2 && line.length < 160 && !/^(here|sure|okay|search queries)/i.test(line));
  const out = [];
  for (const q of [topic, ...lines]) {
    const key = q.toLowerCase();
    if (!out.some((o) => o.toLowerCase() === key)) out.push(q);
    if (out.length >= max) break;
  }
  return out;
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

class ResearchManager {
  /**
   * @param {object} deps
   * @param {import("./store.cjs").KnowledgeStore} deps.store
   * @param {(messages: object[], opts?: {maxTokens?: number, temperature?: number}) => Promise<string>} deps.complete
   * @param {(query: string, opts?: {limit?: number}) => Promise<{title: string, url: string, snippet?: string}[]>} deps.search
   * @param {(url: string) => Promise<{title?: string, text: string}>} deps.fetchPage
   * @param {() => number} [deps.contextSize]
   * @param {() => boolean} [deps.isModelReady]
   * @param {number} [deps.searchPauseMs] pause between searches; bursts get rate-limited
   */
  constructor(deps) {
    this.deps = deps;
    this.jobs = new Map();
  }

  list() {
    return [...this.jobs.values()].map((job) => this.view(job)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  get(id) {
    const job = this.jobs.get(String(id));
    return job ? this.view(job) : null;
  }

  running() {
    return [...this.jobs.values()].find((job) => job.status === "running") || null;
  }

  cancel(id) {
    const job = this.jobs.get(String(id));
    if (!job || job.status !== "running") return false;
    job.cancelRequested = true;
    this.log(job, "Stopping after the current step…");
    return true;
  }

  view(job) {
    const { cancelRequested, notes, promise, ...rest } = job;
    return { ...rest, log: job.log.slice(-60), logTotal: job.log.length };
  }

  log(job, message) {
    job.log.push({ at: new Date().toISOString(), message });
    job.updatedAt = new Date().toISOString();
  }

  start({ topic, maxPages = 6 } = {}) {
    const cleanTopic = String(topic || "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (cleanTopic.length < 3) throw Object.assign(new Error("Give the research a topic."), { status: 400 });
    if (this.deps.isModelReady && !this.deps.isModelReady()) {
      throw Object.assign(new Error("Load a text model first: research uses it to plan searches and take notes."), { status: 409 });
    }
    if (this.running()) throw Object.assign(new Error("A research job is already running. Wait for it or stop it first."), { status: 409 });

    const job = {
      id: `research-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`,
      topic: cleanTopic,
      maxPages: clamp(Math.round(Number(maxPages) || 6), 1, 20),
      status: "running",
      phase: "planning",
      queries: [],
      pagesRead: 0,
      pagesSkipped: 0,
      sources: [],
      resultDocId: null,
      summary: "",
      error: "",
      log: [],
      notes: [],
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.jobs.set(job.id, job);
    // Forget the oldest finished jobs.
    const finished = [...this.jobs.values()].filter((j) => j.status !== "running");
    while (this.jobs.size > MAX_JOBS_KEPT && finished.length) this.jobs.delete(finished.shift().id);

    job.promise = this.run(job).catch((err) => {
      job.status = "error";
      job.phase = "error";
      job.error = err.message || String(err);
      this.log(job, `Failed: ${job.error}`);
    }).finally(() => {
      job.finishedAt = new Date().toISOString();
      delete job.promise;
    });
    return this.view(job);
  }

  // Characters of input that fit the model's context after `reserveTokens`, capped at `max`.
  budgetChars(reserveTokens, max = 24000) {
    const ctx = Number(this.deps.contextSize?.()) || 4096;
    return clamp(Math.floor((ctx - reserveTokens) * 2.8), 1500, max);
  }

  checkCancelled(job) {
    if (job.cancelRequested) {
      const err = new Error("Stopped");
      err.cancelled = true;
      throw err;
    }
  }

  async run(job) {
    const { store, complete, search, fetchPage } = this.deps;
    try {
      // 1. Plan
      const maxQueries = clamp(Math.ceil(job.maxPages / 2) + 1, 2, 6);
      this.log(job, "Planning searches…");
      let planned = "";
      try {
        planned = await complete([
          { role: "system", content: "You plan web research. Reply with only a list of short, diverse web search queries, one per line, no numbering or commentary." },
          { role: "user", content: `Write ${maxQueries - 1} search queries that together cover the most important aspects of this topic: ${job.topic}` },
        ], { maxTokens: 160, temperature: 0.3 });
      } catch (err) {
        this.log(job, `Couldn't plan searches (${err.message || err}); searching the topic directly.`);
      }
      job.queries = parseQueries(planned, job.topic, maxQueries);
      this.log(job, `Searches: ${job.queries.join(" · ")}`);
      this.checkCancelled(job);

      // 2. Search
      job.phase = "searching";
      const perQuery = [];
      const pause = this.deps.searchPauseMs ?? 1500;
      for (const [i, query] of job.queries.entries()) {
        this.checkCancelled(job);
        if (i > 0 && pause) await new Promise((r) => setTimeout(r, pause));
        try {
          const results = await search(query, { limit: 6 });
          perQuery.push(results || []);
          this.log(job, `Found ${results?.length || 0} results for "${query}"`);
        } catch (err) {
          perQuery.push([]);
          this.log(job, `Search failed for "${query}": ${err.message || err}`);
        }
      }
      // Round-robin across queries so the reading list covers every angle.
      const seen = new Set();
      const candidates = [];
      for (let i = 0; perQuery.some((list) => i < list.length); i += 1) {
        for (const list of perQuery) {
          const result = list[i];
          if (!result?.url) continue;
          const key = canonicalUrl(result.url);
          let host = "";
          try { host = new URL(key).hostname; } catch (_) { continue; }
          if (seen.has(key) || SKIP_HOSTS.test(host) || /\.(mp4|mp3|zip|exe|dmg|jpg|png|gif)(\?|$)/i.test(key)) continue;
          seen.add(key);
          candidates.push(result);
        }
      }
      if (!candidates.length) throw new Error("The web search returned no usable pages. Check the internet connection or try another topic.");

      // 3. Read and take notes
      job.phase = "reading";
      // The useful part of a page is usually near the top; capping it keeps each page to
      // roughly 4k prompt tokens, which matters on slower machines.
      const pageChars = this.budgetChars(1100, 12000);
      for (const candidate of candidates) {
        if (job.pagesRead >= job.maxPages) break;
        this.checkCancelled(job);
        const url = canonicalUrl(candidate.url);
        this.log(job, `Reading ${url}`);
        let page;
        try {
          page = await fetchPage(url);
        } catch (err) {
          job.pagesSkipped += 1;
          this.log(job, `Skipped (${err.message || err})`);
          continue;
        }
        const text = String(page?.text || "").trim();
        if (text.length < 300) {
          job.pagesSkipped += 1;
          this.log(job, "Skipped (too little text on the page)");
          continue;
        }
        this.checkCancelled(job);
        const title = String(page.title || candidate.title || url).trim().slice(0, 200);
        let notes = "";
        try {
          notes = stripThinking(await complete([
            {
              role: "system",
              content: "You take research notes for a personal knowledge base. From the page, write concise factual notes that are relevant to the research topic: key facts, figures, dates, names, definitions and claims, as short bullet points. Keep exact numbers. Only use what the page says. If the page has nothing relevant to the topic, reply with only NONE.",
            },
            { role: "user", content: `Research topic: ${job.topic}\nPage title: ${title}\nURL: ${url}\n\nPage text:\n${text.slice(0, pageChars)}` },
          ], { maxTokens: 500, temperature: 0.2 }));
        } catch (err) {
          job.pagesSkipped += 1;
          this.log(job, `Couldn't take notes (${err.message || err})`);
          continue;
        }
        if (!notes || /^none\.?$/i.test(notes) || notes.length < 40) {
          job.pagesSkipped += 1;
          this.log(job, "Skipped (not relevant to the topic)");
          continue;
        }
        const saved = store.addDocument({ kind: "research", title, url, text: notes, source: "research", query: job.topic });
        job.pagesRead += 1;
        const index = job.sources.length + 1;
        job.sources.push({ index, title, url, docId: saved.doc.id });
        job.notes.push({ index, title, url, notes });
        this.log(job, `Saved notes from "${title}" (${job.pagesRead}/${job.maxPages})`);
      }
      if (!job.notes.length) throw new Error("None of the pages had readable, relevant content. Try a more specific topic.");

      // 4. Overview
      this.checkCancelled(job);
      job.phase = "summarizing";
      this.log(job, "Writing an overview…");
      const notesBudget = this.budgetChars(2300, 16000);
      const perSource = Math.max(400, Math.floor(notesBudget / job.notes.length) - 80);
      const notesBlock = job.notes
        .map((n) => `[${n.index}] ${n.title}\n${n.notes.length > perSource ? `${n.notes.slice(0, perSource)}…` : n.notes}`)
        .join("\n\n");
      let overview = "";
      try {
        overview = stripThinking(await complete([
          {
            role: "system",
            content: "You write research overviews from notes. Write a well-organized overview of the topic in Markdown with short sections, about 300 to 600 words. Cite the numbered sources like [1] or [2][3] after the claims they support. Only use the notes. Mention any disagreements between sources.",
          },
          { role: "user", content: `Topic: ${job.topic}\n\nNotes:\n${notesBlock}` },
        ], { maxTokens: 1800, temperature: 0.3 }));
      } catch (err) {
        this.log(job, `Couldn't write the overview (${err.message || err}); the page notes are still saved.`);
      }
      const sourceList = job.sources.map((s) => `[${s.index}] ${s.title} — ${s.url}`).join("\n");
      const body = `${overview || job.notes.map((n) => `[${n.index}] ${n.title}\n${n.notes}`).join("\n\n")}\n\nSources:\n${sourceList}`;
      const saved = store.addDocument({ kind: "research", title: `Research: ${job.topic}`, text: body, source: "research", query: job.topic });
      job.resultDocId = saved.doc.id;
      job.summary = overview;
      job.phase = "done";
      job.status = "done";
      this.log(job, `Done: learned ${job.pagesRead} page${job.pagesRead === 1 ? "" : "s"} and saved an overview.`);
    } catch (err) {
      if (err.cancelled) {
        job.status = "cancelled";
        job.phase = "cancelled";
        this.log(job, `Stopped. Notes from ${job.pagesRead} page${job.pagesRead === 1 ? "" : "s"} were kept.`);
        return;
      }
      throw err;
    }
  }
}

module.exports = { ResearchManager, parseQueries, stripThinking };
