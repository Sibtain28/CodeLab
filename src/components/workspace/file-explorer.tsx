"use client";

import {
  Check,
  ChevronRight,
  ChevronsDownUp,
  Copy,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  LoaderCircle,
  MoreVertical,
  Pencil,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import { peerBg } from "@/lib/mock/people";
import type { WorkspacePeer } from "@/lib/mock/workspace";
import { FileIcon } from "./file-icon";

interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
}

/** Builds a sorted folder tree (folders first) from flat file paths. */
export function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", children: [] };
  for (const path of paths) {
    const parts = path.split("/");
    let node = root;
    parts.forEach((part, i) => {
      const isFile = i === parts.length - 1;
      const childPath = parts.slice(0, i + 1).join("/");
      node.children ??= [];
      let child = node.children.find((c) => c.name === part && !!c.children === !isFile);
      if (!child) {
        child = isFile ? { name: part, path: childPath } : { name: part, path: childPath, children: [] };
        node.children.push(child);
      }
      node = child;
    });
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (!!a.children !== !!b.children) return a.children ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    nodes.forEach((n) => n.children && sort(n.children));
  };
  sort(root.children!);
  return root.children!;
}

export function allFolders(paths: string[]): string[] {
  const set = new Set<string>();
  for (const p of paths) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) set.add(parts.slice(0, i).join("/"));
  }
  return [...set];
}

const VALID_PATH = /^(?!\/)(?!.*\/\/)[\w.-]+(?:\/[\w.-]+)*$/;
const SEGMENT = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,64}$/;

interface ContextMenuState {
  x: number;
  y: number;
  kind: "file" | "folder";
  path: string;
  name: string;
}

