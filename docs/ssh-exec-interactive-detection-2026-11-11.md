# ssh_exec 交互阻塞误报：根因分析与判定改造（P0~P2 已实施）

状态：已实施并验证（2026-11-11）。涉及 `src-tauri/src/ssh_tool/`、`src-tauri/src/agent/rig_ext/tools/exec/ssh.rs`、`spec.rs`、`src-tauri/src/agent/rig_ext/tools/spec/tests.rs`、SSH 设置页。

## 1. 结论摘要

`ssh_exec` 曾把「输出静默」当成「命令在等待交互输入」的证据，并在静默超过 `timeout_secs/4`（clamp 8..60 秒）时**主动中止**。在默认 30s 配置下这个阈值只剩 8 秒，于是大量**正常的安静命令**（启动后台进程后 `sleep`、备份、大目录扫描、慢查询、`>log 2>&1` 的静默执行）被误杀，且错误文案让模型以为「什么都没执行」，诱导重复提交同一条启动命令。

改造后的判定口径（唯一真相）：**只有「输出停在一个交互提示符上」才中止，静默本身永不中止**；静默只受 `timeout_secs` 硬超时约束。当前调度器同步等待长命令真实终态（同批独立工具仍可并行），下文关于窄窗口、accepted 与 `wait_for_tools` 的描述仅为历史记录。

四件事同时落地：

| 层 | 改动 | 收益 |
| --- | --- | --- |
| 判定 | 删除静默档，改为纯证据档（`PROMPT_IDLE_SECS=8` 只作提示符停留窗口） | 静默误报结构性归零 |
| 证据精度 | 新增 `prompt_detect.rs`：只看**未结束的最后一行**、短行、提示形态 + 关键词双条件、逐流判定、剥 ANSI、`\r` 视作行尾 | 关键词日志行、`grep password`、进度条不再误判 |
| 失败语义 | 提示符中止改用独立错误码 `interactive_blocked` + 不可重试，文案明确「命令已发出、远端可能仍在运行」 | 杜绝「重跑启动器 → 重复进程」 |
| 预算 | 默认命令超时 30→120s；命令计时从建连之后开始（重试重置）；建连超时独立封顶 30s | 慢链路/慢命令不再被前置开销挤成超时 |

## 2. 现场与复现

用户报错（server-2 / hk-w2）：

```json
{"command": "rm -rf /tmp/subrun; ... setsid nohup timeout 90 mihomo ... & echo launched; sleep 25; ss -lntp | grep ...", "timeout_secs": 60}
```

返回 `exitCode=-1`、`interactiveBlocked=true`、`externalStateUnknown=true`、`durationMs≈17.7s`，stderr 为「连续 15s 无输出且未退出 → 疑似等待交互输入」。

代入旧公式：`silent = (60/4).clamp(8,60) = 15`，建连约 2.7s 后静默满 15s 被中止——与 `durationMs` 完全吻合。命令本身没问题：`launched` 之后 `sleep 25` 本来就是 25 秒无输出。

关键后果：`setsid nohup` 起的进程不受 channel 关闭影响，mihomo 实际**继续运行**；但结果被分类成可重试的 `command_failed`，文案还写「已主动中止以免长时间挂起」「请改用非交互形式后重试」——模型若照办就会起第二个实例（端口冲突）。

## 3. 根因（四条叠加）

### 3.1 一个判定承载了两种完全不同的情况

旧 `drain_channel` 用一个 `InteractiveBlocked` 终止态同时表示「命中提示符」和「静默超预算」，而两者的可信度天差地别：提示符是**正面证据**，静默只是**没有证据**。

### 3.2 阈值公式在默认配置下等于「静默 8 秒即杀」

```text
silent = (timeout_secs / 4).clamp(8, 60)      // 30s → 8s
prompt = 8.min(silent)                        // 恒为 8（silent ≥ 8），min 是死代码
```

- 默认 30s 配置：两档都是 8s，`sleep 10` 必死；
- 工具描述让模型「静默就调大 timeout_secs」，但 60s→只有 15s、300s（当时上限）→封顶 60s，收益是次线性的，文案本身在教一个错误的模型。

### 3.3 「静默 ⇒ 等输入」在 exec 通道上不成立

`run_command_on_connection` 在命令启动后立刻写 stdin 并 `channel.eof()`（`command_exec.rs:152`）。stdin 写端关闭后，任何读 stdin 的程序（`cat`、`read`、`input()`、debconf 的默认分支）都会**立即返回**，不会无限阻塞。真正能静默阻塞的是直读 `/dev/tty` 的程序（`passwd`、无 `-S` 的 sudo、`ssh` 主机指纹），而本通道从未 `request_pty`，它们的提示文本**根本不进 channel**——证据档对这类场景本来就漏报。

