import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import type * as MonacoTypes from "monaco-editor";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/languages/features/json/json.worker?worker";
import cssWorker from "monaco-editor/languages/features/css/css.worker?worker";
import htmlWorker from "monaco-editor/languages/features/html/html.worker?worker";
import tsWorker from "monaco-editor/languages/features/typescript/ts.worker?worker";
import { useCallback, useEffect, useRef, useState } from "react";
import { readCodeTypography } from "../../lib/design-tokens";

self.MonacoEnvironment = {
  getWorker(_workerId, label) {
    if (label === "json") {
      return new jsonWorker();
    }

    if (label === "css" || label === "scss" || label === "less") {
      return new cssWorker();
    }

    if (label === "html" || label === "handlebars" || label === "razor") {
      return new htmlWorker();
    }

    if (label === "typescript" || label === "javascript") {
      return new tsWorker();
    }

    return new editorWorker();
  },
};

loader.config({ monaco });
monaco.editor.defineTheme("workspace", {
  base: "vs",
  inherit: true,
  rules: [
    { token: "comment", foreground: "6B6B6B" },
    { token: "string", foreground: "315F8C" },
    { token: "keyword", foreground: "7353A6" },
    { token: "number", foreground: "9A551F" },
    { token: "type", foreground: "7B5A32" },
    { token: "tag", foreground: "365F9B" },
    { token: "attribute.name", foreground: "7353A6" },
    { token: "link", foreground: "365F9B" },
    { token: "meta.separator", foreground: "666666" },
    { token: "emphasis", fontStyle: "italic" },
    { token: "strong", fontStyle: "bold" },
  ],
  colors: {
    "editor.background": "#FFFFFF",
    "editor.foreground": "#262626",
    "editor.lineHighlightBackground": "#F3F6F5",
    "editorLineNumber.foreground": "#858585",
    "editorLineNumber.activeForeground": "#525252",
    "editor.selectionBackground": "#CFE9DF",
    "editor.inactiveSelectionBackground": "#E8EDF4",
    "editorCursor.foreground": "#404040",
    "editorIndentGuide.background1": "#E3E3E3",
    "editorIndentGuide.activeBackground1": "#BDBDBD",
  },
});

export function MonacoEditorPane({
  active = true,
  initialValue,
  filePath,
  language,
  onChange,
}: {
  active?: boolean;
  initialValue: string;
  filePath: string;
  language: string;
  onChange: (value: string) => void;
}) {
  const [typography] = useState(() => readCodeTypography("sm"));
  const editorRef = useRef<MonacoTypes.editor.IStandaloneCodeEditor | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const listenerRef = useRef<MonacoTypes.IDisposable | null>(null);

  const handleMount = useCallback((editor: MonacoTypes.editor.IStandaloneCodeEditor) => {
    editorRef.current = editor;

    // Guard: if Monaco mounted before container had final dimensions, force re-layout
    const { width, height } = editor.getLayoutInfo();
    if (height === 0 || width === 0) {
      requestAnimationFrame(() => editor.layout());
    }

    // Attach content change listener (uncontrolled — no React setState)
    listenerRef.current = editor.onDidChangeModelContent(() => {
      onChangeRef.current(editor.getValue());
    });
  }, []);

  // Cleanup on unmount — dispose listener and model to prevent memory leaks
  useEffect(() => {
    return () => {
      listenerRef.current?.dispose();
      const model = editorRef.current?.getModel();
      if (model && !model.isDisposed()) {
        model.dispose();
      }
    };
  }, []);

  useEffect(() => {
    if (!active || !editorRef.current) {
      return;
    }

    requestAnimationFrame(() => {
      editorRef.current?.layout();
    });
  }, [active]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface [&>*]:min-h-0 [&>*]:min-w-0 [&>*]:flex-1">
      <Editor
        path={filePath}
        defaultValue={initialValue}
        language={language}
        theme="workspace"
        onMount={handleMount}
        loading={
          <div className="flex h-full items-center justify-center bg-background text-xs text-muted-foreground">
            编辑器加载中…
          </div>
        }
        options={{
          automaticLayout: true,
          minimap: { enabled: false },
          smoothScrolling: true,
          scrollBeyondLastLine: false,
          fontFamily: typography.fontFamily,
          fontLigatures: true,
          fontSize: typography.fontSize,
          lineHeight: typography.lineHeight,
          wordWrap: "off",
          padding: { top: typography.space * 4, bottom: typography.space * 6 },
          renderWhitespace: "selection",
          cursorBlinking: "smooth",
          cursorSmoothCaretAnimation: "on",
          overviewRulerBorder: false,
          guides: {
            bracketPairs: true,
            highlightActiveBracketPair: true,
            indentation: true,
          },
          bracketPairColorization: { enabled: true },
          stickyScroll: { enabled: true },
          quickSuggestions: {
            comments: false,
            strings: false,
            other: true,
          },
          suggestOnTriggerCharacters: true,
          tabSize: 2,
          insertSpaces: true,
          scrollbar: {
            verticalScrollbarSize: 10,
            horizontalScrollbarSize: 10,
          },
        }}
        wrapperProps={{
          style: {
            display: "flex",
            flex: 1,
            minHeight: 0,
            minWidth: 0,
          },
        }}
      />
    </div>
  );
}
