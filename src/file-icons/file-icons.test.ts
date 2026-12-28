import { describe, expect, it } from "vitest";
import { resolveFilePresentation } from "./resolveFilePresentation";
import { SETI_ICON_SVGS, getSetiIconSvgMarkup } from "./setiIconRegistry";

describe("file-icons", () => {
  it("resolves every bundled Seti SVG asset cleanly with sizing and fill attributes", () => {
    const names = Object.keys(SETI_ICON_SVGS);
    expect(names.length).toBeGreaterThanOrEqual(59);
    for (const iconName of names) {
      const markup = getSetiIconSvgMarkup(iconName);
      expect(markup).toContain('width="100%"');
      expect(markup).toContain('height="100%"');
      expect(markup).toContain('fill="#');
    }
  });

  it("maps folders, exact filenames, test suffixes, images, and markdown languages", () => {
    expect(resolveFilePresentation({ name: ".github", isDir: true }).iconName).toBe("github");
    expect(resolveFilePresentation({ name: ".git", isDir: true }).iconName).toBe("git_folder");
    expect(resolveFilePresentation({ name: "src", isDir: true }).iconName).toBe("folder");

    const testTsx = resolveFilePresentation({ path: "/repo/src/Button.test.tsx" });
    expect(testTsx.iconName).toBe("checkbox-unchecked");
    expect(testTsx.monacoLanguage).toBe("typescript");

    const readme = resolveFilePresentation({ path: "/repo/DESIGN.md" });
    expect(readme.iconName).toBe("markdown");
    expect(readme.isMarkdown).toBe(true);
    expect(readme.monacoLanguage).toBe("markdown");

    const image = resolveFilePresentation({ path: "/repo/public/app-logo.png" });
    expect(image.iconName).toBe("image");
    expect(image.isPreviewableImage).toBe(true);

    expect(resolveFilePresentation({ name: "Cargo.toml" }).iconName).toBe("rust");
    expect(resolveFilePresentation({ name: "vite.config.ts" }).iconName).toBe("vite");
    expect(resolveFilePresentation({ name: ".env.local" }).monacoLanguage).toBe("shell");
  });
});
