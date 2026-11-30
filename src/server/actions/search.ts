"use server";

import { z } from "zod";
import { SetupRequiredError } from "../config";
import { getDb } from "../db";
import { AccessError, requireProjectAccess } from "../dal";
import { searchFileContent, type FileSearchResult } from "@/lib/search";

export interface SearchProjectResult {
  ok: boolean;
  results?: FileSearchResult[];
  totalMatches?: number;
  totalFiles?: number;
  truncated?: boolean;
  error?: string;
}

const searchProjectSchema = z.object({
  projectId: z.string().max(64),
  query: z.string().min(1, "Search query cannot be empty.").max(200, "Search query is too long."),
  caseSensitive: z.boolean().optional(),
  wholeWord: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

function accessMessage(error: unknown): string | null {
  if (error instanceof SetupRequiredError) return "The database isn't configured yet.";
  if (error instanceof AccessError) {
    if (error.reason === "unauthenticated") return "Your session has ended. Sign in again to search.";
    if (error.reason === "forbidden") return "You do not have access to this project.";
    return "Project not found.";
  }
  return null;
}

/**
 * Searches file contents across all files in a project.
 * Enforces project membership and read authorization via DAL.
 */
export async function searchProject(input: unknown): Promise<SearchProjectResult> {
  const parsed = searchProjectSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid search query." };
  }

  const { projectId: rawProjectId, query, caseSensitive, wholeWord, limit = 500 } = parsed.data;

  try {
    const { projectId } = await requireProjectAccess(rawProjectId);
    const db = getDb();

    // Query persisted files belonging strictly to this project
    const files = await db.projectFile.findMany({
      where: { projectId },
      select: { path: true, content: true },
      orderBy: { path: "asc" },
      take: 500,
    });

    const results: FileSearchResult[] = [];
    let totalMatches = 0;
    let truncated = false;

    for (const file of files) {
      if (totalMatches >= limit) {
        truncated = true;
        break;
      }

      const remaining = limit - totalMatches;
      const fileMatches = searchFileContent(file.path, file.content, query, {
        caseSensitive,
        wholeWord,
        maxMatchesPerFile: Math.min(100, remaining),
      });

      if (fileMatches.length > 0) {
        results.push({
          path: file.path,
          matches: fileMatches,
          isUnsaved: false,
        });
        totalMatches += fileMatches.length;
      }
    }

    return {
      ok: true,
      results,
      totalMatches,
      totalFiles: results.length,
      truncated,
    };
  } catch (error) {
    const message = accessMessage(error);
    if (!message) console.error("searchProject failed", error);
    return { ok: false, error: message ?? "Couldn't complete search. Please try again." };
  }
}
