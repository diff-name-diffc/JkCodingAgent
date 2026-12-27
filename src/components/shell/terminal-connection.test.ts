import { beforeEach, expect, it, vi } from "vitest";
import { connectTerminal } from "./terminal-connection";

const { invoke, copy } = vi.hoisted(() => ({ invoke: vi.fn(), copy: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke }));
vi.mock("../../lib/clipboard-fallback", () => ({ copyTextToClipboard: copy }));
beforeEach(() => {
  vi.clearAllMocks();
  invoke.mockResolvedValue("shell");
  copy.mockResolvedValue(undefined);
});

function mount() {
  const term = {
    cols: 80,
    rows: 24,
    write: vi.fn(),
    getSelection: () => "选区",
    hasSelection: vi.fn(),
    attachCustomKeyEventHandler: vi.fn(),
    onData: vi.fn(() => ({ dispose: vi.fn() })),
    onResize: vi.fn(() => ({ dispose: vi.fn() })),
  };
  const end = vi.fn();
  const close = connectTerminal("project", term, end);
  const output = invoke.mock.lastCall?.[1].output;
  return { term, end, close, output };
}

it("xterm 确认前不返还流量额度，卸载后不消费迟到帧", async () => {
  const { term, output, close } = mount();
  output.onmessage(new Uint8Array([0xe4, 0xb8]).buffer);
  expect(term.write.mock.calls[0][0]).toEqual(new Uint8Array([0xe4, 0xb8]));
  expect(invoke).toHaveBeenCalledTimes(1);
  term.write.mock.calls[0][1]();
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith("shell_command", {
      shellId: "shell",
      command: { kind: "consumed" },
    }),
  );
  close();
  output.onmessage(new ArrayBuffer(3));
  expect(term.write).toHaveBeenCalledTimes(1);
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith("shell_command", {
      shellId: "shell",
      command: { kind: "stop" },
    }),
  );
});

it("打开尚未返回时卸载也能回收正确的终端", async () => {
  let resolve!: (id: string) => void;
  invoke.mockReturnValueOnce(
    new Promise<string>((done) => {
      resolve = done;
    }),
  );
  const { close } = mount();
  close();
  resolve("late-shell");
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith("shell_command", {
      shellId: "late-shell",
      command: { kind: "stop" },
    }),
  );
});

it("只有选中文本才拦截 Ctrl+C，复制走统一剪贴板", () => {
  const { term, close } = mount();
  const handler = term.attachCustomKeyEventHandler.mock.calls[0][0];
  const event = { key: "c", ctrlKey: true, type: "keydown", preventDefault: vi.fn() };
  term.hasSelection.mockReturnValue(false);
  expect(handler(event)).toBe(true);
  expect(event.preventDefault).not.toHaveBeenCalled();
  term.hasSelection.mockReturnValue(true);
  expect(handler(event)).toBe(false);
  expect(copy).toHaveBeenCalledWith("选区");
  close();
});

it("明确报告启动失败和自然退出，不重复回调", async () => {
  invoke.mockRejectedValueOnce(new Error("无效的项目"));
  const { end, output, close } = mount();
  await vi.waitFor(() => expect(end).toHaveBeenCalledWith("Error: 无效的项目"));
  output.onmessage({ closed: true });
  expect(end).toHaveBeenCalledTimes(1);
  close();
  const active = mount();
  active.output.onmessage({ closed: true });
  expect(active.end).toHaveBeenCalledWith(undefined);
  active.close();
});
