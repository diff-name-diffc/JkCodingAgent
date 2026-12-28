import type { HighlighterCore, LanguageInput, ThemeRegistration, TokensResult } from "shiki";

const LANGUAGE_ALIASES: Record<string, string> = {
  shell: "bash",
  sh: "bash",
  zsh: "bash",
  console: "bash",
  env: "bash",
  markdown: "md",
  yml: "yaml",
  py: "python",
  rs: "rust",
  text: "plaintext",
  plain: "plaintext",
  txt: "plaintext",
};

const LANGUAGE_LOADERS: Record<string, () => Promise<{ default: LanguageInput }>> = {
  bash: () => import("shiki/dist/langs/bash.mjs"),
  css: () => import("shiki/dist/langs/css.mjs"),
  html: () => import("shiki/dist/langs/html.mjs"),
  js: () => import("shiki/dist/langs/js.mjs"),
  jsx: () => import("shiki/dist/langs/jsx.mjs"),
  json: () => import("shiki/dist/langs/json.mjs"),
  md: () => import("shiki/dist/langs/md.mjs"),
  python: () => import("shiki/dist/langs/python.mjs"),
  rust: () => import("shiki/dist/langs/rust.mjs"),
  toml: () => import("shiki/dist/langs/toml.mjs"),
  ts: () => import("shiki/dist/langs/ts.mjs"),
  tsx: () => import("shiki/dist/langs/tsx.mjs"),
  yaml: () => import("shiki/dist/langs/yaml.mjs"),
};

const pendingLanguages = new Map<string, Promise<void>>();
let highlighterPromise: Promise<HighlighterCore> | undefined;

export const CODE_THEME = {
  name: "workspace",
  type: "dark",
  fg: "#e6e8ef",
  bg: "#121318",
  colors: {
    "editor.foreground": "#e6e8ef",
    "editor.background": "#121318",
  },
  tokenColors: [
    { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: "#7d8496" } },
    { scope: ["string", "punctuation.definition.string"], settings: { foreground: "#7dd3a8" } },
    { scope: ["constant", "entity.name.constant"], settings: { foreground: "#f2b068" } },
    { scope: ["keyword", "storage.type", "storage.modifier"], settings: { foreground: "#b694ff" } },
    { scope: ["keyword.control"], settings: { foreground: "#b694ff" } },
    {
      scope: ["entity", "entity.name.function", "support.function"],
      settings: { foreground: "#6cb4ff" },
    },
    {
      scope: ["entity.name.type", "entity.name.class", "support.type", "support.class"],
      settings: { foreground: "#e8c47a" },
    },
    { scope: ["entity.name.tag"], settings: { foreground: "#6cb4ff" } },
    { scope: ["entity.other.attribute-name"], settings: { foreground: "#b694ff" } },
    { scope: ["variable", "variable.parameter"], settings: { foreground: "#e6e8ef" } },
    { scope: ["variable.language"], settings: { foreground: "#b694ff" } },
    { scope: ["support"], settings: { foreground: "#6cb4ff" } },
    { scope: ["meta.property-name", "meta.property-value"], settings: { foreground: "#7dd3a8" } },
    { scope: ["punctuation"], settings: { foreground: "#8e93a4" } },
    { scope: ["markup.heading"], settings: { foreground: "#f1f2f6", fontStyle: "bold" } },
    { scope: ["markup.bold"], settings: { fontStyle: "bold" } },
    { scope: ["markup.italic"], settings: { fontStyle: "italic" } },
    { scope: ["markup.inserted"], settings: { foreground: "#4ade80" } },
    { scope: ["markup.deleted"], settings: { foreground: "#f87171" } },
    { scope: ["markup.changed"], settings: { foreground: "#fbbf24" } },
  ],
} satisfies ThemeRegistration;

function getHighlighter() {
  return (highlighterPromise ??= Promise.all([
    import("shiki/core"),
    import("shiki/dist/engine-javascript.mjs"),
  ]).then(([{ createHighlighterCore }, { createJavaScriptRegexEngine }]) =>
    createHighlighterCore({ engine: createJavaScriptRegexEngine(), themes: [CODE_THEME] }),
  ));
}

/** 按需加载支持的语言集合（不含别名），供 streamdown 高亮插件声明能力面。 */
export const SUPPORTED_HIGHLIGHT_LANGUAGES: readonly string[] = Object.keys(LANGUAGE_LOADERS);

function normalizeLanguage(language?: string | null) {
  if (!language) {
    return "plaintext";
  }

  const normalized = language.trim().toLowerCase();
  // 自身属性判定：原型链成员（"constructor"/"__proto__" 等天然小写的继承名）
  // 不是语言别名，直接索引会取到继承成员并当作返回值泄漏出去。
  return Object.prototype.hasOwnProperty.call(LANGUAGE_ALIASES, normalized)
    ? LANGUAGE_ALIASES[normalized]
    : normalized;
}

/** 语言是否在本应用的按需加载集合内（供 streamdown 插件 supportsLanguage）。 */
export function isSupportedHighlightLanguage(language?: string | null): boolean {
  return Object.prototype.hasOwnProperty.call(LANGUAGE_LOADERS, normalizeLanguage(language));
}

export async function tokenizeCode(code: string, language?: string | null): Promise<TokensResult> {
  const highlighter = await getHighlighter();
  const lang = isSupportedHighlightLanguage(language) ? normalizeLanguage(language) : "plaintext";
  if (lang !== "plaintext" && !highlighter.getLoadedLanguages().includes(lang)) {
    let pending = pendingLanguages.get(lang);
    if (!pending) {
      pending = LANGUAGE_LOADERS[lang]()
        .then((mod) => highlighter.loadLanguage(mod.default))
        .finally(() => pendingLanguages.delete(lang));
      pendingLanguages.set(lang, pending);
    }
    await pending;
  }
  return highlighter.codeToTokens(code, { lang, theme: CODE_THEME.name });
}
