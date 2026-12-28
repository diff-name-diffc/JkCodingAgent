export interface ResolveFilePresentationInput {
  name?: string;
  path?: string;
  extension?: string;
  isDir?: boolean;
}

export interface FilePresentation {
  name: string;
  path: string | null;
  normalizedName: string;
  extension: string;
  isDir: boolean;
  iconName: string;
  monacoLanguage: string;
  isMarkdown: boolean;
  isPreviewableImage: boolean;
}

const PREVIEWABLE_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);

const EXACT_FOLDER_ICONS: Record<string, string> = {
  ".git": "git_folder",
  ".github": "github",
};

const EXACT_FILE_ICONS: Record<string, string> = {
  ".bash_profile": "shell",
  ".bashrc": "shell",
  ".dockerignore": "docker",
  ".editorconfig": "editorconfig",
  ".env": "settings",
  ".eslintignore": "eslint",
  ".eslintrc": "eslint",
  ".gitattributes": "git",
  ".gitignore": "git_ignore",
  ".gitmodules": "git",
  ".npmrc": "npm",
  ".nvmrc": "config",
  ".prettierignore": "config",
  ".prettierrc": "config",
  ".profile": "shell",
  ".stylelintrc": "config",
  ".tool-versions": "config",
  ".yarnrc.yml": "yarn",
  ".zprofile": "shell",
  ".zshrc": "shell",
  "bun.lock": "lock",
  "bun.lockb": "lock",
  "cargo.lock": "lock",
  "cargo.toml": "rust",
  "docker-compose.yaml": "docker",
  "docker-compose.yml": "docker",
  dockerfile: "docker",
  "eslint.config.js": "eslint",
  "eslint.config.mjs": "eslint",
  "eslint.config.ts": "eslint",
  gemfile: "ruby",
  gnumakefile: "makefile",
  "go.mod": "go",
  "go.sum": "lock",
  "gulpfile.js": "gulp",
  "gulpfile.mjs": "gulp",
  "gulpfile.ts": "gulp",
  "jsconfig.json": "tsconfig",
  justfile: "makefile",
  license: "license",
  "license.md": "license",
  "license.txt": "license",
  makefile: "makefile",
  notice: "license",
  "notice.md": "license",
  "package-lock.json": "npm",
  "package.json": "npm",
  pipfile: "python",
  "pipfile.lock": "lock",
  "pnpm-lock.yaml": "npm",
  "pnpm-workspace.yaml": "npm",
  "poetry.lock": "lock",
  procfile: "config",
  "pyproject.toml": "python",
  rakefile: "ruby",
  "requirements.txt": "python",
  "rollup.config.js": "rollup",
  "rollup.config.mjs": "rollup",
  "rollup.config.ts": "rollup",
  "tsconfig.base.json": "tsconfig",
  "tsconfig.json": "tsconfig",
  "uv.lock": "lock",
  "vite.config.cts": "vite",
  "vite.config.js": "vite",
  "vite.config.mjs": "vite",
  "vite.config.mts": "vite",
  "vite.config.ts": "vite",
  "vitest.config.js": "vite",
  "vitest.config.ts": "vite",
  "webpack.config.js": "webpack",
  "webpack.config.mjs": "webpack",
  "webpack.config.ts": "webpack",
  "yarn.lock": "yarn",
};

const PREFIX_FILE_ICONS: Array<[string, string]> = [
  [".env.", "settings"],
  ["dockerfile.", "docker"],
  ["tsconfig.", "tsconfig"],
];

const SUFFIX_FILE_ICONS: Array<[string, string]> = [
  [".test.tsx", "checkbox-unchecked"],
  [".test.jsx", "checkbox-unchecked"],
  [".test.ts", "checkbox-unchecked"],
  [".test.js", "checkbox-unchecked"],
  [".test.mjs", "checkbox-unchecked"],
  [".spec.tsx", "checkbox-unchecked"],
  [".spec.jsx", "checkbox-unchecked"],
  [".spec.ts", "checkbox-unchecked"],
  [".spec.js", "checkbox-unchecked"],
  [".d.ts", "typescript"],
  [".tar.gz", "zip"],
  [".tar.bz2", "zip"],
  [".tar.xz", "zip"],
];

