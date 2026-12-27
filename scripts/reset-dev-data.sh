#!/usr/bin/env bash
# reset-dev-data.sh — 重置 JKCodingAgent 的本地开发数据，让应用回到全新初始状态。
#
# 背景：数据库 schema 版本见 src-tauri/src/agent/db/schema.rs。无迁移路径的
# 旧开发库会被拒绝打开，需要退出应用后清理本地数据库再重建。脚本带路径护栏与备份。
#
# 用法：
#   scripts/reset-dev-data.sh            # 默认：备份后仅重置 SQLite 数据库（含 -wal/-shm）
#   scripts/reset-dev-data.sh --full     # 备份后清空整个 ~/.jkcodingagent
#                                       #（含图片、skills、SSH 备忘录与 kernel-data 等）
#   scripts/reset-dev-data.sh --purge    # 不做备份直接删除（不可恢复，慎用）
#   scripts/reset-dev-data.sh --dry-run  # 只打印将执行的动作
#
# 可用 AHA_HOME 覆盖数据目录（默认 ~/.jkcodingagent），便于测试。

set -euo pipefail

ROOT="${AHA_HOME:-$HOME/.jkcodingagent}"
while [[ "$ROOT" == */ && "$ROOT" != "/" ]]; do ROOT="${ROOT%/}"; done
case "$ROOT" in
  ""|"/"|"$HOME"|"."|"..")
    echo "拒绝执行：数据目录是危险路径（${ROOT:-<空>}），请检查 AHA_HOME 设置。" >&2
    exit 1
    ;;
esac
if [[ "$ROOT" != /* ]]; then
  echo "拒绝执行：数据目录必须是绝对路径（当前：${ROOT}）。" >&2
  exit 1
fi

MODE="db"
PURGE=0
DRY_RUN=0

usage() {
  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    --full) MODE="full" ;;
    --purge) PURGE=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "未知参数：$arg" >&2; usage; exit 1 ;;
  esac
done

if pgrep -x jkcodingagent >/dev/null 2>&1 || pgrep -x JKCodingAgent >/dev/null 2>&1; then
  echo "警告：检测到 JKCodingAgent 正在运行，请先退出应用再重置，否则数据库会被重新写回。" >&2
  exit 1
fi

if [[ ! -e "$ROOT" ]]; then
  echo "数据目录不存在，无需重置：${ROOT}"
  exit 0
fi

if ! ROOT="$(cd "$ROOT" 2>/dev/null && pwd -P)"; then
  echo "拒绝执行：无法解析数据目录，请检查 AHA_HOME 设置。" >&2
  exit 1
fi
case "$ROOT" in
  ""|"/"|"$HOME")
    echo "拒绝执行：数据目录解析后是危险路径（${ROOT:-<空>}），请检查 AHA_HOME 设置。" >&2
    exit 1
    ;;
esac
if [[ "$(dirname "$ROOT")" == "/" ]]; then
  echo "拒绝执行：数据目录解析后是顶级目录（${ROOT}），请检查 AHA_HOME 设置。" >&2
  exit 1
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$HOME/.jkcodingagent-backups/$STAMP"

run() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] $*"
  else
    echo "$*"
    "$@"
  fi
}

if [[ "$PURGE" -eq 0 ]]; then
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] 备份 ${ROOT} -> ${BACKUP_DIR}（排除 python-runner venv 缓存）"
  else
    mkdir -p "$BACKUP_DIR"
    if command -v rsync >/dev/null 2>&1; then
      rsync -a --exclude 'python-runner/' "$ROOT/" "$BACKUP_DIR/"
    else
      ( cd "$ROOT" && tar -cf - --exclude 'python-runner' . ) | ( cd "$BACKUP_DIR" && tar -xf - )
    fi
    echo "已备份到 $BACKUP_DIR"
  fi
fi

if [[ "$MODE" == "full" ]]; then
  run rm -rf -- "$ROOT"
else
  for target in "$ROOT/jkbot.sqlite3" "$ROOT/jkbot.sqlite3-wal" "$ROOT/jkbot.sqlite3-shm"; do
    [[ -e "$target" ]] && run rm -f -- "$target"
  done
fi

echo
if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "预览完成（未做任何修改）。去掉 --dry-run 执行。"
else
  echo "重置完成。启动应用后将按当前 schema 基线重新初始化 ${ROOT}。"
  if [[ "$PURGE" -eq 0 ]]; then
    echo "如需恢复：备份位于 ${BACKUP_DIR}（python-runner venv 缓存未备份，其余复制回 ${ROOT} 即可）。"
  fi
fi
