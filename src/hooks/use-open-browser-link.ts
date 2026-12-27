import { useCallback, useRef } from "react";
import { performBrowserAction } from "../components/browser/actions";
import { toast } from "../components/Toast";

/** 仅用户主动点击的链接打开面板。换会话后忽略上一条导航的回调。 */
export function useOpenBrowserLink(sessionId: string | null, onOpen: () => void) {
  const current = useRef(sessionId);
  current.current = sessionId;
  return useCallback(
    async (url: string) => {
      if (!sessionId) return;
      try {
        await performBrowserAction(sessionId, { kind: "navigate", url });
        if (current.current === sessionId) onOpen();
      } catch (error) {
        toast.error("打开链接失败：" + String(error));
      }
    },
    [sessionId, onOpen],
  );
}
