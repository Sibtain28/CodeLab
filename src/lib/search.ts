/**
 * Project-Wide Content Search & Buffer Reconciliation (Phase 8.3).
 *
 * Provides pure algorithms for:
 * - Line-by-line regex-based content search with column tracking and concise snippets
 * - Case-sensitive/insensitive and whole-word matching
 * - Truncation of long minified lines without breaking match indices
 * - Client-side reconciliation of server results with unsaved in-memory editor buffers
 */

export interface SearchMatch {
  line: number; // 1-based line number
  col: number; // 1-based column number
  lineContent: string; // Truncated or full snippet of the line
  matchStart: number; // 0-based offset of match in lineContent
  matchEnd: number; // 0-based end offset in lineContent
}

export interface FileSearchResult {
  path: string;
  matches: SearchMatch[];
  isUnsaved?: boolean;
}

export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  maxResults?: number;
  maxMatchesPerFile?: number;
  maxLineLength?: number;
}

/** Escapes special characters for RegExp. */
export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds a safe RegExp for searching text.
 */
export function buildSearchRegex(query: string, options?: { caseSensitive?: boolean; wholeWord?: boolean }): RegExp | null {
  if (!query) return null;

  const escaped = escapeRegExp(query);
  let pattern = escaped;

  if (options?.wholeWord) {
    const startsWithWord = /^\w/.test(query);
    const endsWithWord = /\w$/.test(query);
    const prefix = startsWithWord ? "\\b" : "(?<=^|\\W)";
    const suffix = endsWithWord ? "\\b" : "(?=$|\\W)";
    pattern = `${prefix}${escaped}${suffix}`;
  }

  const flags = `g${options?.caseSensitive ? "" : "i"}`;
  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

/**
 * Creates a concise preview snippet for a line with match offsets,
 * truncating exceptionally long lines safely.
 */
function createLineSnippet(
  rawLine: string,
  matchIndex: number,
  matchLength: number,
  maxLen = 160,
): { snippet: string; matchStart: number; matchEnd: number } {
  // Normalize whitespace tabs to 2 spaces for consistent alignment
  const line = rawLine.replace(/\t/g, "  ");

  if (line.length <= maxLen) {
    return {
      snippet: line,
      matchStart: matchIndex,
      matchEnd: matchIndex + matchLength,
    };
  }

  const leadTarget = 40;
  let start = Math.max(0, matchIndex - leadTarget);
  const end = Math.min(line.length, start + maxLen);

  if (end - start < maxLen) {
    start = Math.max(0, end - maxLen);
  }

  let prefix = "";
  if (start > 0) {
    prefix = "...";
  }

  let suffix = "";
  if (end < line.length) {
    suffix = "...";
  }

  const snippet = prefix + line.slice(start, end) + suffix;
  const matchStart = prefix.length + (matchIndex - start);
  const matchEnd = matchStart + matchLength;

  return { snippet, matchStart, matchEnd };
}

/**
 * Searches a single file's text content line by line.
 */
export function searchFileContent(
  path: string,
  content: string,
  query: string,
  options?: SearchOptions,
): SearchMatch[] {
  if (!query || !content) return [];

  const regex = buildSearchRegex(query, options);
  if (!regex) return [];

  const maxMatches = options?.maxMatchesPerFile ?? 100;
  const maxLineLength = options?.maxLineLength ?? 160;

  const lines = content.split(/\r?\n/);
  const matches: SearchMatch[] = [];

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx];
    regex.lastIndex = 0;

    let match: RegExpExecArray | null;
    while ((match = regex.exec(rawLine)) !== null) {
      const matchIndex = match.index;
      const matchLength = match[0].length;

      // Prevent infinite loop on empty match
      if (matchLength === 0) {
        regex.lastIndex++;
        continue;
      }

      const { snippet, matchStart, matchEnd } = createLineSnippet(
        rawLine,
        matchIndex,
        matchLength,
        maxLineLength,
      );

      matches.push({
        line: lineIdx + 1,
        col: matchIndex + 1,
        lineContent: snippet,
        matchStart,
        matchEnd,
      });

      if (matches.length >= maxMatches) {
        return matches;
      }
    }
  }

  return matches;
}

