"use server";

import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { FILE_CONTENT_MAX, MAX_FILES_PER_PROJECT, isValidFilePath, isValidFolderPath } from "@/lib/projects";
import { SetupRequiredError } from "../config";
import { getDb } from "../db";
import { AccessError, requireProjectAccess } from "../dal";
import { saveFileVersioned, type VersionedSaveResult } from "../file-save";

export type SaveFileResult = VersionedSaveResult;

export type CreateFileResult =
  | { ok: true; id: string; version: number }
  | { ok: false; error: string };

export type DeleteFileResult = { ok: true } | { ok: false; error: string };

export type RenameFileResult = { ok: true; version: number } | { ok: false; error: string };

export type DeleteFolderResult =
  | { ok: true; deletedCount: number; deletedPaths: string[] }
  | { ok: false; error: string };

export type RenameFolderResult =
  | { ok: true; renamed: { oldPath: string; newPath: string }[] }
  | { ok: false; error: string };

const path = z.string().refine(isValidFilePath, "Invalid file path.");
const folderPath = z.string().refine(isValidFolderPath, "Invalid folder path.");

const saveSchema = z.object({
  projectId: z.string().max(64),
  path,
  content: z.string().max(FILE_CONTENT_MAX, "This file is too large to save."),
  /** The version the client's edits are based on. */
  baseVersion: z.number().int().positive(),
  /** Explicit "overwrite with my version" after a conflict. */
  overwrite: z.boolean().optional(),
});

function accessMessage(error: unknown) {
  if (error instanceof SetupRequiredError) return "The database isn't configured yet.";
  if (error instanceof AccessError) {
    if (error.reason === "unauthenticated") return "Your session has ended. Sign in again to save.";
    if (error.reason === "forbidden") return "You have view-only access to this project.";
    return "Project not found.";
  }
  return null;
}

/**
 * Saves one file with optimistic concurrency: the write only applies if the
 * stored version still equals `baseVersion`, so newer saved content is never
 * silently overwritten. `overwrite: true` is the user's explicit choice after
 * seeing a conflict.
 */
export async function saveFile(input: unknown): Promise<SaveFileResult> {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "error", error: parsed.error.issues[0].message };
  const { path, content, baseVersion, overwrite } = parsed.data;

  try {
    const { user, projectId } = await requireProjectAccess(parsed.data.projectId, { write: true });
    // Open live documents pick the new version up from the database (see
    // reconcileWithSaved in collab/server.ts); nothing else needs notifying.
    return await saveFileVersioned(getDb(), { projectId, path, content, baseVersion, overwrite, userId: user.id });
  } catch (error) {
    const message = accessMessage(error);
    if (!message) console.error("saveFile failed", error);
    return { ok: false, reason: "error", error: message ?? "Couldn't save. Your changes are still here." };
  }
}

const createSchema = z.object({ projectId: z.string().max(64), path });

export async function createFile(input: unknown): Promise<CreateFileResult> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try {
    const { user, projectId } = await requireProjectAccess(parsed.data.projectId, { write: true });
    const db = getDb();
    const count = await db.projectFile.count({ where: { projectId } });
    if (count >= MAX_FILES_PER_PROJECT) return { ok: false, error: `Projects can hold up to ${MAX_FILES_PER_PROJECT} files.` };
    const file = await db.projectFile.create({
      data: { projectId, path: parsed.data.path, content: "", updatedById: user.id },
      select: { id: true, version: true },
    });
    await db.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
    return { ok: true, id: file.id, version: file.version };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, error: "A file with that name already exists." };
    }
    const message = accessMessage(error);
    if (!message) console.error("createFile failed", error);
    return { ok: false, error: message ?? "Couldn't create the file. Please try again." };
  }
}

export type ReadFileResult = { ok: true; content: string; version: number } | { ok: false; error: string };

/** Latest saved content of one file (used to resolve a save conflict). */
export async function readFile(input: unknown): Promise<ReadFileResult> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try {
    const { projectId } = await requireProjectAccess(parsed.data.projectId);
    const file = await getDb().projectFile.findUnique({
      where: { projectId_path: { projectId, path: parsed.data.path } },
      select: { content: true, version: true },
    });
    if (!file) return { ok: false, error: "This file no longer exists." };
    return { ok: true, ...file };
  } catch (error) {
    const message = accessMessage(error);
    if (!message) console.error("readFile failed", error);
    return { ok: false, error: message ?? "Couldn't load the file. Please try again." };
  }
}

const deleteSchema = z.object({ projectId: z.string().max(64), path });

