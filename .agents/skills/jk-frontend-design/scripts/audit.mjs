// 仅检查活动区域，打开模态框后不把遮罩下面的按钮误判为重叠。
export function inspectLayout({ scene, width, height }) {
  const overlay = [...document.querySelectorAll('[role="dialog"],[role="menu"],[role="listbox"]')]
    .filter(
      (el) =>
        !el.closest('[aria-hidden="true"]') &&
        el.checkVisibility({ checkVisibilityCSS: true }) &&
        el.getClientRects().length,
    )
    .at(-1);
  const root =
    overlay ??
    document.querySelector(scene === "drawer" ? 'aside[aria-label="会话侧边栏"]' : "#root");
  const issues = [];
  const name = (el) =>
    el.getAttribute("aria-label") || el.innerText?.trim().slice(0, 32) || el.tagName;
  if (!root?.innerText.trim()) throw new Error("目标区域为空白");
  if (overlay) {
    const bounds = overlay.getBoundingClientRect();
    const hit = document.elementFromPoint(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    );
    if (!overlay.contains(hit)) issues.push("活动弹层被其他面板遮挡");
  }
  if (
    innerWidth !== width ||
    innerHeight !== height ||
    document.documentElement.scrollWidth > width + 1
  )
    issues.push("视口尺寸或页面宽度异常");
  if (scene === "imagePreview") {
    const image = root.querySelector("img");
    const button = root.querySelector("button");
    if (!image?.naturalWidth || !button) throw new Error("附图或预览控件未就绪");
    if (button.getBoundingClientRect().bottom > image.getBoundingClientRect().top)
      issues.push("关闭按钮遮挡预览图片");
  }
  if (root.innerText.includes("渲染出错")) issues.push("React 错误边界");
  if (
    /加载会话历史失败|同步待回答请求失败|无法读取会话|读取分类失败|设置加载失败|视觉场景缺少 IPC 数据/.test(
      root.innerText,
    )
  )
    issues.push("宿主数据加载失败");
  // 以下是产品使用的等宽栅格。比较相邻卡片的实际坐标与栅格声明，防止局部偏移或间距叠加。
  const gridSelector = {
    chat: 'main [aria-label="对话分类"]',
    settings: '[aria-label="服务商列表"]',
  }[scene];
  if (gridSelector) {
    const grid = root.querySelector(gridSelector);
    if (!grid || grid.childElementCount < 2) throw new Error("缺少可比较的网格项 " + gridSelector);
    const css = getComputedStyle(grid);
    const columns = css.gridTemplateColumns.split(" ").length;
    const items = [...grid.children].map((el) => el.getBoundingClientRect());
    if (css.display !== "grid" || ![1, 2, 4].includes(columns)) {
      issues.push("栅格列数或布局模式异常");
    }
    for (let i = 1; i < items.length; i++) {
      const item = items[i],
        left = items[i - 1],
        above = items[i - columns];
      const mismatch = (a, b) => Math.abs(a - b) > 1;
      if (
        mismatch(item.width, items[0].width) ||
        (i % columns &&
          (mismatch(item.top, left.top) ||
            mismatch(item.left - left.right, parseFloat(css.columnGap)))) ||
        (above &&
          (mismatch(item.left, above.left) ||
            mismatch(item.top - above.bottom, parseFloat(css.rowGap))))
      ) {
        issues.push("第 " + (i + 1) + " 个栅格项宽度、对齐或留白异常");
      }
    }
  }
  if (scene === "projects") {
    const rows = [...root.querySelectorAll("main li")].map((row) => row.getBoundingClientRect());
    if (
      rows.length < 2 ||
      rows.some(
        (row, i) =>
          row.x !== rows[0].x ||
          row.width !== rows[0].width ||
          (i > 0 && row.top < rows[i - 1].bottom - 1),
      )
    )
      issues.push("项目列表行未对齐");
  }
  if (scene === "log") {
    const rows = [...root.querySelectorAll("[data-line]")].slice(0, 5);
    const lineHeight = parseFloat(getComputedStyle(rows[0]).lineHeight);
    if (
      rows.length < 5 ||
      rows.some(
        (row, i) =>
          Math.abs(
            row.getBoundingClientRect().top - rows[0].getBoundingClientRect().top - i * lineHeight,
          ) > 1,
      )
    )
      issues.push("虚拟行间距与代码行高不符");
  }
  const target = matchMedia("(pointer: coarse)").matches ? 44 : 24;
  let controls = 0;
  let smallestFont = Infinity;
  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (
      !(el instanceof HTMLElement) ||
      !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1 || r.top >= height || r.bottom <= 0) continue;
    const css = getComputedStyle(el);
    const control = el.matches(
      'button,a[href],input,textarea,[role="button"],[role="treeitem"],[role="tab"],[role="combobox"],[role="switch"],[role="menuitem"],[role="menuitemradio"],[role="option"]',
    );
    const text = [...el.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
    );
    if (el === root && (r.top < -1 || r.bottom > height + 1)) issues.push("活动区域超出视口高度");
    if (
      css.textOverflow !== "ellipsis" &&
      css.overflowX !== "auto" &&
      css.overflowX !== "scroll" &&
      el.clientWidth &&
      el.scrollWidth > el.clientWidth + 1 &&
      !(el instanceof HTMLInputElement)
    ) {
      issues.push(name(el) + " 横向溢出 " + (el.scrollWidth - el.clientWidth) + "px");
    }
    if (text && css.overflowY === "hidden" && el.scrollHeight > el.clientHeight + 1)
      issues.push(name(el) + " 文字被纵向裁切");
    if (text || control) {
      if (r.left < -1 || r.right > width + 1) issues.push(name(el) + " 超出视口左右边界");
      const font = parseFloat(css.fontSize);
      smallestFont = Math.min(smallestFont, font);
      if (font < 11) issues.push(name(el) + " 字号 " + font + "px");
    }
    if (!control) continue;
    controls++;
    if (Math.min(r.width, r.height) < target - 0.5)
      issues.push(
        name(el) +
          " 点击区域 " +
          Math.round(r.width) +
          "×" +
          Math.round(r.height) +
          "，最小 " +
          target,
      );
    // 只对实际在滚动视口中的控件中心做遮挡检测，滚动区域外的元素仍检查自身尺寸。
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    let outsideScroll = false;
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const rect = parent.getBoundingClientRect();
      if (
        (/^(auto|scroll)$/.test(style.overflowY) && (y < rect.top || y >= rect.bottom)) ||
        (/^(auto|scroll)$/.test(style.overflowX) && (x < rect.left || x >= rect.right))
      ) {
        outsideScroll = true;
        break;
      }
    }
    if (outsideScroll) continue;
    const hit = document.elementFromPoint(x, y);
    if (hit?.closest("[data-toast-viewport]")) continue;
    const blocking = hit?.closest(
      'button,a[href],input,textarea,[role="button"],[role="treeitem"],[role="tab"]',
    );
    if (blocking && !el.contains(blocking) && !blocking.contains(el))
      issues.push(name(el) + " 与 " + name(blocking) + " 重叠");
  }
  if (!controls) issues.push("未发现可见控件");
  return { controls, smallestFont, target, issues };
}
