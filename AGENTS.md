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
- `turn_config.rs`、`turn_config/mcp.rs` 组装模型、路由、分类提示词、临时目录说明、skills、MCP 配置和回合元数据。内置 `jk-tools` 的 `tool_timeout_ms` 取 `tools_core/budget.rs` 的 `BUILTIN_BUSINESS_MCP_TOOL_TIMEOUT_MS`（900s，作为内核侧最后兜底，始终大于宿主调度预算），外部 MCP 为 3600s。`workspace.rs` 核对线程目录与项目 ID，`cleanup.rs` 统一线程和项目的清理流程。
- `types.rs` / `event_mapper.rs` — 与内核协议对应的 camelCase 前端 DTO 与 proto → 前端事件/详情映射；`KernelStreamPacket` = `Event(KernelThreadEvent)` | `End` | `StreamError`。
- `commands.rs` / `commands_stream.rs` — `kernel_*` Tauri 命令（线程 CRUD/搜索/绑定、模型与 MCP 检查、上下文报告、附件读取、取消/steer/pending input/user-input 解决），以及流式命令 `kernel_submit_turn` / `kernel_continue_turn` / `kernel_compact_thread` / `kernel_watch_thread` / `kernel_check_mcp_servers`（经 `Channel<KernelStreamPacket>` 推流，线程列表变化另发 `kernel-thread-updated` / `kernel-threads-changed` Tauri 事件）。
- 命令在 `app/mod.rs` 注册。线程更新和列表变化经 Tauri 事件广播，回合与本地终端各用独立 Channel。

### 业务工具面（`src-tauri/src/`）

- `agent/tools_core/dispatcher.rs` 的 `ToolDispatcher::shared()` 持有唯一业务注册表。`business_tool_catalog()` 从中读取 SSH 9、交互终端 6、日志快照 6、图片 3 和浏览器 1。不得通过业务 MCP 重复提供内核的本地 shell、代码执行与文件读写。
- `surface.rs` 的 `ToolSurfacePolicy::for_selection` 同时约束回合工具列表和实际调用。聊天和项目的空选择默认启用全部业务工具，`@business:none` 显式全关。内核将空的 `enabled_tools` 视为不限制，全关时省略 `jk-tools`。架构会话不挂载业务工具。
- `mcp_tools_server/` 在回环地址提供无状态 HTTP MCP。`call_tool` 把内核取消令牌 `context.ct` 桥接为 watch 取消信号，`resolve_call_deps` 在 `spawn_blocking` 内校验回合、线程、工具和目录绑定并带 20s 超时。`ToolDispatcher::dispatch_with_cancel` 按顺序检查白名单、参数与本地路径再调用处理器，并执行 `tools_core/budget.rs` 的统一单次工具预算与取消宽限（内层 `ssh_exec` 总预算先收口，调度器预算兜底）。诊断事件经有界通道交专用线程非阻塞写入 `~/.jkcodingagent/logs/tool-calls.jsonl`（16 MiB 单文件轮转），只记分组、工具、状态、耗时与预算，不记参数与输出。SSH 执行审计由内核负责，宿主不持久化审计记录。`agent/tool_policy.rs` 定义图片超时范围和默认值，`aha_list_agent_tools` 同步给界面。宿主直连 `parking_lot` 固定 `0.12.5`（`r2d2` 内部 `scheduled-thread-pool` 自带 `0.13`，互不混用）。
- `mcp/` 合并 SQLite 全局注册表与项目 `.jkcodingagent/mcp.json`（同名覆盖）。普通聊天按分类选择 `mcp__<server>__<tool>`，服务器前缀由 `mcp/registry/resolve.rs` 的 `tool_prefix` 生成。项目级按服务启停，开关只写本地 `app_config`（按项目 ID 清理），避免将全局服务凭据复制进仓库。架构会话使用已启用的全局外部服务。每回合最多 32 台，含内置服务。外部连接和调用由内核执行。
- `ssh_tool/` 的 `prompt_rules.rs`、`prompt_detect.rs`、`exec_drain.rs` 负责交互提示检测。已保存的主机指纹变更须经用户确认，重连时核对旧记录与新指纹后才替换。

### 宿主其余模块（`src-tauri/src/`）

