const setiIconModules = import.meta.glob("../assets/seti-icons/*.svg", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;

const PALETTE = {
  silver: "#d4d7d6",
  slate: "#8b97a8",
  blue: "#519aba",
  green: "#8dc149",
  amber: "#e39b3b",
  orange: "#e37933",
  pink: "#f55385",
  purple: "#a074c4",
  red: "#cc3e44",
  yellow: "#cbcb41",
} as const;

export const SETI_ICON_SVGS = Object.fromEntries(
  Object.entries(setiIconModules).map(([modulePath, svg]) => {
    const filename = modulePath.split("/").pop() ?? modulePath;
    return [filename.replace(/\.svg$/i, ""), svg];
  }),
) as Record<string, string>;

const SETI_ICON_COLORS: Record<string, string> = {
  R: PALETTE.blue,
  audio: PALETTE.purple,
  c: PALETTE.blue,
  "c-sharp": PALETTE.purple,
  "checkbox-unchecked": PALETTE.green,
  config: PALETTE.slate,
  cpp: PALETTE.blue,
  css: PALETTE.blue,
  db: PALETTE.pink,
  default: PALETTE.silver,
  docker: PALETTE.blue,
  editorconfig: PALETTE.slate,
  eslint: PALETTE.purple,
  folder: PALETTE.amber,
  font: PALETTE.red,
  git: PALETTE.orange,
  git_folder: PALETTE.orange,
  git_ignore: PALETTE.orange,
  github: PALETTE.silver,
  go: PALETTE.blue,
  graphql: PALETTE.pink,
  gulp: PALETTE.red,
  html: PALETTE.orange,
  image: PALETTE.green,
  java: PALETTE.red,
  javascript: PALETTE.yellow,
  json: PALETTE.yellow,
  kotlin: PALETTE.purple,
  license: PALETTE.yellow,
  lock: PALETTE.green,
  lua: PALETTE.blue,
  makefile: PALETTE.orange,
  markdown: PALETTE.blue,
  notebook: PALETTE.blue,
  npm: PALETTE.red,
  pdf: PALETTE.red,
  php: PALETTE.purple,
  python: PALETTE.blue,
  react: PALETTE.blue,
  rollup: PALETTE.red,
  ruby: PALETTE.red,
  rust: PALETTE.orange,
  sass: PALETTE.pink,
  settings: PALETTE.slate,
  shell: PALETTE.green,
  svelte: PALETTE.orange,
  svg: PALETTE.purple,
  tsconfig: PALETTE.blue,
  typescript: PALETTE.blue,
  video: PALETTE.pink,
  vite: PALETTE.yellow,
  vue: PALETTE.green,
  wasm: PALETTE.blue,
  webpack: PALETTE.blue,
  xls: PALETTE.green,
  xml: PALETTE.orange,
  yarn: PALETTE.blue,
  yml: PALETTE.purple,
  zip: PALETTE.slate,
};

function withSetiPresentationAttributes(svg: string, fillColor: string): string {
  return svg.replace(/<svg\b([^>]*)>/i, (_match, attrs: string) => {
    const cleaned = attrs
      .replace(/\s(?:width|height|fill|color|class|aria-hidden|focusable)=(".*?"|'.*?')/gi, "")
      .trim();
    const normalized = cleaned ? ` ${cleaned}` : "";
    return `<svg${normalized} width="100%" height="100%" fill="${fillColor}" color="${fillColor}" aria-hidden="true" focusable="false">`;
  });
}

const svgMarkupCache = new Map<string, string>();

export function getSetiIconSvgMarkup(iconName: string): string {
  const resolved = SETI_ICON_SVGS[iconName] ? iconName : "default";
  const cached = svgMarkupCache.get(resolved);
  if (cached) return cached;

  const fillColor = SETI_ICON_COLORS[resolved] ?? PALETTE.silver;
  const markup = withSetiPresentationAttributes(SETI_ICON_SVGS[resolved], fillColor);
  svgMarkupCache.set(resolved, markup);
  return markup;
}
