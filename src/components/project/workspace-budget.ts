/**
 * 工作区空间预算：纯函数模块（无 DOM、无副作用、可单测）。
 *
 * 输入视口尺寸与各开关/宽度偏好，输出每个区域的像素尺寸与有序降级记录。
 * 布局约束：
 *   - 双栏协作：对话最低 460px、代码最低 520px，分隔条 8px；
 *   - 不满足两面板最低宽度时先收导航，再改单栏；
 *   - 主区剩余可用高不得低于 320px；
 *   - 窗口变小触发的是临时适配，不覆盖用户保存的偏好（偏好是冻结输入，
 *     自动适配只体现在输出与 degradations 里）。
 *
 * 默认值对应 16px 根字号的桌面窗口，运行时由 readWorkspaceChrome 传入实时 CSS 尺寸。
 */

interface WorkspaceChromeSizes {
  /** 全局应用 rail 宽，包含图标下方的入口文字。 */
  railWidth: number;
  /** 上下文导航收起时保留的展开按钮栏宽。 */
  collapsedNavWidth: number;
  /** 顶栏高（拖拽安全区）。 */
  titlebarHeight: number;
  /** 上下文导航（会话栏）允许范围。 */
  navMin: number;
  navMax: number;
  /** 中央分屏分隔条宽。 */
  splitterWidth: number;
  /** 终端 dock 高度范围。 */
  terminalMinHeight: number;
  terminalMaxHeight: number;
  /** 主区剩余可用高下限。 */
  minMainHeight: number;
  /** 双栏时对话面板最小宽。 */
  minChatWidth: number;
  /** 双栏时编辑面板最小宽。 */
  minEditorWidth: number;
}

/**
 * 终端 dock 高度范围（单一出处）：workspace-prefs 的 sanitize 与
 * ShellTerminalPanel 的拖拽钳制共用，避免三处字面量漂移。
 */
export const TERMINAL_HEIGHT_LIMITS = { min: 100, max: 600 } as const;

export const DEFAULT_CHROME: WorkspaceChromeSizes = {
  railWidth: 72,
  collapsedNavWidth: 40,
  titlebarHeight: 36,
  navMin: 216,
  navMax: 320,
  splitterWidth: 8,
  terminalMinHeight: TERMINAL_HEIGHT_LIMITS.min,
  terminalMaxHeight: TERMINAL_HEIGHT_LIMITS.max,
  minMainHeight: 320,
  minChatWidth: 460,
  minEditorWidth: 520,
};

export interface WorkspaceBudgetInput {
  viewportWidth: number;
  viewportHeight: number;
  chrome?: Partial<WorkspaceChromeSizes>;
  /** 用户偏好：导航展开。 */
  navOpen: boolean;
  navWidthPref: number;
  /** 用户偏好：终端 dock 打开与其高度。 */
  terminalOpen: boolean;
  terminalHeightPref: number;
  /** 用户请求双栏（会话 + 编辑器同时可见）。 */
  dualPaneRequested: boolean;
  /** 双栏时编辑器占比偏好（0–1）。 */
  editorRatioPref: number;
}

type WorkspaceDegradation =
  | { kind: "terminal-height-clamped"; from: number; to: number }
  | { kind: "main-height-below-min"; height: number }
  | { kind: "nav-collapsed" }
  | { kind: "single-column"; reason: string };

