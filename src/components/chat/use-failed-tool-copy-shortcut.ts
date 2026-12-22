import { useCallback, useRef } from "react";
import type { MessageDisplayItem } from "./message-projection";
import {
  collectFailedToolActivities,
  failedToolCopyToast,
  formatFailedToolReport,
} from "./failed-tool-copy";
import { useGlobalShortcuts } from "../../hooks/use-global-shortcuts";
import { copyTextToClipboard } from "../../lib/clipboard-fallback";
import { toast } from "../Toast";

export interface UseFailedToolCopyShortcutOptions {
  /**
   * 是否注册快捷键（必填，opt-in）。隐藏工作区（多项目保活）与保活隐藏 pane
   * 一律传 false——隐藏实例仍在渲染、items 仍是全量历史，不门控会让每个
   * 保活会话的 window 监听各自响应同一次按键，复制与 toast 叠加触发。
   * 必填而非缺省 true：漏传时宁可没有快捷键，也不要多实例重复复制。
   */
  enabled: boolean;
}

/**
 * 应用级快捷键 `Mod+Shift+E`（macOS ⌘⇧E）：一键复制当前会话全部失败工具调用
 * 的「名称 / 入参 / 出参 / 错误」报告（纯逻辑在 failed-tool-copy.ts）。
 *
 * 关键约束：token 流每帧都会重渲染消息列表，`items` 因而每帧换新数组。
 * 因此 items 走 ref 保存最新值、handler 用 `useCallback([])` 保持身份恒定，
 * 避免 window keydown 监听在流式期间被反复重挂（同 use-global-shortcuts
 * 的 bindingsRef 模式）。让路规则全部由 useGlobalShortcuts 承担：IME 组合期、
 * 非 Mac 终端内的 Mod 组合、Monaco（allowInEditor）、Radix 弹层跨栈；
 * 注意输入目标内 Mod 组合**照常触发**（裸键才豁免），这正是快捷键能在输入框
 * 聚焦时使用的前提。
 */
export function useFailedToolCopyShortcut(
  items: readonly MessageDisplayItem[],
  options: UseFailedToolCopyShortcutOptions,
): void {
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const handler = useCallback(() => {
    void (async () => {
      const failed = collectFailedToolActivities(itemsRef.current);
      if (failed.length === 0) {
        toast.warning(failedToolCopyToast(0).message);
        return;
      }
      try {
        await copyTextToClipboard(formatFailedToolReport(failed));
        const notice = failedToolCopyToast(failed.length);
        if (notice.kind === "success") toast.success(notice.message);
        else toast.warning(notice.message);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        toast.error(`复制失败工具详情失败：${message}`);
      }
    })();
  }, []);

  useGlobalShortcuts([{ key: "e", mod: true, shift: true, handler }], {
    enabled: options.enabled,
  });
}
