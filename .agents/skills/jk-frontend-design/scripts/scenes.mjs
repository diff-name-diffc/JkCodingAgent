// 函数在新文档中运行。宿主调用仅返回夹具，不写本地数据，使用产品自身的 React、路由与 CSS。
export function installHost(catalog) {
  // 每次导航都在临时 Chrome 配置中重新开始，避免上一尺寸的导航偏好污染下一场景。
  localStorage.clear();
  const context = {
    chatModelConfigs: [{ libraryId: "demo", model: "local-chat", active: true }],
    allowedTools: [],
  };
  // 同一次检查各尺寸与系统偏好使用一致的示例时间。
  const now = new Date().setHours(9, 30, 0, 0);
  const timestamp = new Date(now).toISOString();
  const thread = (threadId, title, categoryId, projectId = null) => ({
    threadId,
    projectId,
    kind: projectId ? "project" : "chat",
    title,
    customTitle: null,
    categoryId,
    cwd: "/workspace/projects/workspace",
    running: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  const conversations = [
    thread("history", "排查请求超时与上游日志", "category-0"),
    thread("diff", "梳理这次提交的主要修改", "category-1"),
    thread("architecture-plan", "服务拆分与数据流", "category-2"),
    thread("note", "记录一次异步调试过程", "category-3"),
  ];
  const imageId = "172efeda-e4ca-4f00-a64a-7b828ea5ca45";
  const turns = [
    {
      userMessage: {
        content: [
          {
            inputText: `检查网关访问日志，最近的请求为什么超时？\n\n[附加图片路径]\n- 附图文件：/Users/demo/.jkcodingagent/chat-images/history/${imageId}.png`,
          },
        ],
        origin: null,
      },
    },
    { reasoning: { summary: ["先筛选 504 请求，再对照上游响应耗时。"] } },
    {
      functionCallOutput: {
        callId: "log-search",
        name: "ssh_log_search",
        output: "14:23:09  GET /api/search  504  upstream_time=30.0s",
        success: true,
        status: "success",
        durationMs: 320,
        attachments: [],
        subagentId: null,
      },
    },
    {
      functionCallOutput: {
        callId: "ssh-check-8888",
        name: "mcp__jk-tools__ssh_exec",
        arguments:
          '{"command":"ss -lntp | grep -w 8888 || echo no 8888 listener","server_id":"server-3"}',
        output: "error: 工具执行超时（3600000ms）",
        success: false,
        status: "failure",
        durationMs: 3600000,
        attachments: [],
        subagentId: null,
      },
    },
    {
      agentMessage: {
        text: "超时集中在 **检索接口**。网关等待上游 30 秒后返回了 `504`。\n\n建议先核对检索服务在同一时段的慢查询记录。",
        subagentId: null,
      },
    },
    { turnSummary: { turnId: "t1", status: "completed", failedToolCalls: 0 } },
  ].map((item, i) => ({ ...item, id: "i" + i, turnId: "t1", timestamp }));

  const categories = [
    ["日常问答", "MessageSquare", "#45765a"],
    ["代码审查", "Code2", "#4678ab"],
    ["系统设计", "Layers", "#956e3f"],
    ["学习笔记", "GraduationCap", "#8a629d"],
  ].map(([name, icon, color], i) => ({
    id: "category-" + i,
    name,
    icon,
    color,
    sortOrder: i,
    sessionCount: 1,
  }));
  const responses = {
    aha_list_agent_tools: catalog,
    architecture_canvas_list: [],
    chat_session_directory: "/workspace/projects/workspace",
    kernel_check_mcp_servers: [
      {
        name: "jk-tools",
        healthy: true,
        discoveredToolCount: catalog.length,
        tools: [],
        skippedTools: [],
        error: "",
      },
    ],
    ssh_tool_load_settings: {
      servers: [
        {
          id: "test",
          name: "测试环境",
          enabled: true,
          host: "test.internal",
          port: 22,
          username: "demo",
          password: "",
          authMethod: "key",
          privateKeyPath: "~/.ssh/id_ed25519",
          privateKeyPassphrase: "",
          description: "演示主机",
          tags: ["测试"],
          defaultTimeoutSecs: 60,
          maxOutputBytes: 65536,
        },
      ],
    },
    mcp_global_config_get: {
      mcpServers: {
        docs: {
          enabled: true,
          transport: "stdio",
          command: "local-docs",
          args: [],
          headers: {},
          env: {},
        },
      },
    },
    read_file_content: "# 构建记录\n\n工作区文件预览。",

    git_list_branches: [
      { name: "main", current: true, remote: null, ahead: 2, behind: 0 },
      { name: "feature/log-snapshot", current: false, remote: null, ahead: 0, behind: 1 },
      { name: "origin/main", current: false, remote: "origin", ahead: 0, behind: 0 },
    ],
    git_status: [
      { path: "src/status.ts", status: "M", staged: true },
      { path: "src/components/ConnectionPanel.tsx", status: "M", staged: false },
      {
        path: "docs/日志快照与连接状态说明.md",
        status: "R",
        origin_path: "docs/说明.md",
        staged: true,
      },
      { path: "tests/status.test.ts", status: "?", staged: false },
    ],
    git_log: [
      "对齐连接状态和刷新时间",
      "修复并发读取时的会话归属",
      "补充工具超时边界测试",
      "统一目录访问检查",
      "记录项目切换状态",
    ].map((message, i) => ({
      message,
      author: "开发组",
      date: new Date(now - (i + 1) * 3600000).toISOString(),
      hash: String(i + 1).repeat(40),
      short_hash: String(i + 1).repeat(7),
      refs: i === 0 ? ["main"] : [],
    })),
    git_commit_files: [
      { path: "src/status.ts", status: "M", additions: 8, deletions: 3 },
      { path: "docs/说明.md", status: "A", additions: 20, deletions: 0 },
    ],
    git_diff:
      "diff --git a/src/status.ts b/src/status.ts\n--- a/src/status.ts\n+++ b/src/status.ts\n@@ -1,3 +1,3 @@\n export function label(online: boolean) {\n-  return online ? '在线' : '离线';\n+  return online ? '已连接' : '未连接';\n }\n",
    browser_get_status: { state: "closed", sessionId: "sample", url: "", message: "" },
    browser_preview_set: null,
    open_shell: "mock-shell",
    shell_command: null,
    rope_open: { sessionId: "preview-file", lineCount: 80000, sizeBytes: 3145728 },
    rope_close: null,
    read_dir_entries: [
      "docs",
      "src",
      "build.log",
      "DESIGN.md",
      "package.json",
      "vite.config.ts",
    ].map((name) => ({
      name,
      is_dir: !name.includes("."),
    })),
    python_runner_list_results: [],
    kernel_get_thread: {
      threadId: "sample",
      turns: [],
      recordCount: 0,
      nextPageToken: null,
      archived: false,
      compressed: false,
      model: "local-chat",
      origin: null,
    },
    kernel_get_pending_user_input: null,
    kernel_get_thread_inputs: { turnId: null, inputs: [] },
    kernel_get_context_report: {
      activeContextTokens: 0,
      contextWindowTokens: 64000,
      measured: true,
      autoCompactTokenLimit: null,
      autoCompactionExhausted: false,
    },
    kernel_watch_thread: null,
    load_projects: [
      "workspace",
      "文档检索服务",
      "platform-observability-and-tracing-dashboard",
      "终端工具",
    ].map((name, i) => ({
      id: "project-" + i,
      name,
      path: "/workspace/projects/" + name,
      lastOpenedAt: now - (i + 1) * 3600000,
    })),
    aha_get_settings_v2: {
      chat: context,
      project: { ...context, summaryModelConfigs: [] },
      shared: {
        visionModelConfigs: [],
        imageModelConfigs: [],
        imageEditModelConfigs: [],
      },
      modelProviders: [
        {
          id: "demo-provider",
          name: "本地推理网关",
          url: "http://localhost:8000/v1",
          apiKey: "preview-only",
          enabled: true,
        },
        {
          id: "demo-provider-alt",
          name: "DeepSeek 官方",
          url: "https://api.deepseek.com/v1",
          apiKey: "preview-deepseek",
          enabled: true,
        },
      ],
      modelLibrary: [
        {
          id: "demo",
          providerId: "demo-provider",
          category: "text",
          model: "qwen2.5-coder-32b-instruct",
          alias: "代码主力",
          enabled: true,
          contextWindow: 131072,
        },
        {
          id: "demo-fast",
          providerId: "demo-provider",
          category: "text",
          model: "qwen2.5-7b-instruct",
          enabled: true,
          contextWindow: 32768,
        },
        {
          id: "demo-vl",
          providerId: "demo-provider",
          category: "vision",
          model: "qwen2.5-vl-72b",
          enabled: true,
        },
        {
          id: "demo-ds",
          providerId: "demo-provider-alt",
          category: "text",
          model: "deepseek-chat",
          enabled: true,
          contextWindow: 65536,
        },
        {
          id: "demo-ds-reasoner",
          providerId: "demo-provider-alt",
          category: "text",
          model: "deepseek-reasoner",
          enabled: true,
          contextWindow: 65536,
        },
      ],
    },
    aha_get_chat_category_agent_configs: categories.map(({ id, name }) => ({
      categoryId: id,
      categoryName: name,
      allowedTools: id === "category-0" ? ["mcp__docs__search", "mcp__retired__read"] : [],
      systemPrompt: "",
    })),
    chat_list_categories: categories,
    kernel_list_threads: { threads: conversations, nextPageToken: "", archived: null },
    mcp_status: {
      scope: "global",
      aggregate: "healthy",
      servers: [
        {
          name: "docs",
          transport: "stdio",
          enabled: true,
          state: "healthy",
          summary: "已连接本地文档服务",
          toolCount: 2,
          tools: [
            {
              name: "search",
              exposedName: "mcp__docs__search",
              description: "根据关键词检索项目文档，返回匹配的章节与摘要。",
            },
            {
              name: "read_document",
              exposedName: "mcp__docs__read_document_with_sections_and_metadata",
              description: "按章节读取文档正文。",
            },
          ],
        },
      ],
      serverCount: 1,
      enabledServerCount: 1,
      healthyServerCount: 1,
      checkedAt: now,
    },
    kernel_status: {
      running: true,
      pid: 4200,
      endpoint: "http://127.0.0.1:40001",
      mcpHttpUrl: "http://127.0.0.1:40002/mcp",
      serverInfo: { protocolVersion: "v1", serverVersion: "0.2.1" },
    },
    dispatcher_fetch_models: [
      "qwen2.5-coder-32b-instruct",
      "qwen2.5-7b-instruct",
      "deepseek-r1-distill-qwen-32b",
      "qwen2.5-coder-14b-instruct",
      "bge-m3",
    ],
  };
  let callback = 0;
  const resolvedInputs = new Set();
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    convertFileSrc(id, protocol) {
      if (id !== imageId || protocol !== "chat-image") throw new Error("图片引用与示例会话不匹配");
      const chart = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="120">
        <rect width="360" height="120" fill="#15171c"/>
        <text x="14" y="24" font-size="13" fill="#dce2ee" font-family="sans-serif">GET /api/search · P95</text>
        <text x="306" y="24" font-size="13" fill="#f0b443" font-family="sans-serif">30 s</text>
        <path d="M14 38H346M14 68H346M14 98H346" stroke="#2a2e38"/>
        <path d="M14 95L66 89 98 96 130 89 165 95 210 90 245 88 270 45 309 44 346 38" fill="none" stroke="#4da3ff" stroke-width="3"/>
      </svg>`;
      return "data:image/svg+xml," + encodeURIComponent(chart);
    },
    transformCallback: () => ++callback,
    unregisterCallback() {},
    async invoke(command, args) {
      if (command === "read_dir_entries") {
        const entries =
          args.path === args.projectPath
            ? responses.read_dir_entries
            : [
                { name: "接口与事件.md", is_dir: false },
                { name: "test.ts", is_dir: false },
              ];
        return entries.map((entry) => ({ ...entry, path: args.path + "/" + entry.name }));
      }
      if (command === "rope_read_lines") {
        return Array.from(
          { length: args.maxLines },
          (_, i) =>
            "build · " +
            (args.startLine + i + 1) +
            "   " +
            ["开始编译", "检查类型", "构建资源", "写入缓存", "构建完成"][i % 5],
        );
      }
      if (command === "mcp_status" && args.projectPath)
        return {
          ...structuredClone(responses.mcp_status),
          scope: "project",
          projectPath: args.projectPath,
          configPath: args.projectPath + "/.jkcodingagent/mcp.json",
        };
      if (command === "open_project")
        return (
          responses.load_projects.find((p) => p.id === args.projectId) ?? responses.load_projects[0]
        );
      if (command === "kernel_list_threads" && args.kind === "project")
        return {
          threads: [thread("sample", "项目结构梳理", "", args.projectId)],
          nextPageToken: "",
          archived: false,
        };
      if (command === "kernel_create_thread")
        return thread("new", args.title, args.categoryId, args.projectId);
      if (command === "kernel_search_threads")
        return conversations.filter((row) => row.title.includes(args.query));
      if (command === "kernel_get_pending_user_input" && args.threadId === "diff")
        return resolvedInputs.has("approval-1")
          ? null
          : {
              callId: "approval-1",
              question: "允许在当前项目运行 pnpm test，验证这次修改吗？",
              options: [
                {
                  id: "yes",
                  label: "仅允许本次",
                  description: "本次执行后重新询问",
                  recommended: false,
                },
                { id: "no", label: "拒绝", description: "跳过本次执行", recommended: false },
              ],
              timeoutMs: 0,
              kind: "approval",
            };
      if (command === "kernel_resolve_user_input") {
        resolvedInputs.add(args.callId);
        return true;
      }
      if (command === "aha_save_chat_category_agent_configs") {
        const rows = responses.aha_get_chat_category_agent_configs;
        for (const update of args.configs ?? []) {
          const index = rows.findIndex((row) => row.categoryId === update.categoryId);
          if (index >= 0) rows[index] = { ...rows[index], ...update };
        }
        return structuredClone(rows);
      }
      if (command === "plugin:clipboard-manager|write_text") return;
      if (command === "mcp_global_config_save") {
        if (window.__failNextMcpSave) {
          window.__failNextMcpSave = false;
          throw new Error("示例保存错误：HTTP 地址或请求头未通过校验");
        }
        responses.mcp_global_config_get = structuredClone(args.config);
        return structuredClone(args.config);
      }
      if (command === "kernel_get_thread" && args.threadId === "history")
        return {
          ...responses.kernel_get_thread,
          threadId: args.threadId,
          turns,
          recordCount: turns.length,
        };
      if (command === "kernel_get_thread")
        return { ...responses.kernel_get_thread, threadId: args.threadId };
      if (command === "read_file_content" && args.path.endsWith(".log")) return null;
      if (command === "aha_save_settings_v2") {
        responses.aha_get_settings_v2 = args.settings;
        return args.settings;
      }
      if (command === "plugin:event|listen") return ++callback;
      if (command === "plugin:event|unlisten") return;
      if (!Object.hasOwn(responses, command)) {
        const msg = "视觉场景缺少 IPC 数据：" + command;
        console.error(msg);
        throw new Error(msg);
      }
      return structuredClone(responses[command]);
    },
  };
}

// 同一窗口按顺序经过各场景，使用实际产品入口，等待各自的内容就绪。
export const scenes = {
  chat: { label: "聊天分类", ready: 'main [aria-label="对话分类"] button' },
  commands: {
    label: "命令面板",
    click: 'button[aria-label="命令面板"]',
    ready: '[role="dialog"] input[aria-label="搜索命令或会话"]',
    escape: true,
  },
  drawer: {
    label: "会话抽屉",
    narrow: true,
    click: 'button[aria-label="展开侧边栏"]',
    ready: 'aside input[aria-label="搜索会话"]',
    close: 'button[aria-label="收起侧边栏"]',
  },
  category: {
    label: "新建分类",
    click: "main button::新建分类",
    ready: '[aria-label="自定义工具范围"]',
    close: '[role="dialog"] button::取消',
  },
  categoryTools: {
    label: "自定义分类工具",
    click: ["main button::新建分类", '[aria-label="自定义工具范围"]'],
    ready: '[role="dialog"] [aria-label="搜索工具"]',
    close: '[role="dialog"] button::取消',
  },
  conversation: {
    label: "新对话",
    click: 'button[aria-label="在「日常问答」中新建会话"]',
    ready: "main textarea[data-prompt-input]",
  },
  categoryConnections: {
    label: "会话 MCP 分类工具配置",
    after: "conversation",
    click: 'button[title="配置当前分类的 MCP 工具与连接"]',
    ready: '[role="dialog"] [aria-label="mcp__docs__search"]',
    close: '[role="dialog"] button[aria-label="关闭对话框"]',
  },
  categoryMcpSearch: {
    label: "会话 MCP 工具筛选与勾选",
    after: "categoryConnections",
    click: 'button[title="配置当前分类的 MCP 工具与连接"]',
    fill: [
      {
        selector: '[aria-label="搜索 MCP 工具"]',
        value: "docs",
      },
    ],
    ready: '[role="dialog"] [aria-label="mcp__docs__read_document_with_sections_and_metadata"]',
    close: '[role="dialog"] button[aria-label="关闭对话框"]',
  },
  modelMenu: {
    label: "模型选择",
    after: "conversation",
    keyboardOpen: 'button[aria-label^="选择模型，当前"]',
    ready: '[role="menu"] [role="menuitemradio"]',
    escape: true,
  },
  sessionFiles: {
    label: "会话文件",
    after: "conversation",
    click: 'button[aria-label="会话文件"]',
    ready: '[role="dialog"] [role="treeitem"]',
    close: 'button[aria-label="关闭会话文件"]',
  },
  filePreview: {
    label: "会话文件预览",
    after: "conversation",
    click: [
      'button[aria-label="会话文件"]',
      '[role="dialog"] [role="treeitem"][data-row-path$="/DESIGN.md"]',
      '[role="dialog"] button::预览',
    ],
    ready: '[role="dialog"] .ai-streamdown h1',
    close: 'button[aria-label="关闭会话文件"]',
  },
  history: {
    label: "业务回合",
    after: "conversation",
    openNav: "展开侧边栏",
    click: "[data-sidebar-session-row]",
    ready: 'main:has(details summary):has(img[alt="附件图片"]) .ai-streamdown code',
  },
  process: {
    label: "执行过程",
    after: "history",
    click: "main details:not([open]) summary",
    ready: "main details[open] details summary",
  },
  toolOutput: {
    label: "工具输出",
    after: "process",
    click: "main details[open] details summary",
    ready: "main details details[open] pre",
  },
  toolFailure: {
    label: "失败工具卡片",
    after: "process",
    click: 'main details[open] details:has(button[aria-label="复制工具调用与响应信息"]) summary',
    ready: 'main details[open] details[open] button[aria-label="复制工具调用与响应信息"]',
  },
  toolCopyFeedback: {
    label: "复制工具信息反馈",
    after: "toolFailure",
    click: 'main details[open] details[open] button[aria-label="复制工具调用与响应信息"]',
    ready: 'main details[open] details[open] button[aria-label="已复制工具调用与响应信息"]',
  },
  imagePreview: {
    label: "查看附图",
    after: "history",
    click: 'button[aria-label="放大查看图片：附件图片"]',
    ready: '[role="dialog"] img[alt="附件图片"]',
    close: '[role="dialog"] button[aria-label="关闭对话框"]',
  },
  approval: {
    label: "内核请求确认",
    after: "conversation",
    openNav: "展开侧边栏",
    click: '[data-sidebar-session-row][title="梳理这次提交的主要修改"]',
    ready: '[aria-label="需要审批确认"]',
  },
  autoApprove: {
    label: "内核免审",
    after: "approval",
    click: 'main button[aria-label="免审"]',
    ready: 'main button[aria-label="免审"][aria-pressed="true"]',
  },
  canvas: {
    label: "架构画板",
    click: 'button[aria-label="架构设计"]',
    ready: ".excalidraw canvas",
  },
  canvasSave: {
    label: "画板命名",
    after: "canvas",
    click: 'button[aria-label="保存画板"]',
    ready: '[role="dialog"] input[placeholder="输入画板名称"]',
    close: '[role="dialog"] button::取消',
  },
  assistant: {
    label: "架构助手",
    after: "canvas",
    optional: '[aria-label="架构视图切换"] button::助手',
    ready: '[aria-label="架构助手面板"] textarea[data-prompt-input]',
  },
  projects: {
    label: "项目列表",
    click: 'button[aria-label="项目"]',
    ready: 'main [aria-label^="删除项目 "]',
  },
  workbench: {
    label: "项目会话",
    after: "projects",
    click: 'main button[title="/workspace/projects/workspace"]',
    ready: "#root:has(footer) textarea[data-prompt-input]",
  },
  connections: {
    label: "项目 MCP 连接",
    after: "workbench",
    click: 'button[title="查看 MCP 连接"]',
    ready: '[role="dialog"] #mcp-status-description',
    close: '[role="dialog"] button[aria-label="关闭对话框"]',
  },
  connectionTools: {
    label: "MCP 工具详情",
    after: "workbench",
    click: [
      'button[title="查看 MCP 连接"]',
      '[role="dialog"] button[aria-label="docs"]',
      '[role="dialog"] details summary',
    ],
    ready: '[role="dialog"] details[open]',
    close: '[role="dialog"] button[aria-label="关闭对话框"]',
  },
  branches: {
    label: "切换分支",
    after: "workbench",
    openNav: "展开导航",
    click: 'button[aria-label^="切换分支，"]',
    ready: '[role="dialog"] [aria-label="分支"] button',
    close: '[role="dialog"] button[aria-label="关闭对话框"]',
  },
  createBranch: {
    label: "新建分支",
    after: "workbench",
    openNav: "展开导航",
    click: ['button[aria-label^="切换分支，"]', '[role="dialog"] button::新建分支'],
    ready: '[role="dialog"] input[placeholder="feature/my-branch"]',
    close: '[role="dialog"] button[aria-label="关闭对话框"]',
  },
  files: {
    label: "项目文件",
    after: "workbench",
    openNav: "展开导航",
    click: '[aria-label="项目视图"] [role="tab"]::文件',
    ready: '[role="treeitem"]',
  },
  fileMenu: {
    label: "文件操作",
    after: "files",
    click: 'button[aria-label="文件操作 DESIGN.md"]',
    ready: '[role="menuitem"]::重命名',
    escape: true,
  },
  rename: {
    label: "重命名文件",
    after: "files",
    click: ['button[aria-label="文件操作 DESIGN.md"]', '[role="menuitem"]::重命名'],
    ready: '[role="dialog"] input[value="DESIGN.md"]',
    close: '[role="dialog"] button::取消',
  },
  log: {
    label: "大文件预览",
    after: "files",
    click: '[role="treeitem"][data-row-path$="/build.log"]',
    ready: '[data-line="4"]',
  },
  changes: {
    label: "工作区变更",
    after: "workbench",
    openNav: "展开导航",
    click: '[aria-label="项目视图"] [role="tab"]::变更',
    ready: '[aria-label="工作区变更"] button[aria-label^="取消暂存 "]',
  },
  diff: {
    label: "暂存差异",
    after: "changes",
    click: '[aria-label="工作区变更"] button[title="src/status.ts"]',
    ready: 'button[aria-label="切换到并排视图"]',
  },
  commits: {
    label: "提交历史",
    after: "workbench",
    openNav: "展开导航",
    click: '[aria-label="项目视图"] [role="tab"]::历史',
    ready: '[aria-label="提交历史"] button',
  },
  commitFiles: {
    label: "提交详情",
    after: "commits",
    click: '[aria-label="提交历史"] button',
    openAfter: "展开导航",
    ready: '[aria-label="提交内变更文件"] button',
  },
  browser: {
    label: "项目浏览器",
    after: "workbench",
    optional: '[aria-label="项目导航"] [aria-label="收起导航"]',
    click: 'footer [aria-label="浏览器"]',
    ready: 'aside[aria-label="内置浏览器"]',
  },
  terminal: {
    label: "终端",
    after: "workbench",
    click: 'footer [aria-label="终端"]',
    ready: ".xterm-screen",
    close: 'button[aria-label="隐藏终端面板（保留会话）"]',
  },
  settings: {
    label: "模型与用途",
    optional: '[aria-label="项目导航"] [aria-label="收起导航"]',
    click: 'button[aria-label="设置"]',
    ready: '[aria-label="模型用途"]',
  },
  providerCopyFeedback: {
    label: "复制服务商三要素反馈",
    after: "settings",
    click: '[aria-label="服务商列表"] button[aria-label^="复制服务商"]',
    ready: '[aria-label="服务商列表"] button[aria-label^="已复制服务商"]',
  },
  expanded: {
    label: "展开服务商多模型",
    after: "settings",
    click: '[aria-label="服务商列表"] button[aria-expanded="false"]',
    ready: '[aria-label="API 地址"]',
    scroll: true,
  },
  fetchModels: {
    label: "批量获取模型弹层",
    after: "expanded",
    click: '[role="dialog"] button::获取模型',
    ready: '[aria-label="候选模型"] [data-fetch-model-option]',
    escape: true,
  },
  purposeSelect: {
    label: "用途模型分组下拉",
    after: "expanded",
    click: '[role="dialog"] [aria-label="普通聊天"]',
    ready: '[role="listbox"] [role="option"]',
    escape: true,
  },
  tools: {
    label: "分类工具",
    after: "settings",
    click: '[aria-label="设置分类"] button::工具',
    ready: '[aria-label="搜索工具"]',
  },
  toolGroup: {
    label: "SSH 工具组",
    after: "tools",
    click: '[role="tabpanel"] button[aria-expanded="false"]',
    ready: '[aria-label="ssh_list_servers"]',
    scroll: true,
  },
  projectTools: {
    label: "项目工具",
    after: "tools",
    click: '[aria-label="工具设置范围"] button::项目助手',
    ready: '[role="tabpanel"][data-state="active"] [aria-label="搜索工具"]',
  },
  timeouts: {
    label: "图片超时",
    after: "tools",
    click: '[aria-label="工具设置范围"] button::图片超时',
    ready: '[placeholder="默认 120 秒"]',
  },
  ssh: {
    label: "SSH 主机",
    after: "settings",
    click: '[aria-label="设置分类"] button::SSH',
    ready: '[aria-label="删除 服务器 测试环境"]',
  },
  sshDetail: {
    label: "SSH 配置",
    after: "ssh",
    click: '[role="dialog"] button[aria-label="测试环境"]',
    ready: '[aria-label="认证方式"]',
    scroll: true,
  },
  mcp: {
    label: "MCP 服务",
    after: "settings",
    click: '[aria-label="设置分类"] button::MCP',
    ready: '[aria-label^="删除 MCP 服务器"]',
  },
  mcpDetail: {
    label: "MCP 配置",
    after: "mcp",
    click: '[role="dialog"] button[aria-label="docs"]',
    ready: '[aria-label="服务器名称"]',
  },
  mcpImport: {
    label: "MCP JSON 导入弹窗",
    after: "mcpDetail",
    click: '[role="dialog"] button::导入 JSON',
    ready: '[aria-label="MCP 导入 JSON"]',
    close: '[role="dialog"] button::取消',
  },
  mcpImportPreview: {
    label: "MCP 导入解析与请求头预览",
    after: "mcpImport",
    click: '[role="dialog"] button::导入 JSON',
    fill: [
      {
        selector: '[aria-label="MCP 导入 JSON"]',
        value: JSON.stringify(
          {
            mcpServers: {
              surge: {
                headers: { "X-Key": "surge-local-key" },
                type: "http",
                url: "http://127.0.0.1:8365/v1/mcp",
              },
            },
          },
          null,
          2,
        ),
      },
    ],
    ready: "[data-mcp-import-preview]",
    scroll: true,
    close: '[role="dialog"] button::取消',
  },
  mcpImportError: {
    label: "MCP 导入重名校验",
    after: "mcpImportPreview",
    click: '[role="dialog"] button::导入 JSON',
    fill: [
      {
        selector: '[aria-label="MCP 导入 JSON"]',
        value: JSON.stringify({
          mcpServers: { docs: { type: "http", url: "http://127.0.0.1:8365/v1/mcp" } },
        }),
      },
    ],
    ready: '[role="dialog"] [role="alert"]',
    close: '[role="dialog"] button::取消',
  },
  mcpImportAdded: {
    label: "MCP 导入后列表与请求头",
    after: "mcpImportError",
    click: '[role="dialog"] button::导入 JSON',
    fill: [
      {
        selector: '[aria-label="MCP 导入 JSON"]',
        value: JSON.stringify({
          mcpServers: {
            surge: {
              headers: { "X-Key": "surge-local-key" },
              type: "http",
              url: "http://127.0.0.1:8365/v1/mcp",
            },
          },
        }),
      },
    ],
    submit: '[role="dialog"] button::添加到列表',
    ready: '[aria-label="自定义请求头"]',
    scroll: true,
  },
  mcpSaveErrorToast: {
    label: "表单保存报错顶部居中提示",
    after: "mcpDetail",
    windowFlags: { __failNextMcpSave: true },
    fill: [
      {
        selector: '[aria-label="服务器名称"]',
        value: "docs-rename-draft",
      },
    ],
    ready: '[data-toast-viewport] [role="alert"]',
    close: [
      '[data-toast-viewport] button[aria-label="关闭通知"]',
      '[role="dialog"] button::放弃草稿并刷新',
    ],
  },
  mcpJson: {
    label: "MCP JSON 配置",
    after: "mcp",
    click: '[aria-label="编辑模式"] button::JSON',
    ready: '[aria-label="MCP JSON 配置"]',
  },
  kernel: {
    label: "内核状态",
    after: "settings",
    click: '[aria-label="设置分类"] button::内核',
    ready: '[role="dialog"] dl',
  },
  health: {
    label: "MCP 连通性",
    after: "kernel",
    click: '[role="dialog"] button::检查连接',
    ready: '[aria-label="业务工具 MCP 连通性"]',
  },
};

export async function showScene({
  click,
  ready,
  preference,
  openNav,
  openAfter,
  optional,
  scroll,
  closeOnly,
  keyboardOpen,
  fill,
  submit,
  windowFlags,
}) {
  function find(selector) {
    const [css, text] = selector.split("::");
    return [...document.querySelectorAll(css)].find(
      (el) =>
        el.getClientRects().length &&
        !el.closest('[inert], [aria-hidden="true"]') &&
        el.checkVisibility({ checkVisibilityCSS: true }) &&
        (!text || el.textContent.trim() === text),
    );
  }
  async function visible(selector) {
    const deadline = performance.now() + 6000;
    do {
      const el = find(selector);
      if (el) return el;
      if (document.querySelector("vite-error-overlay")) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    } while (performance.now() < deadline);
    throw new Error("未渲染 " + selector + "，页面内容：" + document.body.innerText.slice(0, 250));
  }
  for (const [key, value] of Object.entries(windowFlags ?? {})) window[key] = value;
  if (keyboardOpen) {
    const button = await visible(keyboardOpen);
    button.focus();
    button.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
    );
  }
  if (openNav && !find('aside[aria-label="项目导航"]'))
    find(`button[aria-label="${openNav}"]`)?.click();
  if (optional) find(optional)?.click();
  for (const selector of [click].flat().filter(Boolean)) {
    const button = await visible(selector);
    button.focus();
    button.click();
  }
  for (const item of fill ?? []) {
    const el = await visible(item.selector);
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(el, item.value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  for (const selector of [submit].flat().filter(Boolean)) {
    const button = await visible(selector);
    button.focus();
    button.click();
  }
  if (openAfter) {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!find('aside[aria-label="项目导航"]')) find(`button[aria-label="${openAfter}"]`)?.click();
  }
  if (closeOnly) {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return;
  }
  const target = await visible(ready);
  if (scroll) target.scrollIntoView({ block: "center", behavior: "instant" });
  await document.fonts.ready;
  await Promise.all([...document.images].map((img) => img.decode()));
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (
    document.documentElement.classList.contains("dark") ||
    getComputedStyle(document.documentElement).colorScheme !== "dark" ||
    document.querySelector('[aria-label*="切换为深色"],[aria-label*="切换为浅色"]')
  )
    throw new Error("固定外观随系统配色变化：" + preference);
}
