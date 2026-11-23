#!/usr/bin/env bash
# 让「全站倍速」加载磁盘上的最新代码。
#
# 未打包扩展只在「加载/重载」那一刻读磁盘。两条路：
#   A. 手动最快：doubao://extensions → 「全站倍速」卡片上的刷新按钮 → 回页面 ⌘R
#   B. 本脚本：真·重启豆包（kill -9 主进程后重新 open），再校验版本戳
#
# ★ 历史坑（本脚本已修）：旧版用 `osascript quit` + pkill 匹配子进程路径，
#   结果浏览器主进程根本没死（pid 不变），扩展自然还是旧代码 —— 却报「重启成功」。
#   现在改成：kill 主进程 → 等它真的消失 → 再 open → 用 pid 变化作为硬证据。
set -u
APP="/Applications/Doubao.app"
URL="${1:-}"
MAINPID_PAT="Doubao.app/Contents/MacOS/Doubao"

echo "[1/5] 重启前"
before=$(pgrep -f "$MAINPID_PAT" | head -1)
echo "      豆包主进程 pid: ${before:-无}"

echo "[2/5] 关闭豆包（含子进程）"
pkill -f "$MAINPID_PAT" >/dev/null 2>&1 || true
for i in $(seq 1 20); do
  sleep 1
  pgrep -f "$MAINPID_PAT" >/dev/null || break
done
if pgrep -f "$MAINPID_PAT" >/dev/null; then
  echo "      强制结束"
  pkill -9 -f "$MAINPID_PAT" >/dev/null 2>&1 || true
  sleep 3
fi
pgrep -f "$MAINPID_PAT" >/dev/null && { echo "      ❌ 杀不掉，请手动退出豆包"; exit 1; }
echo "      ✅ 已退出"

echo "[3/5] 重新启动"
open -a "$APP" || { echo "      ❌ open 失败"; exit 1; }
for i in $(seq 1 25); do
  sleep 1
  pgrep -f "Doubao Browser.app/Contents/MacOS/Doubao Browser" >/dev/null && break
done

after=$(pgrep -f "$MAINPID_PAT" | head -1)
echo "[4/5] 新 pid: ${after:-无}"
if [ -z "$after" ] || [ "$after" = "$before" ]; then
  echo "      ❌ 进程号没变，说明没真重启"
  exit 1
fi
echo "      ✅ 确认重启（$before → $after）"

echo "[5/5] 校验版本"
[ -n "$URL" ] && open "$URL" >/dev/null 2>&1
sleep 10
bash "$(dirname "$0")/verify-live.sh"
