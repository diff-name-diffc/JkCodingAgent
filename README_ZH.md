<p align="center">
  <img src="public/app-logo.png" alt="JKCodingAgent Logo" width="150" />
</p>

<h1 align="center">JKCodingAgent: AI 编程智能体桌面工作台</h1>

<p align="center">
  以 tnbs-agent 内核为运行引擎的桌面 AI 智能体客户端
</p>

---

JKCodingAgent 是一款基于 Tauri 2 与 React 19 的桌面智能体应用。会话回合与多轮工具调用完全由外部 `tnbs-agent` 内核子进程执行（宿主经本地 gRPC 控制并订阅事件流）；桌面宿主通过进程内 HTTP MCP 服务向内核提供 SSH 运维、SSH 交互终端、日志快照检索、图片工具与浏览器打开能力，并整合项目文件浏览、Git 集成、Python 代码块运行器与 Excalidraw 架构画板。

## 功能特性

- **内核会话运行时** — 流式回合、steer 追加指令、上下文压缩与上下文报告、内核子智能体块展示
- **聊天分类与工作目录** — 按分类配置系统提示词、业务工具白名单、分类工作目录与会话专属临时目录
- **SSH 运维与交互终端** — 执行审计、tmux/终端屏幕模型、目录同步与运维备忘录
- **日志快照调查** — 代次快照与 SQLite FTS5 全文索引检索、分页精读与来源变更证据
- **多项目工作区** — 文件树与编辑器、Git 暂存/提交/差异/历史、原生 PTY 终端
- **Python 运行器与内置浏览器** — uv 虚拟环境隔离执行与教学解释、手动内嵌浏览器预览面板
- **架构画布** — Excalidraw 画板管理，支持把画布快照与截图作为上下文送入内核会话

`tnbs-agent` 负责本地命令检查，可向用户发起确认。这项检查不覆盖 SSH 工具。启用的 SSH 工具可以直接运行远程命令、使用已配置的 sudo 权限和同步目录，宿主不会再单独请求确认。

## 安装

本地打包产物已内置 `tnbs-agent` 内核二进制（`resources/kernel/`）。macOS 初次安装若遇到安全提示，执行：

```bash
xattr -rd com.apple.quarantine /Applications/JKCodingAgent.app
```

## 开发

需要 Node.js + pnpm、Rust 工具链与 `uv`（内核同步脚本与浏览器 sidecar 测试使用）。首次本地开发前，通过 `pnpm kernel:sync` 从内核仓库构建并同步 `tnbs-agent` 到 `src-tauri/resources/kernel/`（可用 `KERNEL_REPO_DIR` 指定内核仓库路径；也可用环境变量 `JK_TNBS_KERNEL_BIN=/path/to/tnbs-agent` 指定开发态内核二进制）。

```bash
pnpm install          # 安装依赖
pnpm kernel:sync      # 构建并同步 tnbs-agent 内核二进制
pnpm dev              # 启动 Vite 开发服务器（端口 1420）
pnpm typecheck        # TypeScript 类型检查
pnpm build            # Vite 生产打包
pnpm tauri dev        # 启动完整桌面应用（自动拉起开发服务器）
pnpm tauri build      # 构建内置内核的生产环境 .app（需先同步内核）
pnpm app:install      # 同步内核、构建、覆盖安装到 /Applications 并启动
```

常用检查命令（与 `.github/workflows/checks.yml` 一致）：

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:sidecar     # 浏览器 Python sidecar 单元 + 真实 Chrome 集成测试（经 uv）
pnpm contract:check
pnpm styles:check
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --all-targets
```

## 本地数据

应用数据存放在 `~/.jkcodingagent/`（SQLite `jkbot.sqlite3`、图片目录、`kernel-data/` 内核数据目录、SSH 备忘录、skills 与架构画板目录）。启动时，应用会将 `v16`–`v20` 数据库先备份再升级至 `v21`，清除当前库中的旧命令审查配置和判定，保留执行记录。低于 `v16` 的旧开发库和 `user_version=0` 的非空库没有自动迁移路径。
