# JKCodingAgent

macOS 桌面工作台。`tnbs-agent` 子进程负责会话、上下文、模型调用和工具循环，Tauri 2 宿主通过本地 gRPC 订阅事件，通过内置 HTTP MCP 服务 `jk-tools` 暴露 25 个业务工具。React 19 界面提供聊天、项目和架构三个入口。

| 入口 | 可以完成的工作 |
| --- | --- |
| 聊天 | 按分类设置提示词与工具，查看执行步骤、回答内核询问、追加指令、浏览会话附件、运行 Python 代码块。 |
| 项目 | 从系统目录选择器打开项目，在同一窗口切换会话、文件、Git 变更与历史，使用本地终端和手动浏览器。超过 2 MiB 的文本按行分页只读。 |
| 架构 | 管理 Excalidraw 画板，将画布快照和截图交给架构助手。架构会话不挂载业务工具。 |

## 首次配置

1. 在「设置 → 模型」添加服务并绑定普通聊天和项目会话。项目模型也生成 Git 提交信息。按需配置 Python 运行解释、架构助手、图片生成和编辑。未绑定架构模型时沿用普通聊天，未绑定编辑模型时沿用图片生成。
2. 在「设置 → 工具」或聊天分类中分配 SSH、交互终端、日志快照、图片和浏览器工具，按需调整图片超时。旧配置的空白名单默认启用全部业务工具，界面支持显式全部关闭。
3. 在「SSH」登记服务器，在「MCP」配置外部服务。项目的 `.jkcodingagent/mcp.json` 可覆盖同名全局服务。普通聊天按分类勾选外部工具，项目按服务启停（开关仅保存在本机，移除项目时清理），架构助手沿用启用的全局外部服务。外部服务由内核连接和调用。「内核」可检查本地进程状态。

**远程权限**　内核可能要求确认本地命令。已授权的 SSH 工具可直接运行远程命令、使用配置的 sudo 权限和同步目录。启用删除前请先[预演目录同步](docs/ssh-directory-sync.md)。

## 开发

准备 Node.js、pnpm、Rust 和 macOS 编译工具链。Python 运行器及[浏览器服务](src-tauri/resources/browser-sidecar/README.md)使用 uv，浏览器集成测试还需要本机 Chrome。

```bash
pnpm install
pnpm kernel:sync
pnpm tauri dev
```

`KERNEL_REPO_DIR` 指定内核源码仓库。开发时已有可执行文件可设置 `JK_TNBS_KERNEL_BIN`，跳过同步。只运行 `pnpm dev` 会在 1420 端口启动前端。打包前需同步内核与 supervisor，再运行 `pnpm tauri build`。`pnpm app:install` 会覆盖安装并启动应用。

检查命令见 [CI](.github/workflows/checks.yml)。按[设计规范](DESIGN.md)修改界面后，运行 `pnpm build` 和 `pnpm design:visual --preview`。后者用隔离的 Chrome 运行生产界面和模拟 IPC，在 `.design-visual/` 输出截图与检查报告。

## 本地数据

`~/.jkcodingagent/` 保存宿主数据库 `jkbot.sqlite3`、内核数据 `kernel-data/`、会话文件、图片、画板、SSH 备忘录和技能。数据库 v16–v20 会先备份再升级到 v21，更早的库和版本号为零的非空库无自动迁移路径。移除项目会删除关联会话和托管的浏览器、Python 环境，保留项目源文件与配置。