也就是说：静默档对真危险场景几乎没有覆盖面，却对正常安静命令高频误杀，收益/代价完全错配。（同模块的 `command_stream.rs` 早就只有硬 deadline，没有静默档，是内部先例。）

### 3.4 中止动作轻、但语义被写成「确定没执行」

中止只做 `timeout(5s, channel.close())`，不发送任何信号；对 `setsid`/`nohup` 启动的进程几乎无效。因此 `external_state_unknown=true` 是**事实正确**的，但分类层让 interactive 分支压过它、降级为可重试的 `command_failed`，风险被转移给了模型。

## 4. 误报矩阵（改造前）

| # | 场景 | 触发机理 | 频次 |
| --- | --- | --- | --- |
| 1 | `sleep 10; ss -lntp` 就绪等待 | 默认 8s 静默阈值 | 高 |
| 2 | `setsid nohup cmd &` 后台启动器 | `launched` 后静默 | 高 |
| 3 | `cmd > /tmp/x.log 2>&1`、`-qq`、`--log-file` | 输出改道，channel 无数据 | 高 |
| 4 | `mysqldump`/`tar`/`dd`/`du`/`find`/`gzip` | 无进度重 I/O | 高 |
| 5 | `grep 'failed password' /var/log/auth.log`、`env \| grep pass` | 关键词出现在数据里（旧实现只做「末 512 字符 contains」） | 高 |
| 6 | `hotplug`/`bootparam` 等 | 旧模式含裸 `otp`，无词边界 | 中 |
| 7 | 通道 EOF 但没带 ExitStatus | 旧实现把「EOF 后静默」也归到交互档，抢走 `-2` + 断连提示路径 | 中 |
| 8 | 输出超大被截断后 | 主缓冲只留前缀，证据扫描实际看的是中段且永不失效 | 低 |
| 9 | 中文 `是否`/`确认` 出现在普通日志行 | 无提示形态要求 | 低 |
| 10 | stdout/stderr 尾部直接拼接 | 可跨流拼出关键词 | 低 |

其中 #7、#8 属于旧实现在「证据」这一侧的实现缺陷，#5/#6/#9/#10 属于精度缺陷，均已在改造中一并修掉。

## 5. 改造后的判定

```text
每轮循环（被数据/退出/截止时间唤醒，最长每 8s 复核一次）：
  1. EOF 且已有退出码                      → Completed（正常收口）
  2. now ≥ deadline                        → TimedOut（exit 124，不可重试）
  3. (EOF 或已有退出码) 且静默 ≥ 3s        → Completed（-2 退出码未知 + 断连提示）
  4. 有提示符证据 且 静默 ≥ 8s             → InteractiveBlocked
  5. 其它                                  → 继续等待（静默多久都不中止）
```

顺序与边界由纯函数 `stop_reason`（`exec_drain.rs`）承载，可单测；`drain_channel`（同文件）只负责 I/O，`command_exec.rs` 只做编排与结果/文案。

证据判定（`prompt_detect.rs`；词表与行尾形态来自 `prompt_rules.rs`，与读屏的 `term/interaction.rs` **同一份**）：

1. 只取**未结束的最后一行**：输出以 `\n`/`\r` 结尾即无证据（光标不在提示符上）；
2. 只认短行（≤160 字符），被截断/超长的日志行不是提示符；
3. **提示形态 + 关键词**双条件：`Password:` 要同时命中关键词与行尾 `: ： ? ？ ] ) >`；`[y/n]`、`(yes/no/[fingerprint])`、`Press any key` 这类自证提示不要求行尾标记；
4. 逐流判定（stderr 优先、stdout 兜底），不再把两路尾巴拼起来；
5. 剥尾部 ANSI CSI/SGR；`\r` 视作行尾；进度条原地刷新不会假冒提示符；
6. 尾部解码容忍分包/窗口切断（头部与尾部各 ≤3 字节），整段不是 UTF-8 时按 **GBK/GB18030 兜底**——远端中文提示常是 GBK，纯 lossy 会把「密码：」变成 U+FFFD 让证据档失明。

证据扫描与摘要都走独立的 4KB **尾部滚动窗口**（`TAIL_KEEP_BYTES`），即使主输出被 `max_output_bytes` 截断，看到的也是真实末尾，不会冻结在旧位置。终止瞬间的提示符类别以只读诊断字段 `promptHint` 回传（结果 JSON + 审计记录 + 审计界面），不参与判定。

