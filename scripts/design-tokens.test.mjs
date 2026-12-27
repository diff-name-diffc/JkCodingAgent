import { readFileSync } from "node:fs";
import postcss from "postcss";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cn } from "../src/lib/cn";
import { readCodeTypography, readWorkspaceChrome } from "../src/lib/design-tokens";
import { checkJsxMetrics, createTokenChecker } from "./design-tokens.mjs";

const css = postcss.parse(
  readFileSync(new URL("../src/styles/tailwind.css", import.meta.url), "utf8"),
);
const check = createTokenChecker(css);

describe("桌面尺寸和代码排版复用 CSS", () => {
  const tokens = new Map();
  const app = postcss.parse(readFileSync(new URL("../src/App.css", import.meta.url), "utf8"));
  app.walkRules(":root", (rule) => {
    if (rule.parent.name !== "media") rule.walkDecls((decl) => tokens.set(decl.prop, decl.value));
  });
  function setRoot(fontSize, values = tokens) {
    vi.stubGlobal("document", { documentElement: {} });
    vi.stubGlobal("getComputedStyle", () => ({
      fontSize,
      getPropertyValue: (key) => values.get(key) ?? "",
    }));
  }
  afterEach(() => vi.unstubAllGlobals());
  it("默认尺寸等于应用基础值，根字号变化后按比例计算", () => {
    setRoot("16px");
    expect(readWorkspaceChrome()).toEqual({
      railWidth: 72,
      collapsedNavWidth: 40,
      titlebarHeight: 36,
    });
    expect(readCodeTypography("sm")).toMatchObject({ fontSize: 13, lineHeight: 22, space: 4 });
    setRoot("20px");
    expect(readWorkspaceChrome().railWidth).toBe(90);
    expect(readCodeTypography("xs")).toMatchObject({ fontSize: 15, lineHeight: 25, space: 5 });
  });
  it("缺失或无效的令牌直接报错，避免虚拟行高为零", () => {
    setRoot("16px", new Map());
    expect(readWorkspaceChrome).toThrow("--size-rail");
    setRoot("16px", new Map(tokens).set("--line-height-code", "0"));
    expect(() => readCodeTypography("sm")).toThrow("--line-height-code");
  });
});

describe("项目设计令牌", () => {
  it.each([
    "gap-2.5",
    "hover:-mx-1",
    "sm:px-6",
    "md:max-w-chat-column",
    "left-rail",
    "w-nav-collapsed",
    "@max-3xs:py-2",
    "basis-48",
    "max-w-3/4",
    "@md:grid-cols-2",
    "pointer-coarse:min-h-control-touch",
    "[&_svg]:size-icon-md",
    "-translate-x-1/2",
    "rounded-t-lg",
    "rounded-full",
    "rounded-inherit",
    "text-sm/5",
    "text-foreground/80",
    "z-modal-content",
    "leading-content",
  ])("接受 %s", (token) => expect(check(token)).toBeUndefined());

  it.each([
    "gap-4.5",
    "m-22",
    "sm:-mt-[3px]",
    "ps-(--odd)",
    "hover:!start-[5px]",
    "p-998",
    "w-122",
    "w-17",
    "hover:basis-[10px]",
    "h-control-xxl",
    "size-[14px]!",
    "w-2/0",
    "rounded",
    "rounded-t",
    "rounded-2xl",
    "rounded-s-[6px]",
    "text-3xl",
    "text-sm/[17px]",
    "leading-44",
    "z-900",
    "z-[999]",
    "bg-slate-900",
    "text-purple-700",
    "text-[14px]",
    "font-[560]",
    "[&_h1]:[font-size:17px]",
    "hover:[border-radius:1em]",
    "[line-height:22px]",
    "[padding-left:13px]",
    "md:grid-cols-[1fr_255px]",
    "min-[714px]:px-4",
    "2xl:mt-4",
    "max-2xl:gap-2",
    "[@media(width>651px)]:gap-4",
    "border-spacing-x-[13px]",
    "stroke-[1.7]",
    "focus-visible:outline-offset-[-2px]",
  ])("拦截 %s", (token) => expect(check(token)).toBeTruthy());

  it("Tailwind 定义的命名尺寸、层级和行高都参与 cn 冲突消解", () => {
    const prefixes = { spacing: "h", "z-index": "z", leading: "leading" };
    const checked = [];
    css.walkAtRules("theme", (rule) =>
      rule.walkDecls(/^--(spacing|z-index|leading)-/, (decl) => {
        const [, group, name] = decl.prop.match(/^--(spacing|z-index|leading)-(.+)$/);
        const key = prefixes[group] + "-" + name;
        const override = prefixes[group] + "-4";
        expect(cn(key, override)).toBe(override);
        checked.push(key);
      }),
    );
    expect(checked).toContain("h-control-sm");
  });

  it("识别 JSX 对象引用、条件、属性和负值，允许动态几何和 CSS 变量", () => {
    const source = ts.createSourceFile(
      "Panel.tsx",
      [
        'const bad = { gap: "0.7rem", paddingLeft: -3, borderRadius: 11 } as const;',
        'const panel = <Panel size={19} style={open ? {...bad, fontSize:"9px"}: {width:350}} />;',
        'const list = <List size="sm" style={{height:rows.getTotalSize(), margin:0, width:drag, padding:"var(--space-2)"}} />;',
      ].join("\n"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const errors = [];
    checkJsxMetrics(source, (_, detail) => errors.push(detail));
    expect(errors).toEqual([
      "size: 19",
      "gap: 0.7rem",
      "paddingLeft: 3",
      "borderRadius: 11",
      "fontSize: 9px",
      "width: 350",
    ]);
  });
});
