import ts from "typescript";

const spacing = new Set("0 0.5 1 1.5 2 2.5 3 3.5 4 5 6 7 8 9 10 12 14 16 18 20 24".split(" "));
const dimensions = new Set([...spacing, ..."11 28 32 36 40 44 48 52 56 60 64 72 80".split(" ")]);
const sizing = new Set(
  "auto full screen svw lvw dvw svh lvh dvh min max fit none px prose 3xs 2xs xs sm md lg xl 2xl 3xl 4xl 5xl 6xl 7xl".split(
    " ",
  ),
);
const leading = new Set("3.5 4 5 6 7 8 none tight snug normal relaxed loose".split(" "));
const localLayers = new Set("0 1 2 3 4 5 6 7 8 9 10 20 30 40 auto".split(" "));
const textKeywords = new Set(
  "left right center justify start end balance pretty nowrap wrap ellipsis clip current inherit transparent".split(
    " ",
  ),
);

export function metricProperty(prop) {
  return /^(?:(?:margin|padding|inset|scroll-margin|scroll-padding)(?:-[\w-]+)?|(?:row-|column-)?gap|top|right|bottom|left|(?:min-|max-)?(?:width|height|inline-size|block-size)|border(?:-[\w-]+)?-radius|font-size|line-height|letter-spacing|flex-basis|grid-template-(?:columns|rows)|z-index)$/.test(
    prop,
  );
}

// 只剥离变体层，保留 [font-size:...] 内的冒号。
function utilityBase(token) {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < token.length; i++) {
    if (token[i] === "[" || token[i] === "(") depth++;
    else if (token[i] === "]" || token[i] === ")") depth--;
    else if (token[i] === ":" && depth === 0) start = i + 1;
  }
  return token.slice(start).replace(/^!|!$/g, "");
}

function fraction(value) {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value);
  return match && Number(match[1]) <= Number(match[2]);
}

