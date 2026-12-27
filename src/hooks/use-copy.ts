import { useEffect, useRef, useState } from "react";
import { copyTextToClipboard } from "../lib/clipboard-fallback";
import { toast } from "../components/Toast";

export function useCopy(text: string) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await copyTextToClipboard(text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      toast.error("复制失败：" + String(error));
    }
  }
  return { copied, copy };
}
