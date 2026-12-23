import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import postcss from "postcss";
import ts from "typescript";

const ROOT = process.cwd();
const SOURCE_ROOT = path.join(ROOT, "src");
const STYLE_FILE = path.join(SOURCE_ROOT, "styles/tailwind.css");
const APP_CSS_FILE = path.join(SOURCE_ROOT, "App.css");
const STYLE_FILES = [STYLE_FILE, APP_CSS_FILE];

// 动态拼接 class 时必须在这里显式枚举全部取值；每个枚举值也必须真实存在于 CSS 定义中。
// 当前所有自定义 class 均以静态字符串或显式映射字面量给出，动态前缀清单为空。
const DYNAMIC_AI_CLASS_VALUES = new Map();
const DYNAMIC_LEGACY_CLASS_VALUES = new Map();

const ALLOWED_DYNAMIC_PREFIXES = new Set([
  ...DYNAMIC_AI_CLASS_VALUES.keys(),
  ...DYNAMIC_LEGACY_CLASS_VALUES.keys(),
]);
const SAFELIST_VALUES = new Set([
  ...[...DYNAMIC_AI_CLASS_VALUES.entries()].flatMap(([prefix, values]) =>
    values.map((value) => `${prefix}${value}`),
  ),
  ...[...DYNAMIC_LEGACY_CLASS_VALUES.entries()].flatMap(([prefix, values]) =>
    values.map((value) => `${prefix}${value}`),
  ),
]);

function isThirdPartyOrRuntimeSelectorClass(name) {
  return (
    name === "dark" ||
    name === "group" ||
    name === "peer" ||
    name === "shiki" ||
    name === "sticky" ||
    name.startsWith("animate-") ||
    name.startsWith("cm-") ||
    name.startsWith("katex")
  );
}

async function listSourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return listSourceFiles(entryPath);
      if (!/\.(ts|tsx)$/.test(entry.name)) return [];
      if (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.tsx")) return [];
      if (entry.name.endsWith(".d.ts")) return [];
      return [path.resolve(entryPath)];
    }),
  );
  return nested.flat();
}

function isInsideAtRule(node, names) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === "atrule" && names.includes(parent.name.toLowerCase())) return true;
  }
  return false;
}

function extractSelectorClasses(selector) {
  const classes = [];
  let quote = null;
  let bracketDepth = 0;
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "[") {
      bracketDepth += 1;
      continue;
    }
    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }
    if (ch === "." && bracketDepth === 0) {
      let j = i + 1;
      let token = "";
      while (j < selector.length && /[\w-]/.test(selector[j])) {
        token += selector[j];
        j += 1;
      }
      if (token && /^[a-zA-Z_]/.test(token)) classes.push(token);
      i = j - 1;
    }
  }
  return classes;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const sourceFiles = await listSourceFiles(SOURCE_ROOT);
const printer = ts.createPrinter({ removeComments: true });
const consumerChunks = [];
const templateExpressions = [];

