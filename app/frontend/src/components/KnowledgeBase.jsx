import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Telescope, Link2, Upload, BookmarkCheck, Trash2, Search, X, RefreshCw,
  LoaderCircle, ExternalLink, CircleStop, FileText, Globe2, NotebookPen,
} from "lucide-react";
import {
  getKnowledge, getKnowledgeDocument, learnUrl, learnText, addMemory, deleteKnowledge,
  updateKnowledgeSettings, startResearch, getResearchJob, cancelResearch,
} from "../services/api";
import { ingestFile } from "../utils/fileIngest";
import "../styles/knowledge.css";

const KIND_LABELS = { web: "Web search", url: "Page", file: "File", note: "Note", research: "Research", chat: "Chat" };
const FILTERS = [
  { key: "all", label: "All" },
  { key: "research", label: "Research" },
  { key: "url", label: "Pages" },
  { key: "web", label: "Web searches" },
  { key: "file", label: "Files" },
  { key: "note", label: "Notes" },
];
const UNLEARNABLE_KINDS = new Set(["binary", "image-info", "media"]);
const PHASE_LABELS = {
  planning: "Planning searches",
  searching: "Searching the web",
  reading: "Reading pages and taking notes",
  summarizing: "Writing the overview",
  done: "Done",
  cancelled: "Stopped",
  error: "Failed",
};

function formatSize(chars) {
  if (!chars) return "";
  if (chars < 1000) return `${chars} characters`;
  if (chars < 1_000_000) return `${Math.round(chars / 1000)}k characters`;
  return `${(chars / 1_000_000).toFixed(1)}M characters`;
}

function formatDate(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch (_) { return ""; }
}

