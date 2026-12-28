import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn custom design-token merging", () => {
  it("dedupes control height tokens against numeric and keyword heights", () => {
    expect(cn("h-control-lg", "h-auto")).toBe("h-auto");
    expect(cn("h-control-md", "size-8")).toBe("size-8");
    expect(cn("size-control-sm", "size-6")).toBe("size-6");
    expect(cn("h-8", "h-control-md")).toBe("h-control-md");
    expect(cn("pointer-coarse:min-h-8", "pointer-coarse:min-h-control-touch")).toBe(
      "pointer-coarse:min-h-control-touch",
    );
  });

  it("dedupes dialog and viewport width tokens", () => {
    expect(cn("w-dialog-md", "w-full")).toBe("w-full");
    expect(cn("w-dialog-sm", "w-dialog-lg")).toBe("w-dialog-lg");
    expect(cn("w-nav-collapsed", "w-rail")).toBe("w-rail");
    expect(cn("max-w-dialog-max", "max-w-sm")).toBe("max-w-sm");
  });

  it("keeps font-size and color groups independent", () => {
    expect(cn("text-md", "text-xs")).toBe("text-xs");
    expect(cn("text-md", "text-foreground")).toBe("text-md text-foreground");
    expect(cn("text-2xs", "text-sm")).toBe("text-sm");
  });

  it("dedupes named z-index, radius, leading and blur tokens", () => {
    expect(cn("z-modal", "z-10")).toBe("z-10");
    expect(cn("rounded-inherit", "rounded-md")).toBe("rounded-md");
    expect(cn("leading-content", "leading-6")).toBe("leading-6");
    expect(cn("leading-6", "leading-content")).toBe("leading-content");
    expect(cn("backdrop-blur-overlay", "backdrop-blur-sm")).toBe("backdrop-blur-sm");
    expect(cn("backdrop-blur-glass", "backdrop-blur-sm")).toBe("backdrop-blur-sm");
  });
});
