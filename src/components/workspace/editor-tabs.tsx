"use client";

import { Globe, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { FileIcon } from "./file-icon";

export interface EditorTabsProps {
  tabs: string[];
  active: string | null;
  dirty: Set<string>;
  localDirty?: Set<string>;
  previewActive?: boolean;
  onTogglePreview?: () => void;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  onCloseOther?: (path: string) => void;
  onCloseRight?: (path: string) => void;
  onCloseAll?: () => void;
}

interface TabContextMenu {
  x: number;
  y: number;
  path: string;
}

export function EditorTabs({
  tabs,
  active,
  dirty,
  localDirty,
  previewActive,
  onTogglePreview,
  onSelect,
  onClose,
  onCloseOther,
  onCloseRight,
  onCloseAll,
}: EditorTabsProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [contextMenu, setContextMenu] = useState<TabContextMenu | null>(null);

  // Keep the active tab visible when it changes (e.g. opened from the explorer or switched).
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  // Close context menu on outside click or escape
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [contextMenu]);

  // Convert vertical mouse wheel into horizontal tab scrolling
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY !== 0 && containerRef.current) {
      containerRef.current.scrollLeft += e.deltaY;
    }
  };

  const handleContextMenu = (e: React.MouseEvent, path: string) => {
    e.preventDefault();
    e.stopPropagation();
    // Clamp coordinates to keep menu within viewport
    const x = Math.min(e.clientX, window.innerWidth - 180);
    const y = Math.min(e.clientY, window.innerHeight - 160);
    setContextMenu({ x, y, path });
  };

  const targetIdx = contextMenu ? tabs.indexOf(contextMenu.path) : -1;
  const canCloseOther = tabs.length > 1;
  const canCloseRight = targetIdx !== -1 && targetIdx < tabs.length - 1;

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label="Open files"
      onWheel={handleWheel}
      className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-line bg-sunken [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((path) => {
        const isActive = path === active;
        const isDirty = dirty.has(path);
        const hasLocalEdits = localDirty?.has(path);
        const name = path.split("/").pop();
        const tooltip = `${path}${hasLocalEdits ? " (unsaved local changes)" : isDirty ? " (unsaved changes)" : ""}`;

        return (
          <div
            key={path}
            ref={isActive ? activeRef : undefined}
            onContextMenu={(e) => handleContextMenu(e, path)}
            className={cn(
              "group relative flex shrink-0 animate-fade-in items-center border-r border-line text-[12.5px] transition-colors duration-150 select-none",
              isActive ? "-mb-px bg-panel text-fg" : "text-fg-subtle hover:bg-panel/60 hover:text-fg-muted",
            )}
          >
            {isActive && <span className="absolute inset-x-0 top-0 h-[2px] bg-accent" />}
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              title={tooltip}
              onClick={() => onSelect(path)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onClose(path);
                }
              }}
              className="flex h-full items-center gap-2 pl-3 pr-1 focus-visible:outline-offset-[-2px]"
            >
              <FileIcon path={path} className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate max-w-[160px]">{name}</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose(path);
              }}
              aria-label={`Close ${name}${isDirty ? " (unsaved changes)" : ""}`}
              title={`Close (${isDirty ? "unsaved changes · " : ""}Alt+W)`}
              className="mr-1.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-faint transition-colors hover:bg-hover hover:text-fg"
            >
              {isDirty ? (
                <>
                  <span
                    className={cn(
                      "h-[7px] w-[7px] rounded-full group-hover:hidden",
                      hasLocalEdits ? "bg-accent" : "bg-fg-muted",
                    )}
                  />
                  <X className="hidden h-3.5 w-3.5 group-hover:block" />
                </>
              ) : (
                <X className={cn("h-3.5 w-3.5", isActive ? "opacity-100" : "opacity-0 group-hover:opacity-100")} />
              )}
            </button>
          </div>
        );
      })}
      <div className="flex-1" />

      {onTogglePreview && (
        <button
          type="button"
          role="tab"
          aria-selected={previewActive}
          onClick={onTogglePreview}
          className={cn(
            "group relative flex shrink-0 items-center border-l border-line px-3 text-[12px] transition-colors select-none gap-1.5 focus-visible:outline-offset-[-2px]",
            previewActive
              ? "-mb-px bg-panel text-fg font-medium"
              : "text-fg-subtle hover:bg-panel/60 hover:text-fg-muted",
          )}
          title="Toggle Live Website Preview (⌘⇧V)"
        >
          {previewActive && <span className="absolute inset-x-0 top-0 h-[2px] bg-accent" />}
          <Globe className="h-3.5 w-3.5 text-accent" />
          <span>Preview</span>
        </button>
      )}

      {/* Tab Context Menu */}
      {contextMenu && (
        <div
          ref={menuRef}
          style={{ top: contextMenu.y, left: contextMenu.x }}
          role="menu"
          aria-label="Tab actions"
          className="fixed z-50 min-w-[180px] rounded-[8px] border border-line bg-panel p-1 text-[12.5px] shadow-pop animate-fade-in"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const p = contextMenu.path;
              setContextMenu(null);
              onClose(p);
            }}
            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-fg-muted transition-colors hover:bg-hover hover:text-fg"
          >
            <span>Close</span>
            <kbd className="font-mono text-[10.5px] text-fg-faint">Alt+W</kbd>
          </button>

          {onCloseOther && (
            <button
              type="button"
              role="menuitem"
              disabled={!canCloseOther}
              onClick={() => {
                const p = contextMenu.path;
                setContextMenu(null);
                onCloseOther(p);
              }}
              className={cn(
                "flex w-full items-center justify-between rounded px-2 py-1.5 text-left transition-colors",
                canCloseOther
                  ? "text-fg-muted hover:bg-hover hover:text-fg"
                  : "cursor-not-allowed opacity-40 text-fg-faint",
              )}
            >
              <span>Close Others</span>
            </button>
          )}

          {onCloseRight && (
            <button
              type="button"
              role="menuitem"
              disabled={!canCloseRight}
              onClick={() => {
                const p = contextMenu.path;
                setContextMenu(null);
                onCloseRight(p);
              }}
              className={cn(
                "flex w-full items-center justify-between rounded px-2 py-1.5 text-left transition-colors",
                canCloseRight
                  ? "text-fg-muted hover:bg-hover hover:text-fg"
                  : "cursor-not-allowed opacity-40 text-fg-faint",
              )}
            >
              <span>Close to the Right</span>
            </button>
          )}

          <div className="my-1 border-t border-line/60" />

          {onCloseAll && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                onCloseAll();
              }}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-fg-muted transition-colors hover:bg-hover hover:text-fg"
            >
              <span>Close All</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
