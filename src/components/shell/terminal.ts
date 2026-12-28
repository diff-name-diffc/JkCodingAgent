import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import { readCodeTypography } from "../../lib/design-tokens";

const terminalColors = {
  background: "#101114",
  foreground: "#e4e6ed",
  cursor: "#66b0ff",
  cursorAccent: "#101114",
  selectionBackground: "#234570",
  black: "#1d1f26",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#fbbf24",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#38bdf8",
  white: "#d4d8e3",
  brightBlack: "#6c7285",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#fde68a",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#7dd3fc",
  brightWhite: "#f4f6fb",
};

export function mountTerminal(element: HTMLElement) {
  const { fontFamily, fontSize } = readCodeTypography("xs");
  const term = new Terminal({
    convertEol: false,
    scrollback: 5000,
    cursorBlink: true,
    fontFamily,
    fontSize,
    theme: terminalColors,
    allowProposedApi: true,
  });

  const fitAddon = new FitAddon();
  const unicode11Addon = new Unicode11Addon();
  term.loadAddon(fitAddon);
  term.loadAddon(unicode11Addon);
  term.unicode.activeVersion = "11";

  term.open(element);
  try {
    const webglAddon = new WebglAddon();
    webglAddon.onContextLoss(() => {
      webglAddon.dispose();
    });
    term.loadAddon(webglAddon);
  } catch (error) {
    console.warn("终端无法启用 WebGL，使用默认渲染器", error);
  }

  function fit() {
    if (element.clientWidth && element.clientHeight) fitAddon.fit();
  }
  fit();
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(fit);
  });
  observer.observe(element);
  return {
    term,
    focus() {
      fit();
      term.refresh(0, term.rows - 1);
      term.focus();
    },
    dispose() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      term.dispose();
    },
  };
}