## 6. 失败语义

| 结果 | `exitCode` | `interactiveBlocked` | `externalStateUnknown` | 工具错误码 | 可重试 |
| --- | --- | --- | --- | --- | --- |
| 正常结束 | 远端退出码 | false | 按退出码判定 | — / `command_failed` | — |
| 提示符中止 | -1 | **true** | true | **`interactive_blocked`** | **false** |
| 硬超时 | 124 | false | true | `external_state_unknown` | false |
| 远端信号终止且无退出码 | -2 | false | true | `external_state_unknown` | false |

文案同步改写：不再出现「已主动中止以免长时间挂起」这种让人以为没执行的表述，改为「命令已发出，远端可能已产生部分副作用（含已启动的后台进程），重跑前先核实（ps / ss / ls）」，并说明「长时间静默不会被中止」。

## 7. 变更清单

| 文件 | 改动 |
| --- | --- |
| `src-tauri/src/ssh_tool/prompt_detect.rs` | 新增：未结束行提取、提示符分类、尾部窗口口径（含 6 组单测） |
| `src-tauri/src/ssh_tool/exec_drain.rs` | 新增：`drain_channel`（证据档 + 尾部窗口）、`Drained`、纯函数 `stop_reason`、`ExitSignal` 处理、EOF 无退出码宽限收口、`finalize_output`/`tail_snippet`（从 `command_exec.rs` 拆出，保持单文件 ≤500 行） |
| `src-tauri/src/ssh_tool/command_exec.rs` | 删除静默档与 `idle_thresholds`/`tail_chars`；改为消费 `exec_drain` 的判定结果并改写中止/超时文案 |
| `src-tauri/src/ssh_tool/mod.rs` | 注册 `prompt_detect`；命令计时移到建连之后，stale 重试重置预算 |
| `src-tauri/src/ssh_tool/types.rs` | `DEFAULT_TIMEOUT_SECS` 30 → 120 |
| `src-tauri/src/ssh_tool/connection.rs` | 建连超时与命令预算解耦，封顶 `CONNECT_TIMEOUT_SECS=30` |
| `src-tauri/src/agent/rig_ext/tools/exec/ssh.rs` | `interactive_blocked` 独立错误码 + `retryable(false)`；schema 与工具描述重写（判定口径 / 后台化 / `wait_for_tools` / 后台启动建议） |
| `src-tauri/src/agent/rig_ext/tools/exec/ssh/tests.rs` | 分类测试改为新语义 |
| `src-tauri/src/agent/rig_ext/tools/spec/tests.rs` | 守护：`ssh_exec` 保持自管超时 + 默认窄派发窗口 + ceiling 900 |
| `src-tauri/src/agent/rig_ext/tools/spec.rs` | `ssh_exec`/`ssh_tmux_install` settle ceiling 注释更正 |
| `src/components/settings/ssh/SshServersPage.tsx`、`SshServerCard.tsx`、`ssh-limits.ts` | 默认值 30→120、上限/兜底改为引用 `ssh-limits.ts`（镜像 Rust 常量），提示补「静默不会中止」 |
| `src-tauri/src/ssh_tool/validation.rs`、`mod.rs`、`agent/rig_ext/tools/exec/ssh.rs` | 单命令超时上限单源化：`MAX_TIMEOUT_SECS` 升为 crate 可见，经 `ssh_tool::MAX_COMMAND_TIMEOUT_SECS` 再导出，工具 schema 的 `maximum` 引用它 |
| `src-tauri/src/ssh_tool/audit.rs`、`SshAuditRecordList.tsx` | 审计口径：`交互阻塞，已中止` → `提示符中止（远端可能仍在运行）`，明细文案补「重跑前先核实」 |
| `src-tauri/src/ssh_tool/prompt_rules.rs` | 新增：交互提示词表（凭据/指纹/选项/确认/按键）与行尾形态规则的唯一出处，exec 证据判定与读屏提示共用 |
| `src-tauri/src/ssh_tool/term/interaction.rs` | 改引 `prompt_rules`（保留读屏特有的应答模板、指纹红线、编辑器/分页器提示、shell 提示符） |
| `src-tauri/src/ssh_tool/validation.rs`、`spec/registry.rs`、`spec.rs`、`ssh-limits.ts` | 单命令超时上限 300→600；`ssh_exec`/`ssh_tmux_install` settle ceiling 600→900 |
| `src-tauri/src/ssh_tool/types.rs`、`audit.rs`、`exec/ssh.rs`(schema)、`src/types/infrastructure.ts`、`SshAuditRecordList.tsx` | 只读诊断字段 `promptHint`（结果 JSON + 审计记录 + 审计界面 + markdown），超时时「尾部像提示符」可复盘 |
| `src-tauri/Cargo.toml` | 引入 `encoding_rs`（已在依赖树中）用于 GBK/GB18030 兜底解码 |
| `AGENTS.md` | 超时条目补「第二条解析链」说明（自管超时工具不走白名单、不消费 `effective_timeout_secs`） |
| `src-tauri/src/ssh_tool/term/test_support.rs` | 回环 server 增加 `command_delay`（先静默再输出）与 `command_omit_status`（只发 EOF 不发退出码）两种行为 |
| `src-tauri/src/ssh_tool/term/exec_drain_integration_tests.rs` | 新增：走真实 russh 通道的 drain 端到端回归（静默跑完 / 超时 124 / EOF 无退出码 -2） |
| `docs/ssh-term-agent-2026-10-08.md` | §1 背景加更正注记（旧两档判定已废） |

