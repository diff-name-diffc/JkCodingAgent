# JKCodingAgent — AGENTS.md

桌面智能体应用：会话与多轮工具循环完全由外部 `tnbs-agent` 内核子进程执行（本地 gRPC 控制与事件流）；桌面宿主（Tauri 2）通过进程内 HTTP MCP 服务向内核暴露 SSH / 交互终端 / 日志快照 / 多媒体 / 浏览器打开等业务工具，并提供文件浏览器、Git、Python 代码块运行器、Excalidraw 架构画板与 SSH 终端。前端技术栈：React 19 + TS + Vite · Tailwind v4 CSS-first + shadcn 风格 · Zustand + React Query · xterm.js · Shiki。宿主 Rust 栈：Tauri 2 · tonic/prost（内核 gRPC）· rmcp（业务工具 MCP 服务）· rusqlite（r2d2 连接池）。

自研 Agent（rig 工具循环、工作流 DAG、子智能体表、自研会话/消息/工具台账表、ACP 节点执行器）已全部下线移除，不要重新引入或恢复旧表与旧事件。

## 命令

```bash
pnpm dev              # Vite（端口 1420）
pnpm typecheck        # tsc 全量（与 build 解耦，CI 单独跑）
pnpm build / lint / test
pnpm test:sidecar     # 浏览器 Python sidecar 单元 + JSONL + 真实 Chrome 集成测试（需 uv 与本机 Chrome）
pnpm format           # Prettier 写入（含 src/、scripts/*.mjs 和项目设计 Skill 脚本）
pnpm contract:check   # Tauri 命令契约（后端 invoke_handler! 注册 ↔ 前端生产代码 AST 字面量 invoke 调用）
pnpm styles:check     # scripts/check-styles.mjs：自定义 CSS 类、自定义属性与 Design Token 刻度 fail-closed 检查（基线恒 0）
pnpm design:visual    # 自动启动本地 Vite 和隔离 Chrome，按场景生成 PNG、index.html 与 report.json
pnpm design:visual --preview   # pnpm build 后检查生产产物，CI 同步执行
pnpm kernel:sync      # scripts/sync-kernel.sh：从内核仓库构建 release 并同步到 src-tauri/resources/kernel/
pnpm tauri dev / tauri build   # 桌面应用（bundle 只出 .app，打包内置 tnbs-agent 与 parent-death-supervisor）
pnpm app:install      # install-app.sh：同步内核 → 构建 → 退旧应用 → 覆盖安装 /Applications 并启动（--skip-kernel-pull 等参数见脚本）
```

CI 统一门禁见 `.github/workflows/checks.yml`（含 `test:sidecar`、`contract:check`、`styles:check`、前端与 Rust fmt/clippy/test/build）；仓库不再保留无法获取外部内核仓库源码的 CI 发布工作流，`pnpm tauri build` 前须先 `pnpm kernel:sync`。

Rust 改后需重启 `tauri dev`。Vitest 用例放被测模块旁 `*.test.ts(x)`（优先纯函数）。内核二进制查找顺序见 `src-tauri/src/kernel/process.rs`：环境变量 `JK_TNBS_KERNEL_BIN` → bundle `resource_dir/kernel/tnbs-agent` → `src-tauri/resources/kernel/tnbs-agent` → 本地内核仓库 release 兜底路径。内核 proto 改动后修改 `src-tauri/proto/tnbs/agent/v1/agent.proto`，由 `src-tauri/build.rs`（`protox` + `tonic-prost-build`）编译生成 gRPC client（不生成 server，宿主不作为 gRPC server）。

## 代码索引

### 内核宿主与 gRPC（`src-tauri/src/kernel/`）