- `lib.rs` — 只 `pub use app::run`，其余模块私有，便于编译器 `dead_code` 直接暴露不可达内部项；不要为了单测把生产函数提升为 `pub`。
- `agent/state/mod.rs` — `DispatcherState`（`.manage()` 应用级聚合状态：DB、`McpRegistry`、SSH 管理器、`LogSnapshotManager`、`TermSessionRegistry`、`DispatcherAgentConfig`）。
- `agent/config.rs` — `~/.jkcodingagent` 路径解析与 `skills` 目录创建、`DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT`（`include_str!` 读取 `config/default-chat-system-prompt.txt`；前端 `use-aha-settings.ts` 的 `DEFAULT_CHAT_CATEGORY_SYSTEM_PROMPT` 以 `?raw` 导入同一文件，单一来源无需镜像测试）。
- `agent/llm_client.rs` 只供单轮辅助请求和拉取模型。`agent/db/settings.rs` 统一模型库引用与用途，图片生成、编辑及测试共享 `agent/tools_core/image_api.rs`。
- `agent/db/` — SQLite `~/.jkcodingagent/jkbot.sqlite3`（`schema.rs` 当前 `SCHEMA_VERSION = 22`）。基线表：`dispatcher_settings`（整对象 JSON `id='default'`）、`kernel_threads`（桌面侧分类/项目/自定义标题/cwd 绑定，非内核消息历史）、`chat_categories` + `chat_category_agent_configs`（工具白名单、提示词、Python 运行可用的共享目录 `project_directories_json`）、`chat_images`、`python_code_runs`、`projects`、`mcp_servers`、`app_config`，以及 `ssh_tool/db.rs` 的 SSH 表与各领域 `ensure_*_tx`。`kernel_threads.rs` 另管 `kernel.instance_id` 生成。
- `agent/chat_workspace.rs`、`agent/commands/chat_files.rs` 管理会话专属 `plain-chat-browser/<thread_id>` 和附件。`chat_session_directory` 只查询有效聊天绑定，`chat_upload_file` 在写租约下独占创建。分类的 `projectDirectories` 供 Python 运行，不能作为通用文件授权。普通会话 cwd 在 `chat-workspaces/<cat>`，项目使用登记路径，画板使用 `architecture-workspaces/<uuid>`。
- `agent/log_snapshot/` — 日志快照代次目录（存于 `{会话目录}/log-snapshots/{snapshot_id}/`，`current.json` 原子指向当前代次，`generations/<gen>/` 原文+清单+独立 FTS5 `index.sqlite3`）、元数据指纹/证据（`update.json` 指标、来源 `sourceChanged` 与 warnings）、搜索与分页精读。`LogSnapshotManager` 应用级共享。
- `python_runner.rs` + `python_runner/` — 前端代码块触发的 Python 运行（命令 `python_runner_start` / `stop` / `list_results` / `clear_result` + `python-run-event` 事件）：uv venv、流式 stdout/stderr、超时/停止、基于项目摘要槽位模型的运行结果教学解释；文件清理与目录写租约（`shared/resources.rs` 互斥仲裁）。
- `browser.rs` 与 `browser/` 提供 `browser_open_url` 和手动浏览面板。按线程绑定选择工作区，`browser_action` 串行处理导航和点击，预览按 `sessionId + observerId` 租约采集。Python 依赖、协议与测试见 `src-tauri/resources/browser-sidecar/README.md`。
- `ssh_tool/` — SSH 执行（`exec.rs`）、连接池（`pool.rs`）、TOFU、备忘录 `~/.jkcodingagent/ssh-memos/`、交互终端（`term/`：tmux/avt 屏幕模型）与目录同步（`sync/`）。
- `project/storage.rs` 以系统目录选择器注册项目，已有项目用 ID 打开。`workspace/` 将文件操作限制在登记项目或聊天临时目录下。可编辑文本上限 2 MiB，超过时由 `rope.rs` 分页读取。`platform/clipboard_files.rs` 负责系统剪贴板。
- `shell.rs` 用 `open_shell` 和 `shell_command` 管理 PTY，64 KiB 二进制帧按 xterm 消费进度归还额度。`scm/git/` 在登记仓库执行状态、历史、差异和提交。`architecture_canvas.rs` 按受限 ID 存储画板。

### 数据与持久化

