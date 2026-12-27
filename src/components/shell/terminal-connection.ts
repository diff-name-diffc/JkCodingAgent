import { Channel, invoke } from "@tauri-apps/api/core";
import type { Terminal } from "@xterm/xterm";
import { copyTextToClipboard } from "../../lib/clipboard-fallback";
import { toast } from "../Toast";

type ShellPacket = ArrayBuffer | { error?: string | null; closed?: boolean };
type ShellCommand =
  | { kind: "input"; data: string }
  | { kind: "resize"; cols: number; rows: number }
  | { kind: "consumed" | "stop" };

/** 启动本身也是异步操作。先卸载再收到 ID 时，仍只关闭这次启动的终端。 */
export function connectTerminal(
  projectId: string,
  term: Pick<
    Terminal,
    | "cols"
    | "rows"
    | "write"
    | "onData"
    | "onResize"
    | "attachCustomKeyEventHandler"
    | "hasSelection"
    | "getSelection"
  >,
  onEnd: (error?: string) => void,
) {
  term.attachCustomKeyEventHandler((event) => {
    // 没有选区时 Ctrl+C 仍然是中断信号。
    if (
      event.type !== "keydown" ||
      !(event.metaKey || event.ctrlKey) ||
      event.key !== "c" ||
      !term.hasSelection()
    )
      return true;
    event.preventDefault();
    void copyTextToClipboard(term.getSelection()).catch((error) =>
      toast.error("复制终端内容失败：" + String(error)),
    );
    return false;
  });
  const output = new Channel<ShellPacket>();
  let closed = false;
  let input = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  function finish(error?: string) {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    onEnd(error);
  }

  output.onmessage = (packet) => {
    if (closed) return;
    if (packet instanceof ArrayBuffer) {
      term.write(new Uint8Array(packet), () => send({ kind: "consumed" }));
    } else if (packet.closed || packet.error) {
      finish(packet.error ?? undefined);
    }
  };

  const opened = invoke<string>("open_shell", {
    projectId,
    cols: term.cols,
    rows: term.rows,
    output,
  });
  void opened.catch((reason) => finish(String(reason)));

  // 原生写入按键入顺序排队，确认帧可以直接归还，避免大段粘贴阻塞输出。
  let writes = Promise.resolve();
  function send(command: ShellCommand) {
    if (closed && command.kind !== "stop") return;
    const run = async () => {
      const shellId = await opened;
      if (closed && command.kind !== "stop") return;
      await invoke<void>("shell_command", { shellId, command });
    };
    if (command.kind === "stop") void run().catch((error) => console.error("停止终端失败", error));
    else if (command.kind === "consumed") void run().catch((reason) => finish(String(reason)));
    else writes = writes.then(run).catch((reason) => finish(String(reason)));
  }
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (input) send({ kind: "input", data: input });
    input = "";
  }
  const typing = term.onData((chunk) => {
    if (closed) return;
    input += chunk;
    if (
      input.length >= 4096 ||
      ["\r", "\n", "\x03", "\x04", "\x1b"].some((key) => chunk.includes(key))
    )
      flush();
    else timer ??= setTimeout(flush, 8);
  });
  const resize = term.onResize(({ cols, rows }) => send({ kind: "resize", cols, rows }));
  return () => {
    typing.dispose();
    resize.dispose();
    clearTimeout(timer);
    closed = true;
    send({ kind: "stop" });
  };
}
