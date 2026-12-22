/**
 * 失败工具调用的复制报告（纯逻辑，node 环境可测）。
 *
 * 应用级快捷键 `Mod+Shift+E`（MessageList 注册）触发：从消息投影里挑出真正
 * 失败的工具调用，按「名称 / 入参 / 出参 / 错误」逐项导出纯文本，直接粘贴进
 * 工单或聊天即可复现问题；块首带调用 ID，便于与后端运行台账对齐。
 *
 * 只依赖结构化事实（工具名、状态、耗时、入参出参原文），不解析模型文本；
 * 失败判定与工具卡同一口径（`ToolActivityItem.status`，由两条消息管线共同
 * 归一），因此「卡片显示失败」与「报告收录」不会互相打架。
 * 报告不带时间戳等环境变量，同输入恒等输出（可快照）。
 */
import type { MessageDisplayItem } from "./message-projection";
import type { ToolActivityItem } from "../dispatcher-chat/tool-activity";
import { formatToolDuration } from "./tool-activity-presentation";
import {
  DEFAULT_CLIPBOARD_FIELD_LIMIT,
  serializeData,
  truncateForClipboard,
} from "./tool-payload-format";

const SECTION_RULE = "────────────────────────────────────────";
const EMPTY_FIELD = "（无）";
const BLANK_FIELD = "（空）";
/** 错误串自带的前缀；重复比较与输出都据此归一，避免「错误：/错误：xxx」叠两层。 */
const ERROR_PREFIX = /^(错误|失败|error|failed)[：:]\s*/i;

/** 报告整包预算（字符）：多失败工具 × 满额字段仍可控，超出按项截断并标注。 */
export const DEFAULT_CLIPBOARD_TOTAL_LIMIT = 200000;

export interface FailedToolCopyOptions {
  /** 入参/出参/错误单字段上限（字符），超出截断并标注原长；<= 0 不截断。 */
  maxFieldChars?: number;
  /** 整份报告上限（字符），超出后按项截断并标注剩余项数；<= 0 不限制。 */
  maxTotalChars?: number;
}

/**
 * 收集消息投影里全部失败工具调用（出现顺序）。
 * `planned`（等待执行）与运行中的工具不算失败；已落库历史与实时管道共用
 * 同一状态口径（`ToolActivityItem.status`）。
 */
export function collectFailedToolActivities(
  items: readonly MessageDisplayItem[],
): ToolActivityItem[] {
  const failed: ToolActivityItem[] = [];
  for (const item of items) {
    if (item.kind !== "assistant") continue;
    for (const tool of item.tools) {
      if (!tool.planned && tool.status === "error") failed.push(tool);
    }
  }
  return failed;
}

function formatField(label: string, value: unknown, limit: number): string {
  if (value === null || value === undefined) return `${label}：\n${EMPTY_FIELD}`;
  const text = serializeData(value);
  if (!text.trim()) return `${label}：\n${BLANK_FIELD}`;
  return `${label}：\n${truncateForClipboard(text, limit)}`;
}

/** 去重口径：忽略首尾空白与「错误：」类前缀，只比较事实本体。 */
function normalizedFieldText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return serializeData(value).trim().replace(ERROR_PREFIX, "").trim();
}

function formatErrorField(errorText: string, limit: number): string {
  const trimmed = errorText.trim();
  // 错误串已带「错误：」前缀时不再叠标签，直接原样输出。
  return ERROR_PREFIX.test(trimmed)
    ? truncateForClipboard(trimmed, limit)
    : `错误：\n${truncateForClipboard(trimmed, limit)}`;
}

/** 单个失败工具的文本块：名称（含调用 ID）、耗时、入参、出参、错误。 */
export function formatFailedToolBlock(
  tool: ToolActivityItem,
  index = 1,
  total = 1,
  options: FailedToolCopyOptions = {},
): string {
  const limit = options.maxFieldChars ?? DEFAULT_CLIPBOARD_FIELD_LIMIT;
  const status = tool.durationMs != null ? `失败 · ${formatToolDuration(tool.durationMs)}` : "失败";
  const heading = total > 1 ? `[${index}/${total}] ${tool.name}` : tool.name;
  const idPart = tool.id ? `（调用 ID：${tool.id}）` : "";
  const lines = [`${heading}${idPart} · ${status}`];
  lines.push(formatField("入参", tool.input, limit));
  // 出参是需求要求的字段，始终输出（同一串时也在下面用它承担错误信息）。
  lines.push(formatField("出参", tool.output, limit));
  const errorText = tool.errorText?.trim();
  // 出参与错误同源（含只差前缀/空白）时不再重复一段，避免报告里同一串打两遍。
  if (errorText && normalizedFieldText(errorText) !== normalizedFieldText(tool.output)) {
    lines.push(formatErrorField(errorText, limit));
  }
  return lines.join("\n");
}

/** 多个失败工具的完整报告；无失败工具时返回空串（调用方据此提示）。 */
export function formatFailedToolReport(
  tools: readonly ToolActivityItem[],
  options: FailedToolCopyOptions = {},
): string {
  if (tools.length === 0) return "";
  const header = `工具调用失败详情（共 ${tools.length} 项）`;
  const totalLimit = options.maxTotalChars ?? DEFAULT_CLIPBOARD_TOTAL_LIMIT;
  const blocks: string[] = [];
  let used = header.length;
  for (let index = 0; index < tools.length; index += 1) {
    const block = formatFailedToolBlock(tools[index], index + 1, tools.length, options);
    const nextUsed = used + block.length + SECTION_RULE.length + 2;
    // 至少保留首块：即便单块已超整包预算，也给出可定位的第一条失败。
    if (totalLimit > 0 && blocks.length > 0 && nextUsed > totalLimit) break;
    blocks.push(block);
    used = nextUsed;
  }
  const omitted = tools.length - blocks.length;
  const tail = omitted > 0 ? `\n${SECTION_RULE}\n…（报告已截断：另有 ${omitted} 项未包含）` : "";
  return `${header}\n\n${blocks.join(`\n${SECTION_RULE}\n`)}${tail}`;
}

export interface FailedToolCopyToast {
  kind: "success" | "warning";
  message: string;
}

/** 复制动作的结果提示文案（纯函数，避免组件里散落字符串）。 */
export function failedToolCopyToast(count: number): FailedToolCopyToast {
  return count > 0
    ? { kind: "success", message: `已复制 ${count} 个失败工具调用（名称 / 入参 / 出参）` }
    : { kind: "warning", message: "当前会话没有失败的工具调用" };
}