export function createTokenChecker(css) {
  const theme = new Set();
  css.walkAtRules("theme", (rule) =>
    rule.walkDecls((decl) => {
      if (decl.value !== "initial") theme.add(decl.prop);
    }),
  );
  const validLeading = (key) => leading.has(key) || theme.has("--leading-" + key);
  return function check(token) {
    const base = utilityBase(token);
    if (!base) return;
    const property = /^\[([\w-]+):/.exec(base);
    if (property && (metricProperty(property[1]) || property[1].startsWith("--")))
      return "禁止用任意 CSS 属性绕过设计令牌";
    if (/(?:^|:)(?:(?:max-)?2xl:|(?:@|@?(?:min|max)-)\[|\[@media)/.test(token))
      return "请使用已登记的窗口或容器断点";
    if (
      /^-?(?:font|tracking|grid-cols|grid-rows|auto-cols|auto-rows|bg|border|border-spacing(?:-[xy])?|indent|fill|stroke|ring|shadow|outline|outline-offset|from|via|to)-[\[(]/.test(
        base,
      )
    )
      return "请使用主题刻度或语义色";
    if (
      /^(?:bg|border|fill|stroke|ring|shadow|outline|outline-offset|from|via|to)-(?:[a-z]+-\d{2,3}|black|white)(?:\/|$)/.test(
        base,
      )
    )
      return "色彩必须使用语义令牌";
    if (/^font-/.test(base) && !/^font-(?:normal|medium|semibold|sans|mono)$/.test(base))
      return "请使用标准字体或字重";
    const space =
      /^-?((?:scroll-)?[mp][trblxyse]?|gap(?:-[xy])?|space-[xy]|inset(?:-[xy])?|top|right|bottom|left|start|end|translate(?:-[xy])?)-(.*)$/.exec(
        base,
      );
    if (space) {
      const [, prefix, key] = space;
      if (spacing.has(key)) return;
      if (key === "auto" && prefix.startsWith("m")) return;
      if (key === "reverse" && prefix.startsWith("space-")) return;
      if (
        /^(translate|inset|top|right|bottom|left|start|end)/.test(prefix) &&
        (fraction(key) || key === "full" || key === "auto" || theme.has("--spacing-" + key))
      )
        return;
      return "间距或位移超出 DESIGN.md 刻度";
    }
    const dim = /^(?:(?:min-|max-)?(?:w|h)|size|basis)-(.*)$/.exec(base);
    if (dim) {
      const key = dim[1];
      if (dimensions.has(key) || sizing.has(key) || fraction(key) || theme.has("--spacing-" + key))
        return;
      return "组件尺寸须使用有限刻度、布局比例或命名尺寸";
    }
    if (base.startsWith("text-")) {
      const [key, modifier, ...extra] = base.slice(5).split("/");
      if (extra.length || key.includes("--")) return "非法文字令牌";
      if (theme.has("--text-" + key) && (modifier === undefined || validLeading(modifier))) return;
      if (
        theme.has("--color-" + key) &&
        (modifier === undefined || (/^\d{1,3}$/.test(modifier) && Number(modifier) <= 100))
      )
        return;
      if (textKeywords.has(key) && modifier === undefined) return;
      return "文字须使用登记的字号、行高和语义色";
    }
    const radius = /^rounded(?:-(?:[trblse]|tl|tr|bl|br|ss|se|es|ee))?(?:-(.*))?$/.exec(base);
    if (
      radius &&
      radius[1] !== "none" &&
      radius[1] !== "inherit" &&
      !theme.has("--radius-" + radius[1])
    )
      return "圆角须显式使用 radius 令牌";
    if (base.startsWith("leading-") && !validLeading(base.slice(8))) return "行高超出刻度";
    if (
      /^-?z-/.test(base) &&
      !localLayers.has(base.slice(2)) &&
      !theme.has("--z-index-" + base.slice(2))
    )
      return "请使用局部层级或 z-index 令牌";
  };
}

// 动态几何可使用运行期变量，仍要校验条件分支及引用的样式对象中的字面量。
export function checkJsxMetrics(source, report) {
  const definitions = new Map();
  function collect(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const scope = node.parent.parent.parent;
      if (!definitions.has(scope)) definitions.set(scope, new Map());
      definitions.get(scope).set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, collect);
  }
  collect(source);
  function inspect(node, key, seen) {
    if (!node || seen.has(node)) return;
    seen.add(node);
    if (ts.isIdentifier(node)) {
      for (let scope = node.parent; scope; scope = scope.parent) {
        const value = definitions.get(scope)?.get(node.text);
        if (value) return inspect(value, key, seen);
      }
      return;
    }
    if (
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isParenthesizedExpression(node)
    )
      return inspect(node.expression, key, seen);
    if (ts.isConditionalExpression(node)) {
      inspect(node.whenTrue, key, seen);
      inspect(node.whenFalse, key, seen);
      return;
    }
    if (!key && ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (ts.isSpreadAssignment(prop)) inspect(prop.expression, null, seen);
        if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) continue;
        const name = prop.name.getText(source).replace(/^['"]|['"]$/g, "");
        if (metricProperty(name.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()))) {
          inspect(
            ts.isShorthandPropertyAssignment(prop) ? prop.name : prop.initializer,
            name,
            seen,
          );
        }
      }
      return;
    }
    if (!key) return;
    if (ts.isPrefixUnaryExpression(node)) return inspect(node.operand, key, seen);
    if (ts.isTemplateExpression(node)) {
      const fragments = [node.head, ...node.templateSpans.map((span) => span.literal)];
      if (fragments.some((fragment) => /\d(?:px|r?em|[sd]?v[hw])\b/.test(fragment.text)))
        report(node, key + ": " + node.getText(source));
      for (const span of node.templateSpans) inspect(span.expression, key, seen);
      return;
    }
    const value =
      ts.isStringLiteralLike(node) || ts.isNumericLiteral(node) ? node.text.trim() : null;
    if (
      value === null ||
      /^(?:0|0px|100%|auto|none|inherit|initial|unset|fit-content)$/.test(value)
    )
      return;
    if (/^var\(--[\w-]+\)$/.test(value)) return;
    if (key === "size" && !/^-?[\d.]/.test(value)) return;
    report(node, key + ": " + value);
  }
  function visit(node) {
    if (ts.isJsxAttribute(node) && node.initializer) {
      const key = node.name.getText(source);
      if (["style", "size", "width", "height", "fontSize"].includes(key)) {
        const init = node.initializer;
        inspect(
          ts.isJsxExpression(init) ? init.expression : init,
          key === "style" ? null : key,
          new Set(),
        );
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
