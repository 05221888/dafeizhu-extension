#!/usr/bin/env bash
# 回滚扩展暂停锁改动到 2026-11-23 修改前
set -e
cd "$(dirname "$0")/.."
cp extension/src/main.js.bak-autoplay-20261123-003649 extension/src/main.js
python3 - <<'PY'
import json
d=json.load(open('extension/manifest.json'))
d['version']='3.0.0'
json.dump(d, open('extension/manifest.json','w'), ensure_ascii=False, indent=2)
open('extension/manifest.json','a').write("\n")
PY
echo "已回滚：extension/src/main.js 与 manifest.json(3.0.0)"
echo "popup 里的「暂停锁」开关会变成无效控件（不报错），如需彻底清掉请用 git 恢复 popup/ 与 bridge.js"
