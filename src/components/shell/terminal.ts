import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import { readCodeTypography } from "../../lib/design-tokens";

const terminalColors = {
  background: "#ffffff",
  foreground: "#262626",
  cursor: "#262626",
  selectionBackground: "#dce9f9",
  black: "#262626",
  red: "#cf222e",
  green: "#116329",
  yellow: "#9a6700",
  blue: "#0550ae",
  magenta: "#8250df",
  cyan: "#1b7c83",
  white: "#6b6b6b",
  brightBlack: "#525252",
  brightRed: "#a40e26",
  brightGreen: "#1a7f37",
  brightYellow: "#633c01",
  brightBlue: "#0969da",
  brightMagenta: "#6639ba",
  brightCyan: "#3192aa",
  brightWhite: "#858585",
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
