export type HomeSpace = "chat" | "projects" | "architecture";
type Action = HomeSpace | { open: string } | { close: string };

interface Navigation {
  page: HomeSpace | { projectId: string };
  opened: string[];
  hasCanvas: boolean;
}

export const initialNavigation: Navigation = { page: "chat", opened: [], hasCanvas: false };

// 确认关闭和选择目录都可能异步返回，始终从最新的工作区列表计算去向。
export function navigate(state: Navigation, action: Action): Navigation {
  if (typeof action === "string") {
    return { ...state, page: action, hasCanvas: state.hasCanvas || action === "architecture" };
  }
  if ("open" in action) {
    const id = action.open;
    const opened = state.opened.includes(id) ? state.opened : [...state.opened, id];
    return { ...state, opened, page: { projectId: id } };
  }
  const opened = state.opened.filter((id) => id !== action.close);
  const { page } = state;
  if (typeof page === "string" || page.projectId !== action.close) return { ...state, opened };
  const last = opened[opened.length - 1];
  return { ...state, opened, page: last ? { projectId: last } : "projects" };
}
