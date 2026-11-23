#!/usr/bin/env bash
# 判断「正在跑的扩展是哪一版」——不看浏览器的 last_update_time（对 unpacked 不准），
# 直接读扩展自己写进 chrome.storage 的版本戳。
set -u
LSDIR="$HOME/Library/Application Support/Doubao/Default/Local Extension Settings/pkapkhmknbjfdfdcanilhkcjiggpanlg"
MAIN="$HOME/D盘/bilibili-auto-speed/extension/src/main.js"

disk=$(python3 -c "import json;print(json.load(open('$HOME/D盘/bilibili-auto-speed/extension/manifest.json'))['version'])")

echo "磁盘上的版本 : v$disk"
echo "磁盘改动时间 : $(stat -f "%Sm" -t "%Y-%m-%d %H:%M:%S" "$MAIN")"
echo

if [ -d "$LSDIR" ]; then
  live=$(strings -n 4 "$LSDIR"/*.log 2>/dev/null | grep -o '"version":"[0-9.]*"' | tail -1 | grep -o '[0-9.]*')
  if [ -n "$live" ]; then
    echo "浏览器里的版本 : v$live"
    if [ "$live" = "$disk" ]; then echo "✅ 一致 —— 页面跑的就是磁盘上这版"; else echo "❌ 不一致 —— 需要 reload（doubao://extensions 点刷新，或 bash tools/reload-extension.sh）"; fi
  else
    echo "浏览器里的版本 : 读不到版本戳（说明这份代码还没有 stampVersion 这段，即仍是旧代码）"
  fi
else
  echo "浏览器里的版本 : 无扩展存储目录"
fi