/**
 * Searches across multiple files in a dictionary map.
 */
export function searchFiles(
  files: Record<string, string>,
  query: string,
  options?: SearchOptions,
): FileSearchResult[] {
  if (!query.trim()) return [];

  const maxTotal = options?.maxResults ?? 500;
  const results: FileSearchResult[] = [];
  let totalMatches = 0;

  const paths = Object.keys(files).sort();

  for (const path of paths) {
    const content = files[path];
    if (typeof content !== "string") continue;

    const remaining = maxTotal - totalMatches;
    if (remaining <= 0) break;

    const fileMatches = searchFileContent(path, content, query, {
      ...options,
      maxMatchesPerFile: Math.min(options?.maxMatchesPerFile ?? 100, remaining),
    });

    if (fileMatches.length > 0) {
      results.push({
        path,
        matches: fileMatches,
      });
      totalMatches += fileMatches.length;
    }
  }

  return results;
}

/**
 * Reconciles server search results with local in-memory buffers (e.g. unsaved edits).
 *
 * - Files in `dirtyPaths` have their results recomputed from `localFiles[p]` and flagged `isUnsaved: true`.
 * - Deleted files (not present in `localFiles`) are pruned from results.
 * - Newly added local files with matches are included with `isUnsaved: true`.
 */
export function reconcileSearchResults(
  serverResults: FileSearchResult[],
  localFiles: Record<string, string>,
  dirtyPaths: Set<string>,
  query: string,
  options?: SearchOptions,
): FileSearchResult[] {
  if (!query.trim()) return [];

  const resultMap = new Map<string, FileSearchResult>();

  // Add existing server results for files that still exist and are not dirty
  for (const res of serverResults) {
    if (localFiles[res.path] === undefined) {
      // File was deleted locally
      continue;
    }
    if (dirtyPaths.has(res.path)) {
      // Will be recomputed below from the unsaved local buffer
      continue;
    }
    resultMap.set(res.path, { ...res, isUnsaved: false });
  }

  // Recompute or compute matches for all dirty files
  for (const dirtyPath of dirtyPaths) {
    const content = localFiles[dirtyPath];
    if (content === undefined) continue;

    const matches = searchFileContent(dirtyPath, content, query, options);
    if (matches.length > 0) {
      resultMap.set(dirtyPath, {
        path: dirtyPath,
        matches,
        isUnsaved: true,
      });
    } else {
      resultMap.delete(dirtyPath);
    }
  }

  // Check any local files that weren't in server results (e.g. newly created file)
  for (const path of Object.keys(localFiles)) {
    if (!resultMap.has(path) && !serverResults.some((s) => s.path === path)) {
      const content = localFiles[path];
      if (content) {
        const matches = searchFileContent(path, content, query, options);
        if (matches.length > 0) {
          resultMap.set(path, {
            path,
            matches,
            isUnsaved: dirtyPaths.has(path),
          });
        }
      }
    }
  }

  // Sort deterministically by path
  const combined = Array.from(resultMap.values()).filter((r) => r.matches.length > 0);
  combined.sort((a, b) => a.path.localeCompare(b.path));

  // Cap to maxResults if specified
  const maxTotal = options?.maxResults ?? 500;
  let count = 0;
  const capped: FileSearchResult[] = [];

  for (const item of combined) {
    if (count >= maxTotal) break;
    const remaining = maxTotal - count;
    if (item.matches.length <= remaining) {
      capped.push(item);
      count += item.matches.length;
    } else {
      capped.push({
        ...item,
        matches: item.matches.slice(0, remaining),
      });
      count += remaining;
      break;
    }
  }

  return capped;
}