- `mod.rs` — `KernelManager`（进程管理器、复用 gRPC channel 的客户端工厂、内置业务工具 HTTP MCP host）；启动时生成/复用 `kernel.instance_id` 并在 setup 后台预拉起 `tnbs-agent serve`，`RunEvent::Exit` 时 `process().stop()`；内核数据目录 `~/.jkcodingagent/kernel-data`。
- `process.rs` — `tnbs-agent serve --data-root ... --listen 127.0.0.1:<port> --owner-pid ...` 子进程生命周期、空闲端口、`GetServerInfo` 探活与 supervisor 同目录约定。
- `proto.rs` / `build.rs` — `tnbs.agent.v1` 生成代码入口（`tonic::include_proto!`）。
- `client.rs` — 64 MiB 解码 gRPC channel；注入 `x-tnbs-app-id`（`jkcodingagent.desktop`）/ `x-tnbs-instance-id` / `x-tnbs-project-id`；模型 RPC（`SubmitTurn` / `ContinueTurn` / `CompactThread`）另注入四元组追踪头、`authorization`（纯 API key，不带 `Bearer ` 前缀）与 `x-tnbs-gateway-url`；`ModelRouteAuth` 构造与 token id 清洗。
- `turn_config.rs` — 每回合参数拼装：`prepare_thread_cwd`（chat / project / architecture 初始目录与分类/类型）、`build_turn_config`（模型槽位与 `modelLibraryId` 选择、`ToolSurfacePolicy` 业务工具面、用户外部 MCP `Global ∪ Project mcp.json` 合并、MCP 服务器名清洗与 `mcp__` 工具白名单、`mcp_meta` 透传 `session_root`（`plain-chat-browser/<thread_id>`）与 `extra_allowed_dirs`（当前 `thread_cwd`）、`skills` 路径、分类 `system_prompt` 与会话临时目录说明叠加 `extra_prompt`；业务 MCP 过滤直接由 `ToolSurfacePolicy::to_mcp_filter(&catalog)` 计算，不为此构造 `ToolDispatcher`）。内置业务 MCP 名为 `jk-tools`；架构会话不挂业务工具面，普通/项目会话未勾选业务工具时回落默认全量业务工具集（`enabled_tools` 为空在内核 proto 中表示不限制白名单，故全禁用走不挂载而非空数组）。
- `types.rs` / `event_mapper.rs` — 与内核协议对应的 camelCase 前端 DTO 与 proto → 前端事件/详情映射；`KernelStreamPacket` = `Event(KernelThreadEvent)` | `End` | `StreamError`。
- `commands.rs` / `commands_stream.rs` — `kernel_*` Tauri 命令（线程 CRUD/搜索/绑定、模型与 MCP 检查、上下文报告、附件读取、取消/steer/pending input/user-input 解决），以及流式命令 `kernel_submit_turn` / `kernel_continue_turn` / `kernel_compact_thread` / `kernel_watch_thread` / `kernel_check_mcp_servers`（经 `Channel<KernelStreamPacket>` 推流，线程列表变化另发 `kernel-thread-updated` / `kernel-threads-changed` Tauri 事件）。
- 命令注册集中在 `app/mod.rs` 的 `invoke_handler!`。在用 Tauri 事件：`kernel-thread-updated`、`kernel-threads-changed`、`python-run-event`、PTY/浏览器帧与状态事件。

### 业务工具面（宿主暴露给内核）

- `agent/tools_core/` — 5 个业务分组（`ToolGroup`）：`Ssh`(9) / `SshTerm`(6) / `LogSnapshot`(6) / `Media`(3) / `Browser`(1)，共 25 个工具（`business_tool_catalog()` 与 `ToolDispatcher::all_specs()` 为目录权威）。
  - 本地 shell、代码执行、本地文件读写由内核原生提供，**不得**再经业务 MCP 重复暴露（`tools_core/tests.rs` 有守护断言）。
  - `dispatcher.rs` — `ToolDispatcher` 统一注册与调度；`hooks.rs` — Hook 链（`AllowlistHook` → `PathSandboxHook` → `AuditLogHook`），`before_call` 只有 `Continue` / `Deny`，自定义 Hook 在 `ToolDispatcher` 上经 `register_hook` 注册。
  - `surface.rs` — `ToolSurfacePolicy`（`enabled_groups` + `explicit_tools` + `disabled_tools`，禁用优先；仅设 `explicit_tools` 时最小权限放行）与 `to_mcp_filter(&catalog)`（与运行期 `AllowlistHook::allows` 同源）。
  - `tool_policy.rs` — 图片工具超时区间与 `effective_timeout_secs`（`generate_image` / `edit_image` / `fetch_image`；`timeout_secs` 声明参数只在这三个工具的 schema 与 handler 中出现）；用户默认超时存 `AhaSettingsV2.tool_timeouts`（`ToolTimeoutSettings` 归一化剥离越界值）。
