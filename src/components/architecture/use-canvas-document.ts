import { useCallback, useEffect, useRef, useState } from "react";
import { hashElementsVersion } from "@excalidraw/excalidraw";
import { createAutoSaveQueue } from "../../lib/auto-save-queue";
import type { ArchitectureCanvasMeta } from "../../types/architecture";
import { toast } from "../Toast";
import {
  canvasErrorMessage,
  clearLegacyScene,
  DEFAULT_CANVAS_NAME,
  deleteCanvasFile,
  EMPTY_CANVAS_SCENE,
  listCanvasFiles,
  loadCanvasFile,
  loadLegacyScene,
  readLastCanvasId,
  saveCanvasFile,
  sceneHasVisibleElements,
  writeLastCanvasId,
  type CanvasScene,
} from "./canvas-files";
import { removeCanvasMeta, upsertCanvasMeta } from "./canvas-file-list";

const BLANK = { id: null as string | null, name: DEFAULT_CANVAS_NAME };
type Identity = typeof BLANK;
type Canvas = { meta: Identity; scene: CanvasScene };

/** Excalidraw 恢复场景时重新分配文件表，只比较持久化的内容。 */
function sameFiles(a: CanvasScene["files"], b: CanvasScene["files"]) {
  if (a === b) return true;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((id) => a[id].dataURL === b[id]?.dataURL)
  );
}

export function useCanvasDocument() {
  const [canvases, setCanvases] = useState<ArchitectureCanvasMeta[]>([]);
  const [current, setCurrent] = useState(BLANK);
  const [epoch, setEpoch] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"saved" | "dirty" | "error">("saved");
  const switching = useRef(false);
  const draft = useRef({ ...BLANK, scene: EMPTY_CANVAS_SCENE, force: false });
  const version = useRef<number | null>(null);

  // 画板只在保存完成后切换。在途新建先回填 id，后续编辑继续写入同一个文件。
  const [queue] = useState(() =>
    createAutoSaveQueue({
      read: () => draft.current,
      async save(file) {
        if (!file.id && !file.force && !sceneHasVisibleElements(file.scene)) return file;
        const name = file.name;
        const meta = await saveCanvasFile(file.id, name, file.scene);
        file.id = meta.id;
        if (file.name === name) file.name = meta.name;
        file.force = false;
        writeLastCanvasId(meta.id);
        setCurrent({ id: meta.id, name: file.name });
        setCanvases((list) => upsertCanvasMeta(list, meta));
        return file;
      },
      onStatus: ({ error, dirty }) => setStatus(error ? "error" : dirty ? "dirty" : "saved"),
      onError: (message) => toast.error(`画板保存失败：${message}`),
    }),
  );

  const mount = useCallback(
    ({ meta, scene }: Canvas = { meta: BLANK, scene: EMPTY_CANVAS_SCENE }) => {
      draft.current = { id: meta.id, name: meta.name, scene, force: false };
      version.current = hashElementsVersion(scene.elements);
      setCurrent({ id: meta.id, name: meta.name });
      setEpoch((value) => value + 1);
      setLoadError("");
      writeLastCanvasId(meta.id);
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    async function restoreLast() {
      const list = await listCanvasFiles();
      if (cancelled) return;
      setCanvases(list);
      const lastId = readLastCanvasId();
      const file = list.find((item) => item.id === lastId) ?? list[0];
      if (file) {
        const loaded = await loadCanvasFile(file.id);
        if (!cancelled) mount(loaded);
        return;
      }
      const scene = loadLegacyScene();
      if (!scene || !sceneHasVisibleElements(scene)) return mount();
      const meta = await saveCanvasFile(null, DEFAULT_CANVAS_NAME, scene);
      if (cancelled) return;
      clearLegacyScene();
      setCanvases([meta]);
      mount({ meta, scene });
    }
    void restoreLast().catch((error) => {
      if (!cancelled) setLoadError(canvasErrorMessage(error));
    });
    return () => {
      cancelled = true;
      void queue.flush();
    };
  }, [attempt, mount, queue]);

  const handleSceneChange = useCallback(
    (scene: CanvasScene) => {
      if (switching.current) return;
      const file = draft.current;
      const previous = file.scene;
      file.scene = scene;
      // 选择、移动视口和鼠标悬停不需要重写画板。
      const hash = hashElementsVersion(scene.elements);
      if (
        version.current === hash &&
        previous.appState.viewBackgroundColor === scene.appState.viewBackgroundColor &&
        previous.appState.gridSize === scene.appState.gridSize &&
        previous.appState.gridStep === scene.appState.gridStep &&
        previous.appState.gridModeEnabled === scene.appState.gridModeEnabled &&
        sameFiles(previous.files, scene.files)
      )
        return;
      version.current = hash;
      if (!file.id && !file.force && !sceneHasVisibleElements(scene) && !queue.getStatus().dirty)
        return;
      queue.scheduleSave();
    },
    [queue],
  );

  async function changeFile(action: () => Promise<void>) {
    if (switching.current) return;
    switching.current = true;
    setBusy(true);
    try {
      if (await queue.flush()) await action();
    } catch (error) {
      toast.error(`画板操作失败：${canvasErrorMessage(error)}`);
    } finally {
      switching.current = false;
      setBusy(false);
    }
  }

  function openCanvas(id?: string) {
    if (id && id === current.id) return;
    return changeFile(async () => mount(id ? await loadCanvasFile(id) : undefined));
  }

  function deleteCanvas(id: string) {
    return changeFile(async () => {
      await deleteCanvasFile(id);
      const remaining = removeCanvasMeta(canvases, id);
      setCanvases((list) => removeCanvasMeta(list, id));
      if (draft.current.id === id) {
        // 删除成功后先解除绑定。下一份文件若损坏，不能继续写入刚删除的 id。
        mount();
        if (remaining[0]) mount(await loadCanvasFile(remaining[0].id));
      }
    });
  }

  async function saveNow(name?: string) {
    if (switching.current || !epoch) return;
    if (name?.trim()) {
      draft.current.name = name.trim();
      setCurrent({ id: draft.current.id, name: draft.current.name });
    }
    draft.current.force = true;
    queue.scheduleSave();
    if (await queue.flush()) toast.success("画板已保存");
  }

  return {
    epoch,
    current,
    canvases,
    busy,
    status,
    loadError,
    retry: () => {
      setLoadError("");
      setAttempt((value) => value + 1);
    },
    getScene: useCallback(() => draft.current.scene, []),
    handleSceneChange,
    openCanvas,
    deleteCanvas,
    saveNow,
  };
}
