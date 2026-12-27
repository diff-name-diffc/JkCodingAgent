function pixels(style: CSSStyleDeclaration, token: string) {
  const rem = Number.parseFloat(style.fontSize);
  const value = style.getPropertyValue(token).trim();
  if (!/^(?:\d+|\d*\.\d+)rem$/.test(value))
    throw new Error(`期望 ${token} 为 rem 刻度，实际为 ${value}`);
  return Number.parseFloat(value) * rem;
}

export function readSpacing() {
  return pixels(getComputedStyle(document.documentElement), "--space-1");
}

export function readWorkspaceChrome() {
  const style = getComputedStyle(document.documentElement);
  return {
    railWidth: pixels(style, "--size-rail"),
    collapsedNavWidth: pixels(style, "--size-nav-collapsed"),
    titlebarHeight: pixels(style, "--size-window-toolbar"),
  };
}

/** 编辑器、虚拟行和终端需要像素值，在初始化时读取应用的 rem 基值。 */
export function readCodeTypography(size: "xs" | "sm") {
  const style = getComputedStyle(document.documentElement);
  const fontSize = pixels(style, `--font-size-${size}`);
  const lineRatio = Number(style.getPropertyValue("--line-height-code"));
  if (!Number.isFinite(lineRatio) || lineRatio <= 0) throw new Error("无效的 --line-height-code");
  return {
    fontSize,
    fontFamily: style.getPropertyValue("--font-mono").trim(),
    lineHeight: Math.ceil(fontSize * lineRatio),
    space: pixels(style, "--space-1"),
  };
}
