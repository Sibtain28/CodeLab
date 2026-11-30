"use client";

import { Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Kbd } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { rankQuickOpenFiles, type QuickOpenItem } from "@/lib/quick-open";
import { FileIcon } from "./file-icon";

export interface QuickOpenDialogProps {
  open: boolean;
  paths: string[];
  activePath: string | null;
  onSelect: (path: string) => void;
  onClose: () => void;
}

export function QuickOpenDialog({
  open,
  paths,
  activePath,
  onSelect,
  onClose,
}: QuickOpenDialogProps) {
  const [query, setQuery] = useState("");
  const [rawSelectedIndex, setRawSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const itemRefs = useRef<(HTMLLIElement | null)[]>([]);
  const listboxId = useId();

  // Focus input on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Compute ranked items
  const items = useMemo(() => {
    return rankQuickOpenFiles(paths, query, 50);
  }, [paths, query]);

  // Derived clamped selected index
  const selectedIndex = items.length === 0 ? 0 : Math.min(rawSelectedIndex, items.length - 1);

  // Scroll active item into view
  useEffect(() => {
    if (!open) return;
    const el = itemRefs.current[selectedIndex];
    if (el) {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex, open]);

  // Close on Escape or outside click
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setRawSelectedIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setRawSelectedIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = items[selectedIndex];
      if (target) {
        onSelect(target.path);
        onClose();
      }
    }
  }

  function handleSelect(item: QuickOpenItem) {
    onSelect(item.path);
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick open files"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[10vh] backdrop-blur-[2px] animate-in fade-in duration-100"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex w-full max-w-xl flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl">
        {/* Search Input Bar */}
        <div className="relative flex h-12 shrink-0 items-center border-b border-line px-3.5">
          <Search className="h-4 w-4 shrink-0 text-fg-subtle" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={items.length > 0}
            aria-controls={listboxId}
            aria-activedescendant={
              items[selectedIndex] ? `quick-open-item-${selectedIndex}` : undefined
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type a file name or path to open..."
            spellCheck={false}
            autoComplete="off"
            className="h-full min-w-0 flex-1 bg-transparent px-3 text-[13.5px] text-fg outline-none placeholder:text-fg-faint"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear query"
              className="mr-1 rounded p-1 text-fg-faint hover:bg-hover hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <Kbd>esc</Kbd>
        </div>

        {/* Results List */}
        <ul
          id={listboxId}
          ref={listRef}
          role="listbox"
          aria-label="Matching files"
          className="max-h-[360px] min-h-[120px] overflow-y-auto p-1.5 focus:outline-none"
        >
          {items.length === 0 ? (
            <li className="flex h-28 flex-col items-center justify-center gap-1.5 px-4 text-center text-[13px] text-fg-subtle">
              {paths.length === 0 ? (
                <span>No files in this project</span>
              ) : (
                <>
                  <span>No matching files found</span>
                  <span className="font-mono text-[11.5px] text-fg-faint">
                    &quot;{query}&quot;
                  </span>
                </>
              )}
            </li>
          ) : (
            items.map((item, index) => {
              const isSelected = index === selectedIndex;
              const isActiveFile = item.path === activePath;

              return (
                <li
                  key={item.path}
                  id={`quick-open-item-${index}`}
                  ref={(el) => {
                    itemRefs.current[index] = el;
                  }}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setRawSelectedIndex(index)}
                  onClick={() => handleSelect(item)}
                  className={cn(
                    "group flex h-9 cursor-pointer items-center justify-between rounded-lg px-2.5 text-[13px] transition-colors",
                    isSelected ? "bg-accent-soft text-fg" : "text-fg-muted hover:bg-hover hover:text-fg",
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <FileIcon path={item.path} className="h-4 w-4 shrink-0" />
                    <span
                      className={cn(
                        "truncate font-medium",
                        isSelected ? "text-fg" : "text-fg",
                      )}
                    >
                      {item.filename}
                    </span>
                    {item.folder ? (
                      <span className="truncate text-[11.5px] text-fg-faint">
                        {item.folder}
                      </span>
                    ) : null}
                  </div>

                  {isActiveFile && (
                    <span className="ml-2 shrink-0 rounded bg-raised px-1.5 py-0.5 text-[10.5px] font-mono text-fg-subtle">
                      active
                    </span>
                  )}
                </li>
              );
            })
          )}
        </ul>

        {/* Footer shortcuts info */}
        <div className="flex h-8 shrink-0 items-center justify-between border-t border-line bg-sunken/40 px-3 text-[11px] text-fg-subtle">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> navigate
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> open
            </span>
            <span className="flex items-center gap-1">
              <Kbd>esc</Kbd> close
            </span>
          </div>
          <span>
            {items.length} {items.length === 1 ? "file" : "files"}
          </span>
        </div>
      </div>
    </div>
  );
}
