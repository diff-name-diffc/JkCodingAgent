import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const binary = candidates.find(existsSync);
  if (!binary) throw new Error("未找到 Chrome，请将 CHROME_PATH 指向本机可执行文件");
  return binary;
}

// CDP 通过专用管道通信，无需开放调试端口或借用用户浏览器。
export async function withChrome(run) {
  const binary = chromePath();
  const profile = await mkdtemp(join(tmpdir(), "jk-visual-"));
  const child = spawn(
    binary,
    [
      "--headless",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--remote-debugging-pipe",
      "--user-data-dir=" + profile,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] },
  );
  const [, , stderr, input, output] = child.stdio;
  let diagnostics = "";
  stderr.setEncoding("utf8").on("data", (data) => {
    diagnostics = (diagnostics + data).slice(-1500);
  });
  const pending = new Map();
  const errors = [];
  let seq = 0;
  let sessionId;
  const rejectPending = (error) => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  input.on("error", rejectPending);
  output.on("error", rejectPending);
  child.on("error", rejectPending);
  child.on("exit", (code) => rejectPending(new Error("Chrome 退出 " + code + "\n" + diagnostics)));
  let buffer = "";
  output.setEncoding("utf8").on("data", (data) => {
    const parts = (buffer + data).split("\0");
    buffer = parts.pop();
    for (const part of parts) {
      const { id, error, result, method, params } = JSON.parse(part);
      if (method === "Runtime.exceptionThrown") {
        const e = params.exceptionDetails;
        errors.push(e.exception?.description ?? e.text);
      }
      if (method === "Runtime.consoleAPICalled" && params.type === "error") {
        errors.push(params.args.map((arg) => arg.value ?? arg.description).join(" "));
      }
      const request = pending.get(id);
      if (error) request?.reject(new Error(error.message));
      else request?.resolve(result);
    }
  });

  async function send(method, params = {}) {
    const id = ++seq;
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(method + " 超时\n" + diagnostics)), 30000);
        pending.set(id, { resolve, reject });
        input.write(JSON.stringify({ id, method, params, sessionId }) + "\0");
      });
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }

  async function evaluate(fn, arg) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression: "(" + fn + ")(" + JSON.stringify(arg) + ")",
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  try {
    await once(child, "spawn");
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }));
    await send("Page.enable");
    await send("Runtime.enable");
    await run({ send, evaluate, errors });
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}
