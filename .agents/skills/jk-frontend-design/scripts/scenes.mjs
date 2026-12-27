// 函数在新文档中运行。宿主调用仅返回夹具，不写本地数据，使用产品自身的 React、路由、主题与 CSS。
export function installHost() {
  // 每次导航都在临时 Chrome 配置中重新开始，避免上一尺寸的导航偏好污染下一场景。
  localStorage.clear();
  const theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  const context = { chatModelConfigs: [], summaryModelConfigs: [], allowedTools: [] };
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
    sessionCount: 0,
  }));
  const responses = {
    init_project_config: null,
    save_projects: null,
    git_list_branches: [{ name: "main", current: true, remote: null }],
    get_file_meta: { sizeBytes: 3145728, lineCount: 80000, isText: true },
    rope_open: { lineCount: 80000, charCount: 3145728, byteLen: 3145728 },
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
      path: "/workspace/projects/workspace/" + name,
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
      lastOpenedAt: Date.now() - (i + 1) * 3600000,
    })),
    aha_get_settings_v2: {
      theme,
      chat: context,
      project: context,
      shared: {
        visionModelConfigs: [],
        imageModelConfigs: [],
        imageEditModelConfigs: [],
        asrModelConfigs: [],
        ttsModelConfigs: [],
        embeddingModelConfigs: [],
      },
      modelLibrary: [
        {
          id: "demo",
          category: "text",
          model: "local-chat",
          alias: "开发环境",
          enabled: true,
          url: "http://localhost:8000/v1",
          apiKey: "",
        },
      ],
    },
    aha_get_chat_category_agent_configs: categories.map(({ id, name }) => ({
      categoryId: id,
      categoryName: name,
      allowedTools: [],
      systemPrompt: "",
      projectDirectories: [],
    })),
    chat_list_categories: categories,
    kernel_list_threads: { threads: [], nextPageToken: "", archived: null },
    mcp_status: {
      scope: "global",
      aggregate: "not_configured",
      servers: [],
      serverCount: 0,
      enabledServerCount: 0,
      healthyServerCount: 0,
      checkedAt: Date.now(),
    },
    kernel_status: {
      running: true,
      pid: 4200,
      endpoint: "http://127.0.0.1:40001",
      mcpHttpUrl: "http://127.0.0.1:40002/mcp",
      serverInfo: { protocolVersion: "v1", serverVersion: "0.2.1" },
    },
  };
  let callback = 0;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => ++callback,
    unregisterCallback() {},
    async invoke(command, args) {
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
      if (command === "kernel_list_threads" && args.kind === "project") {
        const timestamp = new Date().toISOString();
        return {
          threads: [
            {
              threadId: "sample",
              projectId: args.projectId,
              kind: "project",
              title: "项目结构梳理",
              customTitle: null,
              categoryId: "",
              cwd: "/workspace/projects/workspace",
              running: false,
              createdAt: timestamp,
              updatedAt: timestamp,
            },
          ],
          nextPageToken: "",
          archived: false,
        };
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
  chat: { label: "聊天分类", ready: 'main [aria-busy="false"] ul button' },
  drawer: {
    label: "会话抽屉",
    narrow: true,
    click: 'button[aria-label="展开侧边栏"]',
    ready: 'aside input[aria-label="搜索会话"]',
    close: 'button[aria-label="收起侧边栏"]',
  },
  projects: {
    label: "项目列表",
    click: 'button[aria-label="项目"]',
    ready: 'main [aria-label^="删除项目 "]',
  },
  workbench: {
    label: "会话工作台",
    click: 'main button[title="/workspace/projects/workspace"]',
    ready: "#root:has(footer) textarea[data-prompt-input]",
  },
  files: {
    label: "项目文件",
    openNav: true,
    click: '[aria-label="项目导航内容"] [id$="-files"]',
    ready: '[role="treeitem"]',
  },
  log: {
    label: "大文件预览",
    click: '[role="treeitem"][data-row-path$="/build.log"]',
    ready: '[data-line="4"]',
  },
  settings: {
    label: "通用设置",
    click: 'button[aria-label="设置"]',
    ready: '[role="dialog"] [aria-labelledby="kernel-status-title"] dl',
  },
  purposes: {
    label: "模型用途",
    click: '[aria-label="设置分类"] [aria-label="模型用途"]',
    ready: '[aria-label="模型用途分组导航"]',
  },
  providers: {
    label: "模型服务",
    click: '[aria-label="设置分类"] [aria-label="模型服务"]',
    ready: '[role="dialog"] [role="tabpanel"][data-state="active"]',
  },
  expanded: {
    label: "展开模型配置",
    click: '[role="tabpanel"] button[aria-expanded="false"]',
    ready: '[aria-label="API 地址（URL）"]',
    scroll: true,
  },
};

export async function showScene({ click, ready, theme, openNav, scroll }) {
  async function visible(selector) {
    const deadline = performance.now() + 15000;
    do {
      const el = document.querySelector(selector);
      if (el?.getClientRects().length && el.checkVisibility()) return el;
      if (document.querySelector("vite-error-overlay")) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    } while (performance.now() < deadline);
    throw new Error("未渲染 " + selector + "，页面内容：" + document.body.innerText.slice(0, 250));
  }
  if (openNav) document.querySelector('button[aria-label="展开导航"]')?.click();
  if (click) {
    const button = await visible(click);
    button.focus();
    button.click();
  }
  const target = await visible(ready);
  if (scroll) target.scrollIntoView({ block: "center", behavior: "instant" });
  await document.fonts.ready;
  await Promise.all([...document.images].map((img) => img.decode()));
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (document.documentElement.classList.contains("dark") !== (theme === "dark"))
    throw new Error("主题未生效：" + theme);
}
