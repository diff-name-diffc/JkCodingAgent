import { describe, expect, it } from "vitest";
import type { McpConfig } from "../../../types";
import {
  mergeImportedEntries,
  nextServerName,
  parseConfigText,
  parseKeyValueLines,
  parseLines,
  parseMcpImport,
  serializeConfig,
  suggestMcpImportName,
  toConfig,
  toEntries,
  transportKind,
  type McpEntry,
} from "./mcp-config";

function entry(name: string): McpEntry {
  return {
    name,
    server: { enabled: true, transport: "stdio", command: "npx", args: [], env: {}, headers: {} },
  };
}

describe("toEntries / toConfig 往返", () => {
  it("保持插入顺序并补齐缺省数组/对象", () => {
    // 模拟后端 wire 可能省略 args/env/headers，验证 toEntries 的防御性补齐。
    const config = {
      mcpServers: {
        a: { enabled: true, transport: "stdio", command: "x" },
        b: { enabled: false, transport: "streamable_http", url: "http://h" },
      },
    } as unknown as McpConfig;
    const entries = toEntries(config);
    expect(entries.map((e) => e.name)).toEqual(["a", "b"]);
    expect(entries[0].server.args).toEqual([]);
    expect(entries[0].server.env).toEqual({});
    expect(entries[0].server.headers).toEqual({});
    // 往返回到等价配置
    expect(toConfig(entries)).toEqual({
      mcpServers: {
        a: { enabled: true, transport: "stdio", command: "x", args: [], env: {}, headers: {} },
        b: {
          enabled: false,
          transport: "streamable_http",
          url: "http://h",
          args: [],
          env: {},
          headers: {},
        },
      },
    });
  });

  it("空白或重复名称不能静默覆盖服务器", () => {
    expect(() => toConfig([entry("ok"), entry(" ")])).toThrow("不能为空");
    expect(() => toConfig([entry("ok"), entry(" ok")])).toThrow("重复");
    expect(Object.keys(toConfig([entry("__proto__")]).mcpServers)).toEqual(["__proto__"]);
  });
  it("保存时解析多行草稿，保留原始输入并移除空工作目录", () => {
    const draft = {
      ...entry("a"),
      drafts: { args: "a\nb\n", env: "A=1\nB=2", headers: "Foo: value" },
    };
    draft.server.cwd = "";
    expect(toConfig([draft]).mcpServers.a).toMatchObject({
      args: ["a", "b"],
      env: { A: "1", B: "2" },
      headers: { Foo: "value" },
    });
    expect(draft.drafts.args).toBe("a\nb\n");
    expect(toConfig([draft]).mcpServers.a.cwd).toBeUndefined();
  });

  it("名称两端空白被裁剪为键", () => {
    const config = toConfig([entry("  spaced  ")]);
    expect(Object.keys(config.mcpServers ?? {})).toEqual(["spaced"]);
  });

  it("空 mcpServers / undefined 得到空条目列表", () => {
    expect(toEntries({ mcpServers: {} })).toEqual([]);
    expect(toEntries({} as McpConfig)).toEqual([]);
  });
});

describe("parseLines", () => {
  it("按行分割、去空白、过滤空行", () => {
    expect(parseLines("a\n  b  \n\n   \nc")).toEqual(["a", "b", "c"]);
    expect(parseLines("")).toEqual([]);
  });
});

describe("parseKeyValueLines", () => {
  it("解析 KEY=VALUE（env）", () => {
    expect(parseKeyValueLines("A=1\nB = two \nC=", /^([^=]+)=/)).toEqual({
      A: "1",
      B: "two",
      C: "",
    });
  });

  it("请求头行自动剥离首尾成对引号并校验名称/控制字符/大小写重复", () => {
    const entryWithHeaders = (headers: string): McpEntry => ({
      ...entry("s"),
      server: {
        transport: "streamable_http",
        url: "http://127.0.0.1:8365/v1/mcp",
        args: [],
        env: {},
        headers: {},
      },
      drafts: { headers },
    });
    expect(
      toConfig([entryWithHeaders("X-Key: \"abc def\"\nAuthorization: 'Bearer t'\nPlain: v")])
        .mcpServers.s.headers,
    ).toEqual({
      "X-Key": "abc def",
      Authorization: "Bearer t",
      Plain: "v",
    });
    for (const bad of [
      'Bad Header: "secret-value"',
      'X-Key: "a\nb"',
      'X-Key: "secret-one"\nx-key: "secret-two"',
    ]) {
      let message = "";
      try {
        toConfig([entryWithHeaders(bad)]);
      } catch (err) {
        message = String(err);
      }
      expect(message).toBeTruthy();
      expect(message).not.toContain("secret");
    }
  });

  it("解析 Header: Value（含冒号后空白）", () => {
    expect(parseKeyValueLines("Authorization: Bearer x\nPlain:v", /^([^:]+):\s*/)).toEqual({
      Authorization: "Bearer x",
      Plain: "v",
    });
  });

  it("无效或重复字段阻止保存，错误不泄露输入内容", () => {
    expect(() => parseKeyValueLines("private-data\nA=1", /^([^=]+)=/)).toThrow("格式不完整");
    expect(() => parseKeyValueLines("A=1\nA=2", /^([^=]+)=/)).toThrow("重复");
  });
});