- 模型配置存于 `dispatcher_settings` JSON：`model_providers`（服务商名称/url/apiKey/启停，唯一凭据源）+ `model_library`（模型条目：`provider_id` 指向服务商，自有 `model`/分类/别名/启停/容量）。用途槽位存模型条目 `libraryId` 引用、落库剥离凭据与容量、读取时从服务商+条目回填；条目或服务商停用则解析为空。旧版条目自带 url/apiKey 会在 `normalize` 迁移并按相同 url+apiKey 合并服务商。`maxTokens` 未配 → 请求省略 `max_tokens`，`contextWindow` 未配 → `turn_config` 省略 `context_window_tokens` 由内核用默认窗口。
- 图片：`save_chat_image`（前端粘贴/上传图片与画布截图）与业务图片工具统一走 `chat_images::save_image`，写 `chat_images` 索引表与磁盘文件，前端用 `chat-image://{image_id}` 自定义 URI scheme（`handle_chat_image_scheme`）展示；非图片回形针附件经 `chat_upload_file` 写入会话目录（写租约 + 重名递增后缀 + 32 MB 上限）。
- 资源清理：`kernel_delete_thread` 删除内核线程并清理绑定行、交互终端与日志快照等关联资源，`project_delete` 逐个通知内核删除项目线程并清理关联 DB 行与内存状态；`project_delete` 只清理项目内 `.jkcodingagent/browser-profile` 与 `local_env`，保留可提交的 `config.toml` 与 `mcp.json`。普通聊天清理绝不回收分类绑定的共享工程目录。

### 前端 `src/`

- `App.tsx` 与 `components/shell/navigation.ts` 管理聊天、项目列表、已打开的项目和画板。`WindowToolbar` 提供拖拽区和命令入口，`AppRail` 是唯一全局导航。`stores/ui-store.ts` 控制设置页、命令面板和会话文件弹窗。
- `kernel/thread-store.ts` 负责内核命令与 Channel 订阅，`chat-reducer.ts`、`step-projection.ts` 和 `chat-load.ts` 归并事件、步骤和分页历史。`types/` 与 Rust 序列化契约同步。`hooks/use-session-queries.ts` 统一分页、搜索和列表事件。
- `components/HomeChatPage.tsx` 和 `ProjectPage.tsx` 复用 `chat/Conversation.tsx`、`kernel-chat/KernelMessageList.tsx` 和 `layout/SessionRows.tsx`。架构助手与两类会话共用 `chat/MessageComposer.tsx` 及模型选择器。`SessionFilesDialog.tsx` 与项目共用文件树和查看器。Markdown 统一由 Streamdown 渲染。
- `components/project/ProjectWorkbench.tsx` 根据 `workspace-budget.ts` 布局。`hooks/use-editor-tabs.ts` 管理文件、Git 差异和浏览器标签。`components/shell/terminal-connection.ts` 负责本地终端通道。`components/architecture/` 管理画板快照、截图和助手对话。
- `components/AppSettingsDialog.tsx` 包含模型、工具、SSH、MCP 和内核。`settings/use-aha-settings.ts` 共享设置快照，`settings/providers/model-library.ts` 定义四类模型、六项用途。`hooks/use-tool-catalog.ts` 和 `use-mcp-status.ts` 提供工具目录与连接状态。设置、画板和文件编辑共用 `lib/auto-save-queue.ts` 的串行保存队列。

## 行为约束

### 内核仓库只读边界

- 内核仓库（默认 `/Users/jk/work/rust/agent_core_cli/rust-intro`，或环境变量 `KERNEL_REPO_DIR`）是公共项目，不是本项目专用仓库。对它**只允许只读探索**（读取文件、Grep/Glob、`git log`/`git status`/`git diff` 等只读查询）。
- **禁止修改内核仓库的任何文件**（源码、proto、配置、测试、脚本等），禁止执行任何改变其工作树或写入构建产物的操作（包括 `git checkout` / `git switch` / `git pull` / `git reset`、在内核目录内运行 `cargo build` / `cargo test` 等），也不为适配本项目去改动内核仓库。
- 桌面端只能在本仓库内适配内核现有 gRPC 协议与 `capabilities`；需要内核新增能力时向用户说明，不代改内核。`scripts/sync-kernel.sh` / `pnpm kernel:sync`（含 `--skip-pull`）会在内核仓库内执行 checkout/pull 和 release 构建，**未经用户明确授权不得运行**。

### 格式化 / TS / 状态 / UI

