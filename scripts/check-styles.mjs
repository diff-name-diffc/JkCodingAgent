import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import postcss from "postcss";
import ts from "typescript";
import { checkJsxMetrics, createTokenChecker, metricProperty } from "./design-tokens.mjs";

const ROOT = process.cwd();
const SOURCE_ROOT = path.join(ROOT, "src");
const STYLE_FILES = [
  path.join(SOURCE_ROOT, "styles/tailwind.css"),
  path.join(SOURCE_ROOT, "App.css"),
];

function isThirdPartyOrRuntimeSelectorClass(name) {
  return (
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
      if (entry.name.endsWith(".css") && !STYLE_FILES.includes(entryPath)) {
        throw new Error("禁止新增业务样式文件 " + path.relative(ROOT, entryPath));
      }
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
const utilityRecords = [];
const inlineStyleRecords = [];

function collectTextTokens(file, text, line) {
  for (const token of text.split(/\s+/)) {
    if (token) utilityRecords.push({ file, token, line });
  }
}

for (const file of sourceFiles) {
  const sourceText = await readFile(file, "utf8");
  const sourceFile = ts.createSourceFile(
    file,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  consumerChunks.push(printer.printFile(sourceFile));
  const lineOf = (node) =>
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      collectTextTokens(file, node.text, lineOf(node));
    } else if (ts.isTemplateExpression(node)) {
      templateExpressions.push({ file, text: node.getText(sourceFile), before: node.head.text });
      collectTextTokens(file, node.head.text, lineOf(node));
      for (const span of node.templateSpans) {
        collectTextTokens(file, span.literal.text, lineOf(span.literal));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  checkJsxMetrics(sourceFile, (node, detail) =>
    inlineStyleRecords.push({ file, line: lineOf(node), detail }),
  );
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
  return pattern.test(consumerSource);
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

const dynamicCustomClasses = templateExpressions.filter(({ text, before }) => {
  const literalTail = before.trimEnd().split(/\s+/).pop() ?? "";
  if (!literalTail.endsWith("-")) return false;
  return [...definedCustom].some((className) => className.startsWith(literalTail));
});

const customPropOwners = new Map();
const themeDefinedProps = new Set();
for (const root of roots) {
  root.walkDecls((decl) => {
    if (!decl.prop.startsWith("--")) return;
    if (isInsideAtRule(decl, ["theme"])) {
      if (decl.value !== "initial") themeDefinedProps.add(decl.prop);
      return;
    }
    if (!customPropOwners.has(decl.prop)) customPropOwners.set(decl.prop, []);
    customPropOwners.get(decl.prop).push(decl);
  });
}
const cssReferencedVars = new Set();
const usedVars = new Set();
const collectVarRefs = (value, target = usedVars) => {
  for (const match of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
    target.add(match[1]);
    cssReferencedVars.add(match[1]);
  }
};
for (const root of roots) {
  root.walkDecls((decl) => {
    if (isInsideAtRule(decl, ["theme"])) {
      if (decl.prop.startsWith("--")) collectVarRefs(decl.value);
    } else if (!decl.prop.startsWith("--")) {
      collectVarRefs(decl.value);
    } else {
      collectVarRefs(decl.value, cssReferencedVars);
    }
  });
}
const undefinedCustomProperties = [...cssReferencedVars]
  .filter(
    (name) =>
      !customPropOwners.has(name) && !themeDefinedProps.has(name) && !name.startsWith("--radix-"),
  )
  .sort();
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

const checkUtilityToken = createTokenChecker(roots[0]);
const tokenViolations = new Map();
for (const record of utilityRecords) {
  const reason = checkUtilityToken(record.token);
  if (!reason) continue;
  const key = `${record.file}:${record.token}:${reason}`;
  if (!tokenViolations.has(key)) {
    tokenViolations.set(
      key,
      `${path.relative(ROOT, record.file)}:${record.line} ${record.token} — ${reason}`,
    );
  }
}

const cssTokenViolations = [];
for (let index = 0; index < roots.length; index += 1) {
  const file = STYLE_FILES[index];
  roots[index].walkDecls((decl) => {
    if (decl.prop.startsWith("--")) return;
    if (isInsideAtRule(decl, ["theme", "keyframes"])) return;
    if (!metricProperty(decl.prop)) return;
    const markdown = /\.ai-(?:streamdown|md-table)/.test(decl.parent.selector ?? "");
    const value = decl.value.replace(/var\(--[\w-]+\)/g, "").replace(/\b100%/g, "");
    if (markdown && decl.prop === "height" && value === "1px") return;
    if (
      /\d(?:px|rem|r?lh|pt|[sdfl]?v[hw]|%)\b|\d%/.test(value) ||
      (!markdown && /\dem\b/.test(value)) ||
      (/^-?[\d.]+$/.test(value) && Number(value) !== 0)
    ) {
      cssTokenViolations.push(
        `${path.relative(ROOT, file)}:${decl.source.start.line} ${decl.prop}: ${decl.value}`,
      );
    }
  });
  roots[index].walkAtRules("apply", (rule) => {
    for (const className of rule.params.split(/\s+/)) {
      const reason = checkUtilityToken(className);
      if (reason)
        cssTokenViolations.push(
          `${path.relative(ROOT, file)}:${rule.source.start.line} ${className} — ${reason}`,
        );
    }
  });
}

const inlineStyleViolations = inlineStyleRecords.map(
  (item) =>
    `${path.relative(ROOT, item.file)}:${item.line} JSX 内联硬编码 ${item.detail}（请用刻度类或 var(--token)）`,
);

const failures = [];
if (unreferencedDefinitions.length > 0) {
  failures.push(
    `无引用自定义 class：\n${unreferencedDefinitions
      .map((name) => `  - ${name} [${definedLocations.get(name).join(", ")}]`)
      .join("\n")}`,
  );
}
if (undefinedAiReferences.length > 0) {
  failures.push(`源码引用但未定义的 ai-* class：${undefinedAiReferences.join(", ")}`);
}
if (dynamicCustomClasses.length > 0) {
  failures.push(
    `动态拼接自定义 class（请改用完整静态类名）：\n${dynamicCustomClasses
      .map((item) => `  - ${path.relative(ROOT, item.file)}: ${item.text}`)
      .join("\n")}`,
  );
}
if (unusedCustomProperties.length > 0) {
  failures.push(`不可达的 CSS 自定义属性：${unusedCustomProperties.join(", ")}`);
}
if (undefinedCustomProperties.length > 0) {
  failures.push(`引用但未定义的 CSS 自定义属性：${undefinedCustomProperties.join(", ")}`);
}
if (tokenViolations.size > 0) {
  failures.push(
    `Design Token 违规类（详见 DESIGN.md）：\n${[...tokenViolations.values()]
      .slice(0, 40)
      .map((item) => `  - ${item}`)
      .join("\n")}${tokenViolations.size > 40 ? `\n  … 共 ${tokenViolations.size} 处` : ""}`,
  );
}
if (cssTokenViolations.length > 0) {
  failures.push(
    `CSS 设计令牌违规：\n${cssTokenViolations.map((item) => `  - ${item}`).join("\n")}`,
  );
}
if (inlineStyleViolations.length > 0) {
  failures.push(
    `内联硬编码尺寸/间距：\n${inlineStyleViolations.map((item) => `  - ${item}`).join("\n")}`,
  );
}

if (failures.length > 0) {
  throw new Error(`样式检查失败：\n- ${failures.join("\n- ")}`);
}

console.log(
  `样式检查通过：${definedCustom.size} 个自定义 class，0 个无引用定义，0 个未定义引用，0 个不可达自定义属性，0 个 Design Token 违规。`,
);
