import { readFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createServer, preview } from "vite";
import { withChrome } from "./chrome.mjs";
import { installHost, scenes, showScene } from "./scenes.mjs";
import { inspectLayout } from "./audit.mjs";

// 直接取宿主工具名和说明，让模拟的长文案与实际目录一致。
async function readToolFixtures() {
  const tools = [];
  for (const [file, group] of Object.entries({
    ssh: "ssh",
    ssh_term: "ssh_term",
    log: "log_snapshot",
    media: "media",
    browser: "browser",
  })) {
    const source = await readFile(`src-tauri/src/agent/tools_core/groups/${file}.rs`, "utf8");
    const specs = [
      ...source.matchAll(
        /name: "(\w+)",\s*group: ToolGroup::\w+,\s*description: "((?:\\.|[^"\\])*)"/g,
      ),
    ];
    if (!specs.length || specs.length !== (source.match(/group: ToolGroup::/g) ?? []).length)
      throw new Error("未能完整读取业务工具：" + group);
    for (const [, name, description] of specs) {
      const tool = { name, group, description: JSON.parse('"' + description + '"') };
      if (group === "media")
        tool.timeout =
          name === "fetch_image"
            ? { min: 10, max: 300, defaultSecs: 30 }
            : { min: 30, max: 300, defaultSecs: 120 };
      tools.push(tool);
    }
  }
  return tools;
}
const { values: options } = parseArgs({
  options: {
    help: { type: "boolean" },
    url: { type: "string" },
    preview: { type: "boolean" },
    out: { type: "string", default: ".design-visual" },
    sizes: {
      type: "string",
      default: "390x844,600x960,768x1024,1000x680,1280x640,1440x900,1920x1080",
    },
    scene: { type: "string", default: Object.keys(scenes).join(",") },
    preferences: { type: "string", default: "light,dark" },
  },
});
if (options.help) {
  console.log(
    "pnpm design:visual [--url http://localhost:1420 | --preview] [--out 目录] [--sizes " +
      options.sizes +
      "] [--preferences light,dark] [--scene " +
      Object.keys(scenes).join(",") +
      "]\n默认启动独立 Vite，drawer 仅适用小于 840 的窗口。",
  );
  process.exit(0);
}
if (options.url && options.preview) throw new Error("--url 和 --preview 不能同时使用");
if (options.url && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(options.url).hostname))
  throw new Error("--url 只用于本地应用");
const sizes = options.sizes.split(",").map((value) => {
  if (!/^[1-9]\d{1,3}x[1-9]\d{1,3}$/.test(value)) throw new Error("无效尺寸 " + value);
  const [width, height] = value.split("x").map(Number);
  return { width, height };
});
const preferences = options.preferences.split(",");
const selection = new Set(options.scene.split(","));
for (const preference of preferences)
  if (!["light", "dark"].includes(preference)) throw new Error("未知系统外观偏好 " + preference);
for (const key of selection) if (!Object.hasOwn(scenes, key)) throw new Error("未知场景 " + key);
const dir = resolve(options.out);
await mkdir(dir, { recursive: true });
const output = await mkdtemp(join(dir, "run-"));
console.log("视觉检查目录 " + output);
const report = [];

