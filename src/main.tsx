import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "./styles/tailwind.css";
// 画板模块初始化时即注册字体，须在它的异步依赖开始执行前指定本地资源根。
import "./components/architecture/excalidraw-setup";
import App from "./App";
import { ToastProvider } from "./components/Toast";
import { QueryProvider } from "./components/providers/query-provider";
import { TooltipProvider } from "./components/ui/tooltip";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installClipboardWriteFallback } from "./lib/clipboard-fallback";

// WKWebView 下异步 Clipboard API 可能被拒（详见模块注释），先于任何 UI 安装兜底。
installClipboardWriteFallback();

if ("__TAURI_INTERNALS__" in window && /Mac/.test(navigator.userAgent)) {
  document.documentElement.dataset.vibrancy = "native";
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary label="页面">
      <QueryProvider>
        <ToastProvider>
          <TooltipProvider>
            <App />
          </TooltipProvider>
        </ToastProvider>
      </QueryProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
