"use client";

import {
  CaseSensitive,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  LoaderCircle,
  RotateCw,
  Search,
  WholeWord,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import {
  reconcileSearchResults,
  searchFiles,
  type FileSearchResult,
  type SearchMatch,
} from "@/lib/search";
import { searchProject } from "@/server/actions/search";
import { FileIcon } from "./file-icon";

export interface SearchPanelProps {
  projectId?: string;
  files: Record<string, string>;
  dirty: Set<string>;
  onSelectMatch: (path: string, line: number, col: number) => void;
}

export function SearchPanel({
  projectId,
  files,
  dirty,
  onSelectMatch,
}: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<FileSearchResult[]>([]);
  const [collapsedFiles, setCollapsedFiles] = useState<Set<string>>(() => new Set());
  const [truncated, setTruncated] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSearchIdRef = useRef(0);

  // Compute total matches across results
  const computedTotalMatches = results.reduce((acc, r) => acc + r.matches.length, 0);

  // Perform search
  const executeSearch = useCallback(
    async (q: string, cs: boolean, ww: boolean) => {
      const trimmed = q.trim();
      if (!trimmed) {
        setResults([]);
        setError(null);
        setLoading(false);
        setTruncated(false);
        return;
      }

      const searchId = ++activeSearchIdRef.current;
      setLoading(true);
      setError(null);

      try {
        if (!projectId) {
          // Demo workspace: search in-memory files directly
          const localResults = searchFiles(files, trimmed, {
            caseSensitive: cs,
            wholeWord: ww,
            maxResults: 500,
          });

          if (searchId === activeSearchIdRef.current) {
            setResults(localResults);
            setTruncated(false);
            setLoading(false);
          }
          return;
        }

        // Real project: search persisted files via server action
        const response = await searchProject({
          projectId,
          query: trimmed,
          caseSensitive: cs,
          wholeWord: ww,
          limit: 500,
        });

        if (searchId !== activeSearchIdRef.current) return;

        if (!response.ok || !response.results) {
          setError(response.error ?? "Failed to search files.");
          setResults([]);
          setLoading(false);
          return;
        }

        // Reconcile server results with unsaved in-memory buffers
        const reconciled = reconcileSearchResults(
          response.results,
          files,
          dirty,
          trimmed,
          {
            caseSensitive: cs,
            wholeWord: ww,
            maxResults: 500,
          },
        );

        setResults(reconciled);
        setTruncated(!!response.truncated);
        setLoading(false);
      } catch {
        if (searchId === activeSearchIdRef.current) {
          setError("Search request failed. Please try again.");
          setLoading(false);
        }
      }
    },
    [projectId, files, dirty],
  );

  // Debounced query execution
  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    const timer = setTimeout(() => {
      executeSearch(query, caseSensitive, wholeWord);
    }, query.trim() ? 200 : 0);

    debounceTimerRef.current = timer;
    return () => clearTimeout(timer);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [query, caseSensitive, wholeWord, executeSearch]);

  function toggleFileCollapse(path: string) {
    setCollapsedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }

  function collapseAll() {
    setCollapsedFiles(new Set(results.map((r) => r.path)));
  }

  function expandAll() {
    setCollapsedFiles(new Set());
  }

  const allCollapsed = results.length > 0 && results.every((r) => collapsedFiles.has(r.path));

  return (
    <div className="flex h-full flex-col">
      {/* Search Input Box */}
      <div className="p-2">
        <div className="relative flex items-center rounded-md border border-line bg-panel focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search in project..."
            spellCheck={false}
            autoComplete="off"
            aria-label="Search project"
            className="h-8 min-w-0 flex-1 bg-transparent pl-2.5 pr-1 text-[12.5px] text-fg outline-none placeholder:text-fg-faint"
          />

          <div className="flex items-center gap-0.5 pr-1 text-fg-subtle">
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="rounded p-1 hover:bg-hover hover:text-fg"
              >
                <X className="h-3 w-3" />
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setCaseSensitive((v) => !v)}
              aria-label="Match case"
              aria-pressed={caseSensitive}
              title="Match Case (Alt+C)"
              className={cn(
                "rounded p-1 transition-colors",
                caseSensitive
                  ? "bg-accent text-white"
                  : "text-fg-faint hover:bg-hover hover:text-fg",
              )}
            >
              <CaseSensitive className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setWholeWord((v) => !v)}
              aria-label="Match whole word"
              aria-pressed={wholeWord}
              title="Match Whole Word (Alt+W)"
              className={cn(
                "rounded p-1 transition-colors",
                wholeWord
                  ? "bg-accent text-white"
                  : "text-fg-faint hover:bg-hover hover:text-fg",
              )}
            >
              <WholeWord className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Summary and Collapse Controls */}
      {query.trim() && !loading && (
        <div className="flex h-7 shrink-0 items-center justify-between px-3 text-[11.5px] text-fg-subtle border-b border-line/60">
          <span>
            {computedTotalMatches === 0
              ? "No results"
              : `${computedTotalMatches} ${
                  computedTotalMatches === 1 ? "result" : "results"
                } in ${results.length} ${
                  results.length === 1 ? "file" : "files"
                }${truncated ? " (capped at 500)" : ""}`}
          </span>

          {results.length > 0 && (
            <button
              type="button"
              onClick={allCollapsed ? expandAll : collapseAll}
              title={allCollapsed ? "Expand all files" : "Collapse all files"}
              className="rounded p-0.5 text-fg-faint hover:bg-hover hover:text-fg"
            >
              {allCollapsed ? (
                <ChevronsUpDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronsDownUp className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      )}

      {/* Results or Empty States */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex h-32 flex-col items-center justify-center gap-2 text-fg-subtle text-[12px]">
            <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
            <span>Searching project files...</span>
          </div>
        ) : error ? (
          <div className="flex h-32 flex-col items-center justify-center gap-2 px-4 text-center text-[12px] text-danger">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => executeSearch(query, caseSensitive, wholeWord)}
              className="flex items-center gap-1 rounded bg-raised px-2 py-1 text-fg hover:bg-hover"
            >
              <RotateCw className="h-3 w-3" /> Retry
            </button>
          </div>
        ) : !query.trim() ? (
          <div className="flex h-40 flex-col items-center justify-center gap-2 px-4 text-center text-fg-subtle text-[12px]">
            <Search className="h-6 w-6 text-fg-faint" />
            <span>Type to search across all files in this project</span>
          </div>
        ) : results.length === 0 ? (
          <div className="flex h-36 flex-col items-center justify-center gap-1 px-4 text-center text-fg-subtle text-[12px]">
            <span>No results found for</span>
            <span className="font-mono text-[11px] text-fg font-medium">
              &quot;{query}&quot;
            </span>
          </div>
        ) : (
          <div className="py-1">
            {results.map((fileRes) => {
              const isCollapsed = collapsedFiles.has(fileRes.path);
              const lastSlash = fileRes.path.lastIndexOf("/");
              const filename =
                lastSlash === -1 ? fileRes.path : fileRes.path.slice(lastSlash + 1);
              const folder =
                lastSlash === -1 ? "" : fileRes.path.slice(0, lastSlash);

              return (
                <div key={fileRes.path} className="mb-0.5">
                  {/* File Header */}
                  <button
                    type="button"
                    onClick={() => toggleFileCollapse(fileRes.path)}
                    className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-[12.5px] transition-colors hover:bg-hover group"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-faint" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-faint" />
                    )}
                    <FileIcon path={fileRes.path} className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate font-medium text-fg">{filename}</span>
                    {folder ? (
                      <span className="truncate text-[11px] text-fg-faint">
                        {folder}
                      </span>
                    ) : null}

                    {fileRes.isUnsaved && (
                      <span
                        title="Unsaved changes in buffer"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                      />
                    )}

                    <span className="ml-auto shrink-0 rounded-full bg-raised px-1.5 py-0.2 font-mono text-[10.5px] text-fg-subtle">
                      {fileRes.matches.length}
                    </span>
                  </button>

                  {/* Matches List */}
                  {!isCollapsed && (
                    <div className="pl-6 pr-2 py-0.5">
                      {fileRes.matches.map((match, mIdx) => (
                        <button
                          key={`${fileRes.path}-${match.line}-${match.col}-${mIdx}`}
                          type="button"
                          onClick={() => onSelectMatch(fileRes.path, match.line, match.col)}
                          className="flex w-full items-baseline gap-2 rounded px-1.5 py-0.5 text-left font-mono text-[11.5px] transition-colors hover:bg-hover group"
                        >
                          <span className="w-6 shrink-0 select-none text-right text-[11px] text-fg-faint group-hover:text-fg-subtle">
                            {match.line}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-fg-muted group-hover:text-fg">
                            {renderHighlightedLine(match)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Renders the line snippet with matched query highlighted.
 */
function renderHighlightedLine(match: SearchMatch) {
  const { lineContent, matchStart, matchEnd } = match;

  if (matchStart >= matchEnd || matchStart < 0 || matchEnd > lineContent.length) {
    return lineContent;
  }

  const before = lineContent.slice(0, matchStart);
  const matched = lineContent.slice(matchStart, matchEnd);
  const after = lineContent.slice(matchEnd);

  return (
    <>
      <span>{before}</span>
      <mark className="rounded-[2px] bg-accent/30 font-semibold text-fg px-0.5">
        {matched}
      </mark>
      <span>{after}</span>
    </>
  );
}