export async function deleteFile(input: unknown): Promise<DeleteFileResult> {
  const parsed = deleteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try {
    const { projectId } = await requireProjectAccess(parsed.data.projectId, { write: true });
    const db = getDb();
    const existing = await db.projectFile.findUnique({
      where: { projectId_path: { projectId, path: parsed.data.path } },
      select: { id: true },
    });
    if (!existing) return { ok: false, error: "This file does not exist." };
    await db.projectFile.delete({
      where: { projectId_path: { projectId, path: parsed.data.path } },
    });
    await db.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
    return { ok: true };
  } catch (error) {
    const message = accessMessage(error);
    if (!message) console.error("deleteFile failed", error);
    return { ok: false, error: message ?? "Couldn't delete the file. Please try again." };
  }
}

const renameSchema = z.object({
  projectId: z.string().max(64),
  oldPath: path,
  newPath: path,
});

export async function renameFile(input: unknown): Promise<RenameFileResult> {
  const parsed = renameSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { oldPath, newPath } = parsed.data;
  if (oldPath === newPath) return { ok: true, version: 1 };

  try {
    const { user, projectId } = await requireProjectAccess(parsed.data.projectId, { write: true });
    const db = getDb();
    const existing = await db.projectFile.findUnique({
      where: { projectId_path: { projectId, path: oldPath } },
      select: { id: true, version: true },
    });
    if (!existing) return { ok: false, error: "The file you are trying to rename does not exist." };

    const targetExists = await db.projectFile.findUnique({
      where: { projectId_path: { projectId, path: newPath } },
      select: { id: true },
    });
    if (targetExists) return { ok: false, error: "A file with that name already exists." };

    const updated = await db.projectFile.update({
      where: { projectId_path: { projectId, path: oldPath } },
      data: { path: newPath, updatedById: user.id },
      select: { version: true },
    });
    await db.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
    return { ok: true, version: updated.version };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, error: "A file with that name already exists." };
    }
    const message = accessMessage(error);
    if (!message) console.error("renameFile failed", error);
    return { ok: false, error: message ?? "Couldn't rename the file. Please try again." };
  }
}

const deleteFolderSchema = z.object({
  projectId: z.string().max(64),
  folderPath,
});

export async function deleteFolder(input: unknown): Promise<DeleteFolderResult> {
  const parsed = deleteFolderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { folderPath: fPath } = parsed.data;

  try {
    const { projectId } = await requireProjectAccess(parsed.data.projectId, { write: true });
    const db = getDb();
    const prefix = `${fPath}/`;
    const files = await db.projectFile.findMany({
      where: { projectId, path: { startsWith: prefix } },
      select: { path: true },
    });
    if (files.length === 0) return { ok: false, error: "Folder not found or already empty." };

    await db.projectFile.deleteMany({
      where: { projectId, path: { startsWith: prefix } },
    });
    await db.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
    return { ok: true, deletedCount: files.length, deletedPaths: files.map((f) => f.path) };
  } catch (error) {
    const message = accessMessage(error);
    if (!message) console.error("deleteFolder failed", error);
    return { ok: false, error: message ?? "Couldn't delete the folder. Please try again." };
  }
}

const renameFolderSchema = z.object({
  projectId: z.string().max(64),
  oldFolderPath: folderPath,
  newFolderPath: folderPath,
});

export async function renameFolder(input: unknown): Promise<RenameFolderResult> {
  const parsed = renameFolderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { oldFolderPath: oldFPath, newFolderPath: newFPath } = parsed.data;
  if (oldFPath === newFPath) return { ok: true, renamed: [] };

  try {
    const { user, projectId } = await requireProjectAccess(parsed.data.projectId, { write: true });
    const db = getDb();
    const oldPrefix = `${oldFPath}/`;
    const newPrefix = `${newFPath}/`;

    const files = await db.projectFile.findMany({
      where: { projectId, path: { startsWith: oldPrefix } },
      select: { id: true, path: true },
    });
    if (files.length === 0) return { ok: false, error: "Folder not found or empty." };

    const newPaths = files.map((f) => f.path.replace(oldPrefix, newPrefix));
    const collisions = await db.projectFile.findMany({
      where: { projectId, path: { in: newPaths } },
      select: { path: true },
    });
    if (collisions.length > 0) {
      return { ok: false, error: `Folder rename would collide with existing file: ${collisions[0].path}` };
    }

    const renamed = files.map((f) => ({
      oldPath: f.path,
      newPath: f.path.replace(oldPrefix, newPrefix),
    }));

    await db.$transaction(
      files.map((f) =>
        db.projectFile.update({
          where: { id: f.id },
          data: {
            path: f.path.replace(oldPrefix, newPrefix),
            updatedById: user.id,
          },
        }),
      ),
      { maxWait: 15000, timeout: 15000 },
    );

    await db.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
    return { ok: true, renamed };
  } catch (error) {
    const message = accessMessage(error);
    if (!message) console.error("renameFolder failed", error);
    return { ok: false, error: message ?? "Couldn't rename the folder. Please try again." };
  }
}
