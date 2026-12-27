import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "../../Toast";
import { useSshServersConfig } from "./use-ssh-servers-config";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../Toast", () => ({ toast: { error: vi.fn() } }));

function connect() {
  let source!: ReturnType<typeof useSshServersConfig>;
  function Probe() {
    source = useSshServersConfig();
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return source;
}

const snapshot = { servers: [], audit: { records: [] } };
const rpc = vi.mocked(invoke);

describe("SSH 服务器配置", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("首次读取失败时禁止编辑和保存，重试成功后才能写入", async () => {
    rpc.mockRejectedValueOnce("读取失败").mockResolvedValueOnce(snapshot);
    const ssh = connect();
    const update = vi.fn(() => ({ servers: [] }));
    await ssh.loadConfig();
    ssh.setConfig(update);
    ssh.scheduleSave();
    await ssh.flush();
    expect(update).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledTimes(1);

    await ssh.loadConfig();
    ssh.setConfig(update);
    ssh.scheduleSave();
    rpc.mockResolvedValueOnce({ servers: [] });
    expect(await ssh.flush()).toBe(true);
    expect(rpc).toHaveBeenLastCalledWith("ssh_tool_save_config", { config: { servers: [] } });
  });

  it("缺凭据的导入阻止切换和普通刷新，确认放弃后重读失败也不回写空列表", async () => {
    rpc.mockResolvedValueOnce(snapshot).mockRejectedValueOnce("重读失败");
    const ssh = connect();
    await ssh.loadConfig();
    ssh.setConfig((prev) => ({ ...prev }));
    expect(await ssh.flush()).toBe(false);
    await ssh.loadConfig();
    expect(rpc).toHaveBeenCalledTimes(1);

    await ssh.discardAndReload();
    const update = vi.fn(() => ({ servers: [] }));
    ssh.setConfig(update);
    ssh.scheduleSave();
    expect(await ssh.flush()).toBe(true);
    expect(update).not.toHaveBeenCalled();
    expect(rpc.mock.calls).toEqual([["ssh_tool_load_settings"], ["ssh_tool_load_settings"]]);
  });

  it("放弃保存失败的草稿不会重试写入，后续修改基于重读结果", async () => {
    const persisted = { servers: [{ id: "original" }], audit: { records: [] } };
    rpc
      .mockResolvedValueOnce(persisted)
      .mockRejectedValueOnce("写入失败")
      .mockResolvedValueOnce(persisted);
    const ssh = connect();
    await ssh.loadConfig();
    ssh.setConfig(() => ({ servers: [] }));
    ssh.scheduleSave();
    expect(await ssh.flush()).toBe(false);
    await ssh.discardAndReload();
    expect(await ssh.flush()).toBe(true);
    expect(rpc.mock.calls.map(([cmd]) => cmd)).toEqual([
      "ssh_tool_load_settings",
      "ssh_tool_save_config",
      "ssh_tool_load_settings",
    ]);
    ssh.setConfig((prev) => {
      expect(prev.servers).toBe(persisted.servers);
      return prev;
    });
  });

  it("慢刷新返回时不会覆盖请求期间的新编辑", async () => {
    rpc.mockResolvedValueOnce(snapshot);
    const ssh = connect();
    await ssh.loadConfig();
    let finish!: (value: unknown) => void;
    rpc.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const refresh = ssh.loadConfig();
    await Promise.resolve();
    const edited = { servers: [] };
    ssh.setConfig(() => edited);
    ssh.scheduleSave();
    finish({ servers: [{ id: "old" }], audit: { records: [] } });
    await refresh;
    rpc.mockResolvedValueOnce(edited);
    expect(await ssh.flush()).toBe(true);
    expect(rpc).toHaveBeenLastCalledWith("ssh_tool_save_config", { config: edited });
  });
});
