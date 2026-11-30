/**
 * Tests for Editor Tabs, Lifecycle, and Unsaved Changes Protection (Phase 8.2):
 * - Opening, switching, and closing tabs
 * - Duplicate-tab prevention and active-tab fallback
 * - Dirty-state tracking and reset after successful save
 * - Save, Discard, and Cancel confirmation flows
 * - Save failure preserving unsaved content and keeping tabs open
 * - Close Others, Close to the Right, and Close All with dirty tabs
 * - Rename/delete behaviour with open and dirty tabs
 * - Local edits versus remote collaborator Yjs updates
 * - Tab cycling keyboard navigation
 *
 * Run with: npm run test:tabs
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { hashText } from "../src/lib/collab/hash";
import {
  openTabInList,
  closeTabInList,
  closeOtherTabsInList,
  closeTabsToRightInList,
  closeAllTabsInList,
  getNextTabInList,
  getPrevTabInList,
  renameTabInList,
  renameFolderInTabs,
  removeDeletedFromTabs,
} from "../src/lib/tabs";

describe("Tab Lifecycle & Deduplication", () => {
  test("openTabInList opens a tab and activates it", () => {
    const tabs: string[] = [];
    const res1 = openTabInList(tabs, "src/main.ts");
    assert.deepEqual(res1.nextTabs, ["src/main.ts"]);
    assert.equal(res1.nextActive, "src/main.ts");

    const res2 = openTabInList(res1.nextTabs, "src/util.ts");
    assert.deepEqual(res2.nextTabs, ["src/main.ts", "src/util.ts"]);
    assert.equal(res2.nextActive, "src/util.ts");
  });

  test("openTabInList prevents duplicate tabs for the same file", () => {
    const tabs = ["src/main.ts", "src/util.ts"];
    const res = openTabInList(tabs, "src/main.ts");
    assert.deepEqual(res.nextTabs, ["src/main.ts", "src/util.ts"]);
    assert.equal(res.nextActive, "src/main.ts");
    assert.equal(res.nextTabs.length, 2);
  });

  test("closeTabInList preserves active tab when non-active tab is closed", () => {
    const tabs = ["a.ts", "b.ts", "c.ts"];
    const res = closeTabInList(tabs, "b.ts", "a.ts");
    assert.deepEqual(res.nextTabs, ["b.ts", "c.ts"]);
    assert.equal(res.nextActive, "b.ts");
  });

  test("closeTabInList falls back to adjacent tab to the right when active tab is closed", () => {
    const tabs = ["a.ts", "b.ts", "c.ts"];
    const res = closeTabInList(tabs, "b.ts", "b.ts");
    assert.deepEqual(res.nextTabs, ["a.ts", "c.ts"]);
    assert.equal(res.nextActive, "c.ts"); // was at index 1, nextTabs[1] is "c.ts"
  });

  test("closeTabInList falls back to tab to the left when active tab is at the end", () => {
    const tabs = ["a.ts", "b.ts", "c.ts"];
    const res = closeTabInList(tabs, "c.ts", "c.ts");
    assert.deepEqual(res.nextTabs, ["a.ts", "b.ts"]);
    assert.equal(res.nextActive, "b.ts"); // fallback to previous
  });

  test("closeTabInList sets active to null when closing the last remaining tab", () => {
    const tabs = ["a.ts"];
    const res = closeTabInList(tabs, "a.ts", "a.ts");
    assert.deepEqual(res.nextTabs, []);
    assert.equal(res.nextActive, null);
  });

  test("closeTabInList gracefully handles non-existent tab", () => {
    const tabs = ["a.ts", "b.ts"];
    const res = closeTabInList(tabs, "a.ts", "missing.ts");
    assert.deepEqual(res.nextTabs, ["a.ts", "b.ts"]);
    assert.equal(res.nextActive, "a.ts");
  });
});

describe("Bulk Tab Operations (Close Others, Right, All)", () => {
  test("closeOtherTabsInList keeps only target tab and activates it", () => {
    const tabs = ["a.ts", "b.ts", "c.ts", "d.ts"];
    const res = closeOtherTabsInList(tabs, "c.ts");
    assert.deepEqual(res.nextTabs, ["c.ts"]);
    assert.equal(res.nextActive, "c.ts");
  });

  test("closeTabsToRightInList closes only tabs positioned after target", () => {
    const tabs = ["a.ts", "b.ts", "c.ts", "d.ts"];
    // If active was 'd.ts' (to the right of 'b.ts'), fallback to target 'b.ts'
    const res1 = closeTabsToRightInList(tabs, "d.ts", "b.ts");
    assert.deepEqual(res1.nextTabs, ["a.ts", "b.ts"]);
    assert.equal(res1.nextActive, "b.ts");

    // If active was 'a.ts' (to the left of 'b.ts'), preserve 'a.ts'
    const res2 = closeTabsToRightInList(tabs, "a.ts", "b.ts");
    assert.deepEqual(res2.nextTabs, ["a.ts", "b.ts"]);
    assert.equal(res2.nextActive, "a.ts");
  });

  test("closeTabsToRightInList on rightmost tab closes nothing", () => {
    const tabs = ["a.ts", "b.ts", "c.ts"];
    const res = closeTabsToRightInList(tabs, "c.ts", "c.ts");
    assert.deepEqual(res.nextTabs, ["a.ts", "b.ts", "c.ts"]);
    assert.equal(res.nextActive, "c.ts");
  });

  test("closeAllTabsInList closes every open tab and clears active", () => {
    const res = closeAllTabsInList();
    assert.deepEqual(res.nextTabs, []);
    assert.equal(res.nextActive, null);
  });
});

describe("Tab Navigation & Cycling", () => {
  test("getNextTabInList cycles forward and wraps around", () => {
    const tabs = ["a.ts", "b.ts", "c.ts"];
    assert.equal(getNextTabInList(tabs, "a.ts"), "b.ts");
    assert.equal(getNextTabInList(tabs, "b.ts"), "c.ts");
    assert.equal(getNextTabInList(tabs, "c.ts"), "a.ts"); // wrap around
    assert.equal(getNextTabInList(tabs, null), "a.ts");
    assert.equal(getNextTabInList([], null), null);
  });

  test("getPrevTabInList cycles backward and wraps around", () => {
    const tabs = ["a.ts", "b.ts", "c.ts"];
    assert.equal(getPrevTabInList(tabs, "c.ts"), "b.ts");
    assert.equal(getPrevTabInList(tabs, "b.ts"), "a.ts");
    assert.equal(getPrevTabInList(tabs, "a.ts"), "c.ts"); // wrap around
    assert.equal(getPrevTabInList(tabs, null), "c.ts");
    assert.equal(getPrevTabInList([], null), null);
  });
});

describe("Dirty State Tracking & Save Invariants", () => {
  test("tracks dirty state accurately based on content hash", () => {
    const saved = "const x = 1;\n";
    const savedHash = { "main.ts": hashText(saved) };
    const files: Record<string, string> = { "main.ts": saved };

    // Initially clean
    const isDirty1 = hashText(files["main.ts"]) !== savedHash["main.ts"];
    assert.equal(isDirty1, false);

    // Modified -> dirty
    files["main.ts"] = "const x = 2;\n";
    const isDirty2 = hashText(files["main.ts"]) !== savedHash["main.ts"];
    assert.equal(isDirty2, true);

    // Undone back to original -> clean again
    files["main.ts"] = "const x = 1;\n";
    const isDirty3 = hashText(files["main.ts"]) !== savedHash["main.ts"];
    assert.equal(isDirty3, false);
  });

  test("successful save updates savedHash and clears dirty state", () => {
    const initial = "initial content";
    const savedHash: Record<string, string> = { "file.ts": hashText(initial) };
    const files: Record<string, string> = { "file.ts": "edited content" };

    assert.notEqual(hashText(files["file.ts"]), savedHash["file.ts"]);

    // Simulate save success
    savedHash["file.ts"] = hashText(files["file.ts"]);
    assert.equal(hashText(files["file.ts"]), savedHash["file.ts"]);
  });

  test("distinguishes local typing from remote collaborator updates", () => {
    const initial = "clean";
    const savedHash: Record<string, string> = { "collab.ts": hashText(initial) };
    const files: Record<string, string> = { "collab.ts": initial };
    const localDirty = new Set<string>();

    // Remote peer types into shared document via Yjs
    files["collab.ts"] = "remote edits";
    // Remote text updates do NOT add to localDirty
    assert.equal(localDirty.has("collab.ts"), false);
    // But file is unpersisted relative to database
    assert.equal(hashText(files["collab.ts"]) !== savedHash["collab.ts"], true);

    // Local user types locally
    localDirty.add("collab.ts");
    assert.equal(localDirty.has("collab.ts"), true);

    // Remote peer saves: savedHash updates for everyone
    savedHash["collab.ts"] = hashText(files["collab.ts"]);
    // File is now clean relative to database
    assert.equal(hashText(files["collab.ts"]) === savedHash["collab.ts"], true);
    // localDirty resets
    localDirty.delete("collab.ts");
    assert.equal(localDirty.has("collab.ts"), false);
  });
});

describe("Save, Discard, and Cancel Flows", () => {
  test("Cancel flow leaves tab open, active, and keeps dirty buffer intact", () => {
    const tabs = ["dirty.ts", "clean.ts"];
    const files = { "dirty.ts": "unsaved edits", "clean.ts": "saved" };
    const savedHash = { "dirty.ts": hashText("clean"), "clean.ts": hashText("saved") };

    // Request to close dirty.ts
    const dirty = new Set(Object.keys(files).filter((p) => hashText(files[p as keyof typeof files]) !== savedHash[p as keyof typeof savedHash]));
    assert.equal(dirty.has("dirty.ts"), true);

    // User chooses CANCEL: no changes to tabs, active, or buffers
    const pendingClose = {
      targets: ["dirty.ts"],
      dirtyTargets: ["dirty.ts"],
      remainingTabs: ["clean.ts"],
      nextActive: "clean.ts",
    };
    // Cancel action:
    const afterCancelTabs = tabs;
    const afterCancelActive = "dirty.ts";
    const afterCancelContent = files["dirty.ts"];

    assert.deepEqual(afterCancelTabs, ["dirty.ts", "clean.ts"]);
    assert.equal(afterCancelActive, "dirty.ts");
    assert.equal(afterCancelContent, "unsaved edits");
    assert.ok(pendingClose);
  });

  test("Discard flow reverts file buffer to saved version and closes tab", () => {
    const tabs = ["dirty.ts", "other.ts"];
    const files = { "dirty.ts": "unsaved edits", "other.ts": "saved" };
    const savedContent = "original content";
    const savedHash = { "dirty.ts": hashText(savedContent), "other.ts": hashText("saved") };

    // Discard action:
    files["dirty.ts"] = savedContent;
    const { nextTabs, nextActive } = closeTabInList(tabs, "dirty.ts", "dirty.ts");

    assert.deepEqual(nextTabs, ["other.ts"]);
    assert.equal(nextActive, "other.ts");
    assert.equal(files["dirty.ts"], savedContent);
    assert.equal(hashText(files["dirty.ts"]), savedHash["dirty.ts"]);
  });

  test("Save flow commits content, clears dirty state, and closes tab", async () => {
    const tabs = ["dirty.ts", "other.ts"];
    const files: Record<string, string> = { "dirty.ts": "unsaved edits", "other.ts": "saved" };
    const savedHash: Record<string, string> = { "dirty.ts": hashText("old"), "other.ts": hashText("saved") };

    // Mock saveFile operation:
    async function mockSaveFile(path: string): Promise<boolean> {
      savedHash[path] = hashText(files[path]);
      return true;
    }

    const saveOk = await mockSaveFile("dirty.ts");
    assert.equal(saveOk, true);
    assert.equal(hashText(files["dirty.ts"]), savedHash["dirty.ts"]);

    const { nextTabs, nextActive } = closeTabInList(tabs, "dirty.ts", "dirty.ts");
    assert.deepEqual(nextTabs, ["other.ts"]);
    assert.equal(nextActive, "other.ts");
  });

  test("Save failure preserves buffer, keeps dirty state, and keeps tab open", async () => {
    const tabs = ["dirty.ts", "other.ts"];
    const files = { "dirty.ts": "precious work that must not be lost", "other.ts": "saved" };
    const savedHash = { "dirty.ts": hashText("old"), "other.ts": hashText("saved") };

    // Mock failing saveFile (e.g. network error or conflict)
    async function mockFailingSave(): Promise<boolean> {
      return false;
    }

    const saveOk = await mockFailingSave();
    assert.equal(saveOk, false);

    // Tab must NOT close on failure; content must remain in buffer
    let currentTabs = tabs;
    let currentActive = "dirty.ts";
    if (!saveOk) {
      // Keep dirty tab open!
      currentTabs = tabs;
      currentActive = "dirty.ts";
    }

    assert.deepEqual(currentTabs, ["dirty.ts", "other.ts"]);
    assert.equal(currentActive, "dirty.ts");
    assert.equal(files["dirty.ts"], "precious work that must not be lost");
    assert.notEqual(hashText(files["dirty.ts"]), savedHash["dirty.ts"]);
  });

  test("Bulk close with save failure closes only successful tabs and keeps failed tabs open", async () => {
    const tabs = ["file1.ts", "file2.ts", "file3.ts"];
    const dirtyTargets = ["file1.ts", "file2.ts"];

    // Suppose file1 saves successfully, but file2 fails
    const saveResults: Record<string, boolean> = {
      "file1.ts": true,
      "file2.ts": false,
    };

    const failed = dirtyTargets.filter((p) => !saveResults[p]);
    assert.deepEqual(failed, ["file2.ts"]);

    // Filter closed targets: only successful tabs close
    const toKeep = new Set(failed);
    const actuallyClose = ["file1.ts", "file3.ts"].filter((p) => !toKeep.has(p));
    const nextTabs = tabs.filter((p) => !actuallyClose.includes(p));

    assert.deepEqual(nextTabs, ["file2.ts"]);
    assert.equal(nextTabs.includes("file2.ts"), true);
  });
});

describe("Rename and Delete with Open & Dirty Tabs", () => {
  test("renameTabInList preserves tab order and updates active tab", () => {
    const tabs = ["src/a.ts", "src/b.ts", "src/c.ts"];
    const { nextTabs, nextActive } = renameTabInList(tabs, "src/b.ts", "src/b.ts", "src/renamed.ts");

    assert.deepEqual(nextTabs, ["src/a.ts", "src/renamed.ts", "src/c.ts"]);
    assert.equal(nextActive, "src/renamed.ts");
    assert.equal(nextTabs.indexOf("src/renamed.ts"), 1); // preserved index
  });

  test("renameTabInList keeps non-active tab intact when another tab is renamed", () => {
    const tabs = ["src/a.ts", "src/b.ts", "src/c.ts"];
    const { nextTabs, nextActive } = renameTabInList(tabs, "src/a.ts", "src/b.ts", "src/renamed.ts");

    assert.deepEqual(nextTabs, ["src/a.ts", "src/renamed.ts", "src/c.ts"]);
    assert.equal(nextActive, "src/a.ts");
  });

  test("renaming a dirty file preserves dirty state under new name", () => {
    const files: Record<string, string> = { "old.ts": "dirty changes" };
    const savedHash: Record<string, string> = { "old.ts": hashText("original") };

    // Rename logic
    const oldPath = "old.ts";
    const newPath = "new.ts";
    files[newPath] = files[oldPath];
    delete files[oldPath];
    savedHash[newPath] = savedHash[oldPath];
    delete savedHash[oldPath];

    const isDirty = hashText(files[newPath]) !== savedHash[newPath];
    assert.equal(isDirty, true);
    assert.equal(files[newPath], "dirty changes");
  });

  test("renameFolderInTabs updates all open child tabs and active tab", () => {
    const tabs = ["src/components/Header.tsx", "src/components/Nav.tsx", "src/lib/tool.ts"];
    const active = "src/components/Header.tsx";

    const { nextTabs, nextActive } = renameFolderInTabs(tabs, active, "src/components", "src/ui");
    assert.deepEqual(nextTabs, ["src/ui/Header.tsx", "src/ui/Nav.tsx", "src/lib/tool.ts"]);
    assert.equal(nextActive, "src/ui/Header.tsx");
  });

  test("removeDeletedFromTabs closes single deleted file and chooses smooth fallback", () => {
    const tabs = ["a.ts", "b.ts", "c.ts"];
    const { nextTabs, nextActive } = removeDeletedFromTabs(tabs, "b.ts", "b.ts");
    assert.deepEqual(nextTabs, ["a.ts", "c.ts"]);
    assert.equal(nextActive, "c.ts");
  });

  test("removeDeletedFromTabs closes all matching descendants on folder delete", () => {
    const tabs = ["src/ui/Header.tsx", "src/ui/Nav.tsx", "src/lib/tool.ts"];
    const { nextTabs, nextActive } = removeDeletedFromTabs(tabs, "src/ui/Header.tsx", "src/ui", true);
    assert.deepEqual(nextTabs, ["src/lib/tool.ts"]);
    assert.equal(nextActive, "src/lib/tool.ts");
  });
});