- 提交前必格式化：Rust `cargo fmt`（`src-tauri/`）；前端与脚本 `pnpm format`（覆盖 `src/` 与 `scripts/*.mjs`）。CI 另有 `cargo clippy --all-targets -- -D warnings`（必须零警告通过）与 `cargo fmt --check`。
- TS 严格模式，避免 `any`，扩展 `types/`；Tauri 命令 `invoke<ReturnType>()`，参数名与 Rust camelCase 转换一致。
- 全局 UI = Zustand、异步服务端状态 = React Query（`lib/query-client.ts`），不引入第二套状态库。
- UI 原语用 Radix / `components/ui/`（`button`、`input`、`textarea`、`select`、`tabs`、`tooltip`、`dropdown-menu`、`dialog`、`sheet`、`badge`、`empty-state`、`switch`；禁止原生 `<select>`/`<dialog>`，`Button` 默认 `type="button"`）；空态统一用 `components/ui/empty-state`；设置页字段用 `settings/FieldLabel`、`Section`；图标 `lucide-react`；图标按钮提供可访问名，关键操作不得只在 hover 时可见，表单提交优先原生 `<form>`（注意 IME `isImeComposing` 顺序）。

### Rust / Tauri

- 路径参数命令必须校验位于工作区或已授权目录内（防目录遍历；项目路径用 `validate_project_workspace`）。
- 重 I/O、进程、网络、Git 一律 `spawn_blocking`，不阻塞主线程。
- 持 `parking_lot::Mutex` 锁期间禁止 I/O；`Mutex` 获取禁止裸 `.unwrap()`。锁内只做内存读改写，事件发送/oneshot 解除放在锁外。SSH 连接池 `SshSessionManager` 用 `tokio::sync::Mutex`（带获取超时、锁外 drop 连接、per-key 门闩单飞建连、`epoch` 防陈旧连接回池、节流 `try_lock` 空闲回收，实现位于 `ssh_tool/pool.rs`），禁止改回在 async worker 上同步阻塞的锁。
- 用 `tauri::Emitter` 推事件或用 `Channel` 推流，不从命令返回超大数据。
- 本地命令执行策略由 `tnbs-agent` 内核负责。宿主默认展示内核发起的确认并提交用户答复，不自动代选；仅当用户显式开启会话输入框的「免审」开关（`src/kernel/auto-approve.ts`，内存态按会话隔离、重启重置）时，自动对 `kind=approval` 请求提交允许执行选项（`option_2`），开启瞬间与对账恢复也会放行存量待审批项。远程业务 MCP 工具通过工具白名单、会话归属与参数校验后直接执行。
- 测试临时目录一律 `test_util::TempDirGuard`，禁止裸 `env::temp_dir()` + 手工清理。

### 样式

- 优先级：一律使用 Tailwind 工具类（`cn()` 合并，`components/ui/` 原语封装变体）；业务组件不新增自定义 CSS class。
- 仅保留少量领域/第三方作用域钩子类（均在 `@layer components`，分别为 Markdown 排版 `ai-streamdown`、书版表格 `ai-md-table(-scroll)`、公式复制闪烁 `ai-katex-copied`、细滚动条 `chat-scroll`、Radix 弹层进退场 `ui-dialog-overlay` / `ui-dialog-content` / `ui-sheet-content`）。
- 令牌在 `App.css`（primitive `--p-*` → semantic `--background`/`--primary*`/`--foreground*`/`--border*` 等 → 少量组件令牌，固定单套配色，CSS 不硬编码色值）；Tailwind v4 CSS-first，语义色映射在 `styles/tailwind.css` 的 `@theme inline`（如 `bg-primary`、`text-foreground-secondary`、`border-border-subtle`、`border-control-border`、`bg-bubble`），不用 config js。
- preflight 已禁用；所有规则必须放进 `@layer base/components/utilities`，禁止未分层样式压过工具类（元素级 reset 只能进 `@layer base`）。
- 不新建业务 `.css`、不引入 CSS-in-JS；棋盘格图案或动态几何计算（如分割条宽度表达式）可用 inline `style`，但禁止在 `style={{...}}` 中写硬编码间距/字号/圆角/宽高字面量；动效在 `@media (prefers-reduced-motion: no-preference)` 中开启并保留 `motion-reduce:` 降级。
- **设计体系与强制流程**：唯一设计权威为根目录 `DESIGN.md`（Material 骨架/刻度/canonical layouts + Apple macOS 层级与窗口适配）。新建或修改任何前端页面、面板、弹窗或共享 UI 原语前，**必须先读取 `DESIGN.md` 并调用项目 Skill `jk-frontend-design`**（定义于 `.agents/skills/jk-frontend-design/SKILL.md`）。
- **使用有限刻度**。间距、圆角、字号、行高、宽高、布局基准和层级遵循 `DESIGN.md` 和 `scripts/design-tokens.mjs`。禁止任意值、未登记尺寸、硬编码 CSS 和 JSX 尺寸、拼接类名。Dialog 用 `size`（`sm/md/lg/xl/settings/preview`），Sheet 用 `sm/md/lg`，按钮用 `control-*`，图标用 `icon-*`。需要像素数值的编辑器和工作台通过 `src/lib/design-tokens.ts` 读取 CSS。
- 改动 DOM class 或 CSS 自定义属性后必须跑 `pnpm styles:check`（`scripts/check-styles.mjs`）：两份样式文件（`src/styles/tailwind.css` 与 `src/App.css`）中的所有自定义 class 均不得无引用、不得动态拼接自定义 class、不得引用未定义的 `ai-*` 类，不得留下不可达 CSS 自定义属性，并满足上述 Design Token 规则；检查排除注释与测试文件，基线恒为 0。
- 新增 `@theme inline` 的命名尺寸、层级、行高时必须同步更新 `DESIGN.md` 和 `src/lib/cn.ts` 的 `extendTailwindMerge`。合并行为由 `cn.test.ts` 和 `scripts/design-tokens.test.mjs` 守护。窄屏卡片头部用 `flex-wrap` + `grow basis-* min-w-*`，裸 `flex-1` 的 basis 为 0，无法按内容触发换行。
- **截图自检闭环**。每次页面、布局或共享 UI 改动通过 `pnpm styles:check`、`pnpm typecheck`、`pnpm lint` 后，必须用 `pnpm design:visual` 或真实应用截图覆盖桌面宽屏、窄屏、移动宽度与系统深浅偏好下的同一套固定外观。默认场景没有改动目标时须扩展 Skill 的 `scripts/scenes.mjs` 或实际打开目标补截，含弹窗与展开态。逐张查看对齐、留白、视觉层级和移动端适配，发现问题自动按令牌修正并重新截图复验直到通过。仅 CI 通过不算完成。回复中报告截图路径、检查结果和模拟范围。

