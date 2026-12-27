import { create } from "zustand";

interface Draft {
  text: string;
  images: string[];
  uploading: number;
}

const EMPTY: Draft = { text: "", images: [], uploading: 0 };
const drafts = create<Record<string, Draft>>(() => ({}));

/** 只保存在内存。切换工作区时按线程恢复，删除会话同时清理。 */
export function useDraft(id: string) {
  return drafts((state) => state[id] ?? EMPTY);
}

export function editDraft(id: string, update: (draft: Draft) => Draft) {
  drafts.setState((state) => {
    const draft = update(state[id] ?? EMPTY);
    if (draft.text || draft.images.length || draft.uploading) return { ...state, [id]: draft };
    if (!state[id]) return state;
    const next = { ...state };
    delete next[id];
    return next;
  }, true);
}

export function discardDraft(id: string) {
  editDraft(id, () => EMPTY);
}

/** 删除线程会清掉上传计数。迟到的 IPC 回执不能重建草稿或写到其他会话。 */
export async function uploadToDraft<T>(
  id: string,
  items: readonly T[],
  upload: (item: T) => Promise<((draft: Draft) => Draft) | null>,
) {
  editDraft(id, (draft) => ({ ...draft, uploading: draft.uploading + 1 }));
  try {
    // 整批上传共享一次租期，删除会话后也不再提交下一份文件。
    for (const item of items) {
      const apply = await upload(item);
      if (!drafts.getState()[id]?.uploading) break;
      if (apply) editDraft(id, apply);
    }
  } finally {
    editDraft(id, (draft) => ({ ...draft, uploading: Math.max(0, draft.uploading - 1) }));
  }
}
