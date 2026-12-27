import { describe, expect, it } from "vitest";
import type { AgentToolInfo } from "../../../types";
import source from "../../../../src-tauri/src/agent/tools_core/surface.rs?raw";
import {
  BUSINESS_TOOLS_OFF,
  businessSelection,
  changeBusinessTools,
  groupBusinessTools,
} from "./tool-selection";

const tools: AgentToolInfo[] = [
  { name: "sync_directory", group: "ssh", description: "同步目录" },
  { name: "ssh_term_open", group: "ssh_term", description: "打开终端" },
  { name: "ssh_log_read", group: "log_snapshot", description: "读取日志" },
];
const external = "mcp__docs__List-Files";

describe("工具范围", () => {
  it("历史空配置和下线工具保持默认全量，首次关闭只移除对应项", () => {
    const { active, defaults } = businessSelection(tools, ["local_zsh", external]);
    expect(defaults).toBe(true);
    expect(active.size).toBe(3);
    expect(changeBusinessTools(active, [external], ["ssh_term_open"], false)).toEqual([
      "sync_directory",
      "ssh_log_read",
      external,
    ]);
  });
  it("显式关闭不会退回全量，重新打开不遗留停用标记", () => {
    expect(source).toContain(`BUSINESS_TOOLS_OFF: &str = "${BUSINESS_TOOLS_OFF}"`);
    const allowed = ["sync_directory", external];
    const off = changeBusinessTools(
      businessSelection(tools, allowed).active,
      allowed,
      ["sync_directory"],
      false,
    );
    expect(off).toEqual([BUSINESS_TOOLS_OFF, external]);
    const { active, defaults } = businessSelection(tools, off);
    expect(defaults).toBe(false);
    expect(active.size).toBe(0);
    expect(changeBusinessTools(active, off, ["ssh_log_read"], true)).toEqual([
      "ssh_log_read",
      external,
    ]);
  });
  it("按业务分组而非前缀，筛选单项保留组名", () => {
    const active = new Set(["ssh_term_open"]);
    const groups = (query: string, enabled = false) =>
      groupBusinessTools(tools, active, query, enabled).map((g) => g.group);
    expect(groups("")).toEqual(["ssh", "ssh_term", "log_snapshot"]);
    expect(groups("日志快照")).toEqual(["log_snapshot"]);
    expect(groups("ssh_", true)).toEqual(["ssh_term"]);
    expect(groups("同步")).toEqual(["ssh"]);
  });
});
