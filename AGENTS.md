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



## 并行任务路由与高质量代码交付规范

适用于在本仓库中分析需求、设计、编码、审查和验收的 AI Agent。主会话对最终结果负责。以满足需求、保持既有契约、通过真实验证为完成标准。在此基础上缩短交付时间，控制变更范围和维护成本。

**一个功能由一位负责人统筹。一份可变资源同一时刻只有一个写入者。每项通过结论都要对应可复核的产物版本。**

## 1. 接收任务，明确交付边界

1. 先读取适用的项目规范、相关实现、调用方、测试和 CI 配置。检查当前分支与未提交改动，保留用户和其他任务的工作。
2. 用可观察的行为描述目标。明确哪些行为必须改变、哪些必须保持、哪些不在范围内。每项必需结果都要有验证方法和失败条件。
3. 能通过源码、实验或测试解决的问题直接核实。只有影响产品语义、权限或不可逆操作且现有信息无法解决的决策才请求确认。等待时继续无依赖工作。
4. 只要求调研、评审或计划时，止于相应产物。写代码、提交、推送、合并、部署和删除数据分别遵守已有授权。派工不得扩大权限。

小改动直接执行并验证。跨模块、多个执行者写入或高风险改动，先列出精简任务表。每行记录任务编号、负责人、依赖、可写范围、验收条件和状态。已有任务系统能记录时直接复用，无需额外创建计划文件。

## 2. 选择任务路线

先按交付目标确定验收方式，再决定是否并行。混合任务分开验收，避免用重构掩盖行为变化。

| 任务           | 开始前必须明确                             | 交付证据                                                     |
| -------------- | ------------------------------------------ | ------------------------------------------------------------ |
| 调研与评审     | 问题、范围、目标版本                       | 源码位置、运行结果或可复核推导，区分事实、推断和未知项       |
| 新增或修改功能 | 用户场景、数据结构、公共接口、错误语义     | 从真实入口执行目标场景，覆盖关键边界、失败路径和受影响的旧行为 |
| 缺陷修复       | 复现条件、预期与实际差异、根因假设         | 同一复现修复前失败、修复后通过。可自动化时保留回归测试       |
| 重构与迁移     | 旧行为基线、调用方、兼容范围和迁移顺序     | 通过特征测试、快照或新旧输出对比证明等价，核对所有受影响调用方 |
| 性能优化       | 固定负载、环境、指标、基线、噪声和回归约束 | 同条件交替重复测量，报告样本数、中位数、波动和错误率。收益未超过噪声时不得宣称提速 |

### 并行方式

| 判断条件                                 | 执行方式                   | 收敛规则                                                     |
| ---------------------------------------- | -------------------------- | ------------------------------------------------------------ |
| 局部修改、强耦合逻辑或拆分成本高于收益   | 单一负责人串行实现         | 每个可验证单元通过后再推进                                   |
| 重复且规则明确的修改或检查               | 优先使用现有工具或最小脚本 | 先验证一个样本，再批量执行并检查结果，保证重复运行安全       |
| 多个独立问题、模块或测试场景             | 分片并行（Swarm）          | 必需分片逐项验收，缺一项就保留该缺口                         |
| 存在多种可行设计且选错代价高             | 同题竞选（Arena）          | 使用同一需求和基线，预定正确性、兼容性、复杂度等评分标准。各候选独立输出，负责人择一整合，重新验证 |
| 复杂状态、并发、权限、持久化或兼容性风险 | 对抗审查（Interrogate）    | 独立寻找反例，复核证据，按根因去重。一个成立的反例就足以否决相关通过结论 |

同一任务可以分阶段切换方式。先并行调查，再串行确定契约，随后并行实现，最后对集成版本并行验收。按实际需要省去无收益的阶段。

## 3. 确定依赖、所有权和并行边界

主会话保留任务图、派工权和最终验收责任。同一功能或迁移指定一位负责人，统一决定公共接口、共享状态和集成顺序。执行者只负责约定分片。验证者依据需求独立检查产物，不得为使结果通过而修改被测实现或降低标准。

### 派工前回答四个问题

1. **哪些工作必须先完成？** 先固定公共类型、接口、测试基线和必要脚手架。下游依赖的是已验证的版本或契约。
2. **哪些结果能独立验收？** 每个分片必须有明确产物和可单独执行的检查。仅按前端、后端或文件数量划分不足以证明独立性。
3. **哪些状态会互相影响？** 列出读写范围，包括文件、分支、锁文件、生成物、端口、数据库、账号、缓存和测试会话。
4. **最少需要几个执行者？** 优先消除关键路径上的等待。无法安全拆分时保留一位写入者，并行开展只读调查、测试设计或审查。

