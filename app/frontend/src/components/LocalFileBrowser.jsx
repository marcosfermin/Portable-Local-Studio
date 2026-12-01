import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp, ChevronRight, Eye, EyeOff, File as FileIcon, FileText, Folder, FolderOpen,
  HardDrive, Home, Image as ImageIcon, LoaderCircle, Music, Search, Video, X, Archive,
} from "lucide-react";
import { formatBytes, getLocalFileRoots, listLocalDirectory, pickLocalFiles } from "../services/api";
import "../styles/files.css";

const LAST_DIR_KEY = "localFileBrowser.lastDir";

function iconFor(entry) {
  if (entry.isDir) return Folder;
  const ext = entry.name.toLowerCase().split(".").pop();
  if (/^(png|jpe?g|gif|webp|bmp|avif|heic|tiff?|svg|ico)$/.test(ext)) return ImageIcon;
  if (/^(mp3|wav|m4a|aac|ogg|opus|flac|aiff?)$/.test(ext)) return Music;
  if (/^(mp4|mov|mkv|avi|webm|m4v)$/.test(ext)) return Video;
  if (/^(zip|tar|gz|tgz|7z|rar|bz2|xz)$/.test(ext)) return Archive;
  if (/^(txt|md|pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|csv|json|epub)$/.test(ext)) return FileText;
  return FileIcon;
}

function rootIcon(root) {
  if (root.name === "Home") return Home;
  if (/^[A-Z]:$/.test(root.name) || root.name === "Computer" || /^\/(Volumes|media|mnt|run)/.test(root.path)) return HardDrive;
  return FolderOpen;
}

// Splits a path into clickable crumbs, for both "/" and "C:\" style paths
function crumbsFor(fullPath, sep) {
  if (!fullPath) return [];
  const isWindows = sep === "\\";
  const parts = fullPath.split(/[\\/]/).filter(Boolean);
  const crumbs = [];
  let acc = isWindows ? "" : "/";
  if (!isWindows) crumbs.push({ label: "/", path: "/" });
  parts.forEach((part, i) => {
    if (isWindows) acc = i === 0 ? `${part}\\` : `${acc}${acc.endsWith("\\") ? "" : "\\"}${part}`;
    else acc = `${acc}${acc.endsWith("/") ? "" : "/"}${part}`;
    crumbs.push({ label: part, path: acc });
  });
  return crumbs;
}

/**
 * Modal for choosing files from this computer through the local server.
 * onAttach(paths) receives absolute paths; the caller reads and ingests them.
 */