- `mcp_tools_server/` — 宿主进程内 HTTP MCP 服务（`BusinessToolsMcpServer` 实现 `rmcp::ServerHandler` + `BusinessMcpHttpHost` 绑定 `127.0.0.1` 随机端口 `/mcp`）。无状态模式（`legacy_session_mode=false`、`json_response=true`），避免 5 分钟空闲会话回收导致内核后续调用 404。每次 `call_tool` 经 `resolve_call_deps` 从 `params._meta.tnbs`（`thread_id` 与 `extensions.workspace_id` / `session_root` / `extra_allowed_dirs` / `jk_turn_id`）校验回合有效期、工具白名单与线程目录绑定，派生 `BusinessToolDeps`。图片结果通过 MCP `ContentBlock::image` 返回内核。
- `mcp/` — 外部 MCP 配置与状态注册表（`Global` = SQLite `mcp_servers`；`Project` = 全局 ∪ `<project>/.jkcodingagent/mcp.json` 同名覆盖；项目写命令先经 `validate_project_workspace` 校验路径）。`McpRegistry` 只负责配置合并、状态探活（`mcp_status`）与缓存失效；**外部 MCP 的连接与工具调用由内核自行完成**（经 `turn_config.rs` 注入 `SubmitTurn.mcp_servers`，上限 32 个），宿主不代调外部 MCP 工具。前端勾选的白名单名来自 `McpToolStatus.exposedName`（`mcp__<sanitize_tool_name(server)>__<tool>`，`sanitize_tool_name` 在 `mcp/registry/resolve.rs`，`turn_config.rs` 提取白名单必须用同一函数清洗服务器名）。
- `ssh_term_*` 屏幕提示词词表与交互检测在 `ssh_tool/`（`prompt_rules.rs` / `prompt_detect.rs` / `exec_drain.rs`）。

### 宿主其余模块（`src-tauri/src/`）

