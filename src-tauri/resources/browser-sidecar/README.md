# Browser sidecar（手动内嵌浏览器）

固定使用 Python 3.12，`browser-use` 版本唯一来源为同目录 `requirements.txt`（已列入 Tauri `bundle.resources`）：Rust 宿主经 `uv run --with-requirements`（或 `JKC_BROWSER_PYTHON` 指定的 Python）启动 `driver.py`，`bootstrap.py` 也从该文件读取版本并做运行前自检。只提供**手动浏览**，不启动模型或自动化探索 Agent；网页内容不进入模型上下文。

运行时优先使用本机已安装的 Chrome/Chromium，由 Browser Use 管理浏览器进程；Rust 宿主负责取消、超时与应用退出时的进程组最终回收。

## JSONL 协议

stdin/stdout 使用单行 JSON（上限 2 MiB），第三方日志仅写 stderr。请求形如 `{"id": 1, "method": "open_url", "params": {"url": "..."}}`，响应带同一 `id`（`ok: true/false`）。非 `id` 消息为异步事件。

方法：

- `start`：`userDataDir`（必填绝对路径）、`profileDirectory`、`headless`、`viewport`、`proxy`、`locale`、`timezone`；启动预览采集任务。
- `open_url`、`back`、`reload`、`click`（`x`/`y` 坐标）：经 Browser Use event bus 执行，完成后返回最新 `status`。
- `screenshot`：返回 JPEG data URI 与视口宽高。
- `status`、`close`：查询或关闭浏览器。
- `set_preview`：替换完整观察者租约集合。

安全约束：

- 本地 `file://` 导航只在 Rust 命令/工具入口完成会话根目录与额外授权目录校验后下发；其余协议由上游 SecurityWatchdog 过滤。
- 所有页面 JavaScript 弹窗一律拒绝（`accept=false`），处理结果写入 `log` 事件。关闭遥测、云同步、自动扩展与版本检查。
- 导入的 Chrome 登录态只复制到应用管理的会话 profile 副本，不直接读写用户原 profile。

## 预览租约

`set_preview` 接收 `{revision, observers:[{observerId, leaseMs}]}`：

- `revision` 为严格递增的 u64（旧值/重复值返回 `accepted:false` 且不修改状态）；每个 `observerId` 非空且不重复，`leaseMs` 为正有限数，上限截到 8000 ms。
- 只有浏览器存活、未关闭且存在未过期观察者时才采集，约 1 fps 单路 JPEG；续租不触发额外截图。观察者集合变化时递增 epoch，变化前已在途的截图会被丢弃；单纯续租不会使在途帧失效。
- 截图与 URL 获取共用 3 秒预算。`frame` 字段为 `sessionId/sequence/capturedAt/url/data/width/height`；失败发独立 `preview_error`（`sessionId/message`）并记日志，不停止浏览器。Rust 宿主补充进程级 `streamId` 并丢弃过期序号。

## 测试

```bash
pnpm test:sidecar
```

经 `uv run` 隔离拉起 Python 3.12、`requirements.txt` 指定的 `browser-use` 与 pytest，执行协议/诊断/租约单元测试、JSONL driver 子进程测试以及真实本机 Chrome 手动浏览集成测试（需要本机已安装 Chrome，首次运行需访问 PyPI 下载依赖，不需要模型 API Key）。升级 `browser-use` 只需修改 `requirements.txt` 并重跑本命令。
