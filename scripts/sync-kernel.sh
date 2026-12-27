#!/usr/bin/env bash
# sync-kernel.sh — 进入 tnbs-agent 内核仓库拉取最新 main 分支代码，构建 release 内核包并同步到本项目。
#
# 用法：
#   bash scripts/sync-kernel.sh                 # 拉取最新 main + 构建 release + 复制二进制与 proto
#   bash scripts/sync-kernel.sh --skip-pull     # 跳过 git pull，仅用本地内核源码构建并复制
#   KERNEL_REPO_DIR=/path/to/rust-intro bash scripts/sync-kernel.sh

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KERNEL_REPO_DIR="${KERNEL_REPO_DIR:-/Users/jk/work/rust/agent_core_cli/rust-intro}"
SKIP_PULL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-pull) SKIP_PULL=1 ;;
    -h|--help)
      sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "未知参数：$1" >&2
      exit 1
      ;;
  esac
  shift
done

if [[ ! -d "${KERNEL_REPO_DIR}/.git" ]]; then
  echo "错误：未找到内核 Git 仓库：${KERNEL_REPO_DIR}" >&2
  exit 1
fi

echo "==> [1/3] 同步内核仓库 (${KERNEL_REPO_DIR})..."
if [[ "${SKIP_PULL}" -eq 0 ]]; then
  CURRENT_BRANCH="$(git -C "${KERNEL_REPO_DIR}" rev-parse --abbrev-ref HEAD)"
  if [[ "${CURRENT_BRANCH}" != "main" ]]; then
    echo "切换内核仓库分支 ${CURRENT_BRANCH} -> main..."
    git -C "${KERNEL_REPO_DIR}" checkout main
  fi
  git -C "${KERNEL_REPO_DIR}" pull --ff-only origin main
else
  echo "已跳过 git pull（--skip-pull）。"
fi

PROTO_SRC="${KERNEL_REPO_DIR}/proto/tnbs/agent/v1/agent.proto"
# 旧版内核仍报告协议 v2，复制前确认分页 RPC，避免覆盖桌面端正在使用的契约。
if [[ ! -f "${PROTO_SRC}" || "$(<"${PROTO_SRC}")" != *"rpc GetThreadPage("* ]]; then
  echo "错误：内核缺少 GetThreadPage。请使用支持 thread-page-v1 的源码，再运行 pnpm kernel:sync --skip-pull。" >&2
  exit 1
fi
KERNEL_COMMIT="$(git -C "${KERNEL_REPO_DIR}" describe --always --dirty --exclude='*')"
echo "内核当前提交：${KERNEL_COMMIT}"

echo "==> [2/3] 构建 release 内核包 (tnbs-agent + tnbs-parent-death-supervisor)..."
(
  cd "${KERNEL_REPO_DIR}"
  cargo build --release --all-features --locked
)

KERNEL_BIN="${KERNEL_REPO_DIR}/target/release/tnbs-agent"
SUPERVISOR_BIN="${KERNEL_REPO_DIR}/target/release/tnbs-parent-death-supervisor"

for f in "${KERNEL_BIN}" "${SUPERVISOR_BIN}" "${PROTO_SRC}"; do
  if [[ ! -f "${f}" ]]; then
    echo "错误：缺少内核构建产物：${f}" >&2
    exit 1
  fi
done

echo "==> [3/3] 复制内核包与 gRPC proto 到本项目目录..."
DEST_KERNEL_DIR="${ROOT}/src-tauri/resources/kernel"
DEST_PROTO_DIR="${ROOT}/src-tauri/proto/tnbs/agent/v1"

mkdir -p "${DEST_KERNEL_DIR}" "${DEST_PROTO_DIR}"
cp -f "${KERNEL_BIN}" "${DEST_KERNEL_DIR}/tnbs-agent"
cp -f "${SUPERVISOR_BIN}" "${DEST_KERNEL_DIR}/tnbs-parent-death-supervisor"
chmod 755 "${DEST_KERNEL_DIR}/tnbs-agent" "${DEST_KERNEL_DIR}/tnbs-parent-death-supervisor"
cp -f "${PROTO_SRC}" "${DEST_PROTO_DIR}/agent.proto"

if [[ "$(uname -s)" == "Darwin" ]]; then
  xattr -cr "${DEST_KERNEL_DIR}" 2>/dev/null || true
  codesign --force --sign - "${DEST_KERNEL_DIR}/tnbs-agent"
  codesign --force --sign - "${DEST_KERNEL_DIR}/tnbs-parent-death-supervisor"
fi

printf '%s\n' "${KERNEL_COMMIT}" > "${DEST_KERNEL_DIR}/COMMIT"
echo "内核同步完成：${DEST_KERNEL_DIR}/tnbs-agent (commit ${KERNEL_COMMIT})"
