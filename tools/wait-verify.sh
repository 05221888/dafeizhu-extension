#!/usr/bin/env bash
# 观察窗口：等耳机自发 Play，然后确认扩展有没有拦住。
# 用法：bash tools/wait-verify.sh [分钟数，默认 30]
set -u
MIN="${1:-30}"
END=$(( $(date +%s) + MIN*60 ))
START=$(date "+%Y-%m-%d %H:%M:%S")
echo "观察窗口：$START 起 $MIN 分钟"
echo

base=$(log show --last 1m --predicate 'process == "bluetoothd" AND eventMessage CONTAINS "Received AVRCP"' --style compact 2>/dev/null | grep -c "Received AVRCP" || true)

while [ "$(date +%s)" -lt "$END" ]; do
  sleep 20
  now=$(log show --last 2m --predicate 'process == "bluetoothd" AND eventMessage CONTAINS "Received AVRCP"' --style compact 2>/dev/null | grep "Received AVRCP" | tail -3)
  if [ -n "$now" ]; then
    echo "$(date +%H:%M:%S) 最近的耳机命令："
    echo "$now" | sed 's/.*Received AVRCP /    /'
  fi
done

echo
echo "=== 窗口内全部 AVRCP ==="
log show --start "$START" --predicate 'process == "bluetoothd" AND eventMessage CONTAINS "Received AVRCP"' --style compact 2>/dev/null \
  | python3 "$(dirname "$0")/avrcp-parse.py"
echo
echo "=== 同期 mediaremote 播放状态 ==="
log show --start "$START" --predicate 'process == "mediaremoted"' --style compact 2>/dev/null \
  | grep -iE "IsPlayingDidChange" | tail -12
