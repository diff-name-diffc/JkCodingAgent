/** 画布阻断原因：渲染崩溃（ErrorBoundary 捕获）。 */
export type CanvasBlockInfo = { kind: "crash"; message: string; stack?: string };
