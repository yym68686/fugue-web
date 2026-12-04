"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  ConsoleAppDetail,
  FilesystemEntry,
  FilesystemFile,
  FilesystemTree,
} from "@/lib/fugue/console";
import { readFilesystem } from "@/lib/console/filesystem-read";
import { fmtBytes, fmtDate } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import CopyValue from "@/components/ui/CopyValue";
import type { TranslateFn } from "@/lib/i18n/translate";
import { FileTreeSkeleton, WorkbenchSkeleton } from "./WorkbenchSkeleton";

import {
  ConfirmDialog,
  EmptyState,
  RefreshButton,
  TabError,
  callConsole,
} from "./shared";

const MAX_EDIT_BYTES = 262144; // matches the backend read cap (max_bytes)

/** Shape of a successfully-loaded directory level. */
type DirNode = {
  entries: FilesystemEntry[];
  loading: boolean;
  error: string | null;
};

function isDir(kind: FilesystemEntry["kind"]): boolean {
  return kind === "dir";
}

/** Depth of a path for indentation ("/" = 0, "/etc" = 1, "/etc/x" = 2). */
function pathDepth(p: string): number {
  const trimmed = p.replace(/^\/+|\/+$/g, "");
  return trimmed === "" ? 0 : trimmed.split("/").length;
}