## 8. 为什么不做「静默转后台 + 句柄」

评估过三条路线：

- **A（采用）**：只改判定。改动 6 个文件，破坏面仅「行为分布」（静默 tty 类命令从 `-1 + command_failed` 变为 `124 + external_state_unknown`）。
- **B（不采用）**：静默超预算即返回句柄 + 自建等待/轮询。问题是调度器**不存在「移交 future」这一步**——每个工具调用登记时就已 `spawn` 成独立 worker（`loop/scheduler/dispatch.rs`），短窗口只决定返回 inline 结果还是 accepted 回执。所以 ssh_exec 今天已在后台运行，「转后台」不是缺能力；真去提前返回句柄反而会重开两个已闭合的洞：`Ssh` 写锁由 `ExecutionGuard` 持到 future 结束（提前返回即释放锁而远端仍在改状态），以及一 call 一 task_id 的任务身份（要再造一个实体，等于把 `local_zsh` 刻意删掉的 `run_id/wait_run_id` 加回来）。
- **C（不采用）**：给静默档加 `expect_quiet_secs` 逃生阀。它保留了一个已被证伪的判据，且逃逸阀可被模型虚报。

P2 的落地形态因此是「不新增机制、把既有机制讲清楚并使用起来」：工具描述明确「长命令会转后台，用 `wait_for_tools` 取结果，不要重复提交」，并用 `spec/tests.rs` 守护 `ssh_exec` 的默认窄派发窗口与 900s settle ceiling 不被误调。

## 9. 收尾项（全部完成）

| # | 项 | 落地方式 |
| --- | --- | --- |
| 1 | 超时上限单源化 | `MAX_TIMEOUT_SECS` crate 可见并经 `ssh_tool::MAX_COMMAND_TIMEOUT_SECS` 再导出；工具 schema 的 `maximum` 直接引用；前端 `ssh-limits.ts` 镜像默认值与上限（注释指明对应 Rust 常量） |
| 2 | 第二条解析链写进文档 | `spec.rs::effective_timeout_secs` 文档注释与 `AGENTS.md` 明确「自管超时工具的 `timeout_secs` 不走白名单、策略层不消费 `effective_timeout_secs`」 |
| 3 | 审计口径 | 界面与 markdown 导出改为「提示符中止（远端可能仍在运行）」，不再暗示「确定没执行」 |
| 4 | 上限 300→600 | `MAX_TIMEOUT_SECS=600`；`ssh_exec`/`ssh_tmux_install` 表值同步 600、settle ceiling 600→900（覆盖 600s 命令 + 审查 30s + 建连 30s + 收口）；前端上限同步 600 |
| 5 | GBK/非 UTF-8 输出 | `tail_text` 先按「头/尾各 ≤3 字节残缺」取有效 UTF-8 前缀，整段非 UTF-8 才走 `encoding_rs::GBK`；单测覆盖 GBK 的「密码：」「是否继续？」与 ASCII 提示 |
| 6 | 误报/漏报可观测性 | 只读字段 `promptHint`（终止瞬间尾部命中的提示符类别）随结果与审计落库：硬超时/信号终止也会记录，专治「尾部像在等交互但没等到证据窗口」的盲区；不参与判定 |

**口径统一的承诺也兑现了**：词表与行尾形态抽到 `prompt_rules.rs`，exec 证据判定与读屏提示同源；两边各自的额外模式（编辑器/分页器提示、shell 提示符、应答模板）仍留在各自模块，并由单测钉死 `ENTER_NEEDLES ⊆ KEY_PRESS_NEEDLES` 等一致性。

## 10. 验证

