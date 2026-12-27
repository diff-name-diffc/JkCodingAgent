import { useEffect, useState } from "react";
import { readWorkspaceChrome } from "../lib/design-tokens";
import {
  resolveWorkspaceBudget,
  type WorkspaceBudget,
  type WorkspaceBudgetInput,
} from "../components/project/workspace-budget";

type BudgetPrefs = Omit<WorkspaceBudgetInput, "viewportWidth" | "viewportHeight">;

function readViewport() {
  return {
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    chrome: readWorkspaceChrome(),
  };
}

/**
 * 视口尺寸跟踪（rAF 合帧）+ 偏好 → 每帧空间预算。
 * 偏好是冻结输入：窄窗的临时适配只体现在预算输出与 degradations 中，
 * 调用方不得把适配结果写回偏好（见 workspace-budget.ts 头注释）。
 */
export function useWorkspaceBudget(prefs: BudgetPrefs): WorkspaceBudget {
  const [viewport, setViewport] = useState(readViewport);

  useEffect(() => {
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setViewport(readViewport()));
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return resolveWorkspaceBudget({
    ...viewport,
    ...prefs,
    chrome: { ...viewport.chrome, ...prefs.chrome },
  });
}
