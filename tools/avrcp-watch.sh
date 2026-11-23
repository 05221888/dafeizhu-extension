#!/usr/bin/env bash
# 观察蓝牙耳机的 AVRCP 播放/暂停命令（只读系统日志，不改任何设置）
# 用法：bash tools/avrcp-watch.sh        # 只看最近 24 小时
#       bash tools/avrcp-watch.sh 2h     # 指定窗口
#       bash tools/avrcp-watch.sh --live # 实时跟
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
case "${1:-24h}" in
  --live)
    echo "开始实时监听（Ctrl-C 退出）…" >&2
    log stream --predicate 'process == "bluetoothd" AND eventMessage CONTAINS "Received AVRCP"' --style compact 2>/dev/null \
      | python3 "$DIR/avrcp-parse.py"
    ;;
  *)
    log show --last "${1:-24h}" --predicate 'process == "bluetoothd" AND eventMessage CONTAINS "Received AVRCP"' --style compact 2>/dev/null \
      | python3 "$DIR/avrcp-parse.py"
    ;;
esac