- `lib.rs` — 只 `pub use app::run`，其余模块私有，便于编译器 `dead_code` 直接暴露不可达内部项；不要为了单测把生产函数提升为 `pub`。
- `agent/state/mod.rs` — `DispatcherState`（`.manage()` 应用级聚合状态：DB、`McpRegistry`、SSH 管理器、`LogSnapshotManager`、`TermSessionRegistry`、`DispatcherAgentConfig`）。
- `agent/config.rs` — `~/.jkcodingagent` 路径解析与 `skills` 目录创建、`DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT`（`include_str!` 读取 `config/default-chat-system-prompt.txt`；前端 `use-aha-settings.ts` 的 `DEFAULT_CHAT_CATEGORY_SYSTEM_PROMPT` 以 `?raw` 导入同一文件，单一来源无需镜像测试）。
- `agent/llm_client.rs` — 轻量 OpenAI 兼容单轮 HTTP 客户端与用途槽位解析（`resolve_purpose_specs`），只供宿主辅助能力：Git 提交信息生成、模型列表拉取/连通性测试、Python 运行结果教学解释；模型对话循环不经过它。
- `agent/db/` — SQLite `~/.jkcodingagent/jkbot.sqlite3`（`schema.rs` 当前 `SCHEMA_VERSION = 21`）。基线表：`dispatcher_settings`（整对象 JSON `id='default'`）、`kernel_threads`（桌面侧分类/项目/自定义标题/cwd 绑定，非内核消息历史）、`chat_categories` + `chat_category_agent_configs`（工具白名单、提示词、Python 运行可用的共享目录 `project_directories_json`）、`chat_images`、`python_code_runs`、`projects`、`mcp_servers`、`app_config`，以及 `ssh_tool/db.rs` 的 SSH 表与各领域 `ensure_*_tx`。`kernel_threads.rs` 另管 `kernel.instance_id` 生成。
- `agent/chat_workspace.rs` / `chat_directories.rs` / `commands/chat_workspace_commands.rs` — 会话临时目录 `plain-chat-browser/<session_id>`（上传附件、日志快照、Python 会话根与 `session_root`）、分类目录配置校验与 `chat_workspace_overview`；`project_directories` 主要供 Python 聊天运行工作目录使用。`turn_config.rs` 的聊天线程 cwd 固定为分类工作目录 `chat-workspaces/<cat>`（项目线程用校验后的项目路径，架构线程用 `architecture-workspaces/<uuid>`）。
- `agent/log_snapshot/` — 日志快照代次目录（存于 `{会话目录}/log-snapshots/{snapshot_id}/`，`current.json` 原子指向当前代次，`generations/<gen>/` 原文+清单+独立 FTS5 `index.sqlite3`）、元数据指纹/证据（`update.json` 指标、来源 `sourceChanged` 与 warnings）、搜索与分页精读。`LogSnapshotManager` 应用级共享。
- `python_runner.rs` + `python_runner/` — 前端代码块触发的 Python 运行（命令 `python_runner_start` / `stop` / `list_results` / `clear_result` + `python-run-event` 事件）：uv venv、流式 stdout/stderr、超时/停止、基于项目摘要槽位模型的运行结果教学解释；文件清理与目录写租约（`shared/resources.rs` 互斥仲裁）。
- `browser.rs` + `browser/` — Python browser-use sidecar（`resources/browser-sidecar/driver.py`，纯手动浏览，无探索 Agent / LLM 调用；`browser-use` 版本唯一来源为同目录 `requirements.txt`，已列入 bundle resources，Rust `uv --with-requirements`、测试脚本与 `bootstrap.py` 自检共用）宿主与 `browser_open_url` 打开能力；内置面板经 `browser_*` 命令驱动。会话执行权互斥串行化手动操作（`Session::enter` / `stop`），预览只按 `sessionId + observerId` 租约采集普通浏览画面（无 `runId`/`toolCallId`/`automating` 状态）。
- `ssh_tool/` — SSH 执行、连接池、TOFU、执行审计、备忘录 `~/.jkcodingagent/ssh-memos/`、交互终端（`term/`：tmux/avt 屏幕模型）与目录同步（`sync/`）。
- `workspace/fs.rs` / `rope.rs`（文件读写列举与 `copy_fs_entry`、大文件 rope 分页；`read_file_content` ≤ 2 MB 在 Rust 强制）、`task_runtime/pty.rs`（终端 PTY，事件 `shell-output`）、`scm/git/`、`architecture_canvas.rs`（画板文件 `~/.jkcodingagent/architecture-canvases/`，白名单 id 防穿越）、`mcp/`、`platform/`（应用设置、`clipboard_files` NSPasteboard 文件剪贴板）。

### 数据与持久化

- 模型配置唯一权威 `dispatcher_settings.model_library`：用途槽位存 `libraryId` 引用、落库剥离凭据与容量、读取回填；`maxTokens` 未配 → 请求省略 `max_tokens`，`contextWindow` 未配 → `turn_config` 省略 `context_window_tokens` 由内核用默认窗口。
- 图片：`save_chat_image`（前端粘贴/上传图片与画布截图）与业务图片工具统一走 `chat_images::save_image`，写 `chat_images` 索引表与磁盘文件，前端用 `chat-image://{image_id}` 自定义 URI scheme（`handle_chat_image_scheme`）展示；非图片回形针附件经 `chat_upload_file` 写入会话目录（写租约 + 重名递增后缀 + 32 MB 上限）。
- 资源清理：`kernel_delete_thread` 删除内核线程并清理绑定行、交互终端与日志快照等关联资源，`project_delete` 逐个通知内核删除项目线程并清理关联 DB 行与内存状态；`project_delete` 只清理项目内 `.jkcodingagent/browser-profile` 与 `local_env`，保留可提交的 `config.toml` 与 `mcp.json`。普通聊天清理绝不回收分类绑定的共享工程目录。

### 前端 `src/`

