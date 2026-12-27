/** 架构画板文件元数据（镜像后端 `ArchitectureCanvasMeta`，camelCase）。 */
export interface ArchitectureCanvasMeta {
  id: string;
  name: string;
  /** epoch 毫秒。 */
  createdAt: number;
  updatedAt: number;
}

/** 画板文件完整载荷：元数据 + `.excalidraw` 场景 JSON 原文。 */
export interface ArchitectureCanvasFile {
  meta: ArchitectureCanvasMeta;
  dataJson: string;
}