export default function LocalFileBrowser({ open, onClose, onAttach }) {
  const [roots, setRoots] = useState([]);
  const [listing, setListing] = useState(null);
  const [pathInput, setPathInput] = useState("");
  const [filter, setFilter] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [selected, setSelected] = useState(() => new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pickingNative, setPickingNative] = useState(false);
  const lastClickedRef = useRef(null);
  const dialogRef = useRef(null);

  const navigate = useCallback(async (dirPath) => {
    setLoading(true);
    setError("");
    try {
      const data = await listLocalDirectory(dirPath, { showHidden });
      setListing(data);
      setPathInput(data.path);
      setFilter("");
      lastClickedRef.current = null;
      try { localStorage.setItem(LAST_DIR_KEY, data.path); } catch (_) {}
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setLoading(false);
    }
  }, [showHidden]);

  useEffect(() => {
    if (!open) return;
    setSelected(new Map());
    let cancelled = false;
    (async () => {
      try {
        const data = await getLocalFileRoots();
        if (cancelled) return;
        setRoots(data.roots || []);
        let start = "";
        try { start = localStorage.getItem(LAST_DIR_KEY) || ""; } catch (_) {}
        try {
          const first = await listLocalDirectory(start || data.home, { showHidden });
          if (cancelled) return;
          setListing(first);
          setPathInput(first.path);
        } catch (_) {
          if (start) await navigate(data.home);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || String(err));
      }
    })();
    return () => { cancelled = true; };
    // Only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Re-list when "show hidden" changes
  useEffect(() => {
    if (open && listing?.path) navigate(listing.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showHidden]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onCloseRef.current(); };
    window.addEventListener("keydown", onKey);
    dialogRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const visibleEntries = useMemo(() => {
    const entries = listing?.entries || [];
    const q = filter.trim().toLowerCase();
    return q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries;
  }, [listing, filter]);

  const toggleFile = (entry, event) => {
    setSelected((prev) => {
      const next = new Map(prev);
      const files = visibleEntries.filter((e) => !e.isDir);
      if (event?.shiftKey && lastClickedRef.current) {
        const a = files.findIndex((e) => e.path === lastClickedRef.current);
        const b = files.findIndex((e) => e.path === entry.path);
        if (a !== -1 && b !== -1) {
          const [from, to] = a < b ? [a, b] : [b, a];
          files.slice(from, to + 1).forEach((e) => next.set(e.path, e));
          return next;
        }
      }
      if (next.has(entry.path)) next.delete(entry.path);
      else next.set(entry.path, entry);
      return next;
    });
    lastClickedRef.current = entry.path;
  };

  const selectAllFiles = () => {
    setSelected((prev) => {
      const next = new Map(prev);
      visibleEntries.filter((e) => !e.isDir).forEach((e) => next.set(e.path, e));
      return next;
    });
  };

  const attach = (paths) => {
    if (!paths.length) return;
    onAttach(paths);
    onClose();
  };

  const handleNativePicker = async () => {
    setPickingNative(true);
    setError("");
    try {
      const paths = await pickLocalFiles();
      if (paths.length) attach(paths);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setPickingNative(false);
    }
  };

  if (!open) return null;

  const selectedEntries = Array.from(selected.values());
  const selectedSize = selectedEntries.reduce((sum, e) => sum + (e.size || 0), 0);
  const crumbs = crumbsFor(listing?.path, listing?.sep);

  return (
    <div className="files-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="files-dialog" role="dialog" aria-modal="true" aria-labelledby="files-title" tabIndex={-1} ref={dialogRef}>
        <header className="files-header">
          <h3 id="files-title">Attach files from this computer</h3>
          <button type="button" className="files-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <div className="files-body">
          <nav className="files-places" aria-label="Places">
            {roots.map((root) => {
              const Icon = rootIcon(root);
              const active = listing?.path === root.path;
              return (
                <button key={root.path} type="button" className={`files-place ${active ? "active" : ""}`} onClick={() => navigate(root.path)} title={root.path}>
                  <Icon size={15} aria-hidden="true" />
                  <span>{root.name}</span>
                </button>
              );
            })}
          </nav>

          <section className="files-main">
            <form
              className="files-pathbar"
              onSubmit={(e) => { e.preventDefault(); navigate(pathInput); }}
            >
              <button type="button" className="files-icon-btn" onClick={() => listing?.parent && navigate(listing.parent)} disabled={!listing?.parent || loading} aria-label="Up one folder" title="Up one folder">
                <ArrowUp size={16} />
              </button>
              <input
                className="files-path-input"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                aria-label="Folder path"
                spellCheck={false}
                placeholder="Type or paste a folder path, then press Enter"
              />
              <div className="files-filter">
                <Search size={14} aria-hidden="true" />
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter" aria-label="Filter this folder" />
              </div>
              <button
                type="button"
                className={`files-icon-btn ${showHidden ? "active" : ""}`}
                onClick={() => setShowHidden((v) => !v)}
                aria-pressed={showHidden}
                title={showHidden ? "Hide hidden files" : "Show hidden files"}
              >
                {showHidden ? <Eye size={16} /> : <EyeOff size={16} />}
              </button>
            </form>

            <div className="files-crumbs" aria-label="Current folder">
              {crumbs.map((crumb, i) => (
                <React.Fragment key={crumb.path}>
                  {i > 0 && <ChevronRight size={12} aria-hidden="true" />}
                  <button type="button" onClick={() => navigate(crumb.path)}>{crumb.label}</button>
                </React.Fragment>
              ))}
            </div>

            {error && <div className="files-error" role="alert">{error}</div>}

            <div className="files-list" role="listbox" aria-multiselectable="true" aria-busy={loading}>
              {loading && !listing && (
                <div className="files-empty"><LoaderCircle size={18} className="files-spin" /> Loading…</div>
              )}
              {listing && visibleEntries.length === 0 && !loading && (
                <div className="files-empty">{filter ? "Nothing matches that filter." : "This folder is empty."}</div>
              )}
              {visibleEntries.map((entry) => {
                const Icon = iconFor(entry);
                const isSelected = selected.has(entry.path);
                return (
                  <div
                    key={entry.path}
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={0}
                    className={`files-row ${entry.isDir ? "dir" : ""} ${isSelected ? "selected" : ""}`}
                    onClick={(e) => (entry.isDir ? navigate(entry.path) : toggleFile(entry, e))}
                    onDoubleClick={() => { if (!entry.isDir) attach([entry.path]); }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") { e.preventDefault(); entry.isDir ? navigate(entry.path) : attach(isSelected ? Array.from(selected.keys()) : [entry.path]); }
                      if (e.key === " " && !entry.isDir) { e.preventDefault(); toggleFile(entry, e); }
                    }}
                    title={entry.path}
                  >
                    {!entry.isDir ? (
                      <input type="checkbox" checked={isSelected} readOnly tabIndex={-1} aria-hidden="true" />
                    ) : <span className="files-check-spacer" />}
                    <Icon size={16} aria-hidden="true" className="files-row-icon" />
                    <span className="files-row-name">{entry.name}</span>
                    <span className="files-row-size">{entry.isDir ? "" : entry.size != null ? formatBytes(entry.size) : ""}</span>
                    <span className="files-row-date">{entry.modified ? new Date(entry.modified).toLocaleDateString() : ""}</span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <footer className="files-footer">
          <div className="files-footer-left">
            <button type="button" className="btn" onClick={handleNativePicker} disabled={pickingNative}>
              {pickingNative ? <LoaderCircle size={14} className="files-spin" /> : <FolderOpen size={14} />}
              <span>System dialog…</span>
            </button>
            <button type="button" className="btn" onClick={selectAllFiles} disabled={!visibleEntries.some((e) => !e.isDir)}>
              Select all files
            </button>
          </div>
          <div className="files-footer-right">
            <span className="files-selection-summary">
              {selectedEntries.length > 0 ? `${selectedEntries.length} selected · ${formatBytes(selectedSize)}` : "Click files to select · double-click to attach"}
            </span>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => attach(Array.from(selected.keys()))} disabled={selectedEntries.length === 0}>
              Attach{selectedEntries.length > 0 ? ` ${selectedEntries.length}` : ""}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
