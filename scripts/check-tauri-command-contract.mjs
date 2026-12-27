import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import ts from "typescript";

const ROOT = process.cwd();
const APP_MODULE = path.join(ROOT, "src-tauri/src/app/mod.rs");
const FRONTEND_ROOT = path.join(ROOT, "src");
const TAURI_CORE_MODULE = "@tauri-apps/api/core";

function listSourceFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listSourceFiles(entryPath));
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) files.push(entryPath);
  }
  return files.sort();
}

function parseRegisteredCommands(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const match = withoutComments.match(/\.invoke_handler\(tauri::generate_handler!\[([\s\S]*?)\]\)/);
  if (!match) throw new Error("未找到唯一的 tauri::generate_handler! 命令注册表");

  return match[1]
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const name = entry.split("::").at(-1);
      if (!name || !/^[a-z][a-z0-9_]*$/.test(name)) {
        throw new Error(`无法解析 Tauri 命令注册项：${entry}`);
      }
      return name;
    });
}

/** 通过 AST 提取字面量 invoke / safeInvoke 调用，忽略注释、普通字符串与未导入的同名函数。 */
function collectInvokes(source, fileName) {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const parseErrors = sourceFile.parseDiagnostics ?? [];
  if (parseErrors.length > 0) {
    throw new Error(`${path.relative(ROOT, fileName)} 存在 TypeScript 语法错误，无法执行契约检查`);
  }

  const invokeBindings = new Set(["safeInvoke"]);
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== TAURI_CORE_MODULE ||
      !statement.importClause?.namedBindings ||
      !ts.isNamedImports(statement.importClause.namedBindings)
    ) {
      continue;
    }
    for (const element of statement.importClause.namedBindings.elements) {
      const imported = element.propertyName?.text ?? element.name.text;
      if (imported === "invoke") invokeBindings.add(element.name.text);
    }
  }

  const commands = new Set();
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      invokeBindings.has(node.expression.text)
    ) {
      const arg = node.arguments[0];
      if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) {
        commands.add(arg.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return commands;
}

function duplicates(values) {
  const seen = new Set();
  const repeated = new Set();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated].sort();
}

const appSource = readFileSync(APP_MODULE, "utf8");
const registered = parseRegisteredCommands(appSource);
const registeredSet = new Set(registered);
const prodInvoked = new Set();
const allInvoked = new Set();

for (const file of listSourceFiles(FRONTEND_ROOT)) {
  const commands = collectInvokes(readFileSync(file, "utf8"), file);
  const isTest = /\.test\.tsx?$/.test(file);
  for (const command of commands) {
    allInvoked.add(command);
    if (!isTest) prodInvoked.add(command);
  }
}

const duplicateRegistrations = duplicates(registered);
const missingFrontendConsumers = registered.filter((command) => !prodInvoked.has(command));
const unregisteredDirectInvokes = [...allInvoked]
  .filter((command) => !registeredSet.has(command))
  .sort();

const failures = [];
if (duplicateRegistrations.length > 0) {
  failures.push(`重复注册：${duplicateRegistrations.join(", ")}`);
}
if (missingFrontendConsumers.length > 0) {
  failures.push(
    `后端已注册但前端生产代码未以字面量直接调用：${missingFrontendConsumers.join(", ")}`,
  );
}
if (unregisteredDirectInvokes.length > 0) {
  failures.push(`前端直接调用但后端未注册：${unregisteredDirectInvokes.join(", ")}`);
}

if (failures.length > 0) {
  throw new Error(`Tauri 命令契约检查失败：\n- ${failures.join("\n- ")}`);
}

console.log(
  `Tauri 命令契约通过：${registered.length} 个后端注册命令均有生产代码直接调用，无未注册调用。`,
);