const EXTENSION_FILE_ICONS: Record<string, string> = {
  "7z": "zip",
  aac: "audio",
  asc: "lock",
  avif: "image",
  bash: "shell",
  bmp: "image",
  bz2: "zip",
  c: "c",
  cc: "cpp",
  cer: "lock",
  cert: "lock",
  cfg: "config",
  cjs: "javascript",
  command: "shell",
  conf: "config",
  cpp: "cpp",
  crt: "lock",
  cs: "c-sharp",
  css: "css",
  csv: "xls",
  cts: "typescript",
  cxx: "cpp",
  db: "db",
  db3: "db",
  dockerfile: "docker",
  eot: "font",
  fish: "shell",
  flac: "audio",
  font: "font",
  gif: "image",
  go: "go",
  gql: "graphql",
  graphql: "graphql",
  gz: "zip",
  h: "c",
  hpp: "cpp",
  htm: "html",
  html: "html",
  hxx: "cpp",
  ico: "image",
  ini: "config",
  ipynb: "notebook",
  jar: "zip",
  java: "java",
  jpeg: "image",
  jpg: "image",
  js: "javascript",
  json: "json",
  json5: "json",
  jsonc: "json",
  jsx: "react",
  key: "lock",
  kt: "kotlin",
  kts: "kotlin",
  less: "sass",
  lock: "lock",
  lua: "lua",
  m4a: "audio",
  markdown: "markdown",
  md: "markdown",
  mdx: "markdown",
  mjs: "javascript",
  mk: "makefile",
  mkv: "video",
  mov: "video",
  mp3: "audio",
  mp4: "video",
  mts: "typescript",
  ogg: "audio",
  otf: "font",
  p12: "lock",
  pdf: "pdf",
  pem: "lock",
  php: "php",
  png: "image",
  properties: "config",
  pub: "lock",
  py: "python",
  pyi: "python",
  pyw: "python",
  r: "R",
  rar: "zip",
  rb: "ruby",
  rmd: "R",
  rs: "rust",
  sass: "sass",
  scss: "sass",
  sh: "shell",
  sql: "db",
  sqlite: "db",
  sqlite3: "db",
  sqlitedb: "db",
  svelte: "svelte",
  svg: "svg",
  tar: "zip",
  tgz: "zip",
  toml: "settings",
  ts: "typescript",
  tsv: "xls",
  tsx: "react",
  ttf: "font",
  vue: "vue",
  war: "zip",
  wasm: "wasm",
  wav: "audio",
  webm: "video",
  webp: "image",
  woff: "font",
  woff2: "font",
  xls: "xls",
  xlsx: "xls",
  xml: "xml",
  xsd: "xml",
  xsl: "xml",
  xz: "zip",
  yaml: "yml",
  yml: "yml",
  zip: "zip",
  zsh: "shell",
};

const EXACT_LANGUAGE_RULES: Record<string, string> = {
  ".dockerignore": "shell",
  ".env": "shell",
  ".gitignore": "shell",
  ".npmrc": "ini",
  dockerfile: "dockerfile",
  gnumakefile: "makefile",
  justfile: "makefile",
  makefile: "makefile",
};

const EXTENSION_LANGUAGE_RULES: Record<string, string> = {
  bash: "shell",
  c: "cpp",
  cc: "cpp",
  cfg: "ini",
  cjs: "javascript",
  conf: "ini",
  cpp: "cpp",
  cs: "csharp",
  css: "css",
  cts: "typescript",
  cxx: "cpp",
  fish: "shell",
  go: "go",
  gql: "graphql",
  graphql: "graphql",
  h: "cpp",
  hpp: "cpp",
  htm: "html",
  html: "html",
  hxx: "cpp",
  ini: "ini",
  java: "java",
  js: "javascript",
  json: "json",
  json5: "json",
  jsonc: "json",
  jsx: "javascript",
  kt: "kotlin",
  kts: "kotlin",
  less: "css",
  lua: "lua",
  markdown: "markdown",
  md: "markdown",
  mdx: "markdown",
  mjs: "javascript",
  mts: "typescript",
  php: "php",
  proto: "protobuf",
  py: "python",
  pyi: "python",
  pyw: "python",
  r: "r",
  rb: "ruby",
  rs: "rust",
  sass: "scss",
  scss: "scss",
  sh: "shell",
  sql: "sql",
  swift: "swift",
  toml: "ini",
  ts: "typescript",
  tsx: "typescript",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
  zsh: "shell",
};

function getDisplayName(input: ResolveFilePresentationInput): string {
  const raw = input.name ?? input.path ?? "";
  const normalized = raw.replace(/\\/g, "/");
  return normalized.split("/").pop() ?? normalized;
}

function getExtension(name: string, explicitExtension?: string): string {
  if (explicitExtension) return explicitExtension.toLowerCase();
  const lastDot = name.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === name.length - 1) return "";
  return name.slice(lastDot + 1).toLowerCase();
}

function resolveIconName(name: string, extension: string, isDir: boolean): string {
  if (isDir) return EXACT_FOLDER_ICONS[name] ?? "folder";
  if (EXACT_FILE_ICONS[name]) return EXACT_FILE_ICONS[name];
  for (const [prefix, icon] of PREFIX_FILE_ICONS) {
    if (name.startsWith(prefix)) return icon;
  }
  for (const [suffix, icon] of SUFFIX_FILE_ICONS) {
    if (name.endsWith(suffix)) return icon;
  }
  if (name.startsWith(".git")) return "git";
  return (extension && EXTENSION_FILE_ICONS[extension]) || "default";
}

function resolveMonacoLanguage(name: string, extension: string, isDir: boolean): string {
  if (isDir) return "plaintext";
  if (EXACT_LANGUAGE_RULES[name]) return EXACT_LANGUAGE_RULES[name];
  if (name.startsWith("dockerfile.")) return "dockerfile";
  if (name.startsWith(".env.")) return "shell";
  return EXTENSION_LANGUAGE_RULES[extension] ?? "plaintext";
}

export function resolveFilePresentation(input: ResolveFilePresentationInput): FilePresentation {
  const name = getDisplayName(input);
  const normalizedName = name.trim().toLowerCase();
  const isDir = Boolean(input.isDir);
  const extension = isDir ? "" : getExtension(normalizedName, input.extension);

  return {
    name,
    path: input.path ?? null,
    normalizedName,
    extension,
    isDir,
    iconName: resolveIconName(normalizedName, extension, isDir),
    monacoLanguage: resolveMonacoLanguage(normalizedName, extension, isDir),
    isMarkdown: !isDir && (extension === "md" || extension === "mdx" || extension === "markdown"),
    isPreviewableImage: !isDir && PREVIEWABLE_IMAGE_EXTENSIONS.has(extension),
  };
}