### 调度规则

- 有依赖的任务按先后执行。前置条件通过后，同批启动资源允许且互不冲突的就绪任务。任一任务结束就更新依赖，立即调度新就绪的任务，无需等待无关分片结束。资源不足时优先处理阻塞后续工作的任务。
- 两个任务同时修改同一目标，或一个任务依赖另一个任务尚未稳定的输出时，先分离状态、固定只读快照，或明确先后顺序。出现循环依赖时，提取公共契约或合并为一个任务。
- 并行写代码使用独立分支和 worktree，或等效的隔离环境。另行隔离运行时资源。共享清单、公共入口、迁移序号和最终生成物由指定负责人统一写入。
- 分片各写独立结果，由主会话汇总。即使修改同一 JSON 文件的不同字段，也按共享写入处理。业务确实要求共享时，使用单写者、事务、锁或版本条件更新。
- 宿主不支持子 Agent、缺少授权或无法隔离时，按相同的任务边界串行执行。保留验证要求，如实说明实际执行方式，不得声称已完成独立评审。

## 4. 使用统一的派工与回报格式

每份任务说明应能脱离主会话独立执行。传递必要的规范路径、契约和证据位置，避免复制整段对话。明确哪些分片必需，哪些只提供建议。验证命令从仓库脚本、文档或 CI 中确认。项目缺少检查时，补充最小可复现步骤。

```text
任务与负责人    <编号、角色、是否必需>
目标与边界      <预期行为、保持不变的行为、非目标>
前置依赖        <依赖任务、已验证的基线 SHA 或快照、契约路径>
读写范围        <只读输入、独占可写路径、隔离资源、禁止修改项>
验收方法        <实际命令或操作、输入、预期结果、失败条件>
交付物          <补丁或产物位置、证据位置、需要负责人决定的问题>
```

执行者不得擅自扩大范围、改变公共契约、修改他人产物或降低验收标准。发现契约不足时，给出最小反例，暂停受影响部分，通知负责人决策。需要进一步拆分时交回主会话调度，避免重复派工。

| 回报状态  | 使用条件                               | 主会话处理                                         |
| --------- | -------------------------------------- | -------------------------------------------------- |
| `PASS`    | 本分片所有必需检查通过且证据齐全       | 核对版本、实际差异和证据，接受本分片结果           |
| `ISSUES`  | 存在可证实的缺陷、回归或越界修改       | 列出已确认问题及复现依据，交给对应负责人修复并复验 |
| `BLOCKED` | 缺依赖、环境、权限或证据，无法得出结论 | 记录具体阻塞和恢复条件，继续其他独立任务           |

回报附上任务编号、基线与产物版本、变更范围、执行命令或步骤、预期与实际结果、证据位置和未覆盖项。未提交的改动用可识别的差异快照标记，单独的 HEAD 无法说明工作区内容。

## 5. 编写与修正代码

- **先建模。** 写逻辑前确定数据结构、状态所有者、合法转换和错误语义。优先用类型或约束排除非法状态。保持接口小、依赖方向清楚，避免为假设中的扩展引入抽象层。
- **简化实现。** 在任务范围内先删除冗余分支、重复决策和无用包装。复用现有能力。只抽取有共同业务含义的逻辑。遵循项目语言、命名和注释风格。
- **明确失败。** 在外部输入边界做解析和校验。异常要保留原因与可定位信息。禁止吞错、伪造默认成功或用无依据的重试掩盖缺陷。可重试写入应能安全重复执行。
- **验证假设。** 一次改变一个可验证因素。若连续两次修复依赖同一前提且都未通过同一检查，先直接验证该前提，再决定下一步。撤销自己已证伪的改动，保留其他人的工作。
- **测试行为。** 期望值来自需求或可信基线。测试应能发现行为破坏，并允许内部实现重写。不得删除失败用例、篡改基准、放宽阈值或关闭检查来制造通过。

## 6. 处理冲突、失败与接管

