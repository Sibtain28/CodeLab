/**
 * Tab state management and pure lifecycle functions (Phase 8.2).
 *
 * Implements deterministic tab opening, closing, switching, renames,
 * deduplication, and bulk closing operations with active-tab fallback.
 */

export interface TabCloseResult {
  nextTabs: string[];
  nextActive: string | null;
}

/**
 * Opens a file path in tabs:
 * - Appends to tab list if not already open (prevents duplicates)
 * - Returns updated tab list and sets the opened file as active
 */
export function openTabInList(tabs: string[], path: string): { nextTabs: string[]; nextActive: string } {
  const exists = tabs.includes(path);
  const nextTabs = exists ? tabs : [...tabs, path];
  return { nextTabs, nextActive: path };
}

/**
 * Closes an individual tab:
 * - Removes path from tab list
 * - If the closed tab was active, smoothly falls back to the adjacent tab to the right,
 *   or if at the end, the tab to the left, or null if no tabs remain.
 * - If the closed tab was not active, preserves the current active tab.
 */
export function closeTabInList(tabs: string[], active: string | null, path: string): TabCloseResult {
  const idx = tabs.indexOf(path);
  if (idx === -1) {
    return { nextTabs: tabs, nextActive: active };
  }

  const nextTabs = tabs.filter((t) => t !== path);
  if (path !== active) {
    return { nextTabs, nextActive: active };
  }

  // Active tab was closed: fallback to right (same index in nextTabs), then left, or null
  const fallback = nextTabs[idx] ?? nextTabs[idx - 1] ?? null;
  return { nextTabs, nextActive: fallback };
}

/**
 * Closes all tabs except the target tab:
 * - Target tab remains open and becomes active
 */
export function closeOtherTabsInList(tabs: string[], targetPath: string): TabCloseResult {
  if (!tabs.includes(targetPath)) {
    return { nextTabs: tabs, nextActive: targetPath };
  }
  return {
    nextTabs: [targetPath],
    nextActive: targetPath,
  };
}

/**
 * Closes all tabs to the right of the target tab:
 * - If active tab was to the right, sets target tab as active
 * - If active tab was target or to the left, preserves active tab
 */
export function closeTabsToRightInList(tabs: string[], active: string | null, targetPath: string): TabCloseResult {
  const targetIdx = tabs.indexOf(targetPath);
  if (targetIdx === -1) {
    return { nextTabs: tabs, nextActive: active };
  }

  const nextTabs = tabs.slice(0, targetIdx + 1);
  const activeIdx = active ? tabs.indexOf(active) : -1;
  const nextActive = activeIdx > targetIdx || active === null ? targetPath : active;

  return { nextTabs, nextActive };
}

/**
 * Closes all open tabs:
 * - Next tabs is empty, next active is null
 */
export function closeAllTabsInList(): TabCloseResult {
  return { nextTabs: [], nextActive: null };
}

/**
 * Cycles to the next tab in the tab list:
 * - Wraps around to the first tab if currently at the end
 */
export function getNextTabInList(tabs: string[], active: string | null): string | null {
  if (tabs.length === 0) return null;
  if (!active || !tabs.includes(active)) return tabs[0] ?? null;
  const idx = tabs.indexOf(active);
  return tabs[(idx + 1) % tabs.length] ?? null;
}

/**
 * Cycles to the previous tab in the tab list:
 * - Wraps around to the last tab if currently at the beginning
 */
export function getPrevTabInList(tabs: string[], active: string | null): string | null {
  if (tabs.length === 0) return null;
  if (!active || !tabs.includes(active)) return tabs[tabs.length - 1] ?? null;
  const idx = tabs.indexOf(active);
  return tabs[(idx - 1 + tabs.length) % tabs.length] ?? null;
}

/**
 * Renames a tab path in place:
 * - Preserves tab order/index
 * - Updates active tab if oldPath was active
 */
export function renameTabInList(
  tabs: string[],
  active: string | null,
  oldPath: string,
  newPath: string,
): { nextTabs: string[]; nextActive: string | null } {
  const nextTabs = tabs.map((t) => (t === oldPath ? newPath : t));
  const nextActive = active === oldPath ? newPath : active;
  return { nextTabs, nextActive };
}

/**
 * Renames all matching folder descendant tabs in place:
 * - Preserves order and updates active if it was inside the folder
 */
export function renameFolderInTabs(
  tabs: string[],
  active: string | null,
  oldFolderPath: string,
  newFolderPath: string,
): { nextTabs: string[]; nextActive: string | null } {
  const oldPrefix = `${oldFolderPath}/`;
  const newPrefix = `${newFolderPath}/`;
  const nextTabs = tabs.map((t) => (t.startsWith(oldPrefix) ? t.replace(oldPrefix, newPrefix) : t));
  const nextActive = active && active.startsWith(oldPrefix) ? active.replace(oldPrefix, newPrefix) : active;
  return { nextTabs, nextActive };
}

/**
 * Removes deleted path(s) from tabs:
 * - If single file, removes it
 * - If folder (isFolder = true), removes all paths starting with prefix
 * - Smoothly computes nextActive
 */
export function removeDeletedFromTabs(
  tabs: string[],
  active: string | null,
  deletedPath: string,
  isFolder = false,
): TabCloseResult {
  const isMatch = (p: string) => (isFolder ? p.startsWith(`${deletedPath}/`) : p === deletedPath);
  const nextTabs = tabs.filter((p) => !isMatch(p));

  if (!active || !isMatch(active)) {
    return { nextTabs, nextActive: active };
  }

  // Active tab was in deleted set: find closest remaining tab
  const oldIdx = tabs.indexOf(active);
  const nextActive = nextTabs[oldIdx] ?? nextTabs[oldIdx - 1] ?? nextTabs[nextTabs.length - 1] ?? null;
  return { nextTabs, nextActive };
}