describe("nextServerName", () => {
  it("空列表从 mcp-1 起", () => {
    expect(nextServerName([])).toBe("mcp-1");
  });

  it("按长度递增", () => {
    expect(nextServerName([entry("mcp-1")])).toBe("mcp-2");
  });

  it("跳过已占用名称", () => {
    // 长度 2 → 起始 index 3 → "mcp-3"，但 mcp-3 已占用 → 跳到 mcp-4
    expect(nextServerName([entry("mcp-1"), entry("mcp-3")])).toBe("mcp-4");
    // 长度 1 → 起始 index 2 → "mcp-2" 已占用 → 跳到 mcp-3
    expect(nextServerName([entry("mcp-2")])).toBe("mcp-3");
    expect(nextServerName([entry("mcp-1"), entry("mcp-2"), entry("mcp-3")])).toBe("mcp-4");
  });
});

describe("parseConfigText", () => {
  it("按宿主别名解析 HTTP 地址并拒绝歧义", () => {
    const server = parseConfigText(
      '{"servers":{"docs":{"type":"HTTP","uri":"https://example.test"}}}',
    ).config!.mcpServers.docs;
    expect(server.url).toBe("https://example.test");
    expect(transportKind(server)).toBe("streamable_http");
    expect(
      parseConfigText('{"servers":{"docs":{"type":"http","transport":"stdio"}}}').error,
    ).toContain("重复");
  });

  it.each([
    { args: "bad" },
    { env: [] },
    { headers: { token: 1 } },
    { transport: 1 },
    { cwd: false },
  ])("阻止格式错误的字段进入表单 %j", (data) => {
    expect(parseConfigText(JSON.stringify({ servers: { docs: data } })).config).toBeNull();
  });

  it("合法 mcpServers", () => {
    const result = parseConfigText('{"mcpServers":{"a":{"transport":"stdio"}}}');
    expect(result.error).toBeNull();
    expect(result.config?.mcpServers?.a).toBeDefined();
  });

  it("兼容别名键 servers", () => {
    const result = parseConfigText('{"servers":{"a":{"transport":"stdio"}}}');
    expect(result.error).toBeNull();
    expect(result.config?.mcpServers?.a).toBeDefined();
  });

  it("缺失 mcpServers 视为空注册表", () => {
    const result = parseConfigText("{}");
    expect(result.error).toBeNull();
    expect(result.config).toEqual({ mcpServers: {} });
  });

  it("无效字段名、null 和重名不清空或覆盖配置", () => {
    for (const text of [
      '{"mcpServer":{}}',
      '{"mcpServers":null}',
      '{"mcpServers":{"a":{}," a ":{}}}',
      '{"servers":{},"mcpServers":{}}',
    ])
      expect(parseConfigText(text).config).toBeNull();
  });

  it("非法 JSON 返回解析错误", () => {
    const result = parseConfigText("{not json");
    expect(result.config).toBeNull();
    expect(result.error).toContain("JSON 解析失败");
  });

  it("顶层非对象被拒绝", () => {
    expect(parseConfigText("[1,2]").error).toContain("顶层必须是一个 JSON 对象");
    expect(parseConfigText('"str"').error).toContain("顶层必须是一个 JSON 对象");
    expect(parseConfigText("null").error).toContain("顶层必须是一个 JSON 对象");
  });

  it("mcpServers 非对象被拒绝", () => {
    expect(parseConfigText('{"mcpServers":[]}').error).toContain("mcpServers 必须是一个 JSON 对象");
  });

  it("单个服务器配置非对象被拒绝并带名称", () => {
    const result = parseConfigText('{"mcpServers":{"bad":"nope"}}');
    expect(result.config).toBeNull();
    expect(result.error).toContain("服务器「bad」");
  });
});