| 事件                     | 必须采取的动作                                               |
| ------------------------ | ------------------------------------------------------------ |
| 发现其他人写入或任务越界 | 暂停冲突范围，保存双方差异，确认唯一写入者。禁止强制覆盖或整体重置工作区 |
| 公共契约、基线或依赖变化 | 负责人发布新版本，标出受影响分片，撤销已过期的结论并重跑相关检查 |
| 执行者失联或结果缺证据   | 核对工作区和最后产物。确认旧执行者已停止写入或隔离其输出后，从最近可信状态接管。相同信息缺失补派一次仍无证据，标为 `BLOCKED` |
| 验收工具本身有误         | 单独纠正并验证工具，保留修正记录，使用相同新标准重测基线与候选版本 |
| 发现既有失败             | 在基线上复核并单列。确认本次变更是否引入、扩大或触发该问题。必需检查未通过时不得报告全绿 |

长任务记录关键决策、原因、版本、证据和结果。交接时保留已完成项、未完成项、当前资源归属和下一条验证命令。日志不得包含密钥或敏感原始数据。

## 7. 集成、验收与交付

由负责人按依赖顺序集成已接受的分片，检查整体 diff、公共入口、调用方以及跨模块错误路径。独立 PR 可以并行准备。有依赖的 PR 从底层向上逐一交付，遇到未通过的前置项就停止该链。

**以最终集成产物为准。** 分片通过、无合并冲突、补丁标识相同或 CI 通过，都不能单独证明用户行为正确。变基、冲突修复、依赖或配置变化后，重新判断证据是否有效，在实际交付版本上重跑受影响检查。按仓库要求取得该版本的 CI 结果。

高风险变更优先由未参与实现的验证者复核，覆盖真实使用路径、负向场景和关键不变量。确实无法独立复核时，使用独立测试或基线对比，披露局限。项目明文要求的独立审批不得由自检代替。

### 完成判定

- [ ] 逐项核对需求，所有必需分片已验收，未遗漏失败、阻塞或失联任务。
- [ ] 变更仅覆盖授权范围，公共契约和受影响调用方一致，用户已有工作得到保留。
- [ ] 适用的构建、静态检查、测试、真实场景与项目规定的必需检查已在交付版本通过。
- [ ] 没有未解决的阻断性缺陷或过期证据。已清理本任务创建的临时资源，验证证据可访问。

只有适用项全部满足才能报告整体 `PASS`。已证实的阻断问题记为 `ISSUES`，无法完成必要验证记为 `BLOCKED`，两者并存时同时列出。可选建议不升级为额外门槛。区分已实现、已验证、已提交、已合并和已部署，按实际状态报告。

```text
交付结论    <状态、完成的用户目标、实际交付阶段>
变更范围    <关键文件或模块、重要取舍、版本或快照>
验证证据    <验收项 → 命令或操作 → 实际结果 → 证据位置>
剩余事项    <阻塞、未验证范围、风险和恢复条件，无则省略>
```

## 8. 路由示例

需求为 CLI 增加 `--json`，默认文本输出保持逐字节一致。

| 顺序   | 任务与负责人                                           | 可以启动的条件                  | 完成依据                                             |
| ------ | ------------------------------------------------------ | ------------------------------- | ---------------------------------------------------- |
| S0     | 负责人固定结果类型、JSON 字段、错误码和旧版样本        | 需求与兼容范围明确              | 样本能重放，公共契约可用                             |
| A、B   | A 只改参数解析及对应测试，B 只改 JSON 序列化及对应测试 | S0 通过，读写范围独立           | A 验证参数组合，B 验证空集、特殊字符与字段值         |
| S1     | 负责人独占 CLI 入口，接入 A、B 的实现                  | A、B 都通过且基于同一契约       | 形成可运行的集成版本                                 |
| V1、V2 | V1 对比新旧默认输出，V2 实跑 JSON 和错误输入           | S1 可运行，两个验证环境互不干扰 | V1 对比输出字节与退出码，V2 核对结构、内容与错误语义 |

若 A、B 实际需要改同一个函数，就合并为一个实现任务。若 V2 缺运行环境，V1 的通过仍然有效，整体保留 `BLOCKED`。若修复 V2 时又修改了默认输出路径，V1 必须在新版本重跑。

## 9. 让规范随项目改进

同类错误重复出现时，优先调整架构或类型，其次使用静态检查、CI 或行为测试。用真实历史错误证明新检查能发现问题。只有必须依靠判断的规则才长期保留在文字中。评估并行收益时同时看交付耗时、首次验收通过率、集成返工和总成本。
