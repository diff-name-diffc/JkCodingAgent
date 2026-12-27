import { describe, expect, it } from "vitest";
import { discardDraft, editDraft, uploadToDraft } from "./composer-store";

function read(id: string) {
  let value;
  editDraft(id, (draft) => {
    value = { ...draft };
    return draft;
  });
  return value;
}

describe("会话草稿", () => {
  it("上传完成时保留在途编辑与其他会话输入", async () => {
    const first = uploadToDraft("a", [0], async () => (draft) => ({
      ...draft,
      images: [...draft.images, "photo"],
    }));
    const second = uploadToDraft("a", [0], async () => (draft) => ({
      ...draft,
      text: draft.text + " file",
    }));
    editDraft("b", (draft) => ({ ...draft, text: "第二个会话" }));
    editDraft("a", (draft) => ({ ...draft, text: "新内容" }));
    expect(read("a")).toMatchObject({ uploading: 2 });
    await Promise.all([first, second]);
    expect(read("a")).toEqual({ text: "新内容 file", images: ["photo"], uploading: 0 });
    expect(read("b")).toEqual({ text: "第二个会话", images: [], uploading: 0 });
    discardDraft("a");
    discardDraft("b");
  });
  it("迟到的附件不能复活已删除的会话草稿", async () => {
    const calls: string[] = [];
    const task = uploadToDraft("gone", ["first", "next"], async (name) => {
      calls.push(name);
      return (draft) => ({ ...draft, text: "late" });
    });
    discardDraft("gone");
    await task;
    expect(calls).toEqual(["first"]);
    expect(read("gone")).toEqual({ text: "", images: [], uploading: 0 });
  });
  it("错误向上传递，计数归零", async () => {
    await expect(
      uploadToDraft("fail", [0], async () => {
        throw new Error("无权限");
      }),
    ).rejects.toThrow("无权限");
    expect(read("fail")).toMatchObject({ uploading: 0 });
  });
});