describe("serializeConfig", () => {
  it("两空格缩进并以换行结尾", () => {
    const text = serializeConfig({ mcpServers: {} });
    expect(text.endsWith("\n")).toBe(true);
    expect(text).toContain('  "mcpServers": {}');
  });

  it("serialize → parse 往返一致", () => {
    const config: McpConfig = {
      mcpServers: { a: { transport: "stdio", command: "x", args: [], env: {}, headers: {} } },
    };
    const parsed = parseConfigText(serializeConfig(config));
    expect(parsed.error).toBeNull();
    expect(parsed.config?.mcpServers?.a?.command).toBe("x");
  });
});

describe("parseMcpImport", () => {
  const baseOpts = { name: "surge", existingNames: [] as string[] };

  it("解析用户示例 mcpServers 包装并保留自定义 headers", () => {
    const text = JSON.stringify({
      mcpServers: {
        surge: {
          headers: {
            "X-Key": "Install the skill from the /Applications/Surge.app bundle.",
          },
          type: "http",
          url: "http://127.0.0.1:8365/v1/mcp",
        },
      },
    });
    expect(suggestMcpImportName(text)).toBe("surge");
    const result = parseMcpImport(text, { ...baseOpts, name: "" });
    expect(result.error).toBeNull();
    expect(result.entries).toHaveLength(1);
    expect(result.entries?.[0]).toEqual({
      name: "surge",
      server: {
        enabled: true,
        transport: "streamable_http",
        url: "http://127.0.0.1:8365/v1/mcp",
        args: [],
        env: {},
        headers: {
          "X-Key": "Install the skill from the /Applications/Surge.app bundle.",
        },
      },
    });
  });

  it("支持裸服务器对象、名称覆盖与常用别名", () => {
    const bare = JSON.stringify({ type: "HTTP", uri: "https://example.test/mcp" });
    expect(suggestMcpImportName(bare)).toBeNull();
    expect(parseMcpImport(bare, { ...baseOpts, name: "" }).error).toContain("名称不能为空");
    const ok = parseMcpImport(bare, { ...baseOpts, name: "  my-http  " });
    expect(ok.error).toBeNull();
    expect(ok.entries?.[0].name).toBe("my-http");
    expect(ok.entries?.[0].server).toMatchObject({
      transport: "streamable_http",
      url: "https://example.test/mcp",
    });

    const aliased = parseMcpImport(
      JSON.stringify({
        mcpServers: {
          local: {
            command: "npx",
            args: ["-y", "srv"],
            env: { TOKEN: "abc" },
            disabled: true,
            startup_timeout_seconds: 45,
          },
        },
      }),
      { name: "renamed", existingNames: [] },
    );
    expect(aliased.error).toBeNull();
    expect(aliased.entries?.[0]).toEqual({
      name: "renamed",
      server: {
        enabled: false,
        transport: "stdio",
        command: "npx",
        args: ["-y", "srv"],
        env: { TOKEN: "abc" },
        headers: {},
        startupTimeoutSeconds: 45,
      },
    });
  });

  it("支持一次导入 mcpServers 中的多个服务器并忽略单名称输入", () => {
    const result = parseMcpImport(
      JSON.stringify({
        servers: {
          one: { command: "cmd-one" },
          two: { url: "http://localhost:9000/mcp", headers: {} },
        },
      }),
      { name: "ignored", existingNames: [] },
    );
    expect(result.error).toBeNull();
    expect(result.entries?.map((e) => [e.name, e.server.transport])).toEqual([
      ["one", "stdio"],
      ["two", "streamable_http"],
    ]);
  });

  it("同名冲突默认拦截，勾选覆盖后放行", () => {
    const text = '{"mcpServers":{"surge":{"url":"http://127.0.0.1:8365/v1/mcp"}}}';
    expect(parseMcpImport(text, { ...baseOpts, existingNames: [" surge "] }).error).toContain(
      "已存在同名服务器「surge」",
    );
    expect(
      parseMcpImport(text, { ...baseOpts, existingNames: ["surge"], overwrite: true }).error,
    ).toBeNull();
  });

  it("拒绝非法 JSON、空包装、未知结构及非对象配置", () => {
    expect(parseMcpImport("", baseOpts).error).toBeTruthy();
    expect(parseMcpImport("{bad", baseOpts).error).toContain("JSON 解析失败");
    expect(parseMcpImport("[1]", baseOpts).error).toContain("顶层");
    expect(parseMcpImport("{}", baseOpts).error).toContain("未识别到 MCP 配置");
    expect(parseMcpImport('{"mcpServers":{}}', baseOpts).error).toContain("没有任何服务器");
    expect(parseMcpImport('{"mcpServers":[]}', baseOpts).error).toContain("mcpServers");
    expect(parseMcpImport('{"mcpServers":{"a":{}},"servers":{"b":{}}}', baseOpts).error).toContain(
      "不能同时指定",
    );
    expect(parseMcpImport('{"mcpServers":{"surge":"bad"}}', baseOpts).error).toContain("JSON 对象");
  });

  it("检查传输类型、cwd、URL、超时与字段类型", () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ type: "sse", url: "https://example.test/sse" }, "SSE"],
      [{ type: "websocket", url: "wss://example.test" }, "不支持的传输方式"],
      [
        { type: "unix_socket_http", socketPath: "/tmp/x.sock", url: "http://localhost" },
        "Unix socket",
      ],
      [{ type: "stdio" }, "command"],
      [{ command: "   " }, "command"],
      [{ command: "npx", cwd: "relative/dir" }, "绝对路径"],
      [{ type: "http", url: "ftp://example.test/mcp" }, "http"],
      [{ type: "http", url: "not-a-url" }, "url"],
      [{ command: "npx", args: "bad" }, "args"],
      [{ command: "npx", startupTimeoutSeconds: 0 }, "startupTimeoutSeconds"],
      [{ command: "npx", startupTimeoutSeconds: 1.5 }, "startupTimeoutSeconds"],
      [{ type: "http", url: "http://h", transport: "http" }, "不能同时指定"],
      [{ type: "http", url: "http://h", headers: { token: 123 } }, "headers"],
    ];
    for (const [cfg, fragment] of cases) {
      const result = parseMcpImport(JSON.stringify({ mcpServers: { surge: cfg } }), baseOpts);
      expect(result.entries, JSON.stringify(cfg)).toBeNull();
      expect(result.error, JSON.stringify(cfg)).toContain(fragment);
    }
  });

  it("检查自定义请求头名称、控制字符与大小写重复", () => {
    const url = "http://127.0.0.1:8365/v1/mcp";
    const wrap = (headers: Record<string, string>) =>
      JSON.stringify({ mcpServers: { surge: { url, headers } } });
    expect(parseMcpImport(wrap({ "Bad Header": "1" }), baseOpts).error).toContain("请求头名称");
    expect(parseMcpImport(wrap({ "": "1" }), baseOpts).error).toContain("请求头名称");
    expect(parseMcpImport(wrap({ "X-Key": "a\r\nb" }), baseOpts).error).toContain("控制字符");
    expect(parseMcpImport(wrap({ "X-Key": "a", "x-key": "b" }), baseOpts).error).toContain(
      "不区分大小写",
    );
    expect(
      parseMcpImport(wrap({ "X-Key": "k", Authorization: "Bearer t" }), baseOpts).error,
    ).toBeNull();
  });
});

describe("mergeImportedEntries", () => {
  it("追加新条目并返回可展开下标", () => {
    const current = [entry("docs")];
    const incoming = [
      { ...entry("surge"), server: { ...entry("surge").server, url: "http://127.0.0.1:8365" } },
    ];
    const merged = mergeImportedEntries(current, incoming, false);
    expect(merged.entries.map((e) => e.name)).toEqual(["docs", "surge"]);
    expect(merged.importedIndices).toEqual([1]);
  });

  it("覆盖同名条目时保留原位置并返回准确下标", () => {
    const current = [entry("a"), entry("surge"), entry("b")];
    const replacement: McpEntry = {
      name: "surge",
      server: {
        transport: "streamable_http",
        url: "http://127.0.0.1:1/mcp",
        args: [],
        env: {},
        headers: {},
      },
    };
    const merged = mergeImportedEntries(current, [replacement, entry("new")], true);
    expect(merged.entries.map((e) => e.name)).toEqual(["a", "surge", "b", "new"]);
    expect(merged.entries[1].server.url).toBe("http://127.0.0.1:1/mcp");
    expect(merged.importedIndices).toEqual([1, 3]);
  });
});
