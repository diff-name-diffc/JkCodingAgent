import { useRef } from "react";
import type { ShortcutBinding } from "../lib/keyboard-bindings";
import { useGlobalShortcuts } from "./use-global-shortcuts";

export interface ChatShortcutHandlers {
  onToggleCommandPalette?: () => void;
  onNewConversation?: () => void;
  onToggleSidebar?: () => void;
  onFocusPrompt?: () => void;
}

/**
 * 聊天快捷键：Mod+K 命令面板、Mod+N 新对话、Mod+B 侧栏、Mod+L 聚焦输入框。
 * 平台映射、IME 组合期、终端/编辑器/输入目标与 Radix 弹层让路统一在
 * keyboard-bindings 判定层完成。
 */
export function useChatShortcuts(handlers: ChatShortcutHandlers, options?: { enabled?: boolean }) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const bindings: ShortcutBinding[] = [
    { key: "k", mod: true, handler: () => handlersRef.current.onToggleCommandPalette?.() },
    { key: "n", mod: true, handler: () => handlersRef.current.onNewConversation?.() },
    { key: "b", mod: true, handler: () => handlersRef.current.onToggleSidebar?.() },
    { key: "l", mod: true, handler: () => handlersRef.current.onFocusPrompt?.() },
  ];

  useGlobalShortcuts(bindings, options);
}
