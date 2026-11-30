/**
 * Quick Open matching and ranking algorithms (Phase 8.3).
 *
 * Ranks files by relevance:
 * 1. Exact filename match (case-sensitive then case-insensitive)
 * 2. Exact basename match (without extension)
 * 3. Filename prefix match
 * 4. Filename substring match
 * 5. Full path prefix match
 * 6. Full path substring match
 * 7. Subsequence/fuzzy match on filename (with word boundary & camelCase bonuses)
 * 8. Subsequence/fuzzy match on full path
 */

export interface QuickOpenItem {
  path: string;
  filename: string;
  folder: string;
  score: number;
  indices?: number[];
}

/**
 * Checks if a character is preceded by a word boundary or is uppercase in camelCase.
 */
function isWordBoundary(str: string, index: number): boolean {
  if (index === 0) return true;
  const prev = str[index - 1];
  const curr = str[index];
  if (prev === "/" || prev === "-" || prev === "_" || prev === ".") return true;
  if (/[a-z0-9]/.test(prev) && /[A-Z]/.test(curr)) return true;
  return false;
}

/**
 * Subsequence fuzzy matching with character scoring bonuses.
 * Returns match indices and computed score, or null if no subsequence match.
 */
export function fuzzyMatch(
  pattern: string,
  target: string,
): { matched: boolean; score: number; indices: number[] } | null {
  if (!pattern || !target) return null;

  const patLower = pattern.toLowerCase();
  const tarLower = target.toLowerCase();

  let pIdx = 0;
  const indices: number[] = [];
  let score = 0;
  let consecutive = 0;

  for (let tIdx = 0; tIdx < target.length && pIdx < pattern.length; tIdx++) {
    if (tarLower[tIdx] === patLower[pIdx]) {
      // If pattern char is uppercase and current target char is lowercase,
      // prefer an exact-case uppercase match if one exists ahead in the same segment
      if (pattern[pIdx] !== target[tIdx] && /[A-Z]/.test(pattern[pIdx])) {
        let foundBetter = false;
        for (let look = tIdx + 1; look < target.length; look++) {
          if (target[look] === pattern[pIdx]) {
            foundBetter = true;
            break;
          }
          if (target[look] === "/" || target[look] === ".") break;
        }
        if (foundBetter) {
          continue;
        }
      }

      indices.push(tIdx);

      // Exact case match bonus
      const isExactCase = pattern[pIdx] === target[tIdx];
      let charScore = isExactCase ? 15 : 10;

      // Word boundary bonus
      if (isWordBoundary(target, tIdx)) {
        charScore += 40;
      }

      // Consecutive match bonus
      if (consecutive > 0) {
        charScore += consecutive * 25;
      }
      consecutive++;

      score += charScore;
      pIdx++;
    } else {
      consecutive = 0;
    }
  }

  if (pIdx < pattern.length) {
    return null; // Not all pattern characters found in target
  }

  // Penalty for spread (distance between first and last match)
  const spread = indices[indices.length - 1] - indices[0] + 1;
  const spreadPenalty = Math.max(0, spread - pattern.length) * 2;
  score = Math.max(1, score - spreadPenalty);

  return { matched: true, score, indices };
}

/**
 * Scores a single path against a search query.
 * Returns QuickOpenItem or null if not matching.
 */
export function scoreQuickOpenPath(path: string, query: string): QuickOpenItem | null {
  const lastSlash = path.lastIndexOf("/");
  const filename = lastSlash === -1 ? path : path.slice(lastSlash + 1);
  const folder = lastSlash === -1 ? "" : path.slice(0, lastSlash);

  const dotIdx = filename.lastIndexOf(".");
  const basename = dotIdx > 0 ? filename.slice(0, dotIdx) : filename;

  const q = query.trim();
  if (!q) {
    return { path, filename, folder, score: 0 };
  }

  const qLower = q.toLowerCase();
  const filenameLower = filename.toLowerCase();
  const basenameLower = basename.toLowerCase();
  const pathLower = path.toLowerCase();

  // Tier 1: Exact filename match
  if (filenameLower === qLower) {
    const caseBonus = filename === q ? 500 : 0;
    return { path, filename, folder, score: 10000 + caseBonus };
  }

  // Tier 2: Exact basename match (e.g. "MetricCard" for "MetricCard.tsx")
  if (basenameLower === qLower) {
    const caseBonus = basename === q ? 300 : 0;
    return { path, filename, folder, score: 8000 + caseBonus };
  }

  // Tier 3: Filename prefix match
  if (filenameLower.startsWith(qLower)) {
    const lengthRatio = Math.round((q.length / filename.length) * 1000);
    return { path, filename, folder, score: 6000 + lengthRatio };
  }

  // Tier 4: Filename substring match
  const nameSubIdx = filenameLower.indexOf(qLower);
  if (nameSubIdx !== -1) {
    return { path, filename, folder, score: 4000 - nameSubIdx * 20 };
  }

  // Tier 5: Path prefix match (e.g. "src/comp" or "src/components")
  if (pathLower.startsWith(qLower)) {
    const lengthRatio = Math.round((q.length / path.length) * 500);
    return { path, filename, folder, score: 3000 + lengthRatio };
  }

  // Tier 6: Path substring match
  const pathSubIdx = pathLower.indexOf(qLower);
  if (pathSubIdx !== -1) {
    return { path, filename, folder, score: 2000 - pathSubIdx * 10 };
  }

  // Tier 7: Fuzzy match on filename
  const fzName = fuzzyMatch(q, filename);
  if (fzName) {
    return {
      path,
      filename,
      folder,
      score: 1000 + fzName.score,
      indices: fzName.indices,
    };
  }

  // Tier 8: Fuzzy match on full path
  const fzPath = fuzzyMatch(q, path);
  if (fzPath) {
    return {
      path,
      filename,
      folder,
      score: 200 + fzPath.score,
      indices: fzPath.indices,
    };
  }

  return null;
}

/**
 * Filters and ranks a list of file paths by relevance to the query.
 * Deterministic: if scores tie, sorts by shorter path then alphabetical.
 */
export function rankQuickOpenFiles(
  paths: string[],
  query: string,
  limit = 100,
): QuickOpenItem[] {
  const q = query.trim();

  const items: QuickOpenItem[] = [];
  for (const p of paths) {
    const scored = scoreQuickOpenPath(p, q);
    if (scored !== null) {
      items.push(scored);
    }
  }

  items.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.path.length !== b.path.length) return a.path.length - b.path.length;
    return a.path.localeCompare(b.path);
  });

  return items.slice(0, limit);
}