// 直接通过 file:// 查看，原图和报告可一起作为 CI 产物下载。
function gallery() {
  const sections = [];
  const links = [];
  for (const [id, { label }] of Object.entries(scenes)) {
    const images = report.filter((item) => item.scene === id).sort((a, b) => a.width - b.width);
    if (!images.length) continue;
    links.push(`<a href="#${id}">${label}</a>`);
    const figures = images.map(({ width, height, preference, file, issues }) => {
      const caption = `${width} × ${height} · ${preference === "dark" ? "系统偏好深色" : "系统偏好浅色"}`;
      const status = issues.length ? `<strong>${issues.length} 项异常</strong>` : "";
      return `<figure><figcaption>${caption} ${status}</figcaption>
        <a href="${file}"><img src="${file}" loading="lazy" width="${width}" height="${height}" alt="${label} ${caption}"></a></figure>`;
    });
    sections.push(`<section id="${id}"><h2>${label}</h2><div>${figures.join("")}</div></section>`);
  }
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>JKCodingAgent 视觉检查</title>
    <style>
    body{font:1rem/1.5 system-ui;margin:2rem auto;padding-inline:1rem;max-width:90rem;color:#25342c;background:#fafbf8}
    a{color:#196b55} nav{display:flex;flex-wrap:wrap;gap:1rem} h2{border-top:1px solid #d6ddd8;padding-top:1rem;margin-top:2rem}
    div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,32rem),1fr));gap:1.5rem}
    figure{margin:0;text-align:center} img{display:block;max-width:100%;height:auto;margin:0.5rem auto;outline:1px solid #d6ddd8}
    strong{color:#ab2311}
    </style><h1>JKCodingAgent 视觉检查</h1>
    <p>Chrome · 模拟桌面接口 · ${report.length} 张截图 · ${report.filter((item) => item.issues.length).length} 张异常。<a href="report.json">检查详情</a></p>
    <p>点按截图查看原图。请逐张核对对齐、留白、层级和窄屏重排。</p><nav>${links.join("")}</nav>${sections.join("")}</html>`;
}

async function checkWindow({ send, evaluate, errors }, url, { width, height }, preference) {
  const touch = width < 600;
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: touch,
  });
  await send("Emulation.setTouchEmulationEnabled", { enabled: touch });
  await send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: preference },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
  const nav = await send("Page.navigate", { url });
  if (nav.errorText) throw new Error(nav.errorText);
  const steps = new Set(selection);
  for (const key of steps) if (scenes[key].after) steps.add(scenes[key].after);
  for (const [scene, step] of Object.entries(scenes)) {
    if (!steps.has(scene) || (step.narrow && width >= 840)) continue;
    const file = scene + "-" + width + "x" + height + "-" + preference + ".png";
    const entry = { file, scene, width, height, preference, issues: [] };
    try {
      await evaluate(showScene, { ...step, preference });
      if (!selection.has(scene)) continue;
      Object.assign(entry, await evaluate(inspectLayout, { scene, width, height }));
    } catch (error) {
      entry.issues.push(error.message);
    }
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(join(output, file), Buffer.from(data, "base64"));
    entry.issues.push(...new Set(errors.splice(0)));
    report.push(entry);
    if (entry.issues.length) console.error(file, entry.issues);
    if (step.escape) {
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Escape",
          code: "Escape",
          windowsVirtualKeyCode: 27,
        });
    }
    if (step.close && !entry.issues.some((issue) => issue.startsWith("未渲染")))
      await evaluate(showScene, { click: step.close, closeOnly: true });
  }
}

const local = { host: "127.0.0.1", port: 0, strictPort: false, open: false };
let server;
try {
  if (!options.url) {
    if (options.preview) server = await preview({ preview: local });
    else {
      server = await createServer({ server: { ...local, hmr: false } });
      await server.listen();
    }
  }
  const url = options.url ?? server.resolvedUrls.local[0];
  await withChrome(async (chrome) => {
    await chrome.send("Page.addScriptToEvaluateOnNewDocument", {
      source: "(" + installHost + ")(" + JSON.stringify(await readToolFixtures()) + ")",
    });
    for (const size of sizes)
      for (const preference of preferences) {
        await checkWindow(chrome, url, size, preference);
      }
  });
  if (!report.length) throw new Error("所选场景与尺寸不匹配，没有生成截图");
  const failed = report.filter((entry) => entry.issues.length);
  console.log(
    "共 " +
      report.length +
      " 张截图，" +
      failed.length +
      " 张存在异常。请逐张检查对齐、留白、视觉层级和窄屏适配。",
  );
  if (failed.length) process.exitCode = 1;
} finally {
  await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
  await writeFile(join(output, "index.html"), gallery());
  await server?.close();
}
