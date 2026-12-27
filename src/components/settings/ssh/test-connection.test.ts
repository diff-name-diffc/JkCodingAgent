import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import type { SshServerConfig } from "../../../types";
import { testConnection } from "./test-connection";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));

const server = { host: "host", port: 22 } as SshServerConfig;
const change = { pinned: "original", presented: "observed" };
const rpc = vi.mocked(invoke);
describe("SSH 主机指纹确认", () => {
  beforeEach(() => vi.resetAllMocks());
  it("读取失败或非结构化错误不能触发更换指纹", async () => {
    rpc.mockRejectedValue("主机密钥读取失败");
    await expect(testConnection(server)).rejects.toBe("主机密钥读取失败");
    expect(confirm).not.toHaveBeenCalled();
  });
  it("取消确认不发起第二次连接", async () => {
    rpc.mockRejectedValue({ change });
    vi.mocked(confirm).mockResolvedValue(false);
    await expect(testConnection(server)).rejects.toEqual({ change });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("ssh_tool_test_server_config", {
      server,
      approved: null,
    });
  });
  it("只授权向用户展示的指纹对，再次变化时保留错误", async () => {
    const changedAgain = { change: { pinned: "original", presented: "third" } };
    rpc.mockRejectedValueOnce({ change }).mockRejectedValueOnce(changedAgain);
    vi.mocked(confirm).mockResolvedValue(true);
    await expect(testConnection(server)).rejects.toEqual(changedAgain);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/host:22[\s\S]*original[\s\S]*observed/),
      expect.any(Object),
    );
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith("ssh_tool_test_server_config", {
      server,
      approved: change,
    });
  });
});