export default function FilesBrowser({ app }: { app: ConsoleAppDetail }) {
  const t = useT();
  const base = `/api/console/apps/${encodeURIComponent(app.id)}`;

  // Pin one pod for the whole browse/edit session so reads stay consistent
  // across replicas. Learned from the first (root) tree response.
  const [pod, setPod] = useState<string | null>(null);
  const [root, setRoot] = useState<FilesystemTree | null>(null);
  const [rootLoading, setRootLoading] = useState(true);
  const [rootError, setRootError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  // Per-directory-path children, expansion state, and the selected file.
  const [dirs, setDirs] = useState<Record<string, DirNode>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);

  const browsing = useRef<AbortController | null>(null);
  const pendingDirs = useRef(new Set<string>());
  const tree = useRef<HTMLDivElement>(null);
  const directoryScroll = useRef(0);

  const treeUrl = useCallback(
    (path: string) => {
      const params = new URLSearchParams();
      if (path) params.set("path", path);
      if (pod) params.set("pod", pod);
      const qs = params.toString();
      return `${base}/filesystem/tree${qs ? `?${qs}` : ""}`;
    },
    [base, pod],
  );

  // Load the root level (path=""). Also captures the pod to pin the session.
  useEffect(() => {
    const ctrl = new AbortController();
    browsing.current = ctrl;
    pendingDirs.current = new Set();
    setDirs({});
    setExpanded(new Set());
    setSelected(null);
    directoryScroll.current = 0;
    setRootLoading(true);
    setRootError(null);
    setRoot(null);
    setPod(null);
    readFilesystem<FilesystemTree>(`${base}/filesystem/tree`, ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setRoot(data);
        if (data.pod) setPod(data.pod);
        setRootLoading(false);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setRootError(err instanceof Error ? err.message : "Failed to load.");
        setRootLoading(false);
      });
    return () => ctrl.abort();
  }, [base, revision]);

  // Fetch (or refetch) one directory's children.
  const loadDir = useCallback(
    async (path: string) => {
      const signal = browsing.current?.signal;
      const pending = pendingDirs.current;
      if (!signal || signal.aborted || pending.has(path)) return;
      pending.add(path);
      setDirs((prev) => ({
        ...prev,
        [path]: { entries: prev[path]?.entries ?? [], loading: true, error: null },
      }));
      try {
        const data = await readFilesystem<FilesystemTree>(treeUrl(path), signal);
        if (signal.aborted) return;
        setDirs((prev) => ({
          ...prev,
          [path]: { entries: data.entries ?? [], loading: false, error: null },
        }));
      } catch (err) {
        if (signal.aborted) return;
        setDirs((prev) => ({
          ...prev,
          [path]: {
            entries: [],
            loading: false,
            error: err instanceof Error ? err.message : "Failed to load.",
          },
        }));
      } finally {
        pending.delete(path);
      }
    },
    [treeUrl],
  );

  const toggleDir = useCallback(
    (path: string) => {
      if (!expanded.has(path) && (!dirs[path] || dirs[path].error)) void loadDir(path);
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      });
    },
    [dirs, expanded, loadDir],
  );

  const refreshAll = useCallback(() => {
    browsing.current?.abort();
    setRevision((previous) => previous + 1);
  }, []);

  function selectFile(path: string) {
    directoryScroll.current = tree.current?.scrollTop ?? 0;
    setSelected(path);
  }

  function closeFile() {
    setSelected(null);
    requestAnimationFrame(() => {
      if (tree.current) tree.current.scrollTop = directoryScroll.current;
    });
  }

  // Flatten the lazily-loaded tree into ordered, indented rows for rendering.
  const rows = useMemo(
    () => (root ? flattenTree(root.entries, dirs, expanded) : []),
    [root, dirs, expanded],
  );

  return (
    <div className="fs-frame">
      <div className="fs-frame-h">
        <h3>{t("Files")}</h3>
        {root?.pod && (
          <span className="chip fs-pod" title={root.pod}>
            {root.pod}
          </span>
        )}
        {root?.workspace_root && <span className="fs-root"><CopyValue value={root.workspace_root} label={t("Workspace path")} /></span>}
        <div className="tail">
          <RefreshButton onClick={refreshAll} />
        </div>
      </div>

      {rootLoading && <WorkbenchSkeleton section="file-tree" />}
      {rootError && (
        <div style={{ padding: 14 }}>
          <div role="alert"><TabError message={t(rootError)} /></div>
        </div>
      )}

      {!rootLoading && !rootError && root && (
        <div className={`fs-split${selected ? " fs-selected" : ""}`}>
          <div className="fs-side" ref={tree}>
            {rows.length === 0 ? (
              <EmptyState message={t("No files")} />
            ) : (
              <div role="tree">
                {rows.map((r) => (
                  <Fragment key={r.entry.path}>
                    <FileRow
                      entry={r.entry}
                      depth={r.depth}
                      expanded={expanded.has(r.entry.path)}
                      loading={dirs[r.entry.path]?.loading ?? false}
                      selected={selected === r.entry.path}
                      onToggle={toggleDir}
                      onSelect={selectFile}
                      t={t}
                    />
                    {expanded.has(r.entry.path) && dirs[r.entry.path]?.loading && (
                      <div role="treeitem" aria-hidden="true" style={{ paddingInlineStart: (r.depth + 1) * 14 }}>
                        <div className="sk-content"><FileTreeSkeleton nested /></div>
                      </div>
                    )}
                    {expanded.has(r.entry.path) && dirs[r.entry.path]?.error && (
                      <div className="fs-read-error" style={{ marginInlineStart: Math.min(r.depth + 1, 7) * 14 }}>
                        <div role="alert"><TabError message={t(dirs[r.entry.path].error!)} /></div>
                        <button type="button" className="btn sm" aria-label={t("Retry opening {name}", { name: r.entry.name })}
                          onClick={(event) => {
                            const row = event.currentTarget.parentElement?.previousElementSibling;
                            if (row instanceof HTMLElement) row.focus({ preventScroll: true });
                            void loadDir(r.entry.path);
                          }}>{t("Retry")}</button>
                      </div>
                    )}
                  </Fragment>
                ))}
              </div>
            )}
          </div>

          <div className="fs-main">
            {selected ? (
              <FileViewer
                key={`${pod ?? ""}:${selected}`}
                base={base}
                path={selected}
                pod={pod}
                onClose={closeFile}
                t={t}
              />
            ) : (
              <div className="fs-blank">{t("Select a file to view its contents")}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

type FlatRow = { entry: FilesystemEntry; depth: number };

/**
 * Depth-first flatten of the lazily-loaded tree: a directory's children are
 * spliced in right after it when it is expanded and its level has loaded.
 */
function flattenTree(
  entries: FilesystemEntry[],
  dirs: Record<string, DirNode>,
  expanded: Set<string>,
): FlatRow[] {
  const out: FlatRow[] = [];
  const walk = (list: FilesystemEntry[]) => {
    for (const entry of list) {
      out.push({ entry, depth: pathDepth(entry.path) });
      if (isDir(entry.kind) && expanded.has(entry.path)) {
        const child = dirs[entry.path];
        if (child && !child.error) walk(child.entries);
      }
    }
  };
  walk(entries);
  return out;
}

function FileRow({
  entry,
  depth,
  expanded,
  loading,
  selected,
  onToggle,
  onSelect,
  t,
}: {
  entry: FilesystemEntry;
  depth: number;
  expanded: boolean;
  loading: boolean;
  selected: boolean;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
  t: TranslateFn;
}) {
  const dir = isDir(entry.kind);
  const symlink = entry.kind === "symlink";
  const activate = () => (dir ? onToggle(entry.path) : onSelect(entry.path));

  // The rail shows size only; the full detail rides along as a tooltip.
  const kindLabel = dir ? t("Directory") : symlink ? t("Symlink") : fmtBytes(entry.size ?? 0);
  const title = entry.modified_at
    ? `${entry.path} — ${kindLabel} · ${fmtDate(entry.modified_at)}`
    : `${entry.path} — ${kindLabel}`;

  return (
    <div
      className={`fs-row${selected ? " selected" : ""}`}
      style={{ paddingLeft: 8 + depth * 14 }}
      role="treeitem"
      aria-expanded={dir ? expanded : undefined}
      aria-busy={loading || undefined}
      aria-selected={selected}
      tabIndex={0}
      title={title}
      onClick={activate}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      }}
    >
      <span className="fs-caret">
        {dir ? (
          <span className="tree-toggle-symbol" aria-hidden="true">{expanded ? "−" : "+"}</span>
        ) : null}
      </span>
      <span className={`fs-icon ${dir ? "dir" : symlink ? "link" : "file"}`} aria-hidden>
        {dir ? "▮" : symlink ? "↳" : "▫"}
      </span>
      <span className="fs-name mono">{entry.name}</span>
      <span className="fs-size">{dir || symlink ? "" : fmtBytes(entry.size ?? 0)}</span>
    </div>
  );
}

function FileViewer({
  base,
  path,
  pod,
  onClose,
  t,
}: {
  base: string;
  path: string;
  pod: string | null;
  onClose: () => void;
  t: TranslateFn;
}) {
  const [file, setFile] = useState<FilesystemFile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState("");
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [discarding, setDiscarding] = useState(false);

  const fileUrl = useMemo(() => {
    const params = new URLSearchParams({ path });
    if (pod) params.set("pod", pod);
    return `${base}/filesystem/file?${params.toString()}`;
  }, [base, path, pod]);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    setDirty(false);
    readFilesystem<FilesystemFile>(fileUrl, ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setFile(data);
        setDraft(data.encoding === "base64" ? "" : data.content ?? "");
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Failed to load.");
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [fileUrl, revision]);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const isBinary = file?.encoding === "base64";
  const isTruncated = Boolean(file?.truncated);
  // Editing is only safe for whole, text files. A truncated buffer would drop
  // the file's tail on save; binary content cannot round-trip through the
  // utf-8 textarea. Both disable Save.
  const canEdit = Boolean(file && pod && !loading && !error && !isBinary && !isTruncated);

  async function save() {
    await callConsole(`${base.replace("/api/console", "")}/filesystem/file`, {
      method: "PUT",
      body: { path, content: draft, ...(pod ? { pod } : {}) },
    });
    setConfirming(false);
    setDirty(false);
    // Reflect the saved content as the new baseline.
    setFile((prev) => (prev ? { ...prev, content: draft } : prev));
  }

  return (
    <>
      <div className="fs-filebar">
        <span className="fs-filebar-path mono" title={path}>
          {path}
        </span>
        {file && (
          <span className="fs-filebar-meta">
            {fmtBytes(file.size ?? 0)}
            {file.modified_at ? ` · ${fmtDate(file.modified_at)}` : ""}
          </span>
        )}
        <div className="fs-filebar-actions">
          {canEdit && (
            <button
              type="button"
              className="btn primary sm"
              disabled={!dirty}
              onClick={() => setConfirming(true)}
            >
              {t("Save")}
            </button>
          )}
          <button type="button" className="btn ghost sm" onClick={() => dirty ? setDiscarding(true) : onClose()}>
            {t("Back to files")}
          </button>
        </div>
      </div>

      <div className="fs-pane">
        {loading && <WorkbenchSkeleton section="file" />}
        {error && (
          <div className="fs-read-error">
            <div role="alert"><TabError message={t(error)} /></div>
            <button type="button" className="btn sm" onClick={() => setRevision((previous) => previous + 1)}>{t("Retry")}</button>
          </div>
        )}

        {!loading && !error && file && (
          <>
            {isBinary ? (
              <div className="fs-blank">{t("Binary file — preview not available.")}</div>
            ) : (
              <>
                {isTruncated && (
                  <div style={{ padding: "12px 12px 0" }}>
                    <div className="wb-alert err">
                      {t(
                        "File is too large; showing the first {size} only. Editing is disabled to avoid data loss.",
                        { size: fmtBytes(MAX_EDIT_BYTES) },
                      )}
                    </div>
                  </div>
                )}
                <textarea
                  aria-label={path}
                  className="fs-code mono"
                  value={draft}
                  spellCheck={false}
                  readOnly={!canEdit}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setDirty(e.target.value !== (file.content ?? ""));
                  }}
                />
              </>
            )}
          </>
        )}
      </div>

      {confirming && (
        <ConfirmDialog
          title={t("Save file")}
          body={
            <p>
              {t('Write changes to "{path}" in the live container? This overwrites the current file.', {
                path,
              })}
              {pod && <><br />Pod: <code>{pod}</code></>}
            </p>
          }
          confirmLabel={t("Save")}
          onConfirm={save}
          onCancel={() => setConfirming(false)}
        />
      )}
      {discarding && <ConfirmDialog
        title={t("Discard unsaved edits?")}
        body={<p><code>{path}</code></p>}
        confirmLabel={t("Discard edits")}
        danger
        onCancel={() => setDiscarding(false)}
        onConfirm={async () => { setDiscarding(false); onClose(); }}
      />}
    </>
  );
}
