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
  type: "light",
  fg: "#262626",
  bg: "#f2f5f3",
  colors: {
    "editor.foreground": "#262626",
    "editor.background": "#f2f5f3",
  },
  tokenColors: [
    { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: "#6b6b6b" } },
    { scope: ["string", "punctuation.definition.string"], settings: { foreground: "#315f8c" } },
    { scope: ["constant", "entity.name.constant"], settings: { foreground: "#9a551f" } },
    { scope: ["keyword", "storage.type", "storage.modifier"], settings: { foreground: "#7353a6" } },
    { scope: ["keyword.control"], settings: { foreground: "#7353a6" } },
    {
      scope: ["entity", "entity.name.function", "support.function"],
      settings: { foreground: "#365f9b" },
    },
    {
      scope: ["entity.name.type", "entity.name.class", "support.type", "support.class"],
      settings: { foreground: "#7b5a32" },
    },
    { scope: ["entity.name.tag"], settings: { foreground: "#365f9b" } },
    { scope: ["entity.other.attribute-name"], settings: { foreground: "#7353a6" } },
    { scope: ["variable", "variable.parameter"], settings: { foreground: "#262626" } },
    { scope: ["variable.language"], settings: { foreground: "#7353a6" } },
    { scope: ["support"], settings: { foreground: "#365f9b" } },
    { scope: ["meta.property-name", "meta.property-value"], settings: { foreground: "#315f8c" } },
    { scope: ["punctuation"], settings: { foreground: "#666666" } },
    { scope: ["markup.heading"], settings: { foreground: "#262626", fontStyle: "bold" } },
    { scope: ["markup.bold"], settings: { fontStyle: "bold" } },
    { scope: ["markup.italic"], settings: { fontStyle: "italic" } },
    { scope: ["markup.inserted"], settings: { foreground: "#1B7A4B" } },
    { scope: ["markup.deleted"], settings: { foreground: "#DC2626" } },
    { scope: ["markup.changed"], settings: { foreground: "#B45309" } },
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
