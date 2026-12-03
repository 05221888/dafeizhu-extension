# 回归测试

需要：`playwright`（本机在 `~/D盘/一号实验书/node_modules/playwright`，已硬链接进测试）与 `ffmpeg`。
其中 `pause-lock-stale-input-regress` / `repeated-play-blocked-regress` / `play-intent-positive-regress`
直接跑**真实 B 站视频页**（只读播放，不登录）；其余几套把 `https://www.bilibili.com/**` 本地化
（含 Range 请求），不访问真实 B 站。

| 命令 | 作用 | 通过标准 |
|---|---|---|
| `node tests/pause-lock-regress.mjs` | 暂停锁主回归（含开关关闭、用户点击、倍速共存） | 8/8 |
| `node tests/mediasession-chain-regress.mjs` | 证明耳机命令的真实落点是 mediaSession，且闸门能拦 | 5/5 |
| `node tests/pause-lock-stale-input-regress.mjs` | 暂停后滚动/点别处，不能把后续设备 Play 当用户意图放行（v3.1 漏判现场） | 4/4 |
| `node tests/repeated-play-blocked-regress.mjs` | 设备连发 4 次 Play 全部被拦（没有「再按一次放行」后门） | 4/4 |
| `node tests/play-intent-positive-regress.mjs` | 用户点画面 / 按空格能正常恢复，不被误拦 | 4/4 |
| `node tests/headset-pause-still-works.mjs` | 闸门不能把耳机暂停键一起废掉 | 4/4 |
| `node tests/multi-video-regress.mjs` | 小窗预览/广告位不被主视频的锁连坐 | 4/4 |
| `node tests/all-sites-switch-regress.mjs` | 「全视频加速」开关：关掉后非 B 站不插手、B 站照常加速、中途关掉还原 1× | 9/9 |
| `node tests/panel-idle-collapse-regress.mjs` | 面板 2 秒起虚化、3 秒消失；虚化途中动鼠标可还原；拖滑块不虚化 | 16/16 |
| `node tests/shot-content-regress.mjs` | 并入后的截图内容脚本：框选高亮、点选回报、滚动与还原、位置查询 | 11/11 |
| `node tests/shot-e2e-regress.mjs` | 真扩展端到端：区域截图→采集窗→编辑器（含导出 PNG）、整页截图→编辑器、无权限报错（需 Playwright Chromium） | 10/10 |
| `node tests/shot-rect-drag-regress.mjs` | 无滚动区域时按住拖动框选：提示、实时尺寸、松手回报 rect、采集窗 rect 模式、编辑器尺寸 | 8/8 |
| `node tests/badge-collect-regress.mjs` | 双击悬浮球收纳当前窗口：高 z-index 遮罩下仍置顶、打开收纳夹、收走普通标签、固定标签保留、扩展角标为空、无左上角图标 | 7/7 |
| `node tests/badge-hover-list-regress.mjs` | 悬浮球悬停 1 秒出收纳长条列表、分组标题、点条目直接开网页、点完收起、打开收纳夹 | 8/8 |
| `node tests/collector-regress.mjs` | 整窗网页收纳：分组、固定标签保留、恢复、单条/整组删除、清空、角标 | 10/10 |
| `node tests/collector-prefs-regress.mjs` | 收纳设置：相同网页去重、打开后移除、悬浮窗内联设置、单条移除 | 16/16 |
| `node tests/badge-any-page-regress.mjs` | 无视频普通页也显示悬浮球；不再有左上角图标；静止 2 秒淡出、鼠标唤醒；面板可开；屏幕外坐标夹回视口 | 8/8 |
| `node tests/collector-modes-regress.mjs` | 收纳设置三种模式保存、自动固定开关与 pinned 标签、弹层文案同步、只收当前/保留当前的后台行为 | 10/10 |
| `node tests/badge-idle-hide-regress.mjs` | 悬浮球闲置淡出：静止 2 秒隐藏、鼠标唤醒、面板/拖动期间不隐藏、旧配置不影响 | 12/12 |
| `node tests/frame-rate-regress.mjs` | v3.13.0 iframe 省内存：桥接/完整 main 只在顶层、子 frame 轻量倍速按需激活、广告只在 B 站、配置 postMessage 下发 | 12/12 |
| `node tests/copy-clean-regress.mjs` | 对外文案不出现其他项目名/对比话术；自动固定文案为「固定在标签栏最左侧」 | 5/5 |
| `node tests/popup-tone-regress.mjs` | 工具栏弹层取色：红色页面 tint、白色页面中性、弹层实际应用、无 backdrop 模糊 | 7/7 |
| `node tests/popup-fold-regress.mjs` | 设置页「开关收纳」：默认收起、已开计数、默认展开偏好持久化 | 13/13 |
| `node tests/adblock-regress.mjs` | 广告清除：默认开、分类关、自定义规则、关掉立刻还原、非 B 站不加载 | 23/23 |
| `node tests/pause-fade-regress.mjs` | 暂停淡出：1/2 秒档线性降到 0 再暂停、音量还原、关掉即停、途中播放撤销 | 15/15 |

回滚：`bash tests/rollback.sh`
- `collector-favicon-regress.mjs`：收纳夹只渲染 http/https/data 图标，`chrome://` 内部图标回退首字母，不再报 `Not allowed to load local resource`。