- `cargo test --lib`：1076 passed / 0 failed（含新增 4 组证据/词表单测 + 4 条端到端回归）；`cargo fmt --check` 通过；`cargo clippy --lib` 无新增告警（3 条既有告警在无关文件）。
- 端到端（真实 russh 回环通道，`ssh_tool::term::tests::exec_drain_integration`）：
  - `silent_command_completes_instead_of_interactive_blocked`：`setsid nohup true & echo launched; sleep 25` 形态（服务端静默 1.2s 后再输出）→ `interactive_blocked=false`、`exit_code=0`、`external_state_unknown=false`；
  - `hard_timeout_reports_124_not_interactive`：静默超过 `timeout_secs` → `exit_code=124`、`external_state_unknown=true`、stderr 含「硬超时」；
  - `eof_without_exit_status_is_unknown_not_interactive`：只发 EOF 不发退出码 → `exit_code=-2`、`external_state_unknown=true`，不再被误判成交互阻塞；
  - `timeout_with_prompt_like_tail_reports_prompt_hint`：远端只发 `Password: ` 后卡住（通道不关）→ 1s 硬超时收口为 `124`、`interactive_blocked=false`、`promptHint = 密码/口令提示`（证据窗口未满不猜判定，但诊断可复盘）。
- 新增关键单测：
  - `silence_alone_never_stops_the_drain`：600s 静默无证据 → 不中止（本次 bug 的回归锚点）；
  - `prompt_evidence_stops_only_after_the_full_dwell`：7.9s 不中止 / 8.0s 中止；
  - `eof_without_exit_status_completes_instead_of_looking_interactive`：2.9s / 3.0s 宽限边界；
  - `hard_deadline_outranks_prompt_evidence`：超时优先于证据；
  - `log_lines_and_history_are_not_evidence`：`password updated`、`grep password` 命中行、`Password:\n` 均已排除；
  - `prompt_evidence("\x1b[1mPassword:\x1b[0m")`：ANSI 着色不影响判定；
  - `gbk_encoded_prompts_are_still_evidence`：GBK 编码的「密码：」「是否继续？」仍构成证据；
  - `unterminated_line_handles_carriage_returns_and_utf8_boundaries`：头/尾切断多字节字符既不 panic 也不失明；
  - `enter_needles_are_a_subset_of_key_press_needles`：两处共用词表不得漂移。
- 前端：`pnpm format:check`、`pnpm lint`（0 warning）、`pnpm test`（92 文件 / 849 用例）、`pnpm contract:check`（119 命令双向一致）全绿。
- `pnpm typecheck` 仍报 `src/hooks/useGraphTabSync.ts` 的 `graphPanel` 系列错误——该文件本轮未改动，属既有问题（`WorkspaceState` 已无此字段），与本次改动无关。

复验用户原命令（改造后预期）：`launched` 后静默 25s 不再中止，命令在约 28s 内正常返回 `ss` 输出；若模型给的 `timeout_secs` 小于实际耗时，则返回 `exitCode=124 + external_state_unknown`（不可重试），文案提示「提高 timeout_secs / 先核实远端状态」，而不是「疑似交互输入」。

## 11. 风险与回滚

- **真交互命令的发现变慢**：提示符写在 `/dev/tty` 的程序（`passwd`、无 `-S` 的 sudo、`ssh` 指纹）不再 8s 中止，改为占用到 `timeout_secs`（默认 120s，可调小）。这是已知取舍：这类命令本就该走 `ssh_term_*`，而代价是被误杀的安静命令数量远高于它们。
- **GBK 兜底是启发式**：整段尾部必须不是合法 UTF-8 才会走 GBK 解码；若某段 GBK 字节恰好也是合法 UTF-8（罕见），仍按 UTF-8 呈现（与改造前一致，不引入新错判）。同一行混排多种编码不做处理。
- **`promptHint` 只是诊断**：它记录「终止瞬间尾部停在提示符上」，不改变判定与错误码；硬超时时带出该字段是提示「可能卡在不可见终端提示」，仍需人工或 `ssh_term_*` 确认。
- **上限放到 600s 的代价**：真卡死的命令最长占用 600s（后台任务形式），由调用方按需给更小的 `timeout_secs` 收窄。
- **默认值改动只影响新配置**：`default_timeout_secs` 是按服务器持久化的，已存在的服务器仍用旧值；需要时在设置页调整。
- **回滚**：判定改动集中在 `command_exec.rs` + `prompt_detect.rs`，把 `stop_reason` 的第 4 条恢复为「静默即中止」即可回到旧行为；`interactive_blocked` 错误码的消费方仅模型侧，回滚时同步改回 `command_failed` 即可。