export default function KnowledgeBase({ active, showAlert, showConfirm }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [topic, setTopic] = useState("");
  const [maxPages, setMaxPages] = useState(6);
  const [job, setJob] = useState(null);
  const [url, setUrl] = useState("");
  const [memoryText, setMemoryText] = useState("");
  const [busy, setBusy] = useState(""); // "url" | "memory" | "files" | "research"
  const [fileStatus, setFileStatus] = useState("");
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [viewer, setViewer] = useState(null);
  const fileInputRef = useRef(null);
  const pollRef = useRef(null);

  const fail = useCallback((title, err) => {
    showAlert?.({ title, message: err?.message || String(err), danger: true });
  }, [showAlert]);

  const refresh = useCallback(async () => {
    try {
      const next = await getKnowledge();
      setData(next);
      setLoadError("");
      const running = next.research?.find((j) => j.status === "running");
      if (running) setJob(running);
      return next;
    } catch (err) {
      setLoadError(err.message || String(err));
      return null;
    }
  }, []);

  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);

  // Follow a running research job.
  useEffect(() => {
    clearTimeout(pollRef.current);
    if (!job || job.status !== "running") return undefined;
    pollRef.current = setTimeout(async () => {
      try {
        const { job: next } = await getResearchJob(job.id);
        setJob(next);
        if (next.status !== "running" || next.pagesRead !== job.pagesRead) refresh();
      } catch (err) {
        setJob((current) => (current ? { ...current, status: "error", phase: "error", error: err.message } : current));
      }
    }, 1500);
    return () => clearTimeout(pollRef.current);
  }, [job, refresh]);

  const handleResearch = async (event) => {
    event.preventDefault();
    if (!topic.trim()) return;
    setBusy("research");
    try {
      const { job: started } = await startResearch(topic.trim(), maxPages);
      setJob(started);
      setTopic("");
    } catch (err) {
      fail("Couldn't start the research", err);
    } finally {
      setBusy("");
    }
  };

  const handleLearnUrl = async (event) => {
    event.preventDefault();
    let value = url.trim();
    if (!value) return;
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    setBusy("url");
    try {
      await learnUrl(value);
      setUrl("");
      await refresh();
    } catch (err) {
      fail("Couldn't learn that link", err);
    } finally {
      setBusy("");
    }
  };

  const handleRemember = async (event) => {
    event.preventDefault();
    if (!memoryText.trim()) return;
    setBusy("memory");
    try {
      await addMemory(memoryText.trim());
      setMemoryText("");
      await refresh();
    } catch (err) {
      fail("Couldn't save that memory", err);
    } finally {
      setBusy("");
    }
  };

  const handleFiles = async (fileList) => {
    const files = [...(fileList || [])];
    if (!files.length) return;
    setBusy("files");
    const skipped = [];
    let learned = 0;
    for (const [index, file] of files.entries()) {
      setFileStatus(`Reading ${file.name}${files.length > 1 ? ` (${index + 1} of ${files.length})` : ""}…`);
      try {
        const doc = await ingestFile(file, { supportsVision: false, onStatus: (s) => setFileStatus(`${file.name}: ${s}`) });
        if (doc.type !== "document" || UNLEARNABLE_KINDS.has(doc.kind) || !doc.content?.trim()) {
          skipped.push(`${file.name} (no text in it to learn)`);
          continue;
        }
        await learnText({ title: file.name, text: doc.content, kind: "file", source: doc.kind });
        learned += 1;
      } catch (err) {
        skipped.push(`${file.name} (${err.message || err})`);
      }
    }
    setFileStatus("");
    setBusy("");
    if (fileInputRef.current) fileInputRef.current.value = "";
    await refresh();
    if (skipped.length) {
      showAlert?.({
        title: learned ? `Learned ${learned} file${learned === 1 ? "" : "s"}; some were skipped` : "Nothing was learned",
        message: skipped.join("\n"),
      });
    }
  };

  const handleDelete = async (item, label) => {
    const ok = await showConfirm?.({
      title: `Forget this ${label}?`,
      message: item.title || item.text,
      confirmLabel: "Forget",
      cancelLabel: "Cancel",
      danger: true,
    });
    if (showConfirm && !ok) return;
    try {
      await deleteKnowledge(item.id);
      if (viewer?.id === item.id) setViewer(null);
      await refresh();
    } catch (err) {
      fail("Couldn't delete it", err);
    }
  };

  const openDocument = async (id) => {
    try {
      const { document } = await getKnowledgeDocument(id);
      setViewer(document);
    } catch (err) {
      fail("Couldn't open it", err);
    }
  };

  const toggleSetting = async (key) => {
    try {
      const { settings } = await updateKnowledgeSettings({ [key]: !data.settings[key] });
      setData((current) => ({ ...current, settings }));
    } catch (err) {
      fail("Couldn't change the setting", err);
    }
  };

  const documents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.documents || []).filter((doc) =>
      (filter === "all" || doc.kind === filter) &&
      (!q || `${doc.title} ${doc.url} ${doc.preview} ${doc.query || ""}`.toLowerCase().includes(q)));
  }, [data, filter, query]);

  const stats = data?.stats;
  const jobRunning = job?.status === "running";
  const progress = job ? Math.min(100, Math.round(((job.phase === "done" ? job.maxPages : job.pagesRead) / Math.max(1, job.maxPages)) * 100)) : 0;

  return (
    <div className="page knowledge-page">
      <div className="page-scroll">
        <div className="page-column">
          <header className="page-header">
            <div>
              <h2 className="page-title">Knowledge</h2>
              <p className="page-subtitle">
                {stats
                  ? `${stats.documents} learned item${stats.documents === 1 ? "" : "s"} · ${stats.memories} memor${stats.memories === 1 ? "y" : "ies"} · ${formatSize(stats.chars) || "empty"}. Chats use it automatically.`
                  : "What the studio has learned. Chats use it automatically."}
              </p>
            </div>
            <button type="button" className="icon-btn" onClick={refresh} title="Refresh" aria-label="Refresh">
              <RefreshCw size={17} />
            </button>
          </header>

          {loadError && <div className="knowledge-error" role="alert">{loadError}</div>}

          {/* Research */}
          <h3 className="page-section-label">Research a topic</h3>
          <form className="knowledge-card" onSubmit={handleResearch}>
            <div className="knowledge-inline">
              <Telescope size={17} className="knowledge-inline-icon" aria-hidden="true" />
              <input
                className="knowledge-input"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g. how solid-state batteries work"
                disabled={jobRunning || busy === "research"}
                aria-label="Research topic"
              />
              <div className="segmented" role="group" aria-label="Pages to read">
                {[3, 6, 10].map((n) => (
                  <button key={n} type="button" className="segmented-item" aria-pressed={maxPages === n} onClick={() => setMaxPages(n)} disabled={jobRunning}>
                    {n} pages
                  </button>
                ))}
              </div>
              <button type="submit" className="btn btn-primary" disabled={!topic.trim() || jobRunning || busy === "research"}>
                {busy === "research" ? <LoaderCircle size={15} className="knowledge-spin" /> : null}
                Research
              </button>
            </div>
            <p className="field-hint">
              The loaded text model plans searches, reads each page, keeps notes on what's relevant and writes an overview, all saved here for future chats. Expect a minute or more per page, depending on your computer.
            </p>

            {job && (
              <div className={`knowledge-job knowledge-job-${job.status}`}>
                <div className="knowledge-job-head">
                  <div className="knowledge-job-title">
                    {jobRunning ? <LoaderCircle size={15} className="knowledge-spin" /> : <Telescope size={15} />}
                    <span>{job.topic}</span>
                  </div>
                  <div className="row-item-actions">
                    <span className="knowledge-job-phase">
                      {PHASE_LABELS[job.phase] || job.phase}
                      {job.phase === "reading" || job.status !== "running" ? ` · ${job.pagesRead} of ${job.maxPages} pages` : ""}
                    </span>
                    {jobRunning ? (
                      <button type="button" className="btn" onClick={() => cancelResearch(job.id).then(({ job: next }) => setJob(next)).catch((err) => fail("Couldn't stop it", err))}>
                        <CircleStop size={15} /> Stop
                      </button>
                    ) : (
                      <button type="button" className="icon-btn" onClick={() => setJob(null)} aria-label="Dismiss" title="Dismiss"><X size={16} /></button>
                    )}
                  </div>
                </div>
                {jobRunning && <div className="knowledge-progress"><div style={{ width: `${Math.max(4, progress)}%` }} /></div>}
                {job.error && <div className="knowledge-error">{job.error}</div>}
                <ol className="knowledge-log">
                  {(job.log || []).slice(-6).map((entry, i) => <li key={`${entry.at}-${i}`}>{entry.message}</li>)}
                </ol>
                {job.resultDocId && (
                  <button type="button" className="btn" onClick={() => openDocument(job.resultDocId)}>
                    <FileText size={15} /> Read the overview
                  </button>
                )}
              </div>
            )}
          </form>

          {/* Teach */}
          <h3 className="page-section-label">Teach it</h3>
          <div className="knowledge-card knowledge-teach">
            <form className="knowledge-inline" onSubmit={handleLearnUrl}>
              <Link2 size={17} className="knowledge-inline-icon" aria-hidden="true" />
              <input
                className="knowledge-input"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="Paste a link to a page, PDF or document"
                disabled={busy === "url"}
                aria-label="Link to learn"
              />
              <button type="submit" className="btn" disabled={!url.trim() || busy === "url"}>
                {busy === "url" && <LoaderCircle size={15} className="knowledge-spin" />} Learn page
              </button>
            </form>
            <form className="knowledge-inline" onSubmit={handleRemember}>
              <BookmarkCheck size={17} className="knowledge-inline-icon" aria-hidden="true" />
              <input
                className="knowledge-input"
                value={memoryText}
                onChange={(e) => setMemoryText(e.target.value)}
                placeholder="A fact to remember, e.g. I live in Lisbon and use metric units"
                disabled={busy === "memory"}
                aria-label="Fact to remember"
                maxLength={1000}
              />
              <button type="submit" className="btn" disabled={!memoryText.trim() || busy === "memory"}>Remember</button>
            </form>
            <div className="knowledge-inline">
              <Upload size={17} className="knowledge-inline-icon" aria-hidden="true" />
              <span className="knowledge-inline-text">{fileStatus || "PDFs, Word, Excel, PowerPoint, EPUB, text, code, audio and video (transcribed)"}</span>
              <input ref={fileInputRef} type="file" multiple hidden onChange={(e) => handleFiles(e.target.files)} />
              <button type="button" className="btn" onClick={() => fileInputRef.current?.click()} disabled={busy === "files"}>
                {busy === "files" && <LoaderCircle size={15} className="knowledge-spin" />} Add files
              </button>
            </div>
            <p className="field-hint">In chat you can also say "remember that…" and it's saved here.</p>
          </div>

          {/* Memories */}
          <h3 className="page-section-label">Memories{data?.memories?.length ? ` (${data.memories.length})` : ""}</h3>
          {data?.memories?.length ? (
            <ul className="row-list">
              {data.memories.map((memory) => (
                <li key={memory.id} className="row-item">
                  <BookmarkCheck size={16} className="knowledge-row-icon" aria-hidden="true" />
                  <div className="row-item-main">
                    <div className="row-item-title">{memory.text}</div>
                    <div className="row-item-meta">{memory.source === "chat" ? "From a chat" : "Added here"} · {formatDate(memory.createdAt)}</div>
                  </div>
                  <div className="row-item-actions">
                    <button type="button" className="icon-btn danger" onClick={() => handleDelete(memory, "memory")} aria-label={`Forget: ${memory.text}`} title="Forget">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="row-list"><div className="empty-state">No memories yet. Add one above, or tell the chat "remember that…".</div></div>
          )}

          {/* Library */}
          <div className="knowledge-library-head">
            <h3 className="page-section-label">Library</h3>
            <label className="search-field knowledge-search">
              <Search size={15} aria-hidden="true" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter" aria-label="Filter the library" />
              {query && <button type="button" className="icon-btn" onClick={() => setQuery("")} aria-label="Clear filter"><X size={14} /></button>}
            </label>
          </div>
          <div className="segmented knowledge-filters" role="tablist" aria-label="Kind">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" role="tab" className="segmented-item" aria-selected={filter === f.key} onClick={() => setFilter(f.key)}>
                {f.label}{f.key !== "all" && stats?.byKind?.[f.key] ? ` ${stats.byKind[f.key]}` : ""}
              </button>
            ))}
          </div>
          {documents.length ? (
            <ul className="row-list">
              {documents.map((doc) => (
                <li key={doc.id} className="row-item">
                  {doc.kind === "research" ? <Telescope size={16} className="knowledge-row-icon" aria-hidden="true" />
                    : doc.kind === "web" || doc.kind === "url" ? <Globe2 size={16} className="knowledge-row-icon" aria-hidden="true" />
                    : doc.kind === "note" ? <NotebookPen size={16} className="knowledge-row-icon" aria-hidden="true" />
                    : <FileText size={16} className="knowledge-row-icon" aria-hidden="true" />}
                  <button type="button" className="row-item-main knowledge-row-button" onClick={() => openDocument(doc.id)}>
                    <div className="row-item-title">{doc.title}</div>
                    <div className="row-item-meta">
                      {KIND_LABELS[doc.kind] || doc.kind}
                      {doc.url ? ` · ${hostOf(doc.url)}` : ""}
                      {doc.query && doc.kind !== "research" ? ` · searched "${doc.query}"` : ""}
                      {` · ${formatSize(doc.chars)} · ${formatDate(doc.updatedAt)}`}
                    </div>
                  </button>
                  <div className="row-item-actions">
                    {doc.url && (
                      <a className="icon-btn" href={doc.url} target="_blank" rel="noreferrer" aria-label="Open the original" title="Open the original">
                        <ExternalLink size={16} />
                      </a>
                    )}
                    <button type="button" className="icon-btn danger" onClick={() => handleDelete(doc, "item")} aria-label={`Forget: ${doc.title}`} title="Forget">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="row-list">
              <div className="empty-state">
                {data?.documents?.length
                  ? "Nothing matches."
                  : <><div className="empty-state-title">Nothing learned yet</div>Research a topic, learn a link or a file, or chat with Web on: pages it reads are kept here.</>}
              </div>
            </div>
          )}

          {/* Settings */}
          {data?.settings && (
            <>
              <h3 className="page-section-label">Learning</h3>
              <ul className="row-list">
                <li className="row-item">
                  <div className="row-item-main">
                    <div className="row-item-title">Keep pages from web searches</div>
                    <div className="row-item-meta">When a chat searches the web, the pages it reads are added to the library.</div>
                  </div>
                  <input type="checkbox" className="knowledge-switch" checked={data.settings.autoLearnWeb} onChange={() => toggleSetting("autoLearnWeb")} aria-label="Keep pages from web searches" />
                </li>
                <li className="row-item">
                  <div className="row-item-main">
                    <div className="row-item-title">Remember when asked in chat</div>
                    <div className="row-item-meta">Messages like "remember that…" or "from now on…" are saved as memories.</div>
                  </div>
                  <input type="checkbox" className="knowledge-switch" checked={data.settings.autoRemember} onChange={() => toggleSetting("autoRemember")} aria-label="Remember when asked in chat" />
                </li>
              </ul>
              <p className="field-hint knowledge-path">Stored on this computer in {data.path}</p>
            </>
          )}
        </div>
      </div>

      {viewer && (
        <div className="app-dialog-backdrop" role="presentation" onClick={() => setViewer(null)}>
          <div className="app-dialog knowledge-viewer" role="dialog" aria-modal="true" aria-labelledby="knowledge-viewer-title" onClick={(e) => e.stopPropagation()}>
            <div className="knowledge-viewer-head">
              <div>
                <h3 id="knowledge-viewer-title" className="app-dialog-title">{viewer.title}</h3>
                <div className="row-item-meta">
                  {KIND_LABELS[viewer.kind] || viewer.kind} · {formatSize(viewer.chars)} · {formatDate(viewer.updatedAt)}
                  {viewer.url && <> · <a href={viewer.url} target="_blank" rel="noreferrer">{hostOf(viewer.url)}</a></>}
                </div>
              </div>
              <button type="button" className="icon-btn" onClick={() => setViewer(null)} aria-label="Close"><X size={18} /></button>
            </div>
            <div className="knowledge-viewer-text">{viewer.text}</div>
            <div className="app-dialog-actions">
              <button type="button" className="btn btn-danger" onClick={() => handleDelete(viewer, "item")}><Trash2 size={15} /> Forget</button>
              <button type="button" className="btn btn-primary" onClick={() => setViewer(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