- `App.tsx` — 挂 `WindowToolbar`（顶部拖拽栏与主题切换）/ `AppRail` / WelcomePage / ProjectPage，并作为全局设置弹窗 `AppSettingsDialog` 宿主（经 `stores/ui-store.ts` 的 `openAppSettings({ tab, providersCategory })` 打开并支持页内跳转标签）与命令面板入口；全局主题同步与项目/线程缓存清理。主题权威 = 后端 `dispatcher_settings` JSON 中的 `theme`（`lib/theme.ts`）。
- `kernel/`（前端内核会话状态层）：
  - `thread-store.ts` — Zustand store + `kernel_*` invoke 封装与 `Channel<KernelStreamPacket>` 流订阅（`openKernelThread` / `submitKernelTurn` / `continueKernelTurn` / `compactKernelThread` / `cancelKernelTurn` / `steerKernelTurn` / `cancelKernelPendingInput` / `resolveKernelUserInput` 等）。
  - `chat-types.ts` / `chat-reducer.ts` / `step-projection.ts` / `chat-load.ts` — 线程视图模型、事件 reducer、步骤投影与历史加载。
- `types/` — 契约类型子模块（`infrastructure` / `chat` / `kernel` 由 `types.ts` 统一再导出，`architecture` 按领域路径直接引用）；改结构先同步 Rust 序列化结构与前端 TS（新字段漏改 TS 会被静默丢弃）。
- `components/`：
  - `chat-page-v2.tsx` + `chat-page-v2/`（项目会话工作台与控制器 `useChatSessionController` 等；会话数据走 `hooks/use-session-queries.ts` 查询内核线程并监听 `kernel-thread-updated` / `kernel-threads-changed`）与 `chat/chat-shell.tsx`（普通聊天外壳，内嵌 `KernelMessageList`）。
  - `kernel-chat/` — 内核消息流组件（`KernelMessageList`、`KernelDraftMessage`、`KernelProcessGroup`、`KernelToolGroup`、`KernelSubagentCard`（内核原生 subagent 块）、`KernelUserInputCard`）。
  - `chat/` — 输入框 `prompt-input`、Markdown 渲染 `markdown-renderer`（全应用单一 Streamdown 管线，非聊天的文件预览/Python 解释经 `markdown/MarkdownRenderer.tsx` 懒加载复用）、模型选择器、分类选择等共享聊天部件。
  - `SessionPanel` / `layout/sidebar`（项目/普通聊天会话列表与分类分组）、`project/`（文件/diff/浏览器统一主区标签 `main-tabs.ts` + `hooks/useProjectPanels.ts`、工作台布局与空间预算 `workspace-budget.ts`）、`file-explorer/` + `file-viewer/`、`GitChanges` / `GitHistory`、`ShellTerminalPanel`、`BrowserPanel`（`browser-preview-channel.ts` 按会话共享帧订阅，`useBrowserPreview` 只服务当前会话面板）、`shell/`。
  - `architecture/` — Excalidraw 画布（`ArchitectureView`、画板文件 `canvas-files.ts` / `use-canvas-document.ts`、快照 `canvas-snapshot.ts`、截图导出 `canvas-export.ts`）+ 架构助手聊天面板（`architecture/chat/`，`kind: "architecture"` 内核线程）。
  - `chat-files/` — 分类目录与会话临时目录浏览面板（纯逻辑 `chat-files-model.ts`，状态 `stores/chat-files-store.ts`）。
  - `settings/` — 设置中心：`use-aha-settings.ts`（模块级单例 + debounce 自动保存 `aha_save_settings_v2` 与分类配置）、`providers/`（模型库与模型用途槽位读写 `provider-registry.ts`）、`tools/`（图片工具超时 `tool-timeouts` 与业务工具/分类工具/MCP 勾选 `ToolsTab`）、`mcp/`、`ssh/`；通知走 `components/Toast.tsx` 命令式 API。

## 行为约束

### 格式化 / TS / 状态 / UI