### 性能与规模

- 列表行组件 `memo`；高频事件（PTY 输出等）buffer/ref 批处理；长列表（消息流/文件列表）必须虚拟化；Markdown 长内容走延迟渲染（`markdown/use-deferred-content`）；Shiki/Monaco 语言包动态 `import()`；搜索框 ~200ms 防抖。
- PTY 读缓冲 ≥ 32KB；会话历史按内核分页游标加载，禁止一次性拉全量消息进内存。
- 单生产文件 ≤ 500 行（前端建议 ≤ 400）；超限按变化原因拆分，新增功能落在超限文件先拆再扩展（`scripts/` 与生成 proto 不在此限）。

### 存储 schema

- 当前 v22（DROP 宿主自带 SSH 审计表 `ssh_audit_log` 并清理旧审计数据，审计职责移交内核；v21 清理已下线的命令配置，v20 接入 `tnbs-agent` 内核，已 DROP 自研 `dispatcher_sessions` / `dispatcher_messages` / `dispatcher_tool_*` / `workflow_*` / `sub_agents*` / `session_keywords` 等表）。`chat_category_agent_configs.sub_agent_ids_json` 为历史遗留列（默认 `'[]'`），代码已不读写它；SQLite 外键/列变更遵循同样迁移流程。
- schema 变更四件套缺一不可：① 更新基线 DDL（`schema/baseline.rs` 或对应领域 `ensure_*_table_tx`）；② `schema.rs` 的 `SCHEMA_VERSION` +1 且 `init()` 追加 `if current_version < N` 事务迁移块（幂等，前置 `verify_shape` + `VACUUM INTO` 备份）；③ 破坏性 DROP 前先整库快照；④ 同步 Rust struct / TS 契约 / 相关测试。
- **禁止改写历史迁移块**（`migration_v17.rs`–`migration_v21.rs` 与 `v16_prompts.rs` 冻结文案）；新默认提示词改 `config/default-chat-system-prompt.txt`，其他默认值改 `config.rs` 或当前 `schema/categories.rs` 种子。低于 v16 或 user_version=0 且非空库无迁移路径，按启动报错提示用户删库重建。
- 开发阶段重置本地库：可运行 `scripts/reset-dev-data.sh`（`--dry-run` 预览；默认先备份到 `~/.jkcodingagent-backups/` 再重置 SQLite 数据库，`--full` 清整个数据目录，`--purge` 不备份），或退出应用后手动删 `~/.jkcodingagent/jkbot.sqlite3`（连同 `-wal`/`-shm`）。不要删分类共享工程目录。内核自身状态在 `~/.jkcodingagent/kernel-data/`。