export function FileExplorer({
  workspaceName,
  paths,
  activePath,
  dirty,
  expanded,
  onToggleFolder,
  onCollapseAll,
  onOpenFile,
  onCreateFile,
  onDeleteFile,
  onRenameFile,
  onCreateFolder,
  onDeleteFolder,
  onRenameFolder,
  peers,
  readOnly = false,
}: {
  workspaceName: string;
  paths: string[];
  activePath: string | null;
  dirty: Set<string>;
  expanded: Set<string>;
  onToggleFolder: (path: string) => void;
  onCollapseAll: () => void;
  onOpenFile: (path: string) => void;
  /** Resolves to an error message, or null once the file exists. */
  onCreateFile: (path: string) => string | null | Promise<string | null>;
  onDeleteFile?: (path: string) => string | null | Promise<string | null>;
  onRenameFile?: (oldPath: string, newPath: string) => string | null | Promise<string | null>;
  onCreateFolder?: (folderPath: string) => string | null | Promise<string | null>;
  onDeleteFolder?: (folderPath: string) => string | null | Promise<string | null>;
  onRenameFolder?: (oldFolderPath: string, newFolderPath: string) => string | null | Promise<string | null>;
  peers: WorkspacePeer[];
  /** View-only members can't create or modify files. */
  readOnly?: boolean;
}) {
  const tree = useMemo(() => buildTree(paths), [paths]);

  // File / folder creation state
  const [creationMode, setCreationMode] = useState<"file" | "folder" | null>(null);
  const [creationParent, setCreationParent] = useState<string>("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingCreate, setPendingCreate] = useState(false);

  // Context menu state
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState<{ kind: "file" | "folder"; path: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Inline renaming state
  const [renaming, setRenaming] = useState<{ kind: "file" | "folder"; path: string; name: string } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [pendingRename, setPendingRename] = useState(false);

  // Copied indicator
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const peersByFile = useMemo(() => {
    const map = new Map<string, WorkspacePeer[]>();
    for (const p of peers) {
      if (!p.file) continue;
      map.set(p.file, [...(map.get(p.file) ?? []), p]);
    }
    return map;
  }, [peers]);

  // Close context menu on outside click or escape
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: MouseEvent | PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [contextMenu]);

  function startCreation(mode: "file" | "folder", parent = "") {
    setCreationMode(mode);
    setCreationParent(parent);
    setDraft(parent ? `${parent}/` : "");
    setError(null);
  }

  function cancelCreation() {
    setCreationMode(null);
    setCreationParent("");
    setDraft("");
    setError(null);
  }

  async function submitCreate(e: FormEvent) {
    e.preventDefault();
    if (pendingCreate) return;
    const path = draft.trim();
    if (!VALID_PATH.test(path)) {
      setError("Use letters, numbers, dots, dashes and / for folders.");
      return;
    }
    setPendingCreate(true);
    let err: string | null = null;
    try {
      if (creationMode === "folder") {
        if (onCreateFolder) {
          err = await onCreateFolder(path);
        } else {
          err = await onCreateFile(`${path}/.gitkeep`);
        }
      } else {
        err = await onCreateFile(path);
      }
    } catch {
      err = "Couldn't reach the server. Try again.";
    } finally {
      setPendingCreate(false);
    }
    if (err) {
      setError(err);
      return;
    }
    cancelCreation();
  }

  function startRename(node: TreeNode, kind: "file" | "folder") {
    setRenaming({ kind, path: node.path, name: node.name });
    setRenameDraft(node.name);
    setRenameError(null);
    setContextMenu(null);
  }

  async function submitRename(e?: FormEvent) {
    e?.preventDefault();
    if (!renaming || pendingRename) return;
    const newName = renameDraft.trim();
    if (!newName || newName === renaming.name) {
      setRenaming(null);
      return;
    }
    if (!SEGMENT.test(newName)) {
      setRenameError("Invalid name. Letters, numbers, dots, dashes only.");
      return;
    }

    const parent = renaming.path.includes("/")
      ? renaming.path.slice(0, renaming.path.lastIndexOf("/") + 1)
      : "";
    const newPath = `${parent}${newName}`;

    setPendingRename(true);
    let err: string | null = null;
    try {
      if (renaming.kind === "folder") {
        err = (await onRenameFolder?.(renaming.path, newPath)) ?? null;
      } else {
        err = (await onRenameFile?.(renaming.path, newPath)) ?? null;
      }
    } catch {
      err = "Failed to rename. Try again.";
    } finally {
      setPendingRename(false);
    }

    if (err) {
      setRenameError(err);
      return;
    }
    setRenaming(null);
    setRenameDraft("");
    setRenameError(null);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    let err: string | null = null;
    try {
      if (deleteTarget.kind === "folder") {
        err = (await onDeleteFolder?.(deleteTarget.path)) ?? null;
      } else {
        err = (await onDeleteFile?.(deleteTarget.path)) ?? null;
      }
    } catch {
      err = "Failed to delete. Try again.";
    } finally {
      setDeleting(false);
    }

    if (err) {
      setDeleteError(err);
      return;
    }
    setDeleteTarget(null);
  }

  function copyPathToClipboard(path: string) {
    navigator.clipboard?.writeText(path);
    setCopiedPath(path);
    setTimeout(() => setCopiedPath(null), 2000);
    setContextMenu(null);
  }

  function handleContextMenu(e: React.MouseEvent, node: TreeNode, kind: "file" | "folder") {
    e.preventDefault();
    e.stopPropagation();
    // Clamp to viewport
    const menuWidth = 180;
    const menuHeight = kind === "folder" ? 170 : 120;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 10);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 10);
    setContextMenu({ x, y, kind, path: node.path, name: node.name });
  }

  function renderNode(node: TreeNode, depth: number) {
    const indent = { paddingLeft: 10 + depth * 14 };

    // Inline rename view for this node
    if (renaming?.path === node.path) {
      return (
        <li key={node.path} className="px-2 py-0.5">
          <form onSubmit={submitRename} className="flex flex-col gap-1">
            <input
              autoFocus
              value={renameDraft}
              onChange={(e) => {
                setRenameDraft(e.target.value);
                setRenameError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") setRenaming(null);
              }}
              onBlur={() => {
                if (!renameError) submitRename();
              }}
              aria-label="Rename item"
              disabled={pendingRename}
              className={cn(
                "h-6 w-full rounded border bg-panel px-1.5 font-mono text-[12px] text-fg outline-none",
                renameError ? "border-danger/70" : "border-accent",
              )}
            />
            {renameError && <p className="text-[11px] text-danger">{renameError}</p>}
          </form>
        </li>
      );
    }

    if (node.children) {
      const open = expanded.has(node.path);
      return (
        <li
          key={node.path}
          role="treeitem"
          aria-expanded={open}
          aria-selected={false}
          onContextMenu={(e) => handleContextMenu(e, node, "folder")}
        >
          <div className="group relative mx-1.5 flex h-[26px] w-[calc(100%-12px)] items-center rounded-[6px] pr-1 hover:bg-hover">
            <button
              type="button"
              onClick={() => onToggleFolder(node.path)}
              style={indent}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[13px] text-fg-muted transition-colors duration-100 hover:text-fg focus-visible:outline-offset-[-2px]"
            >
              <ChevronRight
                className={cn("h-3.5 w-3.5 shrink-0 text-fg-faint transition-transform duration-200", open && "rotate-90")}
              />
              {open ? (
                <FolderOpen className="h-[15px] w-[15px] shrink-0 text-fg-subtle" strokeWidth={1.75} />
              ) : (
                <Folder className="h-[15px] w-[15px] shrink-0 text-fg-subtle" strokeWidth={1.75} />
              )}
              <span className="truncate">{node.name}</span>
            </button>

            {!readOnly && (
              <div className="hidden items-center gap-0.5 opacity-0 transition-opacity duration-100 group-hover:flex group-hover:opacity-100">
                <button
                  type="button"
                  title="New File in folder"
                  onClick={() => startCreation("file", node.path)}
                  className="rounded p-0.5 text-fg-faint hover:bg-raised hover:text-fg"
                >
                  <FilePlus className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title="Folder actions"
                  onClick={(e) => handleContextMenu(e, node, "folder")}
                  className="rounded p-0.5 text-fg-faint hover:bg-raised hover:text-fg"
                >
                  <MoreVertical className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          {open && (
            <ul role="group" className="relative">
              <span
                aria-hidden="true"
                className="absolute bottom-0 top-0 w-px bg-line-strong/70"
                style={{ left: 23 + depth * 14 }}
              />
              {node.children.map((c) => renderNode(c, depth + 1))}
            </ul>
          )}
        </li>
      );
    }

    const active = node.path === activePath;
    const here = peersByFile.get(node.path) ?? [];
    return (
      <li
        key={node.path}
        role="treeitem"
        aria-selected={active}
        onContextMenu={(e) => handleContextMenu(e, node, "file")}
      >
        <div
          className={cn(
            "group relative mx-1.5 flex h-[26px] w-[calc(100%-12px)] items-center rounded-[6px] pr-1 text-[13px] transition-colors duration-100",
            active ? "bg-accent-soft font-medium text-fg" : "text-fg-muted hover:bg-hover hover:text-fg",
          )}
        >
          <button
            type="button"
            onClick={() => onOpenFile(node.path)}
            style={{ paddingLeft: 10 + depth * 14 + 20 }}
            title={node.path}
            className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left focus-visible:outline-offset-[-2px]"
          >
            <FileIcon path={node.path} className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{node.name}</span>
          </button>

          <div className="flex items-center gap-1">
            {here.length > 0 && (
              <span className="flex -space-x-0.5" aria-label={`${here.map((p) => p.name).join(", ")} here`}>
                {here.map((p) => (
                  <span key={p.id} className={cn("h-[7px] w-[7px] rounded-full ring-[1.5px] ring-sunken", peerBg[p.color])} />
                ))}
              </span>
            )}
            {dirty.has(node.path) && (
              <span className="h-[7px] w-[7px] rounded-full bg-fg-muted" aria-label="Unsaved changes" />
            )}

            {!readOnly && (
              <button
                type="button"
                title="File actions"
                onClick={(e) => handleContextMenu(e, node, "file")}
                className="hidden rounded p-0.5 text-fg-faint opacity-0 transition-opacity duration-100 hover:bg-raised hover:text-fg group-hover:flex group-hover:opacity-100"
              >
                <MoreVertical className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </li>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center justify-between pl-4 pr-2">
        <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-subtle">Explorer</span>
        <div className="flex items-center gap-0.5">
          <IconButton
            label="New file"
            size="sm"
            disabled={readOnly}
            onClick={() => startCreation("file")}
          >
            <FilePlus className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton
            label="New folder"
            size="sm"
            disabled={readOnly}
            onClick={() => startCreation("folder")}
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label="Collapse folders" size="sm" onClick={onCollapseAll}>
            <ChevronsDownUp className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      </div>
      <p className="px-4 pb-2 text-[12.5px] font-semibold text-fg">{workspaceName}</p>

      {creationMode && (
        <form onSubmit={submitCreate} className="px-2 pb-2">
          <input
            autoFocus
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") cancelCreation();
            }}
            onBlur={() => {
              if (!draft.trim()) cancelCreation();
            }}
            placeholder={
              creationMode === "folder"
                ? creationParent
                  ? `${creationParent}/new-folder`
                  : "src/components"
                : creationParent
                  ? `${creationParent}/new-file.ts`
                  : "src/lib/new-file.ts"
            }
            aria-label={creationMode === "folder" ? "New folder path" : "New file path"}
            readOnly={pendingCreate}
            aria-busy={pendingCreate}
            spellCheck={false}
            className={cn(
              "h-7 w-full rounded-[6px] border bg-panel px-2 font-mono text-[12px] text-fg outline-none placeholder:text-fg-faint focus:shadow-[0_0_0_3px_rgb(38_115_77/0.12)]",
              error ? "border-danger/60" : "border-accent/50",
            )}
          />
          {error ? (
            <p className="mt-1 px-0.5 text-[11px] text-danger">{error}</p>
          ) : (
            <p className="mt-1 px-0.5 text-[11px] text-fg-subtle">
              Enter to create {creationMode} · Esc to cancel
            </p>
          )}
        </form>
      )}

      <ul role="tree" aria-label="Files" className="min-h-0 flex-1 overflow-y-auto pb-4">
        {tree.map((n) => renderNode(n, 0))}
      </ul>

      {/* Floating Context Menu */}
      {contextMenu && (
        <div
          ref={menuRef}
          style={{ top: contextMenu.y, left: contextMenu.x }}
          role="menu"
          aria-label="File actions"
          className="fixed z-50 min-w-[170px] rounded-[8px] border border-line bg-panel p-1 shadow-pop text-[12.5px]"
        >
          {contextMenu.kind === "folder" && !readOnly && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  startCreation("file", contextMenu.path);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-fg-muted transition-colors hover:bg-hover hover:text-fg"
              >
                <FilePlus className="h-3.5 w-3.5" /> New File...
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  startCreation("folder", contextMenu.path);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-fg-muted transition-colors hover:bg-hover hover:text-fg"
              >
                <FolderPlus className="h-3.5 w-3.5" /> New Folder...
              </button>
              <div className="my-1 border-t border-line/60" />
            </>
          )}

          {!readOnly && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetNode = { name: contextMenu.name, path: contextMenu.path };
                startRename(targetNode, contextMenu.kind);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-fg-muted transition-colors hover:bg-hover hover:text-fg"
            >
              <Pencil className="h-3.5 w-3.5" /> Rename...
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => copyPathToClipboard(contextMenu.path)}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-fg-muted transition-colors hover:bg-hover hover:text-fg"
          >
            {copiedPath === contextMenu.path ? (
              <>
                <Check className="h-3.5 w-3.5 text-accent" /> Copied!
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" /> Copy Path
              </>
            )}
          </button>

          {!readOnly && (
            <>
              <div className="my-1 border-t border-line/60" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setDeleteTarget({ kind: contextMenu.kind, path: contextMenu.path });
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-danger transition-colors hover:bg-danger-soft"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {contextMenu.kind === "folder" ? "Delete Folder..." : "Delete File..."}
              </button>
            </>
          )}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <Modal
          open={!!deleteTarget}
          onClose={() => {
            if (!deleting) {
              setDeleteTarget(null);
              setDeleteError(null);
            }
          }}
          title={deleteTarget.kind === "folder" ? "Delete folder" : "Delete file"}
          width="md"
        >
          <div className="p-4">
            <p className="text-[13px] leading-relaxed text-fg-muted">
              Are you sure you want to delete{" "}
              <span className="font-mono font-medium text-fg">{deleteTarget.path}</span>?
              {deleteTarget.kind === "folder" && " This will permanently delete all files inside it."}{" "}
              This action cannot be undone.
            </p>
            {deleteError && (
              <p className="mt-3 rounded-[6px] bg-danger-soft p-2 text-[12px] text-danger">
                {deleteError}
              </p>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={deleting}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={deleting}
                onClick={confirmDelete}
              >
                {deleting && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                Delete {deleteTarget.kind === "folder" ? "folder" : "file"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