- 提交前必格式化：Rust `cargo fmt`（`src-tauri/`）；前端与脚本 `pnpm format`（覆盖 `src/` 与 `scripts/*.mjs`）。CI 另有 `cargo clippy --all-targets -- -D warnings`（必须零警告通过）与 `cargo fmt --check`。
- TS 严格模式，避免 `any`，扩展 `types/`；Tauri 命令 `invoke<ReturnType>()`，参数名与 Rust camelCase 转换一致。
- 全局 UI = Zustand、异步服务端状态 = React Query（`lib/query-client.ts`），不引入第二套状态库。
- UI 原语用 Radix / `components/ui/`（`button`、`input`、`textarea`、`select`、`tabs`、`tooltip`、`dropdown-menu`、`dialog`、`sheet`、`badge`、`empty-state`、`switch`；禁止原生 `<select>`/`<dialog>`，`Button` 默认 `type="button"`）；空态统一用 `components/ui/empty-state`；设置页字段用 `settings/FieldLabel`、`Section`；图标 `lucide-react`；图标按钮提供可访问名，关键操作不得只在 hover 时可见，表单提交优先原生 `<form>`（注意 IME `isImeComposing` 顺序）。

### Rust / Tauri

- 路径参数命令必须校验位于工作区或已授权目录内（防目录遍历；项目路径用 `validate_project_workspace`）。
- 重 I/O、进程、网络、Git 一律 `spawn_blocking`，不阻塞主线程。
- 持 `parking_lot::Mutex` 锁期间禁止 I/O；`Mutex` 获取禁止裸 `.unwrap()`。锁内只做内存读改写，事件发送/oneshot 解除放在锁外。
- 用 `tauri::Emitter` 推事件或用 `Channel` 推流，不从命令返回超大数据。
- 本地命令执行策略由 `tnbs-agent` 内核负责。宿主展示内核发起的确认并提交用户答复，不自动代选。远程业务 MCP 工具通过工具白名单、会话归属与参数校验后直接执行，保留 SSH 执行审计。
- 测试临时目录一律 `test_util::TempDirGuard`，禁止裸 `env::temp_dir()` + 手工清理。

### 样式

- 优先级：一律使用 Tailwind 工具类（`cn()` 合并，`components/ui/` 原语封装变体）；业务组件不新增自定义 CSS class。
- 仅保留少量领域/第三方作用域钩子类（均在 `@layer components`，分别为 Markdown 排版 `ai-streamdown`、书版表格 `ai-md-table(-scroll)`、公式复制闪烁 `ai-katex-copied`、细滚动条 `chat-scroll`、Radix 弹层进退场 `ui-dialog-overlay` / `ui-dialog-content` / `ui-sheet-content`）。
- 令牌在 `App.css`（primitive `--p-*` → semantic `--background`/`--primary*`/`--foreground*`/`--border*` 等 → 少量组件令牌，亮/暗成对维护，CSS 不硬编码色值）；Tailwind v4 CSS-first，语义色映射在 `styles/tailwind.css` 的 `@theme inline`（如 `bg-primary`、`text-foreground-secondary`、`border-border-subtle`、`border-control-border`、`bg-bubble`），不用 config js。
- preflight 已禁用；所有规则必须放进 `@layer base/components/utilities`，禁止未分层样式压过工具类（元素级 reset 只能进 `@layer base`）。
- 不新建业务 `.css`、不引入 CSS-in-JS；棋盘格图案或动态几何计算（如分割条宽度表达式）可用 inline `style`，但禁止在 `style={{...}}` 中写硬编码间距/字号/圆角/宽高字面量；动效在 `@media (prefers-reduced-motion: no-preference)` 中开启并保留 `motion-reduce:` 降级。
- **设计体系与强制流程**：唯一设计权威为根目录 `DESIGN.md`（Material 骨架/刻度/canonical layouts + Apple macOS 层级与窗口适配）。新建或修改任何前端页面、面板、弹窗或共享 UI 原语前，**必须先读取 `DESIGN.md` 并调用项目 Skill `jk-frontend-design`**（定义于 `.agents/skills/jk-frontend-design/SKILL.md`）。
- **使用有限刻度**。间距、圆角、字号、行高、宽高、布局基准和层级遵循 `DESIGN.md` 和 `scripts/design-tokens.mjs`。禁止任意值、未登记尺寸、硬编码 CSS 和 JSX 尺寸、拼接类名。Dialog 用 `size`（`sm/md/lg/xl/settings/preview`），Sheet 用 `sm/md/lg`，按钮用 `control-*`，图标用 `icon-*`。需要像素数值的编辑器和工作台通过 `src/lib/design-tokens.ts` 读取 CSS。
- 改动 DOM class 或 CSS 自定义属性后必须跑 `pnpm styles:check`（`scripts/check-styles.mjs`）：两份样式文件（`src/styles/tailwind.css` 与 `src/App.css`）中的所有自定义 class 均不得无引用、不得动态拼接自定义 class、不得引用未定义的 `ai-*` 类，不得留下不可达 CSS 自定义属性，并满足上述 Design Token 规则；检查排除注释与测试文件，基线恒为 0。
- 新增 `@theme inline` 的命名尺寸、层级、行高时必须同步更新 `DESIGN.md` 和 `src/lib/cn.ts` 的 `extendTailwindMerge`。合并行为由 `cn.test.ts` 和 `scripts/design-tokens.test.mjs` 守护。窄屏卡片头部用 `flex-wrap` + `grow basis-* min-w-*`，裸 `flex-1` 的 basis 为 0，无法按内容触发换行。
- **截图自检闭环**。每次页面、布局或共享 UI 改动通过 `pnpm styles:check`、`pnpm typecheck`、`pnpm lint` 后，必须用 `pnpm design:visual` 或真实应用截图覆盖桌面宽屏、窄屏、移动宽度与深浅主题。默认场景没有改动目标时须扩展 Skill 的 `scripts/scenes.mjs` 或实际打开目标补截，含弹窗与展开态。逐张查看对齐、留白、视觉层级和移动端适配，发现问题自动按令牌修正并重新截图复验直到通过。仅 CI 通过不算完成。回复中报告截图路径、检查结果和模拟范围。

