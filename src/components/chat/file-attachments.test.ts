import { describe, expect, it } from "vitest";
import { clipboardFiles, isImageFile } from "./file-attachments";

function fakeFile(type: string, name = "f.bin"): File {
  return { type, name } as File;
}

describe("isImageFile", () => {
  it("按 MIME 前缀识别图片", () => {
    expect(isImageFile(fakeFile("image/png"))).toBe(true);
    expect(isImageFile(fakeFile("application/pdf"))).toBe(false);
    expect(isImageFile(fakeFile(""))).toBe(false);
  });
});

describe("clipboardFiles", () => {
  it("收集 kind=file 的剪贴板项", () => {
    const image = fakeFile("image/png");
    const pdf = fakeFile("application/pdf");
    const data = {
      items: [
        { kind: "string", getAsFile: () => null },
        { kind: "file", getAsFile: () => image },
        { kind: "file", getAsFile: () => pdf },
        { kind: "file", getAsFile: () => null },
      ],
    } as unknown as DataTransfer;
    expect(clipboardFiles(data)).toEqual([image, pdf]);
  });

  it("空数据返回空数组", () => {
    expect(clipboardFiles(null)).toEqual([]);
  });
});