for (const file of sourceFiles) {
  const text = await readFile(file, "utf8");
  const sourceFile = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  consumerChunks.push(printer.printFile(sourceFile));
  const visit = (node) => {
    if (ts.isTemplateExpression(node)) {
      templateExpressions.push({ file, text: node.getText(sourceFile), before: node.head.text });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}
consumerChunks.push(await readFile(path.join(ROOT, "index.html"), "utf8"));
const consumerSource = consumerChunks.join("\n");
const referenceCache = new Map();
const isReferenced = (className) => {
  let pattern = referenceCache.get(className);
  if (!pattern) {
    pattern = new RegExp(`(?<![\\w-])${escapeRegExp(className)}(?![\\w-])`);
    referenceCache.set(className, pattern);
  }
  return pattern.test(consumerSource) || SAFELIST_VALUES.has(className);
};

const definedLocations = new Map();
const roots = [];
for (const file of STYLE_FILES) {
  const root = postcss.parse(await readFile(file, "utf8"), { from: file });
  roots.push(root);
  root.walkRules((rule) => {
    if (isInsideAtRule(rule, ["keyframes", "theme"])) return;
    for (const className of extractSelectorClasses(rule.selector)) {
      if (isThirdPartyOrRuntimeSelectorClass(className)) continue;
      if (!definedLocations.has(className)) definedLocations.set(className, []);
      definedLocations
        .get(className)
        .push(`${path.relative(ROOT, file)}:${rule.source.start.line}`);
    }
  });
}

const definedCustom = new Set(definedLocations.keys());
const unreferencedDefinitions = [...definedCustom]
  .filter((className) => !isReferenced(className))
  .sort();

const aiReferences = new Set();
for (const match of consumerSource.matchAll(/(?<![\w-])(ai-[a-zA-Z0-9_-]+)(?![\w-])/g)) {
  aiReferences.add(match[1]);
}
const undefinedAiReferences = [...aiReferences]
  .filter((className) => !definedCustom.has(className))
  .sort();

const staleSafelistValues = [...SAFELIST_VALUES]
  .filter((className) => !definedCustom.has(className))
  .sort();

// 禁止未枚举的动态自定义 class 前缀（如 `ai-foo--${state}`）。
const unenumeratedDynamic = templateExpressions.filter(({ text, before }) => {
  const literalTail = before.trimEnd().split(/\s+/).pop() ?? "";
  if (!literalTail.endsWith("-")) return false;
  if (/ai-[a-zA-Z0-9_-]*-$/.test(literalTail) && ALLOWED_DYNAMIC_PREFIXES.has(literalTail)) {
    return false;
  }
  return (
    [...definedCustom].some((className) => className.startsWith(literalTail)) && text.includes("${")
  );
});

// 自定义属性闭包可达性：@theme 键由 Tailwind 编译器消费，不当作普通 CSS 变量检查。
const customPropOwners = new Map();
for (const root of roots) {
  root.walkDecls((decl) => {
    if (!decl.prop.startsWith("--") || isInsideAtRule(decl, ["theme"])) return;
    if (!customPropOwners.has(decl.prop)) customPropOwners.set(decl.prop, []);
    customPropOwners.get(decl.prop).push(decl);
  });
}
const usedVars = new Set();
const collectVarRefs = (value) => {
  for (const match of value.matchAll(/var\(\s*(--[\w-]+)/g)) usedVars.add(match[1]);
};
for (const root of roots) {
  root.walkDecls((decl) => {
    if (isInsideAtRule(decl, ["theme"])) {
      if (decl.prop.startsWith("--")) collectVarRefs(decl.value);
    } else if (!decl.prop.startsWith("--")) {
      collectVarRefs(decl.value);
    }
  });
}
for (const match of consumerSource.matchAll(/--[a-zA-Z][\w-]*/g)) usedVars.add(match[0]);
const queue = [...usedVars];
while (queue.length > 0) {
  const name = queue.pop();
  for (const decl of customPropOwners.get(name) ?? []) {
    const before = usedVars.size;
    collectVarRefs(decl.value);
    if (usedVars.size > before) {
      for (const match of decl.value.matchAll(/var\(\s*(--[\w-]+)/g)) queue.push(match[1]);
    }
  }
}
const unusedCustomProperties = [...customPropOwners.keys()]
  .filter((name) => !usedVars.has(name))
  .sort();

console.log(
  `样式引用报告（全量自定义类）：${definedCustom.size} 个定义，${aiReferences.size} 个 ai-* 引用，${unreferencedDefinitions.length} 个无引用定义，${undefinedAiReferences.length} 个未定义 ai-* 引用，${unusedCustomProperties.length} 个未使用自定义属性。`,
);

const failures = [];
if (unreferencedDefinitions.length > 0) {
  failures.push(
    `无引用自定义 class（直接删除死样式）：\n${unreferencedDefinitions
      .map((name) => `  - ${name} [${definedLocations.get(name).join(", ")}]`)
      .join("\n")}`,
  );
}
if (undefinedAiReferences.length > 0) {
  failures.push(`源码引用但未定义的 ai-* class：${undefinedAiReferences.join(", ")}`);
}
if (staleSafelistValues.length > 0) {
  failures.push(
    `动态枚举清单含 CSS 中不存在的值（同步精简清单）：${staleSafelistValues.join(", ")}`,
  );
}
if (unenumeratedDynamic.length > 0) {
  failures.push(
    `发现未在 DYNAMIC_*_CLASS_VALUES 枚举的动态自定义 class：\n${unenumeratedDynamic
      .map((item) => `  - ${path.relative(ROOT, item.file)}: ${item.text}`)
      .join("\n")}`,
  );
}
if (unusedCustomProperties.length > 0) {
  failures.push(`不可达（无消费方）的 CSS 自定义属性：${unusedCustomProperties.join(", ")}`);
}

if (failures.length > 0) {
  throw new Error(`样式静态检查失败（基线恒为 0）：\n- ${failures.join("\n- ")}`);
}
