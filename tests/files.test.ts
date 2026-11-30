/**
 * Tests for File and Folder Operations (Phase 8.1):
 * - File and folder path validation rules
 * - Tree building and directory hierarchy computation
 * - File creation, deletion, and renaming in database
 * - Folder creation, deletion (prefix match), and renaming
 * - Collision prevention and non-existent targets
 *
 * Run with: npm run test:files
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { isValidFilePath, isValidFolderPath } from "../src/lib/projects";
import { buildTree, allFolders } from "../src/components/workspace/file-explorer";

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL! }) });

const cuid = () => "c" + randomBytes(16).toString("hex").slice(0, 24);
const uid = () => "u_filetest_" + randomBytes(8).toString("hex");

const ownerId = uid();
const testProjectId = cuid();

describe("Path Validation & Tree Computation", () => {
  test("isValidFilePath accepts valid paths and rejects invalid ones", () => {
    assert.equal(isValidFilePath("main.ts"), true);
    assert.equal(isValidFilePath("src/app/page.tsx"), true);
    assert.equal(isValidFilePath("src/lib/deep/nested/tool.test.ts"), true);
    assert.equal(isValidFilePath("src/components/.gitkeep"), true);
    assert.equal(isValidFilePath("my_file-123.cpp"), true);

    // Invalid paths
    assert.equal(isValidFilePath(""), false);
    assert.equal(isValidFilePath("/leading/slash.ts"), false);
    assert.equal(isValidFilePath("trailing/slash/"), false);
    assert.equal(isValidFilePath("double//slash.ts"), false);
    assert.equal(isValidFilePath("has space.ts"), false);
    assert.equal(isValidFilePath("src/../escape.ts"), false);
    assert.equal(isValidFilePath("src/./current.ts"), false);
  });

  test("isValidFolderPath validates directory segments", () => {
    assert.equal(isValidFolderPath("src"), true);
    assert.equal(isValidFolderPath("src/components"), true);
    assert.equal(isValidFolderPath("nested/deep/folder"), true);

    // Invalid folder paths
    assert.equal(isValidFolderPath(""), false);
    assert.equal(isValidFolderPath("/leading"), false);
    assert.equal(isValidFolderPath("trailing/"), false);
    assert.equal(isValidFolderPath("folder//sub"), false);
    assert.equal(isValidFolderPath("invalid folder name"), false);
  });

  test("buildTree sorts folders first and nests child files", () => {
    const paths = [
      "README.md",
      "package.json",
      "src/index.ts",
      "src/components/Button.tsx",
      "src/components/Card.tsx",
      "src/utils/math.ts",
    ];

    const tree = buildTree(paths);

    // Root should have: src folder first, then README.md and package.json
    assert.equal(tree.length, 3);
    assert.equal(tree[0].name, "src");
    assert.ok(tree[0].children);
    assert.equal(tree[1].name, "package.json");
    assert.equal(tree[2].name, "README.md");

    // Inside src: components, utils folders, then index.ts
    const src = tree[0];
    assert.equal(src.children?.length, 3);
    assert.equal(src.children?.[0].name, "components");
    assert.equal(src.children?.[1].name, "utils");
    assert.equal(src.children?.[2].name, "index.ts");

    // Inside components: Button.tsx, Card.tsx
    const components = src.children?.[0];
    assert.equal(components?.children?.length, 2);
    assert.equal(components?.children?.[0].name, "Button.tsx");
    assert.equal(components?.children?.[1].name, "Card.tsx");
  });

  test("allFolders extracts all intermediate folder paths", () => {
    const paths = [
      "src/components/ui/button.tsx",
      "src/lib/format.ts",
      "root.txt",
    ];
    const folders = allFolders(paths);
    assert.ok(folders.includes("src"));
    assert.ok(folders.includes("src/components"));
    assert.ok(folders.includes("src/components/ui"));
    assert.ok(folders.includes("src/lib"));
    assert.equal(folders.includes("root.txt"), false);
  });
});

describe("Database File & Folder Operations", () => {
  before(async () => {
    // Create test user and project
    await db.user.create({
      data: {
        id: ownerId,
        name: "File Test Owner",
        email: "fileowner@test.internal",
        emailVerified: false,
      },
    });

    await db.project.create({
      data: {
        id: testProjectId,
        name: "file-test-project",
        language: "TypeScript",
        ownerId,
        members: {
          create: [{ userId: ownerId, role: "OWNER" }],
        },
      },
    });
  });

  after(async () => {
    await db.project.deleteMany({ where: { id: testProjectId } }).catch(() => {});
    await db.user.deleteMany({ where: { id: ownerId } }).catch(() => {});
    await db.$disconnect();
  });

  test("creates a file in the project", async () => {
    const file = await db.projectFile.create({
      data: {
        projectId: testProjectId,
        path: "src/main.ts",
        content: "console.log('hello');",
        updatedById: ownerId,
      },
      select: { id: true, path: true, version: true },
    });

    assert.ok(file.id);
    assert.equal(file.path, "src/main.ts");
    assert.equal(file.version, 1);
  });

  test("prevents duplicate file paths in the same project", async () => {
    await assert.rejects(
      async () => {
        await db.projectFile.create({
          data: {
            projectId: testProjectId,
            path: "src/main.ts",
            content: "duplicate",
          },
        });
      },
      { code: "P2002" },
    );
  });

  test("renames a single file", async () => {
    // Create initial file
    await db.projectFile.create({
      data: {
        projectId: testProjectId,
        path: "src/old-name.ts",
        content: "const a = 1;",
        updatedById: ownerId,
      },
    });

    // Rename file to src/new-name.ts
    const updated = await db.projectFile.update({
      where: { projectId_path: { projectId: testProjectId, path: "src/old-name.ts" } },
      data: { path: "src/new-name.ts", updatedById: ownerId },
      select: { path: true },
    });

    assert.equal(updated.path, "src/new-name.ts");

    // Old path should no longer exist
    const old = await db.projectFile.findUnique({
      where: { projectId_path: { projectId: testProjectId, path: "src/old-name.ts" } },
    });
    assert.equal(old, null);
  });

  test("deletes a single file", async () => {
    await db.projectFile.create({
      data: {
        projectId: testProjectId,
        path: "to-delete.txt",
        content: "goodbye",
      },
    });

    await db.projectFile.delete({
      where: { projectId_path: { projectId: testProjectId, path: "to-delete.txt" } },
    });

    const check = await db.projectFile.findUnique({
      where: { projectId_path: { projectId: testProjectId, path: "to-delete.txt" } },
    });
    assert.equal(check, null);
  });

  test("creates multiple files inside a folder and renames the folder prefix", async () => {
    await db.projectFile.createMany({
      data: [
        { projectId: testProjectId, path: "pkg/utils/calc.ts", content: "export const add = 1;" },
        { projectId: testProjectId, path: "pkg/utils/string.ts", content: "export const trim = 2;" },
        { projectId: testProjectId, path: "pkg/utils/deep/format.ts", content: "export const fmt = 3;" },
      ],
    });

    const oldPrefix = "pkg/utils/";
    const newPrefix = "pkg/helpers/";

    const files = await db.projectFile.findMany({
      where: { projectId: testProjectId, path: { startsWith: oldPrefix } },
      select: { id: true, path: true },
    });

    assert.equal(files.length, 3);

    // Perform atomic transaction rename
    await db.$transaction(
      files.map((f) =>
        db.projectFile.update({
          where: { id: f.id },
          data: { path: f.path.replace(oldPrefix, newPrefix) },
        }),
      ),
    );

    const renamed = await db.projectFile.findMany({
      where: { projectId: testProjectId, path: { startsWith: newPrefix } },
      select: { path: true },
    });

    assert.equal(renamed.length, 3);
    const paths = renamed.map((r) => r.path).sort();
    assert.deepEqual(paths, [
      "pkg/helpers/calc.ts",
      "pkg/helpers/deep/format.ts",
      "pkg/helpers/string.ts",
    ]);
  });

  test("deletes an entire folder by prefix", async () => {
    const prefix = "pkg/helpers/";
    const deleteResult = await db.projectFile.deleteMany({
      where: { projectId: testProjectId, path: { startsWith: prefix } },
    });

    assert.equal(deleteResult.count, 3);

    const remaining = await db.projectFile.findMany({
      where: { projectId: testProjectId, path: { startsWith: prefix } },
    });
    assert.equal(remaining.length, 0);
  });

  test("rejects renaming to an existing file name (collision check)", async () => {
    await db.projectFile.createMany({
      data: [
        { projectId: testProjectId, path: "file-a.ts", content: "a" },
        { projectId: testProjectId, path: "file-b.ts", content: "b" },
      ],
    });

    // Directly simulating the rename check logic
    const targetExists = await db.projectFile.findUnique({
      where: { projectId_path: { projectId: testProjectId, path: "file-b.ts" } },
      select: { id: true },
    });
    assert.ok(targetExists, "target file should exist");

    // Renaming to file-b.ts would violate unique constraint
    await assert.rejects(
      async () => {
        await db.projectFile.update({
          where: { projectId_path: { projectId: testProjectId, path: "file-a.ts" } },
          data: { path: "file-b.ts" },
        });
      },
      { code: "P2002" },
    );
  });

  test("rejects folder rename if any child would collide with an existing file", async () => {
    await db.projectFile.createMany({
      data: [
        { projectId: testProjectId, path: "dir1/tool.ts", content: "tool" },
        { projectId: testProjectId, path: "dir2/tool.ts", content: "existing" },
      ],
    });

    const oldPrefix = "dir1/";
    const newPrefix = "dir2/";
    const files = await db.projectFile.findMany({
      where: { projectId: testProjectId, path: { startsWith: oldPrefix } },
      select: { id: true, path: true },
    });

    const newPaths = files.map((f) => f.path.replace(oldPrefix, newPrefix));
    const collisions = await db.projectFile.findMany({
      where: { projectId: testProjectId, path: { in: newPaths } },
      select: { path: true },
    });

    assert.equal(collisions.length, 1);
    assert.equal(collisions[0].path, "dir2/tool.ts");
  });

  test("verifies viewer role is excluded from write roles", async () => {
    const viewerUser = uid();
    await db.user.create({
      data: { id: viewerUser, name: "Viewer Test", email: "viewer@test.internal", emailVerified: false },
    });
    await db.projectMember.create({
      data: { projectId: testProjectId, userId: viewerUser, role: "VIEWER" },
    });

    const membership = await db.projectMember.findUnique({
      where: { projectId_userId: { projectId: testProjectId, userId: viewerUser } },
      select: { role: true },
    });
    assert.equal(membership?.role, "VIEWER");

    // Replicate DAL authorization check:
    const WRITE_ROLES = ["OWNER", "EDITOR"];
    const canWrite = WRITE_ROLES.includes(membership!.role);
    assert.equal(canWrite, false, "Viewer must not have write authorization");

    // Clean up
    await db.projectMember.delete({
      where: { projectId_userId: { projectId: testProjectId, userId: viewerUser } },
    });
    await db.user.delete({ where: { id: viewerUser } });
  });
});
