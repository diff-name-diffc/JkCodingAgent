import { defineConfig, Visitor, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;

function offlineAssets(): Plugin {
  return {
    name: "offline-assets",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      // 两种字体都提供 WOFF2，WebView 不需要再打包同一字形的 WOFF / TTF 回退。
      if (/\/node_modules\/(?:@fontsource\/jetbrains-mono|katex)\/.+\.css$/.test(id)) {
        return code.replace(
          /(url\([^)]+\.woff2\)\s*format\(['"]woff2['"]\))(?:,\s*url\([^)]+\.(?:woff|ttf)\)\s*format\([^)]+\))+/g,
          "$1",
        );
      }
      if (!id.includes("/@excalidraw/excalidraw/dist/prod/")) return;
      // 所有字体已经本地同步。即使指定了本地目录，库仍会将 CDN 加入候选 URL。
      if (code.includes("ASSETS_FALLBACK_URL")) {
        return code.replace(
          /return ([\w$]+)\.push\(new URL\([\w$]+,[\w$]+\.ASSETS_FALLBACK_URL\)\),\1\b/,
          "return $1",
        );
      }
      // WOFF2 与 HarfBuzz 内联的 WASM 还原为字节资源。只在异步初始化编解码器时
      // 读取，不能使用顶层 await，否则 Worker 注册 onmessage 前可能丢失首条消息。
      if (!code.includes("AGFzbQ")) return;
      const names: string[] = [];
      const urls: string[] = [];
      const body = code.replace(
        /([\w$]+)=[\w$]+\("(AGFzbQ[\w+/]+=*)"\)/g,
        (_, name: string, encoded: string) => {
          const source = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
          if (!WebAssembly.validate(source)) this.error("画板字体 WASM 数据无效");
          const ref = this.emitFile({ type: "asset", name: "excalidraw-font.wasm", source });
          names.push(name);
          urls.push("import.meta.ROLLUP_FILE_URL_" + ref);
          return name;
        },
      );
      if (!urls.length) return;
      const start = /async\([\w$,]+\)=>\{(?=let\{compress:[\w$]+,decompress:)/;
      if (!start.test(body)) this.error("Excalidraw 字体模块初始化方式已变更，请检查 WASM 资源");
      return (
        `let __fontModules;
      async function __readFont(url) {
        const response = await fetch(url);
        if (!response.ok) throw new Error("无法加载画板字体处理模块 " + response.status);
        return new Uint8Array(await response.arrayBuffer());
      }
      async function __loadFonts() {
        [${names.join(",")}] = await (__fontModules ??= Promise.all([${urls.join(",")}].map(__readFont)));
      }\n` + body.replace(start, "$&await __loadFonts();")
      );
    },
  };
}

// Monaco 的上层组件依赖编辑器底层。按依赖顺序捕获，保留独立语言包和
// worker 的动态加载边界。避免按字节硬切引入模块初始化环。
const monacoGroups = [
  ["monaco-base", "base/common/"],
  ["monaco-dom", "base/browser/"],
  ["monaco-input", "platform/quickinput/"],
  ["monaco-platform", "platform/"],
  ["monaco-model", "editor/common/model/"],
  ["monaco-config", "editor/common/config/"],
  ["monaco-common", "editor/common/"],
  ["monaco-view", "editor/browser/(?:view|viewParts|controller)/"],
  ["monaco-widget", "editor/browser/widget/"],
  ["monaco-language", "editor/contrib/(?:suggest|hover|gotoSymbol|codeAction|snippet)/"],
  ["monaco-inline", "editor/contrib/inlineCompletions/"],
  ["monaco-contrib", "editor/contrib/"],
].map(([name, pattern]) => ({ name, test: new RegExp("/monaco-editor/esm/vs/" + pattern) }));

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), offlineAssets(), mermaidGrammars()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          // 先固定首屏的共享模块，再按实际使用入口分组。否则 React 等共享依赖
          // 会反向拉入画板、编辑器、语法高亮与公式渲染的整包资源。
          groups: [
            { name: "mermaid-grammars", test: /mermaid-grammars:/ },
            { name: "startup", tags: ["$initial"], test: /\/(?:src|node_modules)\// },
            ...monacoGroups,
            // 字体子集 Worker 与主线程共享的辅助模块不能反向依赖 DOM。
            {
              name: "canvas-worker",
              test: /\/@excalidraw\/excalidraw\/dist\/prod\/subset-worker\.chunk\.js$/,
              entriesAware: true,
            },
            {
              name: "canvas",
              test: /\/@excalidraw\/excalidraw\/dist\/prod\/chunk-/,
              includeDependenciesRecursively: false,
              entriesAware: true,
            },
            { name: "math", test: /\/node_modules\/katex\//, entriesAware: true },
            { name: "parser", test: /\/node_modules\/(?:parse5|marked)\//, entriesAware: true },
            {
              name: "canvas-libs",
              test: /\/node_modules\/(?:roughjs|pako|@excalidraw\/laser-pointer|jotai(?:-scope)?|@radix-ui\/react-(?:tabs|popover))\//,
              entriesAware: true,
              minSize: 5 * 1024,
            },
          ],
        },
      },
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
});

// Mermaid 把生成的语法表和解析器预打成了一个模块。只移动无依赖的静态数据，
// 保留原始字面量及正则标志，避免修改解析代码或依赖第三方的分块文件名。
function mermaidGrammars(): Plugin {
  const modules = new Map<string, string>();
  return {
    name: "mermaid-grammars",
    apply: "build",
    resolveId(id) {
      if (modules.has(id)) return id;
    },
    load(id) {
      return modules.get(id);
    },
    transform(code, id) {
      if (!id.includes("/@mermaid-js/parser/") || !code.includes("loadGrammarFromJson(")) return;
      const tables: string[] = [];
      let body = "";
      let offset = 0;
      function extract(node: { start: number; end: number }) {
        body += code.slice(offset, node.start) + "__mermaidTables[" + tables.length + "]";
        tables.push(code.slice(node.start, node.end));
        offset = node.end;
      }
      new Visitor({
        CallExpression({ callee, arguments: args }) {
          if (callee.type !== "Identifier" || callee.name !== "loadGrammarFromJson") return;
          const arg = args[0];
          if (
            (arg?.type === "Literal" && typeof arg.value === "string") ||
            (arg?.type === "TemplateLiteral" && !arg.expressions.length)
          )
            extract(arg);
        },
        AssignmentExpression({ left, right }) {
          if (
            left.type === "MemberExpression" &&
            left.property.type === "Identifier" &&
            left.property.name === "Terminals" &&
            right.type === "ObjectExpression" &&
            right.properties.every(
              (p) =>
                p.type === "Property" &&
                !p.computed &&
                p.value.type === "Literal" &&
                "regex" in p.value,
            )
          )
            extract(right);
        },
      }).visit(this.parse(code));
      if (!tables.length) return;
      const key = "\0mermaid-grammars:" + id;
      modules.set(key, "export default [" + tables.join(",") + "]");
      return (
        "import __mermaidTables from " + JSON.stringify(key) + ";\n" + body + code.slice(offset)
      );
    },
  };
}
