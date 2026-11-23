#!/usr/bin/env python3
"""解析 bluetoothd 日志里的 AVRCP Play/Pause 记录，标出自发播放。

输入：stdin（log show / log stream 的 compact 输出）
判据：一条 Play 若距上一条 Pause 超过 30 秒（或从来没有 Pause），
      视为「没人按也来的 Play」——这是耳机/系统侧主动发出的播放命令。
"""
import sys
import re
import datetime

PAT = re.compile(
    r"(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+).*Received AVRCP (\w+) command from device (\S+)"
)


def main() -> int:
    rows = []
    for line in sys.stdin:
        m = PAT.search(line)
        if not m:
            continue
        t = datetime.datetime.strptime(m.group(1)[:19], "%Y-%m-%d %H:%M:%S")
        rows.append((t, m.group(2), m.group(3)))

    if not rows:
        print("这段时间没有收到 AVRCP 命令")
        return 0

    rows.sort()
    plays = sum(1 for _, c, _ in rows if c == "Play")
    pauses = sum(1 for _, c, _ in rows if c == "Pause")
    print(f"共 {len(rows)} 条：Play {plays} / Pause {pauses}")
    print("-" * 60)

    spontaneous = 0
    for i, (t, cmd, _dev) in enumerate(rows):
        prevs = [tt for tt, cc, _ in rows[:i] if cc == "Pause"]
        gap = (t - prevs[-1]).total_seconds() if prevs else None
        note = ""
        if cmd == "Play" and (gap is None or gap > 30):
            note = "  ← 自发播放（前 30 秒无暂停命令）"
            spontaneous += 1
        gap_txt = f"{gap:.0f}s" if gap is not None else "-"
        print(f"{t:%H:%M:%S}  {cmd:<5}  距上次暂停 {gap_txt:>7}{note}")

    print("-" * 60)
    print(f"自发播放 {spontaneous} 条")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