export interface WorkspaceBudget {
  railWidth: number;
  collapsedNavWidth: number;
  /** 临时适配后的导航宽（0 = 收起）。 */
  navWidth: number;
  navFits: boolean;
  /** 临时适配后的终端高度（0 = 关闭）。 */
  terminalHeight: number;
  /** 中央主区可用宽。 */
  mainWidth: number;
  /** 主区（workbench）可用高。 */
  mainHeight: number;
  dualPane: boolean;
  chatWidth: number;
  editorWidth: number;
  splitterWidth: number;
  /** 有序降级记录（先发生的在前）。 */
  degradations: WorkspaceDegradation[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 终端高度拖拽的钳制边界：拖拽逻辑下沉到 ShellTerminalPanel 后，
 * 面板拿不到视口，在 mousedown 时以 window.innerHeight 调一次得到与
 * resolveWorkspaceBudget 完全同口径的 {min,max}，避免松手后预算重钳产生跳变。
 * 视口相关上限 = viewportHeight - titlebarHeight - minMainHeight（与预算垂直段一致）。
 */
export function terminalDragBounds(
  viewportHeight: number,
  chrome: Partial<WorkspaceChromeSizes> = DEFAULT_CHROME,
): { min: number; max: number } {
  const merged: WorkspaceChromeSizes = { ...DEFAULT_CHROME, ...chrome };
  const maxByMain = Math.max(
    merged.terminalMinHeight,
    viewportHeight - merged.titlebarHeight - merged.minMainHeight,
  );
  return {
    min: merged.terminalMinHeight,
    max: Math.min(merged.terminalMaxHeight, maxByMain),
  };
}

/**
 * 计算工作区空间预算。三步降级树：
 *   1 终端高度压缩 → 2 导航临时收起 → 3 双栏转单栏。
 * 任何一步都不修改输入偏好；输出即「本帧应渲染的尺寸」。
 */
export function resolveWorkspaceBudget(input: WorkspaceBudgetInput): WorkspaceBudget {
  const chrome: WorkspaceChromeSizes = { ...DEFAULT_CHROME, ...input.chrome };
  const degradations: WorkspaceDegradation[] = [];

  const availableWidth = Math.max(0, input.viewportWidth - chrome.railWidth);

  // ── 导航 ────────────────────────────────────────────────
  let navWidth = 0;
  const preferred = clamp(input.navWidthPref, chrome.navMin, chrome.navMax);
  const navFits = availableWidth - preferred >= chrome.minChatWidth;
  if (input.navOpen) {
    // 收起导航前至少保证单栏对话最小宽
    if (navFits) {
      navWidth = preferred;
    } else {
      degradations.push({ kind: "nav-collapsed" });
    }
  }

  const collapsedNavWidth = navWidth === 0 ? chrome.collapsedNavWidth : 0;
  const mainWidth = Math.max(0, availableWidth - navWidth - collapsedNavWidth);

  // ── 双栏 / 单栏 ─────────────────────────────────────────
  let dualPane = false;
  let chatWidth = mainWidth;
  let editorWidth = 0;
  let splitterWidth = 0;
  if (input.dualPaneRequested) {
    const required = chrome.minChatWidth + chrome.splitterWidth + chrome.minEditorWidth;
    if (mainWidth >= required) {
      const inner = mainWidth - chrome.splitterWidth;
      const ratio = clamp(input.editorRatioPref, 0, 1);
      editorWidth = clamp(
        Math.round(inner * ratio),
        chrome.minEditorWidth,
        inner - chrome.minChatWidth,
      );
      chatWidth = inner - editorWidth;
      splitterWidth = chrome.splitterWidth;
      dualPane = true;
    } else {
      degradations.push({
        kind: "single-column",
        reason: `主区 ${mainWidth}px 不足双栏最低 ${required}px`,
      });
    }
  }

  // ── 垂直预算 ────────────────────────────────────────────
  let terminalHeight = 0;
  if (input.terminalOpen) {
    const bounds = terminalDragBounds(input.viewportHeight, chrome);
    terminalHeight = clamp(input.terminalHeightPref, bounds.min, bounds.max);
    if (terminalHeight !== input.terminalHeightPref) {
      degradations.push({
        kind: "terminal-height-clamped",
        from: input.terminalHeightPref,
        to: terminalHeight,
      });
    }
  }
  const mainHeight = Math.max(0, input.viewportHeight - chrome.titlebarHeight - terminalHeight);
  if (mainHeight < chrome.minMainHeight) {
    degradations.push({ kind: "main-height-below-min", height: mainHeight });
  }

  return {
    railWidth: chrome.railWidth,
    collapsedNavWidth,
    navWidth,
    navFits,
    terminalHeight,
    mainWidth,
    mainHeight,
    dualPane,
    chatWidth,
    editorWidth,
    splitterWidth,
    degradations,
  };
}

/**
 * 拖拽期双栏瞬时宽度：与 resolveWorkspaceBudget 的双栏钳制
 * 同口径（minEditorWidth ≤ editor ≤ inner - minChatWidth）。拖拽中在
 * ProjectWorkbenchContent 本地重算（不写持久化偏好、不触发 ProjectPage
 * 全树重渲染），mouseup 才经 onEditorPaneRatioChange 一次性写回。
 * 入参为预算输出的双栏宽度（已不含 splitter），inner = chat + editor。
 */
export function splitDualPaneWidths(
  chatWidth: number,
  editorWidth: number,
  ratio: number,
  chrome: Pick<WorkspaceChromeSizes, "minChatWidth" | "minEditorWidth"> = DEFAULT_CHROME,
): { chatWidth: number; editorWidth: number } {
  const inner = Math.max(0, chatWidth + editorWidth);
  const editor = clamp(
    Math.round(inner * clamp(ratio, 0, 1)),
    Math.min(chrome.minEditorWidth, inner),
    Math.max(Math.min(chrome.minEditorWidth, inner), inner - chrome.minChatWidth),
  );
  return { chatWidth: inner - editor, editorWidth: editor };
}
