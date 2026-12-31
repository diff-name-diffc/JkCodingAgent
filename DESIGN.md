# JKCodingAgent 前端设计规范

本文件是项目设计决策的唯一依据。每次新建或修改页面、面板、弹窗、共享组件或样式前，先读完本文件并执行 [jk-frontend-design](.agents/skills/jk-frontend-design/SKILL.md)。交付前必须查看真实渲染截图，按本文修正问题并复验。

## 设计选择与来源

JKCodingAgent 是面向开发者的 Tauri 2 桌面工作台。用户长时间并排阅读对话、源码和 Git 差异，切换文件、SSH 终端、工具调用和画板。优先保证当前任务的可见空间、键盘操作、文本可读性和切换上下文时的连续性。窗口默认 1600 × 1000，最小 1000 × 680，使用覆盖式标题栏。小于这一尺寸的浏览器视口用于验证窄面板、缩放与移动宽度适配。

**采用 Material Design 3 的自适应布局与间距体系。** [指定短链](https://t.co/5tugKSsRsZ) 指向 [Canonical layout examples](https://m3.material.io/foundations/layout/canonical-examples/overview)。其中的列表与详情、主辅面板、内容流正好覆盖会话、工作台和项目入口。用 [Apple HIG · Layout](https://developer.apple.com/design/human-interface-guidelines/layout) 约束 macOS 窗口、阅读次序、内容层级和空间适配。两份入口全文于 2026-12-27 核对。下文标明项目映射，便于分辨平台建议和本地取值。

界面固定使用冷调黑曜石磨砂玻璃暗色外观：深冷黑曜石工作区画布（`--p-obsidian` `#0a0c11`）、冷蓝/青/靛蓝环境光场（`App.tsx` 根层 `--ambient-light-field`，不透明度仅用于折射光晕）、半透明磨砂玻璃侧栏（alpha 0.46）与导航轨（alpha 0.5）、半透明卡片（alpha 0.52）、高光细描边、顶部玻璃内高光阴影与电光钴蓝强调色，固定 `color-scheme: dark`。macOS 原生窗口经 `src-tauri/tauri.macos.conf.json` 开启 `transparent` + `windowEffects`（`UnderWindowBackground`、`state: active`）提供系统级 `NSVisualEffectView` 壁纸模糊；`main.tsx` 在 macOS Tauri 中给 `html` 标记 `data-vibrancy="native"` 使其底色透明透出原生毛玻璃，浏览器与非 macOS 环境由 `html` 实色 `--p-obsidian` 兜底。玻璃表面统一配 `backdrop-blur-glass` 与 `backdrop-saturate-150`（侧栏/导航/标题栏/卡片/输入框/浮层）。系统深浅偏好不改变界面或编辑器配色，应用不存储主题选项；仅架构画板的 Excalidraw 画布保持原色白底（`theme="light"`），避免暗色画布影响图形与连线辨识，周边工具条与架构助手仍保持暗色主题。字体使用系统字族，图标用 Lucide。React 19 + TypeScript + Tailwind v4 负责表现，Radix 与 `src/components/ui/` 提供交互和可访问性。只维护这一套组件、颜色与尺寸，禁止按页面拼接其他组件库、系统拟态材质或另一套主题。布局重排复用既有 Zustand 视图状态和 React Query 服务端缓存。

## 1. 栅格与布局模式

[Material 栅格](https://m3.material.io/foundations/layout/grids-spacing/grids) 通过列、间隔和外边距建立连续对齐线，按可用空间选择固定或弹性区。先划分全局导航、上下文导航、主内容和可选辅助区，工具栏与所属区域对齐。先确定用户要做的事，再选模式。

| 任务 | 官方模式 | 项目约定 |
| --- | --- | --- |
| 找到并进入项目、分类 | [内容流 Feed](https://m3.material.io/foundations/layout/canonical-examples/feed) | 分类按可用空间排列，项目使用可搜索的单列列表。项目名、路径和操作纵向对齐，超宽窗口限制列表宽度。 |
| 选择会话、文件或设置分类 | [列表与详情 List-detail](https://m3.material.io/foundations/layout/canonical-examples/list-detail) | 单栏从列表进入详情，保留返回入口。双栏显示选中项，未选时用 `EmptyState`。切回单栏保留当前任务，再展开恢复选择、滚动位置与草稿。 |
| 编码时查阅对话、终端或日志 | [主辅面板 Supporting pane](https://m3.material.io/foundations/layout/canonical-examples/supporting-pane) | 主任务占优，约 2/3 可作初始构图参考。宽窗可在首侧或尾侧放辅助栏，官方 360dp 为参考。窄窗放下方、抽屉或按需打开。工作台以实际空间预算和用户偏好为准。 |

项目采用 4 / 8 / 12 列作为内容对齐参考，允许卡片跨列及独立面板使用自己的子网格。全局轨道、窗口控件和分隔条不计入正文列数。不要把每个表单强制拆成 12 列。常用实现为 `grid grid-cols-1 gap-3 md:grid-cols-2`。面板内优先用 `@container` 与 `@xl:grid-cols-2` 等具名容器查询，避免大窗口里的窄面板被挤压。

## 2. 间距刻度

[Material 间距令牌](https://m3.material.io/m3/pages/spacing/tokens/) 的系统令牌面向 Jetpack Compose。这里借用其节奏，Web 端以 `--space-1 = 0.25rem` 计算所有数字间距，常规步长为 8，紧凑调整为 4，细节用 2。下列 px 均为根字号 16px 时的设计参考值，dp、pt 与 CSS px 不做物理单位等同。

| 用途 | Tailwind 后缀 | 参考 px |
| --- | --- | --- |
| 无间距、光学微调 | `0 0.5 1 1.5` | 0 / 2 / 4 / 6 |
| 图文、行内控件、字段 | `2 2.5 3 3.5 4` | 8 / 10 / 12 / 14 / 16 |
| 卡片、分组、页面 | `5 6 8 9 10` | 20 / 24 / 32 / 36 / 40 |
| 大区块、安全空间 | `12 14 16 18` | 48 / 56 / 64 / 72 |
| 项目扩展，仅用于既有紧凑对齐或窗口预留 | `7 20 24` | 28 / 80 / 96 |

以上是间距的有限集合，涵盖 `p/m/gap/space/inset` 及方向变体。优先用父容器 `gap` 表达同组节奏。位移和定位可使用比例、`full`、`auto` 或已登记的语义位置，如 `left-rail`。负位移只用于必要的对齐和定位，避免靠负边距修补溢出。

## 3. 组件对齐

- 遵循阅读方向，从上往下、从首侧到尾侧安排标题、内容、操作。列表图标占相同槽位，标题、说明、表单输入和下方内容对齐。数字、时长与 token 用量用 `text-right tabular-nums`。方向相关布局优先 `ps/pe/ms/me/start/end`。
- 单行工具栏、按钮组用 `flex items-center gap-2`，图标 `shrink-0`，图文保持固定距离。多行说明顶部对齐。表单同排按钮与输入框优先等高。树每级按 8px 递增缩进，图标列与文字列不随文件类型漂移。
- 助手回合统一使用程序图标头像（`ChatAvatar` 的 `/app-logo.png`，用户头像保留 `UserRound`），同一回合的 `执行过程` 摘要与最终结论合并进一个头像列容器（`KernelAssistantTurn`）：头像与过程摘要行垂直居中同行（28px 头像 + `gap-3` 12px 间距 = 40px 内容列），结论正文与过程摘要左缘一致，结论内不再重复挂头像。工具摘要只统计工具调用本身的完成状态；历史回放中底层 shell 会话存活（`interactive`）在摘要中计为已完成，仅展开详情行显示中性色「后台进程未退出」，不使用「会话运行中」标签。
- 可换行标题行用 `flex flex-wrap items-center justify-between gap-3`。标题侧用 `grow basis-32 min-w-0`，操作组保留点击区并允许换行。单用 `flex-1` 会让标题的基准宽度归零。路径可截断并提供完整值，错误说明、表单标签和关键动作不能被裁掉。
- 沿用 [Apple 侧栏](https://developer.apple.com/design/human-interface-guidelines/sidebars) 的浅层导航和 [工具栏](https://developer.apple.com/design/human-interface-guidelines/toolbars) 的简洁标题。全局导航与上下文导航各司其职，文件树等深层内容单独承载。标题栏留出系统窗口按钮、拖拽和摄像区域，交互控件不得被拖拽层覆盖。

## 4. 视觉层级

先让用户找到当前工作内容与下一步操作，再提供上下文、状态和补充信息。一个任务区保留一个最显著的主操作，其他动作使用次级、描边或幽灵按钮。危险操作和普通操作分开。优先以位置、间距、字重和表面表达层级，最后才用细分隔。低频细节允许渐进展开。

| 层次 | 语义表达 |
| --- | --- |
| 工作内容 | `bg-background` / `bg-surface`，正文 `text-foreground`。标题使用相邻的更大字号或 `font-semibold`。 |
| 导航与状态 | `bg-sidebar`、`bg-surface-selected`、`bg-surface-hover`，选中同时提供形状、文本或图标提示。次要文字 `text-foreground-secondary`，辅助说明 `text-muted-foreground`。 |
| 操作与反馈 | `bg-primary text-primary-foreground`、`text-link`、`success/warning/info/destructive` 语义色。焦点始终可见，反馈不能只靠颜色。 |
| 临时浮层 | `bg-popover`、`bg-overlay`、`backdrop-blur-glass`（`24px`）与 `backdrop-blur-overlay`（`8px`），阴影 `shadow-xs/sm/md/lg` 含顶部 `1px` 玻璃高光内描边与深邃环境阴影。卡片优先使用留白与 `border-border-subtle`，避免多层嵌套阴影。 |

局部层级允许 `z-0` 到 `z-10` 及 `z-auto`，外壳保留 `20/30/40`。跨区用语义层级 `sheet / sheet-content`（100 / 101）、`modal / modal-content`（110 / 111）、`menu`（300）、`popover`（400）、`tooltip`（500）、`toast`（600）。灯箱和模态层不可让背景抢焦点。非必要动画置于 `prefers-reduced-motion: no-preference` 下，保留 `motion-reduce:` 降级。

## 5. 留白与密度

参考 [分组与注意力](https://m3.material.io/foundations/layout/grids-spacing/spacing) 和 [密度](https://m3.material.io/foundations/layout/grids-spacing/density)。相关元素靠近，组间留白大于组内。图文间距 4–8，标签与输入间 4–8，字段间 12–16，卡片内边距 16，区块间 24–32。页面外边距随宽度变化。缩小窗口先调整分区、内边距与排列，保留字号和可点区域。

对话正文最多 `max-w-chat-column`（55rem），代码、差异、表格与图片可用独立滚动或预览。长文提供舒适行距，空态和短页允许留白。长列表虚拟化，动态行高使用实际测量。不要用隐藏溢出掩盖布局错误。表格、终端和编辑器的横向滚动只发生在各自容器内。

## 6. 响应式断点

[Material 断点](https://m3.material.io/foundations/layout/breakpoints) 给出五档可用窗口宽度。项目映射为 rem 媒体查询，区间下界包含、上界不包含。列数、边距、矮窗阈值和触控策略均为本项目决策。Apple 的横纵 compact / regular 尺寸类用于理解空间变化，不充当 macOS 像素阈值。

| 档位及宽度参考 | Tailwind 起点 | 参考列 / 页面侧边距 | 工作台行为 |
| --- | --- | --- | --- |
| Compact，< 600 | 无前缀 | 4 / 16 | 单栏优先。导航收为抽屉，操作可换行。保留关闭、返回与输入。 |
| Medium，600 至 < 840 | `sm:` 37.5rem | 8 / 24 | 普通聊天保留抽屉。单任务优先，空间允许时并排低密度内容。 |
| Expanded，840 至 < 1200 | `md:` 52.5rem | 12 / 24 | 普通聊天可常驻侧栏，项目列表展开附加信息。工作台按剩余宽度决定是否分屏。 |
| Large，1200 至 < 1600 | `lg:` 75rem | 12 / 40 | 两个工作区可并排，限制长文本行宽，多余空间交给编辑器。 |
| Extra-large，≥ 1600 | `xl:` 100rem | 12 / 40 | 需要时再显示第三个上下文区。不放大字号或无限拉长表单。 |

- `max-sm:`、`max-md:` 用于小于相应边界，`medium-window:` 和 `expanded-window:` 只在本档生效。`short-height:` 对应高度 ≤ 640px。禁用默认 `2xl:` 和任意媒体断点。按可用宽高而非设备或横竖屏切换，检查放大字号、长路径和多语言。
- 桌面导航轨宽 72，紧凑窗为 56。收起的项目导航仍保留 40 宽的按钮栏，粗指针为 48。标题栏高 36，粗指针为 48。macOS 窗口底部可能移出屏幕，避免将唯一关键入口放在底边。矮窗减小上下留白，让内容区独立滚动，保留关闭和主要操作。
- 工作台计算集中于 [workspace-budget.ts](src/components/project/workspace-budget.ts)。导航宽 216–320，双栏需要对话 460、分隔条 8、编辑区 520，主区目标高度至少 320。空间不足时压缩终端、按预算收起导航或改为单栏，不能回写覆盖用户偏好。切换时保持选择、焦点、草稿和独立滚动位置。

## 7. 设计令牌与组件

[App.css](src/App.css) 定义基础值、单套语义色和组件尺寸。[tailwind.css](src/styles/tailwind.css) 用 `@theme inline` 映射工具类，`--spacing` 直接引用 `--space-1`。业务组件通过 `cn()` 组合完整静态类名，选择原语的 `size` 和 `variant`。Monaco、大文件虚拟行、xterm 和需要像素数值的布局逻辑通过 [design-tokens.ts](src/lib/design-tokens.ts) 读取计算样式。

| 类别 | 可选值与用途 |
| --- | --- |
| 字号 / 默认行高 | `text-2xs` 11/16 仅元数据，`xs` 12/16 辅助标签，`sm` 13/20 界面正文，`md` 14/20 阅读正文，`base` 16/24 区块标题，`lg` 18/28、`xl` 20/28、`2xl` 24/32 依次用于更高标题层级。 |
| 字形与行距 | `font-sans/mono`，字重 `normal/medium/semibold`。优先默认行高。长文 `leading-content` 1.7，代码 `--line-height-code` 1.65。行高调整限 `3.5 4 5 6 7 8 none tight snug normal relaxed loose`。 |
| 圆角 | `rounded-none/xs/sm/md/lg/xl/full/inherit` 对应 0 / 4 / 6 / 8 / 12 / 16 / 胶囊 / 继承。控件以 md 为主，卡片 lg 或 xl，胶囊限头像、徽标、开关等。禁用裸 `rounded`、裸方向圆角和 `rounded-2xl`。 |
| 控件与图标 | `h-control-xs/sm/md/lg/xl` 为 24 / 28 / 32 / 36 / 40，正方形用 `size-control-*`。`size-icon-xs/sm/md/lg/xl` 为 12 / 14 / 16 / 20 / 24。点击区与图标分别设置。 |
| 按钮与输入 | `Button` 的 `xs/sm/default/lg` 为 24 / 28 / 32 / 36，`icon-sm/icon` 为 28 / 32。`Input` 和 `Select` 常规高 36。精指针独立点击区至少 24，粗指针用 `pointer-coarse:min-h-control-touch` 与对应最小宽度或 `size-control-touch`，至少 44。 |
| 对话框 | `DialogContent` 的 `size` 取 `sm/md/lg/xl/settings/preview`，宽度上限依次为 420 / 540 / 640 / 880 / 1040 / 1280。常规两侧各留 16，高度上限取 88dvh 与 900 较小值。设置高度取 760 与可用高度减 3rem 较小值，最多 90dvh。预览最多 94vw × 92dvh。 |
| 磨砂与层级 | `backdrop-blur-overlay`（8px）用于遮罩，`backdrop-blur-glass`（24px）用于磨砂玻璃侧栏、标题栏、浮层、描边按钮和输入框。 |
| 侧滑面板与提示 | `SheetContent` 用 `sm/md/lg`，上限 420 / 540 / 640。`w-drawer` 取 300 与窗口宽减 8rem 较小值。`w-toast` 最宽 380，统一在应用顶部居中弹出（`inset-x-4 top-14 mx-auto`，层级 `toast` 高于模态层），报错与状态通知同一位置。菜单宽度跟随 Radix 触发器或 `max-w-menu-viewport`。 |

- 布局宽高、`size`、`basis` 可用间距表中的数字，另允许 `11 28 32 36 40 44 48 52 56 60 64 72 80`。布局允许合法比例、`auto/full/fit/min/max`、视口、内置容器宽度及登记的命名尺寸。`px` 单位类只用于细分隔。优先使用语义控件尺寸。
- 设置页用 `FieldLabel` 和 `Section`。表单优先 `form`，处理输入法组合态。`Button` 默认 `type="button"`，提交请显式设置。图标按钮必须有可访问名。关键操作不能只在 hover 时出现。使用项目的 Select / Tabs / Tooltip / Dialog / Sheet，禁止原生 select、dialog 和平行组件体系。
- 禁止任意尺寸类、内联硬编码、用任意 CSS 属性或动态拼接绕过检查。动态拖拽、虚拟列表、用户缩放和真实测量值可走内联样式。禁止新建业务 CSS 类、硬编码颜色或脱离层级的重置。第三方作用域规则留在 `@layer components`，元素重置留在 `@layer base`。
- 新增共用尺寸必须有明确用途。依次更新基础值、语义映射、[cn.ts](src/lib/cn.ts) 的 `extendTailwindMerge`、[合并测试](src/lib/cn.test.ts)、[令牌测试](scripts/design-tokens.test.mjs) 和本文。禁止为单个页面放开数字范围。[样式检查](scripts/check-styles.mjs) 和 [刻度校验](scripts/design-tokens.mjs) 检查生产 TS/TSX、CSS 声明、`@apply`、类名与自定义属性，发现违规立即失败。

## 8. 必须执行的视觉验收

1. 动手前读取本文件和 [Skill](.agents/skills/jk-frontend-design/SKILL.md)，写明本次用户任务、页面入口、布局模式及需要验证的状态。优先复用最近的原语和布局。
2. 修改后执行 `pnpm format`、`pnpm styles:check`、`pnpm typecheck`、`pnpm lint`、`pnpm format:check`。共享逻辑跑 `pnpm test`。再执行 `pnpm design:visual`，或构建后执行 `pnpm design:visual --preview`。
3. [截图脚本](.agents/skills/jk-frontend-design/scripts/visual-check.mjs) 启动隔离 Chrome，以示例 IPC 数据运行真实 React 界面。默认覆盖 390×844、600×960、768×1024、1000×680、1280×640、1440×900、1920×1080 ，分别模拟系统浅色和深色偏好，检查同一套固定外观。检查断点时加测边界两侧。默认矩阵没覆盖目标时扩展 [场景](.agents/skills/jk-frontend-design/scripts/scenes.mjs)，或直接在目标应用操作并截图。涉及真实宿主行为需单独验证桌面端。
4. 打开本次 `.design-visual/run-*/index.html`、PNG 原图和 `report.json`。逐图核对下表，包括弹窗、抽屉、展开态以及受影响的空态、长文本和错误态。加载中、空白或错误边界不算完成。

| 检查项 | 通过条件 |
| --- | --- |
| 对齐 | 同级内容起点、操作基线、图标占位、缩进与栏边界一致。 |
| 留白 | 组内紧凑、组间清楚，表单、卡片、页边距保持节奏，短窗仍能操作。 |
| 层级 | 首屏能定位主任务和主要操作，两种系统偏好下均可辨认选中、焦点、错误和辅助信息。 |
| 移动宽度与交互 | 无页面横向滚动、文字裁切或控件重叠，抽屉能退出，触控目标足够，键盘可达。切换窗口大小后上下文连续。 |

5. 发现问题立即修改令牌、原语或布局，重跑静态检查与受影响的完整截图矩阵，重新逐图检查直至通过。禁止通过关闭检查、隐藏内容或丢弃失败图解决问题。交付时列出截图路径、结果、修复项和未验证范围。

[CI](.github/workflows/checks.yml) 在构建后执行自动截图并保留 7 天，脚本对渲染、固定外观、几何和交互目标异常返回非零。阅读顺序、视觉权重、留白质量由执行 Skill 的开发者或智能体看图判断并修正。
