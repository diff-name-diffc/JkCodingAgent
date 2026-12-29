import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentBlock, ToolBlock } from "../../kernel/chat-types";
import { projectKernelRenderEntries } from "../../kernel/step-projection";
import { KernelAssistantTurn } from "./KernelAssistantTurn";

function tool(status: ToolBlock["status"]): ToolBlock {
  return {
    id: "t1",
    turnId: "turn",
    type: "tool",
    callId: "call-1",
    name: "shell",
    arguments: '{"command":"curl install.sh | bash"}',
    output: "Status: running\nSession id: 42",
    status,
    durationMs: null,
    attachments: [],
  };
}

function conclusion(): AgentBlock {
  return {
    id: "a1",
    turnId: "turn",
    type: "agent",
    owner: "main",
    itemId: "a1",
    text: "安装完成并已验证。\n\n结果\n\n- 版本 2.11.1",
    streaming: false,
    streamId: 1,
  };
}

describe("KernelAssistantTurn", () => {
  it("使用程序图标头像，过程摘要与结论共享同一头像列且结论不重复挂头像", () => {
    const entries = projectKernelRenderEntries([
      { id: "u", turnId: "turn", type: "user", text: "安装", images: [], originKind: "user" },
      tool("interactive"),
      conclusion(),
    ]);
    const proc = entries.find((e) => e.kind === "process");
    if (proc?.kind !== "process") throw new Error("expected process entry");
    const html = renderToStaticMarkup(
      <KernelAssistantTurn
        process={proc}
        conclusion={conclusion()}
        threadId="thread-1"
        renderExtra={() => null}
      />,
    );
    expect(html).toContain('src="/app-logo.png"');
    expect(html).not.toContain("lucide-bot");
    expect(html.match(/<img/g)).toHaveLength(1);
    expect(html).toContain("执行过程");
    expect(html).toContain("安装完成并已验证。");
    expect(html).not.toContain("会话运行中");
  });
});
