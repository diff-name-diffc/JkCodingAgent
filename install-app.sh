#!/usr/bin/env bash
# install-app.sh — 同步构建最新 tnbs-agent 内核、构建 JKCodingAgent.app 并覆盖安装到 /Applications。
#
# 用法：
#   ./install-app.sh                    # 拉取最新内核 main 并构建 -> 构建 Tauri 应用 -> 退出旧应用 -> 覆盖安装并启动
#   ./install-app.sh --no-open          # 安装后不启动应用
#   ./install-app.sh --skip-kernel-pull # 构建内核时跳过 git pull
#   ./install-app.sh --skip-build       # 仅拷贝已构建好的 .app（跳过内核同步与 tauri build）
#   ./install-app.sh -y --open          # 兼容旧用法，与默认行为相同
#   ./install-app.sh -h                 # 查看帮助
#
# 行为细节：
# - 先调用 scripts/sync-kernel.sh 进入内核仓库拉取 main 最新代码并构建 release 内核包，复制到 src-tauri/resources/kernel/；
# - 执行 pnpm tauri build 生成包含最新内核的 JKCodingAgent.app；
# - ditto 拷贝（保留 ad-hoc 签名与扩展属性），先删旧 .app 再拷，避免残留混入；
# - 应用数据都在 ~/.jkcodingagent，覆盖 .app 不影响任何用户数据；
# - 若应用正在运行，先温和退出（AppleScript quit，不强杀）再覆盖；
# - 安装后清理 quarantine 属性兜底，弹系统通知并自动启动。
#
# 编码注意：本机 bash 3.2 会把紧跟变量的多字节字符（全角括号等）并入变量名，
# set -u 下误报 unbound——所有变量引用一律用 ${VAR} 花括号形式。

set -euo pipefail

APP_NAME="JKCodingAgent.app"
DEST="/Applications/${APP_NAME}"
ROOT="$(cd "$(dirname "$0")" && pwd)"
SRC="${ROOT}/src-tauri/target/release/bundle/macos/${APP_NAME}"
OPEN_AFTER=1
SKIP_BUILD=0
SKIP_KERNEL_PULL=0

usage() {
  sed -e '1d' -e '/^# 编码注意/,$d' -e 's/^# \{0,1\}//' "$0"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -y|--yes) : ;;
    --open) OPEN_AFTER=1 ;;
    --no-open) OPEN_AFTER=0 ;;
    --skip-build) SKIP_BUILD=1 ;;
    --skip-kernel-pull) SKIP_KERNEL_PULL=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "未知参数：$1" >&2; usage; exit 1 ;;
  esac
  shift
done

if [[ "${SKIP_BUILD}" -eq 0 ]]; then
  SYNC_ARGS=()
  if [[ "${SKIP_KERNEL_PULL}" -eq 1 ]]; then
    SYNC_ARGS+=(--skip-pull)
  fi
  bash "${ROOT}/scripts/sync-kernel.sh" "${SYNC_ARGS[@]+"${SYNC_ARGS[@]}"}"
  echo "==> 构建桌面应用 (pnpm tauri build)..."
  (cd "${ROOT}" && pnpm tauri build)
fi

if [[ ! -d "${SRC}" ]]; then
  echo "未找到构建产物：${SRC}" >&2
  echo "请先运行 ./install-app.sh（不带 --skip-build）或执行 pnpm tauri build" >&2
  exit 1
fi

SRC_VERSION="$(defaults read "${SRC}/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || echo '?')"
SRC_MTIME="$(date -r "${SRC}/Contents/Info.plist" '+%Y-%m-%d %H:%M')"
echo "产物：${SRC}"
echo "版本：v${SRC_VERSION}（构建于 ${SRC_MTIME}）"
echo "目标：${DEST}"
echo

is_running() {
  pgrep -x jkcodingagent >/dev/null 2>&1 || pgrep -x JKCodingAgent >/dev/null 2>&1
}

if is_running; then
  echo "提示：JKCodingAgent 正在运行，安装时会先温和退出（未保存状态由应用自身退出流程处理）。"
fi

if is_running; then
  osascript -e 'tell application "JKCodingAgent" to quit' >/dev/null 2>&1 || true
  for _ in 1 2 3 4 5 6 7 8; do
    is_running || break
    sleep 1
  done
  if is_running; then
    echo "应用未能在 8 秒内退出，已中止安装（未做任何修改）。请手动退出后重试。" >&2
    exit 1
  fi
fi

rm -rf -- "${DEST}"
ditto "${SRC}" "${DEST}"
xattr -rd com.apple.quarantine "${DEST}" 2>/dev/null || true

echo "已安装：${DEST}"
osascript -e "display notification \"JKCodingAgent v${SRC_VERSION} 已安装到 /Applications\" with title \"JKCodingAgent 安装完成\"" >/dev/null 2>&1 || true

if [[ "${OPEN_AFTER}" -eq 1 ]]; then
  open "${DEST}"
  echo "已启动 JKCodingAgent。"
else
  echo "已按 --no-open 跳过启动；可执行：open \"${DEST}\""
fi
