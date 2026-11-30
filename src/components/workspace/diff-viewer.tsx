"use client";

import { useEffect, useRef, useState } from "react";
import type { editor as MonacoEditorNS } from "monaco-editor";
import {
  Columns,
  Rows,
  X,
  Plus,
  Minus,
  RotateCcw,
  FileDiff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { monaco, THEME } from "@/lib/monaco/setup";
import { monacoLanguage } from "@/lib/highlight";

export interface DiffViewerProps {
  path: string;
  original: string;
  modified: string;
  staged?: boolean;
  commitHash?: string;
  onClose: () => void;
  onStageToggle?: (path: string, currentlyStaged: boolean) => Promise<void> | void;
  onRevert?: (path: string) => Promise<void> | void;
}

function readMonoFont() {
  const v = typeof window !== "undefined"
    ? getComputedStyle(document.documentElement).getPropertyValue("--font-geist-mono").trim()
    : "";
  return `${v ? `${v}, ` : ""}ui-monospace, SFMono-Regular, Menlo, monospace`;
}

export default function DiffViewer({
  path,
  original,
  modified,
  staged,
  commitHash,
  onClose,
  onStageToggle,
  onRevert,
}: DiffViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const diffEditorRef = useRef<MonacoEditorNS.IStandaloneDiffEditor | null>(null);
  const [sideBySide, setSideBySide] = useState(true);
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const lang = monacoLanguage(path);
    // Use unique timestamp/nonce in URIs to prevent stale model caching
    const nonce = Date.now().toString(36);
    const originalUri = monaco.Uri.parse(`diff-orig://${nonce}/${path}`);
    const modifiedUri = monaco.Uri.parse(`diff-mod://${nonce}/${path}`);

    const originalModel = monaco.editor.createModel(original, lang, originalUri);
    const modifiedModel = monaco.editor.createModel(modified, lang, modifiedUri);

    const diffEditor = monaco.editor.createDiffEditor(container, {
      theme: THEME,
      readOnly: true,
      originalEditable: false,
      renderSideBySide: sideBySide,
      automaticLayout: true,
      fontSize: 13,
      lineHeight: 22,
      fontFamily: readMonoFont(),
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      padding: { top: 8, bottom: 8 },
      lineNumbersMinChars: 3,
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      diffWordWrap: "on",
    });

    diffEditor.setModel({
      original: originalModel,
      modified: modifiedModel,
    });

    diffEditorRef.current = diffEditor;

    return () => {
      diffEditor.dispose();
      originalModel.dispose();
      modifiedModel.dispose();
      diffEditorRef.current = null;
    };
  }, [path, original, modified, sideBySide]);

  const handleStageClick = async () => {
    if (!onStageToggle || isBusy) return;
    setIsBusy(true);
    try {
      await onStageToggle(path, !!staged);
    } finally {
      setIsBusy(false);
    }
  };

  const handleRevertClick = async () => {
    if (!onRevert || isBusy) return;
    if (!window.confirm(`Are you sure you want to discard all changes in "${path}"? This action cannot be undone.`)) {
      return;
    }
    setIsBusy(true);
    try {
      await onRevert(path);
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="flex h-full w-full flex-col bg-background">
      {/* Diff Toolbar */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-border/60 bg-muted/30 px-3 text-xs">
        <div className="flex items-center gap-2 font-mono">
          <FileDiff className="h-4 w-4 text-primary shrink-0" />
          <span className="font-semibold text-foreground truncate max-w-xs sm:max-w-md">
            {path}
          </span>
          {commitHash ? (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground font-mono">
              commit {commitHash.slice(0, 7)}
            </span>
          ) : staged ? (
            <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400 border border-emerald-500/20">
              Staged
            </span>
          ) : (
            <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-400 border border-amber-500/20">
              Working Tree
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Side-by-side vs Inline toggle */}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setSideBySide(!sideBySide)}
            title={sideBySide ? "Switch to Inline View" : "Switch to Side-by-Side View"}
          >
            {sideBySide ? (
              <>
                <Rows className="h-3.5 w-3.5 mr-1" />
                <span>Inline</span>
              </>
            ) : (
              <>
                <Columns className="h-3.5 w-3.5 mr-1" />
                <span>Side-by-side</span>
              </>
            )}
          </Button>

          {/* Stage / Unstage button if callback present */}
          {onStageToggle && !commitHash && (
            <Button
              variant="outline"
              size="sm"
              disabled={isBusy}
              className="h-7 px-2 text-xs"
              onClick={handleStageClick}
              title={staged ? "Unstage file" : "Stage file"}
            >
              {staged ? (
                <>
                  <Minus className="h-3.5 w-3.5 mr-1 text-amber-400" />
                  <span>Unstage</span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5 mr-1 text-emerald-400" />
                  <span>Stage</span>
                </>
              )}
            </Button>
          )}

          {/* Revert / Discard button if callback present */}
          {onRevert && !staged && !commitHash && (
            <Button
              variant="ghost"
              size="sm"
              disabled={isBusy}
              className="h-7 px-2 text-xs text-rose-400 hover:text-rose-300 hover:bg-rose-500/10"
              onClick={handleRevertClick}
              title="Discard changes"
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1" />
              <span>Discard</span>
            </Button>
          )}

          <div className="h-4 w-px bg-border/60 mx-1" />

          {/* Close diff view */}
          <Button
            variant="ghost"
            size="xs"
            className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
            onClick={onClose}
            title="Close Diff"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Diff container */}
      <div ref={containerRef} className="flex-1 w-full min-h-0 relative" />
    </div>
  );
}