### 性能与规模

- 列表行组件 `memo`；高频事件（PTY 输出等）buffer/ref 批处理；长列表（消息流/文件列表）必须虚拟化；Markdown 长内容走延迟渲染（`markdown/use-deferred-content`）；Shiki/Monaco 语言包动态 `import()`；搜索框 ~200ms 防抖。
- PTY 读缓冲 ≥ 32KB；会话历史按内核分页游标加载，禁止一次性拉全量消息进内存。
- 单生产文件 ≤ 500 行（前端建议 ≤ 400）；超限按变化原因拆分，新增功能落在超限文件先拆再扩展（`scripts/` 与生成 proto 不在此限）。

### 存储 schema

- 当前 v21（清理已下线的命令配置，v20 接入 `tnbs-agent` 内核，已 DROP 自研 `dispatcher_sessions` / `dispatcher_messages` / `dispatcher_tool_*` / `workflow_*` / `sub_agents*` / `session_keywords` 等表）。`chat_category_agent_configs.sub_agent_ids_json` 为历史遗留列（默认 `'[]'`），代码已不读写它；SQLite 外键/列变更遵循同样迁移流程。
- schema 变更四件套缺一不可：① 更新基线 DDL（`schema/baseline.rs` 或对应领域 `ensure_*_table_tx`）；② `schema.rs` 的 `SCHEMA_VERSION` +1 且 `init()` 追加 `if current_version < N` 事务迁移块（幂等，前置 `verify_shape` + `VACUUM INTO` 备份）；③ 破坏性 DROP 前先整库快照；④ 同步 Rust struct / TS 契约 / 相关测试。
- **禁止改写历史迁移块**（`migration_v17.rs`–`migration_v21.rs` 与 `v16_prompts.rs` 冻结文案）；新默认提示词改 `config/default-chat-system-prompt.txt`，其他默认值改 `config.rs` 或当前 `schema/categories.rs` 种子。低于 v16 或 user_version=0 且非空库无迁移路径，按启动报错提示用户删库重建。
- 开发阶段重置本地库：可运行 `scripts/reset-dev-data.sh`（`--dry-run` 预览；默认先备份到 `~/.jkcodingagent-backups/` 再重置 SQLite 数据库，`--full` 清整个数据目录，`--purge` 不备份），或退出应用后手动删 `~/.jkcodingagent/jkbot.sqlite3`（连同 `-wal`/`-shm`）。不要删分类共享工程目录。内核自身状态在 `~/.jkcodingagent/kernel-data/`。
