import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import type { SshServerConfig } from "../../../types";

interface HostKeyChange {
  pinned: string;
  presented: string;
}

function isChange(value: unknown): value is HostKeyChange {
  return (
    !!value &&
    typeof value === "object" &&
    "pinned" in value &&
    typeof value.pinned === "string" &&
    "presented" in value &&
    typeof value.presented === "string"
  );
}

export async function testConnection(server: SshServerConfig): Promise<string> {
  const run = (approved: HostKeyChange | null) =>
    invoke<string>("ssh_tool_test_server_config", { server, approved });
  try {
    return await run(null);
  } catch (error) {
    if (!error || typeof error !== "object" || !("change" in error) || !isChange(error.change))
      throw error;
    const { pinned, presented } = error.change;
    const ok = await confirm(
      `${server.host}:${server.port} 的主机密钥已变化。请通过可信渠道核实新指纹后再继续。\n\n原指纹\n${pinned}\n\n新指纹\n${presented}`,
      { title: "更新 SSH 主机指纹？", kind: "warning", okLabel: "信任并重试", cancelLabel: "取消" },
    );
    if (!ok) throw error;
    // 只重试一次。重连时若再次变化，宿主拒绝写入并保留原指纹。
    return run({ pinned, presented });
  }
}
